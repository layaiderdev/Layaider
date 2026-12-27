#!/usr/bin/env python3
"""Layaider native server manager.

Registry + triage state for internal Termux/Debian servers. Lifecycle
(start/stop/restart/status) and discovery are layered on in later phases.

Layaider owns its state entirely under config.state_dir() and never reads or
writes any other tool's configuration or state files:
    servers.json            the registry + manager settings
    servers/<id>/           per-managed-server log + pidfile

All process control uses subprocess argv arrays with shell=False.
"""

import os
import re
import time
import signal
import socket
import subprocess
import urllib.request
from concurrent.futures import ThreadPoolExecutor

import config
import json
import vault
import core

# Triage buckets:
#   unreviewed  discovered, not yet triaged (default landing bucket)
#   watch       live status only; Layaider never starts/stops/configures it
#   managed     full lifecycle
#   ignored     do-not-manage; hidden, kept in an editable list
STATES = ("unreviewed", "watch", "managed", "ignored")

# Presets that pre-fill command/args; every field stays user-editable (no
# hardcoded launch lines).
TYPES = ("static-http", "python-app", "node", "ssh", "generic")

DEFAULT_HEALTH = {"type": "none", "path": "/", "port": None}   # none | port | http
DEFAULT_SETTINGS = {"hideIgnoredCount": False}

# Fields a caller may set via add/update (everything else is manager-owned).
_EDITABLE = ("name", "type", "host", "port", "directory", "command", "args",
             "env", "match", "stop", "after", "autostart", "health", "notes", "color",
             "pillLabel", "state")


def registry_path():
    return config.state_dir() / "servers.json"


def servers_dir():
    return config.state_dir() / "servers"


def _now():
    return int(time.time())


def _int(v):
    try:
        return int(v)
    except (TypeError, ValueError):
        return 0


def _valid_port(p):
    return isinstance(p, int) and 1 <= p <= 65535


# ---- live status helpers (Phase 2) ----------------------------------------
# All process control is argv + shell=False. Status is computed cheaply on each
# snapshot; the HTTP/port health probe is bounded by a short timeout so a hung
# server can never block the poll.

_PROBE_TIMEOUT = 0.4


def _server_dir(sid):
    return servers_dir() / str(sid)


def _pidfile(sid):
    return _server_dir(sid) / "pid"


def _logfile(sid):
    return _server_dir(sid) / "log"


def _read_pid(sid):
    try:
        return int(_pidfile(sid).read_text().strip())
    except Exception:
        return None


def _alive(pid):
    if not pid or pid <= 0:
        return False
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        # On Linux/Termux, /proc is the reliable check (kill may EPERM).
        return os.path.exists("/proc/%d" % pid)


# Live status (pid/uptime/owner resolution) is a Linux /proc + `ss` capability;
# off-Linux it degrades to a port-open probe (up, but no pid/uptime).

def _is_local_bind(addr):
    """True if a listener's bind address is reachable on this host (loopback or
    wildcard). A LAN-only bind (e.g. 192.168.x) is NOT counted as locally 'up'."""
    a = (addr or "").strip().strip("[]").lower()
    if a in ("*", "0.0.0.0", "::", ""):
        return True
    if a == "::1" or a.startswith("127.") or a.startswith("::ffff:127."):
        return True
    return False


def _ss_listen_rows():
    """Parse `ss -ltnp` -> [{port, addr, pid, proc}]. Empty if ss missing/blocked."""
    from core import sh
    rows = []
    out = sh(["ss", "-ltnp"], cwd="/")
    if not out:
        return rows
    for line in out.splitlines():
        parts = line.split()
        if len(parts) < 4 or parts[0].upper() != "LISTEN":
            continue
        addr, _, ps = parts[3].rpartition(":")
        if not ps.isdigit():
            continue
        pid, proc = None, ""
        m = re.search(r'\(\("([^"]+)",pid=(\d+)', line)
        if m:
            proc, pid = m.group(1), int(m.group(2))
        rows.append({"port": int(ps), "addr": addr, "pid": pid, "proc": proc})
    return rows


