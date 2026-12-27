#!/usr/bin/env python3
# DEV-AWARE: build_status() emits an extra "dev" diagnostics block only when
# app_mode is "dev". In user mode that block is never produced or sent.
"""Layaider host-metrics drivers and status orchestration. The native server
manager lives in servers.py. All process control uses subprocess argv arrays
with shell=False; the self-restart path spawns a detached python process (no shell).
"""

import os
import sys
import time
import signal
import shutil
import subprocess
from pathlib import Path

import config
import git
import session
import servers
import storage
from core import read_text, sh, safe_path
import core


def _read_loadavg():
    """Real 1/5/15-min load average. os.getloadavg() is unimplemented on
    Android/Bionic (silently yields 0), but /proc/loadavg IS readable in the proot,
    so read the file first and only fall back to getloadavg off-Linux."""
    try:
        parts = read_text("/proc/loadavg").split()
        if len(parts) >= 3:
            return [round(float(parts[i]), 2) for i in range(3)]
    except (ValueError, IndexError):
        pass
    try:
        return [round(x, 2) for x in os.getloadavg()]
    except Exception:
        return [0.0, 0.0, 0.0]


def _uptime_load_cpus():
    # "uptime" is Layaider's OWN uptime (since server start), not the host's: under
    # Termux/proot /proc/uptime is a static fake that never advances, so host uptime
    # is meaningless there. Process uptime (core.START_TS) is real on every platform.
    uptime = max(0.0, time.time() - core.START_TS / 1000.0)
    return uptime, _read_loadavg(), os.cpu_count() or 1


def system_status():
    uptime, load, cpus = _uptime_load_cpus()
    mem = _meminfo()
    return {
        "uptime": uptime, "load": load, "cpus": cpus,
        "memUsed": mem["used"], "memTotal": mem["total"],
    }


def disk_status():
    try:
        u = shutil.disk_usage(config.active_repo())
        cap = f"{round(u.used / u.total * 100)}%" if u.total else "-"
        return {"total": u.total, "used": u.used, "capacity": cap}
    except Exception:
        return None


def settings_info():
    """Admin reference for the Settings page: where everything is stored on this
    device, plus dev status and the config schema version. Read-only."""
    sd = Path(config.state_dir())
    ip = config.install_path()
    items = [
        ("config.json", os.path.join(ip, "config.json")),
        ("state dir", str(sd)),
        ("connections", str(sd / "git_auth.json")),
        ("targets", str(sd / "targets.json")),
        ("servers", str(sd / "servers.json")),
        ("aider keys", str(sd / "aider" / "keys.list")),
        ("install path", str(ip)),
        ("active repo", str(config.active_repo())),
        ("public dir", str(config.public_dir())),
    ]
    paths = []
    for label, p in items:
        try:
            ex = os.path.exists(p)
        except Exception:
            ex = False
        paths.append({"label": label, "path": p, "exists": ex})
    try:
        dev = config.dev_available()
    except Exception:
        dev = False
    try:
        ver = config.get_config().get("version")
    except Exception:
        ver = None
    return {"paths": paths, "dev": dev, "configVersion": ver}


def _meminfo():
    d = {}
    for line in read_text("/proc/meminfo").splitlines():
        parts = line.split(":")
        if len(parts) == 2:
            num = parts[1].split()
            if num and num[0].isdigit():
                d[parts[0]] = int(num[0]) * 1024
    total = d.get("MemTotal", 0)
    avail = d.get("MemAvailable", d.get("MemFree", 0))
    return {"total": total, "used": total - avail, "avail": avail,
            "swapTotal": d.get("SwapTotal", 0), "swapFree": d.get("SwapFree", 0)}


def _disks():
    out, seen = [], set()
    for path in ["/", str(Path.home()), config.active_repo()]:
        try:
            u = shutil.disk_usage(path)
        except Exception:
            continue
        key = (u.total, u.used)
        if key in seen:
            continue
        seen.add(key)
        out.append({"path": path, "total": u.total, "used": u.used, "free": u.free})
    return out