def _hexaddr_is_local(hexaddr, v6):
    h = (hexaddr or "").upper()
    if not v6:
        return h in ("00000000", "0100007F")            # 0.0.0.0 or 127.0.0.1
    if h == "0" * 32:                                    # ::
        return True
    if h[:24] == "0" * 24 and h.endswith("01000000"):    # ::1
        return True
    return h.endswith("0100007F")                        # ::ffff:127.0.0.1


def _procnet_rows():
    """Fallback: /proc/net/tcp{,6} LISTEN sockets -> [{port, addr, v6, inode}]."""
    from core import read_text
    rows = []
    for fn, v6 in (("/proc/net/tcp", False), ("/proc/net/tcp6", True)):
        try:
            lines = read_text(fn).splitlines()[1:]
        except Exception:
            continue
        for ln in lines:
            f = ln.split()
            if len(f) < 10 or f[3] != "0A":              # 0A = TCP_LISTEN
                continue
            hexaddr, _, hexport = f[1].partition(":")
            try:
                rows.append({"port": int(hexport, 16), "addr": hexaddr,
                             "v6": v6, "inode": int(f[9])})
            except ValueError:
                continue
    return rows


def _inode_pid_map(inodes):
    """{socket_inode: pid} via /proc/*/fd. Bounded scan, only used when `ss` could
    not supply owner pids (proot without -p)."""
    want = {int(i) for i in inodes if i}
    out = {}
    if not want:
        return out
    try:
        pids = [e for e in os.listdir("/proc") if e.isdigit()]
    except OSError:
        return out
    for pid in pids:
        try:
            fds = os.listdir("/proc/%s/fd" % pid)
        except OSError:
            continue
        for fd in fds:
            try:
                tgt = os.readlink("/proc/%s/fd/%s" % (pid, fd))
            except OSError:
                continue
            if tgt.startswith("socket:[") and tgt[8:-1].isdigit():
                ino = int(tgt[8:-1])
                if ino in want and ino not in out:
                    out[ino] = int(pid)
        if len(out) >= len(want):
            break
    return out


_DETAIL_CACHE = {"t": 0.0, "data": None}

# Whether the kernel socket table was readable on the last scan. False on
# Android/proot where BOTH `ss` and /proc/net/tcp{,6} are unavailable/denied —
# there is then no listener table at all, and compute_status must fall back to a
# loopback connect-probe to tell whether a watch/discovered server is up.
_TABLE_READABLE = True


def _listening_detail(ttl=1.5):
    """{port: {"pid": int|None, "local": bool, "proc": str}} for TCP listeners.
    Computed once per snapshot (and cached briefly so the three status entry points
    in a poll cycle don't each re-scan). Primary source `ss -ltnp` (owner pid);
    falls back to /proc/net/tcp{,6} with a bounded inode->pid scan under proot."""
    global _TABLE_READABLE
    now = time.time()
    c = _DETAIL_CACHE
    if c["data"] is not None and (now - c["t"]) < ttl:
        return c["data"]
    detail = {}
    ss_rows = _ss_listen_rows()
    pn_rows = _procnet_rows()
    # If neither source produced a row, the kernel isn't exposing listeners on this
    # host (no ss, /proc/net/tcp denied) — record that so compute_status can probe.
    _TABLE_READABLE = bool(ss_rows or pn_rows)
    for r in ss_rows:
        d = detail.setdefault(r["port"], {"pid": None, "local": False, "proc": ""})
        if r["pid"] and not d["pid"]:
            d["pid"], d["proc"] = r["pid"], r["proc"]
        if _is_local_bind(r["addr"]):
            d["local"] = True
    # procfs supplement: catches ss-missed/IPv6-only listeners; resolve pids by inode.
    need = []
    for r in pn_rows:
        d = detail.setdefault(r["port"], {"pid": None, "local": False, "proc": ""})
        if _hexaddr_is_local(r["addr"], r["v6"]):
            d["local"] = True
        if d["pid"] is None and r.get("inode"):
            need.append((r["inode"], r["port"]))
    if need:
        imap = _inode_pid_map([i for i, _ in need])
        for ino, port in need:
            if ino in imap and detail.get(port, {}).get("pid") is None:
                detail[port]["pid"] = imap[ino]
    # The dashboard's own port: known-local, owned by us.
    try:
        dp = config.server_port()
        d = detail.setdefault(dp, {"pid": None, "local": True, "proc": ""})
        d["local"] = True
        if d["pid"] is None:
            d["pid"] = os.getpid()
    except Exception:
        pass
    c["t"], c["data"] = now, detail
    return detail


def _listening_ports():
    """All listening TCP ports (any bind) — used by port_check/port_suggest to
    treat a port as taken regardless of interface."""
    return set(_listening_detail())


def _port_open(host, port):
    if not _valid_port(port):
        return False
    try:
        with socket.create_connection((host or "127.0.0.1", port), _PROBE_TIMEOUT):
            return True
    except OSError:
        return False


def _http_ok(host, port, path):
    if not _valid_port(port):
        return False
    url = "http://%s:%d%s" % (host or "127.0.0.1", port, path or "/")
    try:
        with urllib.request.urlopen(url, timeout=_PROBE_TIMEOUT) as r:
            return 200 <= r.status < 400
    except Exception:
        return False


def compute_status(rec, detail=None):
    """Live status for one record. Signals are ADDITIVE and cross-referenced so a
    watch/discovered server (e.g. sshd) reports a real pid + uptime, not just
    "a port is open": managed pidfile, process pattern, and the listening socket's
    OWNER pid (from `detail`, a {port:{pid,local,proc}} map) all contribute. up =
    any signal fired; pid = the best resolved owner. Health (optional) confirms it
    actually serves. `detail` is threaded from the caller so a whole snapshot scans
    listeners once."""
    if detail is None:
        detail = _listening_detail()
    sid = rec.get("id")
    match = rec.get("match") or {}
    by = match.get("by", "port")
    pid, up = None, False

    # 1. managed pidfile
    mpid = _read_pid(sid)
    if mpid and _alive(mpid):
        pid, up = mpid, True

    # 2. process pattern — confirms up and supplies a stable pid (exclude self+ppid)
    if by == "pattern" and match.get("pattern"):
        from core import sh
        out = sh(["pgrep", "-f", str(match.get("pattern"))], cwd="/")
        mine = {os.getpid(), os.getppid()}
        cands = sorted(int(x) for x in (out or "").split()
                       if x.isdigit() and int(x) not in mine)
        if cands:
            up = True
            if pid is None:
                pid = cands[0]

    # 3. listening port — resolves the real owner pid for watch/discovered servers;
    #    only a loopback/wildcard bind counts as locally up (so up and a loopback
    #    health probe can't contradict).
    port = rec.get("port")
    d = detail.get(port) if port else None
    if d and d.get("local"):
        up = True
        if pid is None:
            pid = d.get("pid")

    # 3b. connect-probe fallback — Android/proot has no readable socket table, so a
    #     watch/discovered server (e.g. sshd on 8022) would read as down even though
    #     discovery found it by connecting. Only when the table is unreadable, and no
    #     other signal fired, confirm liveness by a bounded loopback connect. The
    #     owner pid is unknowable without an inode->pid map, so this is up-without-pid.
    if not up and port and not _TABLE_READABLE and _port_open(rec.get("host"), port):
        up = True

    health = "na"
    htype = (rec.get("health") or {}).get("type", "none")
    if up and htype != "none":
        hport = (rec.get("health") or {}).get("port") or rec.get("port")
        if htype == "http":
            health = "ok" if _http_ok(rec.get("host"), hport, (rec.get("health") or {}).get("path")) else "down"
        elif htype == "port":
            health = "ok" if _port_open(rec.get("host"), hport) else "down"

    return {"up": up, "pid": pid, "uptime": core.proc_uptime(pid) if pid else None, "health": health}


def _load():
    data = core.read_json(registry_path(), {})
    if not isinstance(data, dict):
        data = {}
    servers = data.get("servers")
    settings = data.get("settings")
    out = {
        "servers": [r for r in servers if isinstance(r, dict)] if isinstance(servers, list) else [],
        "settings": dict(DEFAULT_SETTINGS),
    }
    if isinstance(settings, dict):
        out["settings"].update({k: settings[k] for k in DEFAULT_SETTINGS if k in settings})
    for rec in out["servers"]:
        if "sealedEnv" in rec:
            rec["env"] = json.loads(vault.unseal(rec.pop("sealedEnv"), "server:" + str(rec.get("id"))))
    return out