def aider_detail():
    out = sh(["pgrep", "-af", "aider"], cwd="/")
    procs = []
    if out:
        for line in out.splitlines():
            parts = line.split(" ", 1)
            if len(parts) < 2 or not parts[0].isdigit():
                continue
            pid, cmd = parts[0], parts[1]
            if "pgrep" in cmd:
                continue
            procs.append({"pid": int(pid), "cmd": cmd[:300],
                          "runtime": core.proc_uptime(pid), "cwd": core.proc_cwd(pid)})
    return {"active": len(procs) > 0, "procs": procs}


def listening_ports():
    return sorted(core.listening_ports())


def _native_services():
    """Compact view of the native Servers registry (managed/watch) for the System
    page — name/addr/status + a link, not a second control surface."""
    try:
        snap = servers.snapshot()
    except Exception:
        return []
    out = []
    for r in snap.get("servers", []):
        if r.get("state") not in ("managed", "watch"):
            continue
        out.append({
            "id": r.get("id"), "name": r.get("name"), "host": r.get("host"),
            "port": r.get("port"), "type": r.get("type"),
            "up": bool((r.get("status") or {}).get("up")),
            "dash": bool(r.get("self")), "auto": bool(r.get("autostart")),
        })
    return out


def ports_overview():
    """Listening ports cross-referenced with the registry: live (listening),
    monitored-but-not-live (a registered server's port that isn't listening), or a
    plain unregistered listener. Registered ports link back to the Servers tab."""
    listening = set(listening_ports())
    by_port = {}
    try:
        for r in servers.list_servers():
            if r.get("state") in ("managed", "watch") and r.get("port"):
                by_port.setdefault(int(r["port"]), r)
    except Exception:
        pass
    out = []
    for p in sorted(set(listening) | set(by_port.keys())):
        s = by_port.get(p)
        out.append({"port": p, "live": p in listening,
                    "server": (s.get("name") if s else None),
                    "serverId": (s.get("id") if s else None)})
    return out


def system_info():
    uptime, load, cpus = _uptime_load_cpus()
    return {
        "uptime": uptime, "load": load, "cpus": cpus,
        "mem": _meminfo(), "disks": _disks(),
        "aider": aider_detail(), "servers": _native_services(),
        "ports": ports_overview(), "dashPid": os.getpid(),
    }


def system_procs(n=30):
    procs = []
    try:
        pids = [e for e in os.listdir("/proc") if e.isdigit()]
    except Exception:
        return procs
    for pid in pids:
        try:
            status = read_text("/proc/%s/status" % pid)
            name, rss = "", 0
            for line in status.splitlines():
                if line.startswith("Name:"):
                    name = line.split(":", 1)[1].strip()
                elif line.startswith("VmRSS:"):
                    rss = int(line.split()[1]) * 1024
            with open("/proc/%s/cmdline" % pid, "rb") as f:
                cmd = f.read().replace(b"\x00", b" ").decode("utf-8", "replace").strip()
            procs.append({"pid": int(pid), "name": name, "rss": rss, "cmd": (cmd or name)[:200]})
        except Exception:
            continue
    procs.sort(key=lambda p: -p["rss"])
    return procs[:n]


def list_docs():
    """Available in-app docs: README plus docs/*.md under the install dir."""
    root = Path(config.install_path())
    out = []
    if (root / "README.md").is_file():
        out.append({"path": "README.md", "title": "README"})
    d = root / "docs"
    if d.is_dir():
        for p in sorted(d.glob("*.md")):
            out.append({"path": "docs/" + p.name, "title": p.stem})
    return out