def migrate_env():
    store = core.read_json(registry_path(), {})
    if isinstance(store, dict) and any(isinstance(r, dict) and r.get("env") for r in store.get("servers", [])):
        if not _save(_load()):
            raise vault.VaultError("Could not encrypt managed service credentials.")


def _save(data):
    records = []
    for rec in data["servers"]:
        stored = dict(rec)
        env = stored.pop("env", {})
        if env:
            stored["sealedEnv"] = vault.seal(json.dumps(env), "server:" + str(rec.get("id")))
        records.append(stored)
    return core.write_json_secure(registry_path(), dict(data, servers=records))


def _public(rec):
    return {k: v for k, v in rec.items() if k != "env"}


def _gen_id(existing):
    base, i = _now(), 0
    while True:
        sid = "s%d" % (base + i)
        if sid not in existing:
            return sid
        i += 1


def _norm(r):
    """Coerce a stored or incoming dict into the full record shape, with safe
    defaults. Unknown keys are dropped; manager-owned keys are preserved."""
    args = r.get("args")
    env = r.get("env")
    match = r.get("match")
    stop = r.get("stop")
    health = r.get("health")
    return {
        "id": str(r.get("id") or ""),
        "name": str(r.get("name") or "").strip()[:120],
        "state": r.get("state") if r.get("state") in STATES else "unreviewed",
        "type": r.get("type") if r.get("type") in TYPES else "generic",
        "host": (str(r.get("host") or "").strip() or "127.0.0.1")[:120],
        "port": _int(r.get("port")),
        "directory": str(r.get("directory") or "").strip(),
        "command": str(r.get("command") or "").strip(),
        "args": [str(a) for a in args] if isinstance(args, list) else [],
        "env": {str(k): str(v) for k, v in env.items()} if isinstance(env, dict) else {},
        "match": match if isinstance(match, dict) else {"by": "port"},
        "stop": stop if isinstance(stop, dict) else {"by": "pid"},
        "autostart": bool(r.get("autostart")),
        "after": str(r.get("after") or ""),
        "health": health if isinstance(health, dict) else dict(DEFAULT_HEALTH),
        "logfile": r.get("logfile") or None,
        "notes": str(r.get("notes") or "")[:1000],
        "color": str(r.get("color") or "")[:16],
        "pillLabel": str(r.get("pillLabel") or "")[:40],
        "discovered": r.get("discovered") if isinstance(r.get("discovered"), dict) else None,
        "lastSeen": _int(r.get("lastSeen")) or None,
        "self": bool(r.get("self")),
    }


def list_servers():
    return [_norm(r) for r in _load()["servers"]]


def _find(servers, sid):
    for i, r in enumerate(servers):
        if str(r.get("id")) == str(sid):
            return i
    return -1


def counts(servers):
    c = {s: 0 for s in STATES}
    for r in servers:
        st = r.get("state") if r.get("state") in STATES else "unreviewed"
        c[st] += 1
    return c


def snapshot():
    """Everything the Servers tab needs: the registry with live status per
    server, per-state counts, and manager settings."""
    data = _load()
    servers = [_norm(r) for r in data["servers"]]
    detail = _listening_detail()
    for r in servers:
        if r["state"] == "ignored":
            r["status"] = {"up": False, "pid": None, "uptime": None, "health": "na"}
        else:
            r["status"] = compute_status(r, detail)
    return {"servers": [_public(r) for r in servers], "counts": counts(servers), "settings": data["settings"]}


# ---- writes ----------------------------------------------------------------

def add_server(values, default_state="managed"):
    data = _load()
    servers = data["servers"]
    rec = _norm({k: values.get(k) for k in _EDITABLE if k in values})
    if not rec["name"]:
        return 400, {"ok": False, "error": "name required"}
    if rec["port"] and not _valid_port(rec["port"]):
        return 400, {"ok": False, "error": "port must be 1-65535"}
    if values.get("state") not in STATES:
        rec["state"] = default_state
    rec["id"] = _gen_id({str(r.get("id")) for r in servers})
    servers.append(rec)
    if not _save(data):
        return 500, {"ok": False, "error": "could not write registry"}
    return 200, {"ok": True, "server": _public(rec)}


def update_server(sid, values):
    data = _load()
    servers = data["servers"]
    i = _find(servers, sid)
    if i < 0:
        return 404, {"ok": False, "error": "not found"}
    merged = dict(servers[i])
    for k in _EDITABLE:
        if k in values:
            merged[k] = values[k]
    rec = _norm(merged)
    rec["id"] = str(servers[i].get("id"))         # id is immutable
    if not rec["name"]:
        return 400, {"ok": False, "error": "name required"}
    if rec["port"] and not _valid_port(rec["port"]):
        return 400, {"ok": False, "error": "port must be 1-65535"}
    servers[i] = rec
    if not _save(data):
        return 500, {"ok": False, "error": "could not write registry"}
    return 200, {"ok": True, "server": _public(rec)}


def delete_server(sid):
    data = _load()
    servers = data["servers"]
    i = _find(servers, sid)
    if i < 0:
        return 404, {"ok": False, "error": "not found"}
    servers.pop(i)
    if not _save(data):
        return 500, {"ok": False, "error": "could not write registry"}
    return 200, {"ok": True}


def set_state(ids, state):
    """Triage move for one or many servers (bulk-friendly)."""
    if state not in STATES:
        return 400, {"ok": False, "error": "bad state"}
    if not isinstance(ids, list):
        ids = [ids]
    want = {str(x) for x in ids}
    data = _load()
    n = 0
    for r in data["servers"]:
        if str(r.get("id")) in want:
            r["state"] = state
            n += 1
    if not _save(data):
        return 500, {"ok": False, "error": "could not write registry"}
    return 200, {"ok": True, "count": n, "state": state}


def update_settings(values):
    data = _load()
    for k in DEFAULT_SETTINGS:
        if k in values:
            data["settings"][k] = bool(values[k]) if isinstance(DEFAULT_SETTINGS[k], bool) else values[k]
    if not _save(data):
        return 500, {"ok": False, "error": "could not write registry"}
    return 200, {"ok": True, "settings": data["settings"]}


# ---- lifecycle (Phase 2) ---------------------------------------------------
# Only `managed` servers may be controlled. `watch` is status-only; the
# dashboard itself (self) is never controllable.

def _get(sid):
    data = _load()
    return data, _find(data["servers"], sid)


def _clear_pid(sid):
    try:
        _pidfile(sid).unlink()
    except OSError:
        pass


def _controllable(rec):
    if rec["state"] != "managed":
        return "only managed servers can be controlled"
    if rec.get("self"):
        return "refusing to control the Layaider dashboard"
    return None


def start_server(sid):
    data, i = _get(sid)
    if i < 0:
        return 404, {"ok": False, "error": "not found"}
    rec = _norm(data["servers"][i])
    why = _controllable(rec)
    if why:
        return 400, {"ok": False, "error": why}
    if compute_status(rec)["up"]:
        return 200, {"ok": True, "output": "already running"}
    cmd = rec.get("command")
    if not cmd:
        return 400, {"ok": False, "error": "no command set for this server"}
    cwd = os.path.expanduser(rec["directory"]) if rec["directory"] else None
    if cwd and not os.path.isdir(cwd):
        return 400, {"ok": False, "error": "directory does not exist: %s" % cwd}
    argv = [cmd] + list(rec.get("args") or [])
    env = dict(os.environ)
    env.update(rec.get("env") or {})
    try:
        _server_dir(sid).mkdir(parents=True, exist_ok=True)
        logf = open(_logfile(sid), "ab")
    except Exception as e:
        return 200, {"ok": False, "output": "log open failed: %s" % e}
    try:
        proc = subprocess.Popen(argv, cwd=cwd, env=env, shell=False,
                                stdin=subprocess.DEVNULL, stdout=logf, stderr=logf,
                                start_new_session=True)
    except Exception as e:
        logf.close()
        return 200, {"ok": False, "output": str(e)}
    logf.close()
    try:
        _pidfile(sid).write_text(str(proc.pid))
    except OSError:
        pass
    data["servers"][i]["logfile"] = str(_logfile(sid))
    _save(data)
    return 200, {"ok": True, "pid": proc.pid}