def read_doc(rel):
    """Read a single doc, confined to README.md or docs/*.md under the install
    dir (read-only; users edit the files directly elsewhere)."""
    rel = (rel or "").strip()
    ok = (rel == "README.md") or (rel.startswith("docs/") and rel.endswith(".md") and rel.count("/") == 1)
    if not ok:
        return None
    p = safe_path(str(Path(config.install_path())), rel)
    if p is None or not p.is_file():
        return None
    try:
        return p.read_text()[:500000]
    except OSError:
        return None


def _check(probe):
    """A broken optional check must not take the whole dashboard offline."""
    try:
        return probe()
    except (OSError, ValueError, RuntimeError, IndexError, KeyError, TypeError):
        return None


def _debian_host():
    # Report the running service's environment only. Debian-derived systems
    # also ship /etc/debian_version, so that file alone is not sufficient.
    with open("/etc/os-release", encoding="utf-8") as release:
        for line in release:
            if line.startswith("ID="):
                return line[3:].strip().strip("\"'") == "debian"
    return None


def _blueprint_checks():
    """Read the three launcher lists once. Never create or migrate state on a poll.

    Return booleans only, including for keys. A configured provider is not
    necessarily reachable and the checks make no provider requests.
    """
    root = Path(config._expand(config.get_config()["paths"]["state_dir"]) or Path.home() / ".layaider")
    folder = root / "aider"
    if not folder.exists() and (root / "orchestrator").is_dir():
        folder = root / "orchestrator"

    def rows(name, fields):
        path = folder / (name + ".list")
        if not path.exists():
            return
        if path.is_symlink() or not path.is_file():
            raise ValueError("Unable to inspect this list")
        with path.open("rb") as stream:
            data = stream.read(512 * 1024 + 1)
        if len(data) > 512 * 1024:
            raise ValueError("List too large for automatic checks")
        if name == "keys" and data.startswith(b"LAYAIDER-KEYS-1\n"):
            import json
            import vault
            yield from json.loads(vault.unseal(data.decode().split("\n", 1)[1], "provider-keys"))
            return
        for line in data.decode("utf-8").splitlines():
            if line.strip():
                yield dict(zip(fields, line.split("|") + [""] * len(fields)))

    presets = [b for b in rows("blueprints", storage.BLUEPRINT_FIELDS) if b["name"].strip()]
    if not presets:
        return False, False, None, False
    models = {}
    for m in rows("models", ("id", "model")):
        if m["id"]:
            models.setdefault(m["id"], m["model"])
    keys = {k["nick"]: k["var"] if k["token"].strip() else None
            for k in rows("keys", storage.KEYS_FIELDS) if k["nick"]}
    has_model = False
    for b in presets:
        # Same rule as storage._blueprint_readiness. A provider key may serve
        # several roles, but it may not come from a different blueprint.
        needed, supplied = set(), set()
        for role, field in storage._BP_ROLE_KEYS:
            model = models.get(storage._bp_role_model(b, role))
            if model:
                var = storage.provider_env_var(model)
                needed.add(var)
                if keys.get(b[field].strip()) == var:
                    supplied.add(var)
        if needed:
            has_model = True
            if supplied == needed:
                return True, True, True, True
    return True, has_model, False if has_model else None, False


def _capabilities(repo):
    # The native session adapter executes "aider" under the configured login
    # shell. Its PATH may differ from this process's. Do not run shell startup
    # scripts or probe a provider to guess whether a session will succeed.
    caps = {cmd: _check(lambda: shutil.which(cmd) is not None)
            for cmd in ("git", "tmux", "aider", "bash")}
    caps.update(panelVersion=1, repo=repo,
                shell=_check(lambda: shutil.which(config.session_shell()[0]) is not None),
                bashrc=_check(lambda: (Path.home() / ".bashrc").is_file()),
                termux=_check(config.native_termux))
    caps["windowsSession"] = os.name == "nt"
    caps["usesBashrc"] = bool(not caps["windowsSession"] and caps["bash"] and caps["bashrc"] and
                               (Path(os.environ.get("SHELL","")).name == "bash" or
                                Path(config.session_shell()[0]).name == "bash"))
    caps["debian"] = False if caps["termux"] else _check(_debian_host)
    flags = _check(_blueprint_checks) or (None,) * 4
    caps.update(zip(("blueprint", "model", "providerKeys", "blueprintReady"), flags))
    return caps