def stop_server(sid):
    data, i = _get(sid)
    if i < 0:
        return 404, {"ok": False, "error": "not found"}
    rec = _norm(data["servers"][i])
    why = _controllable(rec)
    if why:
        return 400, {"ok": False, "error": why}
    pid = compute_status(rec)["pid"] or _read_pid(sid)
    if pid == os.getpid():
        return 400, {"ok": False, "error": "refusing to kill Layaider"}
    if not pid:
        stop = rec.get("stop") or {}
        if stop.get("by") == "pattern" and stop.get("pattern"):
            # Resolve the pattern to concrete pids and kill them individually,
            # NEVER our own (or parent) process — a loose pattern must not be able
            # to take down the dashboard or sweep unrelated processes blindly.
            from core import sh_full
            ok, out = sh_full(["pgrep", "-f", str(stop.get("pattern"))], cwd="/")
            mine = {os.getpid(), os.getppid()}
            targets = [int(x) for x in (out or "").split()
                       if x.isdigit() and int(x) not in mine]
            if not targets:
                return 200, {"ok": False, "output": "no other process matched the pattern"}
            killed = []
            for p in targets:
                try:
                    os.kill(p, signal.SIGTERM)
                    killed.append(p)
                except OSError:
                    pass
            _clear_pid(sid)
            return 200, {"ok": True, "output": "signalled %s" % ", ".join(map(str, killed))}
        return 200, {"ok": False, "output": "not running"}
    try:
        os.kill(pid, signal.SIGTERM)
    except Exception as e:
        return 200, {"ok": False, "output": str(e)}
    _clear_pid(sid)
    return 200, {"ok": True, "output": "stopped pid %d" % pid}


def restart_server(sid):
    stop_server(sid)
    time.sleep(0.6)
    return start_server(sid)


def server_status(sid):
    data, i = _get(sid)
    if i < 0:
        return 404, {"ok": False, "error": "not found"}
    return 200, {"ok": True, "status": compute_status(_norm(data["servers"][i]))}


def pill_summary():
    """Cheap up/down for colour-allocated managed/watch servers — fed into
    build_status() for the header pills (no separate fetch needed)."""
    data = _load()
    detail = _listening_detail()
    out = []
    for r in data["servers"]:
        rec = _norm(r)
        if rec["state"] not in ("managed", "watch") or not rec["color"]:
            continue
        out.append({"name": rec["name"], "port": rec["port"], "color": rec["color"],
                    "pillLabel": rec["pillLabel"], "up": compute_status(rec, detail)["up"]})
    return out


def boot():
    """Start opted-in services after their requested dependencies report up."""
    records = {r["id"]: r for r in list_servers()}
    started, events, visiting, done = [], [], set(), {}

    def start(sid):
        if sid in done:
            return done[sid]
        if sid in visiting or sid not in records:
            return False
        visiting.add(sid)
        rec = records[sid]
        ok, message = False, "Check command and service log"
        try:
            if compute_status(rec)["up"]:
                ok, message = True, "Already running"
            elif rec["state"] != "managed" or not rec["autostart"] or rec["self"]:
                message = "Prerequisite stopped. Start it or enable automatic start."
            elif rec["after"] and not start(rec["after"]):
                message = "Prerequisite unavailable. Check start order and cycles."
            else:
                _, res = start_server(sid)
                if res.get("ok"):
                    for _ in range(20):
                        if compute_status(rec)["up"]:
                            started.append(sid)
                            ok, message = True, "Started"
                            break
                        time.sleep(.25)
                    if not ok:
                        message = "No response after 5 seconds. Check port and logs."
        except Exception:
            message = "Startup failed. Check the executable and working directory."
        visiting.remove(sid)
        events.append({"name": rec["name"], "message": message, "ok": ok})
        done[sid] = ok
        return ok

    for sid, rec in records.items():
        if rec["state"] == "managed" and rec["autostart"] and not rec["self"]:
            start(sid)
    core.write_json_secure(config.state_dir() / "startup.json", {"at": _now(), "events": events})
    return started


def read_logs(sid, cap=20000):
    try:
        blob = _logfile(sid).read_bytes()
    except Exception:
        return 200, {"ok": True, "log": ""}
    if len(blob) > cap:
        blob = blob[-cap:]
    return 200, {"ok": True, "log": blob.decode("utf-8", "replace")}


# ---- discovery (Phase 3) ---------------------------------------------------
# Sweep the system's listening sockets and surface anything not already in the
# registry as `unreviewed`. Triage is sticky: known servers (any state, incl.
# ignored) are never re-added — only their lastSeen is refreshed.

def _proc_cmdline(pid):
    try:
        with open("/proc/%d/cmdline" % pid, "rb") as f:
            parts = f.read().split(b"\x00")
        return [p.decode("utf-8", "replace") for p in parts if p]
    except Exception:
        return []


def _guess_type(cmdline, proc):
    s = (" ".join(cmdline) + " " + (proc or "")).lower()
    if "sshd" in s:
        return "ssh"
    if "http.server" in s:
        return "static-http"
    if "node" in s:
        return "node"
    if "main.py" in s or "python" in s:
        return "python-app"
    return "generic"


# Probed when kernel socket tables are unreadable (no ss, /proc/net/tcp denied —
# common under Termux/proot). Union'd with ports parsed from process command
# lines, the registry, and the dashboard port before probing.
COMMON_PORTS = [
    # daemons whose cmdline never names a port (must be probed by well-known value):
    22, 53, 631, 5555, 5900,
    # dev servers / databases / app runtimes:
    80, 443, 1234, 2222, 3000, 3001, 4000, 4200, 5000, 5050, 5173, 5432, 6006,
    6379, 7070, 7095, 7096, 8000, 8008, 8050, 8080, 8081, 8088, 8443, 8501, 8888, 8022,
    9000, 9090, 11434, 3306, 27017, 5984,
]  # 7095/7096: Eddy dev ticket board (its port is only in eddy.config.json, never on argv)
_PORT_PATTERNS = [
    re.compile(r'--?port[=\s]+(\d{2,5})', re.I),     # --port 8000 / --port=8000
    re.compile(r'\bhttp\.server\s+(\d{2,5})'),       # python -m http.server 8000
    re.compile(r'\B-p[=\s]?(\d{2,5})\b'),            # -p 8022
    re.compile(r':(\d{2,5})\b'),                     # host:8000 / :8000 (loose; probe confirms)
]


def _proc_list():
    out = []
    try:
        pids = [e for e in os.listdir("/proc") if e.isdigit()]
    except Exception:
        return out
    for pid in pids:
        argv = _proc_cmdline(int(pid))
        if argv:
            out.append({"pid": int(pid), "argv": argv, "cmd": " ".join(argv)})
    return out


def _extract_ports(cmd):
    ports = set()
    for rx in _PORT_PATTERNS:
        for m in rx.finditer(cmd):
            try:
                v = int(m.group(1))
            except ValueError:
                continue
            if _valid_port(v):
                ports.add(v)
    return ports


def _probe(port, timeout=0.25):
    try:
        with socket.create_connection(("127.0.0.1", port), timeout):
            return True
    except OSError:
        return False


def _probe_ports(cands):
    # Probe candidates concurrently — serial probing costs up to 0.25s each and
    # adds up to seconds across a full candidate set. Returns the same set shape.
    ports = [p for p in cands if _valid_port(p)]
    if not ports:
        return set()
    with ThreadPoolExecutor(max_workers=16) as ex:
        results = ex.map(_probe, ports)
        return {p for p, ok in zip(ports, results) if ok}


def _owner_for_port(procs, port):
    """The process whose command line names this port (best-effort)."""
    sp = re.compile(r'(?<!\d)' + str(port) + r'(?!\d)')
    for p in procs:
        if sp.search(p["cmd"]):
            return p
    return None


def _whoami(port, timeout=0.35):
    """Best-effort identity probe: GET http://127.0.0.1:port/whoami and return its
    JSON dict, or None. Lets a cooperating tool (e.g. Eddy) name itself in
    discovery instead of showing up as the bare interpreter (python3/node)."""
    try:
        import json as _json, urllib.request
        req = urllib.request.Request("http://127.0.0.1:%d/whoami" % port,
                                     headers={"User-Agent": "layaider-discover"})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            if getattr(r, "status", 200) != 200:
                return None
            obj = _json.loads(r.read(4096).decode("utf-8", "replace"))
        return obj if isinstance(obj, dict) else None
    except Exception:
        return None