def build_status():
    # serverPills come from the native server manager (servers.py).
    st = {
        "time": int(time.time() * 1000),
        "mode": config.app_mode(),
        "version":core.update.VERSION,
        "devAvailable": config.dev_available(),
        "devSuppressed": config.dev_suppressed(),
        "system": system_status(), "disk": disk_status(),
        "aider": session.aider_status(),
        "servers": _native_services(), "git": git.git_status(), "stubs": [],
    }
    st["capabilities"] = _capabilities(st["git"].get("repo"))
    try:
        st["serverPills"] = servers.pill_summary()   # native server-manager pills
    except Exception:
        st["serverPills"] = []
    # The dev diagnostics block is keyed on *effective* mode, so it is withheld
    # whenever dev is suppressed or unavailable — devAvailable/devSuppressed above
    # only tell the UI whether to show the (non-sensitive) availability affordance.
    if st["mode"] == "dev":
        try:
            st["dev"] = {
                "install": config.install_path(),
                "state_dir": str(config.state_dir()),
                "workspace": config.git_workspace_root(),
                "active_repo": config.active_repo(),
                "engine": config.session_engine(),
            }
        except Exception:
            st["dev"] = {}
    return st


# --- dev-mode read-only inspectors (DEV_MODE_OPTIONS group A) ----------------
# All §0-safe: no secrets, a curated tool/path set, safe_path only *reports* its
# verdict. Served only when effective mode is "dev" (see do_system "dev-info").

def _detect_tools():
    specs = [("python3", [sys.executable or "python3", "--version"]),
             ("git", ["git", "--version"]), ("tmux", ["tmux", "-V"]),
             ("node", ["node", "--version"]), ("aider", ["aider", "--version"]),
             ("gh", ["gh", "--version"]), ("bash", ["bash", "--version"]),
             ("ssh-keygen", ["ssh-keygen", "-A"])]
    out = {}
    for name, cmd in specs:
        path = shutil.which(cmd[0])
        ver = ""
        if path and name != "ssh-keygen":
            try:
                r = subprocess.run(cmd, capture_output=True, text=True, timeout=5)
                line = (r.stdout or r.stderr or "").splitlines()
                ver = line[0].strip() if line else ""
            except Exception:
                ver = ""
        out[name] = {"present": bool(path), "path": path or "", "version": ver}
    return out


def _path_facts():
    items = [("install", config.install_path()),
             ("state_dir", str(config.state_dir())),
             ("workspace", config.git_workspace_root()),
             ("debian_base", config.debian_base_path()),
             ("public", str(config.public_dir())),
             ("active_repo", config.active_repo())]
    out = {}
    for name, p in items:
        exists = bool(p) and os.path.exists(p)
        out[name] = {
            "path": p or "",
            "exists": exists,
            "readable": exists and os.access(p, os.R_OK),
            "writable": exists and os.access(p, os.W_OK),
        }
    return out


_SECRETISH = ("token", "secret", "password", "passwd", "key")


def _redact(obj):
    if isinstance(obj, dict):
        red = {}
        for k, v in obj.items():
            if isinstance(k, str) and any(s in k.lower() for s in _SECRETISH) and isinstance(v, str) and v:
                red[k] = "***"
            else:
                red[k] = _redact(v)
        return red
    if isinstance(obj, list):
        return [_redact(x) for x in obj]
    return obj


def _safe_path_probe(rel):
    from core import safe_path
    root = config.active_repo()
    if not root:
        return {"input": rel, "root": "", "allowed": False, "resolved": "",
                "reason": "no active repo to resolve against"}
    try:
        resolved = safe_path(root, rel)
        return {"input": rel, "root": root, "allowed": True,
                "resolved": str(resolved), "reason": "resolves inside the workspace"}
    except Exception as e:
        return {"input": rel, "root": root, "allowed": False, "resolved": "",
                "reason": "%s: %s" % (type(e).__name__, e)}


def dev_info(probe=None):
    import copy
    try:
        platform = " ".join(os.uname()) if hasattr(os, "uname") else sys.platform
    except Exception:
        platform = sys.platform
    info = {
        "python": sys.version.split()[0],
        "platform": platform,
        "tools": _detect_tools(),
        "paths": _path_facts(),
        "config": _redact(copy.deepcopy(config.get_config())),
    }
    if probe is not None:
        info["probe"] = _safe_path_probe(str(probe))
    return info


_RELAUNCH_SRC = (
    "import os, sys, time, subprocess\n"
    "pid = int(sys.argv[1]); py = sys.argv[2]; script = sys.argv[3]\n"
    "cwd = sys.argv[4]; log = sys.argv[5]\n"
    "time.sleep(1)\n"
    "try:\n"
    "    os.kill(pid, 15)\n"
    "except Exception:\n"
    "    pass\n"
    "time.sleep(1)\n"
    "lf = open(log, 'ab')\n"
    "subprocess.Popen([py, script], cwd=cwd, start_new_session=True,\n"
    "                 stdin=subprocess.DEVNULL, stdout=lf, stderr=lf)\n"
)


def do_system(action, body):
    if action == "kill":
        try:
            pid = int(body.get("pid"))
        except (TypeError, ValueError):
            return 400, {"ok": False, "error": "bad pid"}
        if pid == os.getpid():
            return 400, {"ok": False, "error": "refusing to kill Layaider"}
        try:
            os.kill(pid, signal.SIGTERM)
        except Exception as e:
            return 200, {"ok": False, "output": str(e)}
        return 200, {"ok": True}
    if action in ("dev-suppress", "dev-enable"):
        # Initial opt-in is restricted to the local device by the HTTP handler.
        if not config.dev_available():
            return 403, {"ok": False, "error": "dev mode not available",
                         "detail": "set the DEV sentinel file to enable it"}
        ok = config.set_dev_suppressed(action == "dev-suppress")
        return 200, {"ok": ok, "mode": config.app_mode(),
                     "devAvailable": True,
                     "devSuppressed": config.dev_suppressed()}
    if action == "dev-info":
        # Read-only dev inspectors. Withheld entirely unless effective mode is
        # "dev" (same guarantee as the diagnostics block in build_status).
        if config.app_mode() != "dev":
            return 403, {"ok": False, "error": "dev mode not active"}
        return 200, {"ok": True, "info": dev_info(body.get("probe"))}
    if action == "restart":
        script = os.path.abspath(sys.argv[0])
        cwd = config.install_path() or os.getcwd()
        log = str(config.state_dir() / "server.log")
        # Detached python relaunch (no shell). Paths are passed as argv to the
        # child interpreter, never concatenated into a shell command string.
        try:
            subprocess.Popen(
                [sys.executable, "-c", _RELAUNCH_SRC,
                 str(os.getpid()), sys.executable, script, cwd, log],
                start_new_session=True,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
        except Exception as e:
            return 200, {"ok": False, "output": str(e)}
        return 200, {"ok": True}
    if action == "env-label":
        # Rename the CURRENT environment (custom friendly name). Persisted to this
        # device's section only; "" clears it back to the raw env id.
        label = body.get("label")
        if label is not None and not isinstance(label, str):
            return 400, {"ok": False, "error": "bad label"}
        config.set_env_label((label or "")[:80])
        return 200, {"ok": True, "env": config.current_env(), "envLabel": config.env_label()}
    return 400, {"ok": False, "error": "unknown action"}