def discover():
    data = _load()
    servers = data["servers"]
    known_ports = {_int(r.get("port")) for r in servers if _int(r.get("port"))}
    try:
        dash_port = config.server_port()
    except Exception:
        dash_port = 0
    now = _now()
    procs = _proc_list()
    detail = _listening_detail()

    # Build candidate ports from every source, then CONFIRM by connecting — the
    # connect works with no ss and no /proc/net/tcp access.
    cand = set(COMMON_PORTS)
    for p in procs:
        cand |= _extract_ports(p["cmd"])
    cand |= set(detail)
    cand |= {_int(r.get("port")) for r in servers if _int(r.get("port"))}
    if dash_port:
        cand.add(dash_port)
    cand = {p for p in cand if _valid_port(p)}
    open_ports = _probe_ports(cand)

    added = []
    for port in sorted(open_ports):
        if port in known_ports:
            for r in servers:
                if _int(r.get("port")) == port:
                    r["lastSeen"] = now
            continue
        is_self = bool(dash_port and port == dash_port)
        if is_self:
            owner = next((p for p in procs if p["pid"] == os.getpid()), None)
        else:
            # Prefer the listening socket's REAL owner pid over a cmdline-port regex.
            opid = (detail.get(port) or {}).get("pid")
            owner = next((p for p in procs if p["pid"] == opid), None) if opid else None
            if owner is None and opid:
                a = _proc_cmdline(opid)
                if a:
                    owner = {"pid": opid, "argv": a, "cmd": " ".join(a)}
            if owner is None:
                owner = _owner_for_port(procs, port)
        argv = owner["argv"] if owner else []
        who = None if is_self else _whoami(port)
        name = ("Layaider dashboard" if is_self
                else ((who or {}).get("name")
                      or (argv[0].rsplit("/", 1)[-1] if argv else ("port %d" % port))))
        rec = _norm({
            "name": name,
            "state": "watch" if is_self else "unreviewed",
            "type": "generic" if is_self else _guess_type(argv, name),
            "host": "127.0.0.1",
            "port": port,
            "directory": (core.proc_cwd(owner["pid"]) or "") if owner else "",
            "command": argv[0] if argv else "",
            "args": argv[1:] if len(argv) > 1 else [],
            "match": {"by": "port"},
            "discovered": {"pid": owner["pid"] if owner else None,
                           "cmd": owner["cmd"][:300] if owner else "",
                           "port": port, "ts": now},
            "lastSeen": now,
            "self": is_self,
        })
        rec["id"] = _gen_id({str(r.get("id")) for r in servers})
        servers.append(rec)
        known_ports.add(port)
        added.append(rec)
    _save(data)
    return 200, {"ok": True, "added": len(added), "servers": added,
                 "scanned": len(cand), "open": sorted(open_ports)}


# ---- HTTP dispatch ---------------------------------------------------------

def do_servers(action, body):
    body = body or {}
    if action == "add":
        return add_server(body.get("values") or body)
    if action == "update":
        return update_server(body.get("id"), body.get("values") or body)
    if action == "delete":
        return delete_server(body.get("id"))
    if action == "set-state":
        return set_state(body.get("ids", body.get("id")), body.get("state"))
    if action == "settings":
        return update_settings(body.get("settings") or body)
    if action == "start":
        return start_server(body.get("id"))
    if action == "stop":
        return stop_server(body.get("id"))
    if action == "restart":
        return restart_server(body.get("id"))
    if action == "status":
        return server_status(body.get("id"))
    if action == "logs":
        return read_logs(body.get("id"))
    if action == "discover":
        return discover()
    if action == "port-check":
        return port_check(body.get("port"))
    if action == "port-suggest":
        return port_suggest()
    return 400, {"ok": False, "error": "unknown action"}


def port_check(port):
    port = _int(port)
    if not _valid_port(port):
        return 400, {"ok": False, "error": "port must be 1-65535"}
    known = {_int(r.get("port")) for r in _load()["servers"]}
    return 200, {"ok": True, "port": port,
                 "free": port not in _listening_ports() and port not in known}


def port_suggest():
    listening = _listening_ports()
    known = {_int(r.get("port")) for r in _load()["servers"]}
    for p in range(8000, 8200):
        if p not in listening and p not in known:
            return 200, {"ok": True, "port": p}
    return 200, {"ok": True, "port": 0}
