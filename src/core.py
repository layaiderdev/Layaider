#!/usr/bin/env python3
"""Layaider core: low-level process/IO helpers, the safe_path workspace
boundary primitive, the static-file engine, and the routing Handler.

safe_path / sh / read_text / probe_port are defined before the domain modules
are imported so git/session/api can import them without a circular dependency.
The static engine routes every request through safe_path and refuses to serve
source files when falling back to the install root (pre-Phase-3).
"""

import os
import re
import json
import time
import threading
import socket
import shutil
import zipfile
import mimetypes
import subprocess
import concurrent.futures
from pathlib import Path
from urllib.parse import urlparse, parse_qs, unquote
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import config

START_TS = int(time.time() * 1000)
# The selection is shared across clients. Serialise selection changes with
# validation and mutations, including legacy browser clients which omit headers.
_MUTATION_LOCK = threading.RLock()


class PathValidationError(ValueError):
    """Raised when a requested path escapes its configured workspace root."""


def safe_path(root, rel):
    """Resolve rel against root and confirm the result stays inside root.

    Rejects absolute paths, parent traversal, null bytes, and a leading '-'.
    resolve() canonicalizes symlinks, so a symlink inside root pointing out is
    caught by the final containment test rather than silently followed.
    """
    if rel is None:
        rel = ""
    if not isinstance(rel, str):
        raise PathValidationError("path must be a string")
    if rel.startswith("-"):
        raise PathValidationError("path may not start with '-'")
    if "\x00" in rel:
        raise PathValidationError("path contains a null byte")
    if Path(rel).is_absolute():
        raise PathValidationError("absolute paths are not allowed")
    parts = rel.replace("\\", "/").split("/")
    if any(part == ".." for part in parts):
        raise PathValidationError("path traversal is not allowed")
    try:
        base = Path(root).resolve(strict=True)
    except (OSError, RuntimeError) as exc:
        raise PathValidationError("workspace root does not resolve: %s" % exc)
    try:
        target = (base / rel).resolve()
    except (OSError, RuntimeError) as exc:
        raise PathValidationError("path does not resolve: %s" % exc)
    if target != base and base not in target.parents:
        raise PathValidationError("path escapes the workspace root")
    return target


def read_text(path):
    try:
        return Path(path).read_text()
    except Exception:
        return ""


def probe_port(port):
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=0.8):
            return True
    except OSError:
        return False


# When no explicit cwd is given these run against the active repo. With no repo
# selected the cwd would fall back to the server's own working directory (the
# Layaider checkout, itself a git repo), so a bare git command could operate on
# Layaider instead. Guard that: no repo context => no-op, never the server cwd.
def sh(args, cwd=None):
    rc = cwd or config.active_repo()
    if not rc:
        return None
    try:
        out = subprocess.run(
            args, cwd=rc, capture_output=True, text=True, timeout=4,
        )
        return out.stdout.rstrip("\r\n") if out.returncode == 0 else None
    except Exception:
        return None


def sh_full(args, cwd=None):
    rc = cwd or config.active_repo()
    if not rc:
        return False, "no active repository"
    try:
        out = subprocess.run(args, cwd=rc,
                             capture_output=True, text=True, timeout=8)
        return out.returncode == 0, ((out.stdout or "") + (out.stderr or "")).strip()
    except Exception as e:
        return False, str(e)


def sh_raw(args, cwd=None):
    rc = cwd or config.active_repo()
    if not rc:
        return False, ""
    try:
        out = subprocess.run(args, cwd=rc,
                             capture_output=True, text=True, timeout=8)
        return out.returncode == 0, out.stdout
    except Exception:
        return False, ""


# --- JSON state store (atomic + 0600) ---------------------------------------
# Shared by git.py (git_auth.json / targets.json) and servers.py (servers.json).
# The 0600 mode is a POSIX single-user guarantee (Termux/Debian, the runtime
# target); on Windows the bits aren't enforced the same way. read_json keeps
# only IO + JSON parsing here — shape validation stays in each caller.

def read_json(path, default):
    try:
        p = Path(path)
        if p.is_file():
            return json.loads(p.read_text())
    except (OSError, ValueError):
        pass
    return default


def write_json_secure(path, obj):
    p = Path(path)
    try:
        p.parent.mkdir(parents=True, exist_ok=True)
    except OSError:
        pass
    tmp = str(p) + ".tmp"
    try:
        with open(tmp, "w") as f:
            f.write(json.dumps(obj, indent=2))
        os.replace(tmp, str(p))
    except OSError:
        return False
    try:
        os.chmod(str(p), 0o600)
    except OSError:
        pass
    return True


# --- /proc process helpers --------------------------------------------------
# Shared by api.py and servers.py. pid is normalized to str internally so both
# int and str pids work; any failure (missing proc, parse error) -> None.

def proc_cwd(pid):
    try:
        return os.readlink("/proc/%s/cwd" % pid)
    except Exception:
        return None


def proc_uptime(pid):
    try:
        up = float(read_text("/proc/uptime").split()[0])
        blob = read_text("/proc/%s/stat" % pid)
        # comm (field 2) is parenthesized and may contain spaces/parens; parse the
        # fields AFTER the last ')'. starttime is field 22 -> index 19 of the rest.
        rest = blob[blob.rindex(")") + 1:].split()
        start = int(rest[19])
        return int(up - start / os.sysconf("SC_CLK_TCK"))
    except Exception:
        return None


# --- listening TCP ports (plain set) ----------------------------------------
# The ss + procfs + dashboard-port union. Returns a set; callers apply their own
# ordering/contract. servers.py keeps its richer _listening_detail (owner-pid map)
# and only delegates here for the plain port-set fallback.

def listening_ports():
    ports = set()
    out = sh(["ss", "-ltn"], cwd="/")
    if out:
        for line in out.splitlines():
            parts = line.split()
            if len(parts) >= 4 and parts[0].upper() == "LISTEN":
                p = parts[3].rsplit(":", 1)[-1]
                if p.isdigit():
                    ports.add(int(p))
    # Always union procfs too — ss can silently miss listeners (IPv6-only or
    # permission-limited under proot), e.g. sshd on :22 reading as not-listening.
    for fn in ["/proc/net/tcp", "/proc/net/tcp6"]:
        try:
            for line in read_text(fn).splitlines()[1:]:
                f = line.split()
                if len(f) >= 4 and f[3] == "0A":
                    ports.add(int(f[1].split(":")[1], 16))
        except Exception:
            pass
    try:
        ports.add(config.server_port())
    except Exception:
        pass
    return ports


# Domain modules imported after the helpers above are defined (avoids cycles).
import git
import session
import storage
import api
import servers
import bashrc
import scan
import themes
import update
import workcopy


# --- request origin guard (DNS-rebinding + cross-site defense) ---------------
# Layaider binds 127.0.0.1 only, but a malicious web page can still try to drive
# the local API from the victim's browser (CSRF) or via DNS-rebinding (a hostile
# domain re-resolved to 127.0.0.1). We require the Host header to be a known-local
# name and reject any cross-origin Origin/Referer. Reverse-proxy deployments add
# their public host to server.allowed_hosts in config.json.

LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1"}


def _norm_host(h):
    """Bare hostname from a Host header / URL host: strip brackets + port, lower."""
    h = (h or "").strip().lower()
    if h.startswith("["):                       # [::1]:7070 or [::1]
        return h[1:].split("]", 1)[0]
    return h.rsplit(":", 1)[0] if h.count(":") == 1 else h


def request_origin_ok(host_hdr, origin, referer, allowed):
    """True if a request is same-origin / local. The Host header's host must be in
    the allowlist (blocks DNS-rebinding evil.com -> 127.0.0.1) and any Origin or
    Referer host must be too (blocks a foreign site driving the local API). Pure
    and testable; the Handler supplies the request headers + configured allowlist."""
    allow = {_norm_host(a) for a in allowed}
    host = _norm_host(host_hdr)
    if host and host not in allow:
        return False
    src = origin or referer
    if src:
        try:
            sh = (urlparse(src).hostname or "").lower()
        except Exception:
            sh = ""
        if sh and sh not in allow:
            return False
    return True


def allowed_hosts():
    hosts = set(LOOPBACK_HOSTS)
    try:
        srv = config.get_config().get("server", {}) or {}
        if srv.get("host"):
            hosts.add(str(srv["host"]))
        extra = srv.get("allowed_hosts")
        if isinstance(extra, list):
            hosts.update(str(x) for x in extra)
    except Exception:
        pass
    return hosts


class Handler(BaseHTTPRequestHandler):
    def _origin_ok(self):
        return request_origin_ok(self.headers.get("Host"), self.headers.get("Origin"),
                                 self.headers.get("Referer"), allowed_hosts())
    def log_message(self, *args):
        pass

    def _send(self, code, ctype, body):
        self.send_response(code)
        if self.path == "/api/account-connection":
            self.send_header("Cache-Control","no-store")
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _json(self, obj, code=200):
        self._send(code, "application/json", json.dumps(obj).encode())

    def _matches_source(self, repo, *, required=False):
        boots = self.headers.get_all("X-Layaider-Boot", [])
        repos = self.headers.get_all("X-Layaider-Repo", [])
        if not boots and not repos:
            return not required
        if boots != [str(START_TS)] or len(repos) != 1:
            return False
        try:
            return unquote(repos[0], errors="strict") == repo
        except UnicodeError:
            return False

    def _source_changed(self):
        return self._json({"ok": False, "error": "Server or repository changed. Refresh and review the selection."}, 409)

    def _sse_aider_stream(self):
        # Server-Sent Events: tail config.live_log() and push new bytes as they appear. Each event's
        # `id` is the byte offset, so EventSource auto-reconnect resumes via Last-Event-ID
        # with no duplication. Ends (event: end) once the tmux session is gone and the log
        # is drained, so the client can close instead of reconnecting forever.
        try:
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("X-Accel-Buffering", "no")
            self.end_headers()
        except Exception:
            return
        try:
            lei = self.headers.get("Last-Event-ID")
            if lei is None:  # fresh EventSource can't set a header; accept ?offset= instead
                lei = parse_qs(urlparse(self.path).query).get("offset", [None])[0]
            offset = int(lei or 0)
        except (TypeError, ValueError):
            offset = 0
        if offset < 0:
            offset = 0
        last_beat = time.time()
        drained_rounds = 0
        try:
            self.wfile.write(b": connected\n\n")
            self.wfile.flush()
            while True:
                try:
                    size = config.live_log().stat().st_size
                except OSError:
                    size = 0
                if size < offset:  # log was truncated (a fresh launch) -> restart
                    offset = 0
                data = b""
                if size > offset:
                    with open(config.live_log(), "rb") as f:
                        f.seek(offset)
                        data = f.read()
                    offset += len(data)
                if data:
                    text = session._ansi_strip(data.decode("utf-8", "replace"))
                    fields = "".join("data: %s\n" % ln for ln in text.split("\n"))
                    self.wfile.write(("id: %d\n%s\n" % (offset, fields)).encode("utf-8"))
                    self.wfile.flush()
                    last_beat = time.time()
                    drained_rounds = 0
                    continue  # keep reading while there's a backlog
                # caught up: heartbeat + end-detection
                if not session._tmux_has_session(config.session_name()):
                    drained_rounds += 1
                    if drained_rounds >= 2:  # ~1s grace for pipe-pane's trailing flush
                        self.wfile.write(b"event: end\ndata: end\n\n")
                        self.wfile.flush()
                        return
                else:
                    drained_rounds = 0
                if time.time() - last_beat > 15:
                    self.wfile.write(b": beat\n\n")
                    self.wfile.flush()
                    last_beat = time.time()
                time.sleep(0.5)
        except (BrokenPipeError, ConnectionResetError, OSError):
            return
        except Exception:
            return

    def _with_copy(self, handler):
        # Scope a managed working copy to this request. No persistent selection.
        keys = self.headers.get_all("X-Layaider-Copy", [])
        if not keys:
            return handler()
        if not self._origin_ok() or keys != ["1"]:
            return self._source_changed()
        path = urlparse(self.path).path
        if not (path.startswith(("/api/git/", "/api/files/", "/api/sync/")) or
                path in ("/api/status", "/api/workcopy", "/api/scan")):
            return self._source_changed()
        try:
            copy = unquote(self.headers.get("X-Layaider-Repo", ""), errors="strict")
        except UnicodeError:
            return self._source_changed()
        if not copy or not self._matches_source(copy, required=True):
            return self._source_changed()
        with _MUTATION_LOCK:
            if not any(r.get("path") == copy and r.get("available", True)
                       for r in config.discover_repos()) or not config.is_git_repo(copy):
                return self._source_changed()
            with config.repository_snapshot(copy):
                return handler()

    def do_GET(self):
        return self._with_copy(self._get)

    def _get(self):
        if not self._origin_ok():
            return self._send(403, "text/plain", b"forbidden")
        parsed = urlparse(self.path)
        path, q = parsed.path, parse_qs(parsed.query)
        if path == "/api/workcopy":
            with _MUTATION_LOCK, config.repository_snapshot() as repo:
                if not repo or q.get("repo") != [repo] or not self._matches_source(repo):
                    return self._source_changed()
                code, payload = workcopy.transfer(repo)
            return self._json(payload, code)
        if path.startswith(("/api/files/", "/api/git/", "/api/sync/")) or path in (
                "/api/status", "/api/aider/history", "/api/scan"):
            with config.repository_snapshot() as repo:
                if (parse_qs(parsed.query, keep_blank_values=True).get("expectedRepo", [repo]) != [repo]
                        or not self._matches_source(repo)):
                    return self._source_changed()
                return self._get_response(path, q)
        return self._get_response(path, q)

    def _get_response(self, path, q):
        if path == "/api/maintenance":
            import maintenance
            try:
                with config.repository_snapshot():
                    return self._json(maintenance.diagnostics())
            except Exception:
                return self._json({"error": "Cannot check services. Check storage and repository access."}, 500)
        if path == "/api/ping":
            return self._json({"ok": True, "pid": os.getpid(), "boot": START_TS,
                               "termuxSetup": config.native_termux() and config.server_host()=="127.0.0.1", "unifiedVersion": 1, "copyVersion": 1, "lifecycle": 1, "reviewPaths": True, "scopedCheck": True, "activeRepo": config.active_repo(),
                               "version": update.VERSION, "updateBoot": os.environ.get("LAYAIDER_UPDATE_BOOT")})
        if path == "/api/update/status":
            details={}
            if self.client_address[0] in ("127.0.0.1","::1",self.connection.getsockname()[0]):
                install=Path(config.install_path()).resolve()
                workspace=Path(config.git_workspace_root()).resolve()
                home=Path.home().resolve()
                details=dict(installPath=str(install),workspace=str(workspace),port=config.server_port(),
                             platform="termux" if config.native_termux() else "debian")
                for name,path in (("installFolder",install),("workspaceFolder",workspace)):
                    if home in path.parents:
                        details[name]=path.relative_to(home).as_posix()
            return self._json({"version": update.VERSION, "environment":update.environment(), "pid": os.getpid(), **details, **update.status(config.state_dir())})
        if path == "/api/aider/store":
            try:
                return self._json(storage.aider_store())
            except Exception as e:
                return self._json({"error": str(e)}, 500)
        if path == "/api/aider/effective":
            try:
                eff = storage.blueprint_effective(int(q.get("bp", ["-1"])[0]))
            except (TypeError, ValueError):
                eff = None
            if eff is None:
                return self._json({"error": "bad blueprint"}, 400)
            return self._json(eff)
        if path == "/api/aider/history":
            return self._json(session.read_aider_history())
        if path == "/api/aider/stream":
            return self._sse_aider_stream()
        if path == "/api/settings":
            try:
                return self._json(api.settings_info())
            except Exception as e:
                return self._json({"error": str(e)}, 500)
        if path == "/api/themes":
            return self._json(themes.list_themes())
        if path == "/api/themes/read":
            return self._json(themes.read_theme(q.get("name", [""])[0]))
        if path == "/api/status":
            try:
                self._json({**api.build_status(), "boot": START_TS, "activeRepo": config.active_repo()})
            except Exception as e:
                self._json({"error": str(e)}, 500)
            return
        if path == "/api/repos":
            repos = config.discover_repos()

            def _branch(r):
                if not config.is_git_repo(r["path"]):
                    return None
                return sh(["git", "rev-parse", "--abbrev-ref", "HEAD"], cwd=r["path"])

            if repos:
                with concurrent.futures.ThreadPoolExecutor(
                        max_workers=min(8, len(repos))) as ex:
                    branches = list(ex.map(_branch, repos))
                for r, b in zip(repos, branches):
                    r["branch"] = b
            act = config.active_repo()
            return self._json({"repos": repos, "active": act,
                               "active_valid": config.is_git_repo(act),
                               "env": config.current_env(), "envLabel": config.env_label(),
                               "environments": config.known_environments()})
        if path == "/api/git/changes":
            return self._json(git.review_changes() if q.get("review") == ["1"] else git.git_changes())
        if path == "/api/git/log":
            def gv(k):
                v = q.get(k, [""])[0].strip()
                return v or None
            pth = gv("path")
            if pth and pth.startswith("-"):
                pth = None
            ct = gv("type")
            if ct and not re.match(r"^[a-z]+$", ct):
                ct = None
            try:
                n = max(1, min(100, int(q.get("n", ["30"])[0])))
                skip = max(0, int(q.get("skip", ["0"])[0]))
            except ValueError:
                n, skip = 30, 0
            commits = git.git_log(n=n, skip=skip, grep=gv("grep"), pickaxe=gv("pickaxe"),
                              path=pth, ctype=ct, since=gv("since"), until=gv("until"), full=gv("full") == "1")
            return self._json({"commits": commits})
        if path == "/api/git/diff":
            f = q.get("file", [""])[0]
            if not git.valid_file(f):
                return self._json({"error": "bad file"}, 400)
            return self._json({"file": f, "diff": git.git_diff(f, q.get("staged", ["0"])[0] == "1")})
        if path == "/api/git/commit":
            h = q.get("hash", [""])[0]
            if not git.HEX.match(h):
                return self._json({"error": "bad hash"}, 400)
            return self._json(git.git_commit_detail(h))
        if path in ("/api/git/filediff", "/api/git/filemeta", "/api/git/show"):
            h = q.get("hash", [""])[0]
            f = q.get("file", [""])[0]
            if not git.HEX.match(h):
                return self._json({"error": "bad hash"}, 400)
            if not git.valid_file(f):
                return self._json({"error": "bad file"}, 400)
            if path == "/api/git/filediff":
                return self._json({"file": f, "diff": git.git_file_diff(h, f)})
            if path == "/api/git/show":
                return self._json(git.git_show_file(h, f))
            return self._json(git.git_file_meta(h, f))
        if path == "/api/sync/status":
            return self._json(git.git_sync_status())
        if path == "/api/sync/branches":
            return self._json(git.git_branches())
        if path == "/api/sync/incoming":
            return self._json({"commits": git.git_range_commits("HEAD..@{u}")})
        if path == "/api/sync/outgoing":
            return self._json({"commits": git.git_range_commits("@{u}..HEAD")})
        if path == "/api/files/list":
            return self._json(git.files_list(q.get("path", [""])[0], q.get("show", ["0"])[0] == "1"))
        if path == "/api/servers":
            return self._json(servers.snapshot())
        if path == "/api/bashrc":
            return self._json(bashrc.snapshot())
        if path == "/api/scan":
            return self._json(scan.snapshot())
        if path == "/api/system":
            return self._json(api.system_info())
        if path == "/api/system/procs":
            return self._json({"procs": api.system_procs()})
        if path == "/api/files/grep":
            return self._json(git.files_grep(q.get("q", [""])[0].strip()))
        if path == "/api/files/raw":
            f = q.get("path", [""])[0]
            if not git.valid_file(f):
                return self._send(400, "text/plain", b"bad path")
            rp = git.safe_fs(f)
            if rp is None or not rp.is_file():
                return self._send(404, "text/plain", b"not found")
            try:
                data = rp.read_bytes()[:10000000]
            except Exception:
                return self._send(500, "text/plain", b"read error")
            ctype = mimetypes.guess_type(str(rp))[0] or "application/octet-stream"
            return self._send(200, ctype, data)
        if path in ("/api/files/read", "/api/files/meta", "/api/files/diff"):
            f = q.get("path", [""])[0]
            if not git.valid_file(f):
                return self._json({"error": "bad path"}, 400)
            if path == "/api/files/read":
                return self._json(git.files_read(f))
            if path == "/api/files/meta":
                return self._json(git.files_meta(f))
            return self._json({"file": f, "diff": git.files_diff(f)})
        if path == "/api/docs":
            name = q.get("path", [""])[0]
            if not name:
                return self._json({"docs": api.list_docs()})
            txt = api.read_doc(name)
            if txt is None:
                return self._json({"error": "not found"}, 404)
            return self._json({"path": name, "text": txt})
        self._serve_static(path)

    def do_POST(self):
        return self._with_copy(self._post)

    def _post(self):
        if not self._origin_ok():
            return self._send(403, "text/plain", b"forbidden")
        path = urlparse(self.path).path
        try:
            length = int(self.headers.get("Content-Length") or 0)
            if length < 0:
                raise ValueError
            if path in ("/api/workcopy", "/api/files/save") and length > workcopy.MAX_BODY:
                return self._json({"ok": False, "error": "Request exceeds 35 MiB."}, 413)
            raw = self.rfile.read(length) if length else b"{}"
            body = json.loads(raw)
            if not isinstance(body, dict):
                raise ValueError
        except (ValueError, RecursionError):
            return self._json({"ok": False, "error": "Expected a JSON object."}, 400)
        if path == "/api/termux-setup":
            # No LAN, web page, generic command or file-edit endpoint.
            if (self.client_address[0] != "127.0.0.1" or
                    self.connection.getsockname()[0] != "127.0.0.1" or
                    self.headers.get("Host") != "127.0.0.1:" + str(config.server_port()) or
                    self.headers.get("Origin") != "http://" + self.headers["Host"] or
                    self.headers.get("Content-Type","").split(";")[0] != "application/json" or
                    self.headers.get("X-Layaider-Termux") != "1" or
                    self.headers.get_all("X-Layaider-Boot") != [str(START_TS)]):
                return self._json({"error":"Use Server setup in the local Android app."},403)
            import termux_setup
            with _MUTATION_LOCK:
                if update.status(config.state_dir()).get("phase") in update.IN_PROGRESS:
                    return self._json({"error":"Wait for the update to finish."},409)
                try:
                    return self._json(termux_setup.local_request(body))
                except ValueError as error:
                    return self._json({"error":str(error)},400)
                except Exception:
                    return self._json({"error":"Check private storage and retry from Termux."},409)
        if path == "/api/account-connection":
            # Loopback only. A web session alone cannot approve release of a token.
            if (self.client_address[0] not in ("127.0.0.1","::1") or
                    self.headers.get("Origin") != "http://"+self.headers["Host"] or
                    self.headers.get("X-Layaider-Vault") != "1" or
                    self.headers.get_content_type() != "application/json"):
                return self._json({"error":"Use the local dashboard."},403)
            try:
                import git as profile_git
                return self._json(profile_git.vault_connection(body))
            except Exception:
                return self._json({"error":"Could not verify or unlock the selected connection."},400)
        if path == "/api/update/check":
            try:
                return self._json(update.check_release(body.get("manual") is True))
            except (ValueError,KeyError,TypeError,OSError):
                return self._json({"ok":False,"error":"Stable release unavailable. Check GitHub access and retry."},502)
        if path == "/api/attention":
            if self.headers.get_content_type()=="application/json" and body.get("mode")=="localOnly":
                import attention
                try:
                    with _MUTATION_LOCK:
                        return self._json(attention.set_local(body.get("path"),body.get("enabled")))
                except (ValueError,TypeError) as exc:
                    return self._json({"ok":False,"error":str(exc)},400)
            if self.headers.get_content_type() != "application/json" or body.get("mode") not in ("auto","local","refresh"):
                return self._json({"error": "Invalid overview request."},400)
            import attention
            return self._json(attention.overview(body["mode"],body.get("path")))
        with _MUTATION_LOCK:
            repo = config.active_repo()
            if not self._matches_source(repo, required=path == "/api/workcopy"):
                return self._source_changed()
            if "X-Layaider-Boot" in self.headers:
                if body.get("expectedRepo", repo) != repo:
                    return self._source_changed()
                if path.startswith(("/api/files/", "/api/git/")) or path in (
                        "/api/sync/identity", "/api/sync/target-delete", "/api/sync/target-save"):
                    body.setdefault("expectedRepo", repo)
            return self._post_response(path, body)

    def _post_response(self, path, body):
        if path == "/api/maintenance":
            if self.headers.get_content_type() != "application/json" or update.status(config.state_dir()).get("phase") in update.IN_PROGRESS:
                return self._json({"error": "Review again after the service update."}, 409)
            import maintenance
            try:
                with config.repository_snapshot():
                    return self._json(maintenance.run(body))
            except ValueError as error:
                return self._json({"error": str(error)}, 400)
            except Exception:
                return self._json({"error": "Operation failed. Check disk space, permissions, Git and workspace access."}, 500)
        if path in ("/api/update/preview", "/api/update/apply"):
            try:
                return self._json(update.dispatch(path.rsplit("/", 1)[-1], body))
            except (ValueError, OSError, SyntaxError, RuntimeError, zipfile.BadZipFile,
                    subprocess.SubprocessError) as error:
                return self._json({"ok": False, "error": str(error)}, 400)
        if update.status(config.state_dir()).get("phase") in update.IN_PROGRESS:
            return self._json({"ok": False, "error": "Layaider is installing an update."}, 409)
        if path == "/api/workcopy":
            with config.repository_snapshot() as repo:
                if not repo or body.get("repo") != repo:
                    return self._source_changed()
                if session.aider_status()["active"]:
                    return self._json({"ok": False, "error": "locked", "reason": "aider is running"}, 423)
                code, payload = workcopy.transfer(repo, body)
                return self._json(payload, code)
        if path.startswith(("/api/files/", "/api/git/")) or path in (
                "/api/sync/identity", "/api/sync/target-delete", "/api/sync/target-save"):
            if not isinstance(body, dict) or not body.get("expectedRepo"):
                return self._json({"ok": False, "error": "Reload Layaider and select a repository before writing."}, 409)
        if path == "/api/themes":
            code, payload = themes.do_themes(body)
            return self._json(payload, code)
        if path in ("/api/repo", "/api/repo/init", "/api/repo/associate"):
            try:
                p = config.repository_path(body.get("path") if isinstance(body, dict) else None)
            except config.ConfigError as exc:
                return self._json({"ok": False, "error": str(exc)}, 400)
        if path == "/api/repo":
            if config.set_active(p):
                config.add_to_catalog(p)   # record in the shared, env-tagged catalog
                return self._json({"ok": True, "active": config.active_repo()})
            # Not switched — tell the client whether the path is a real folder that
            # simply lacks git (offer to init it in place) vs a missing/new path
            # (offer to create one), so the repo picker can prompt instead of dead-ending.
            exists = os.path.isdir(p)
            return self._json({"ok": False, "active": config.active_repo(), "path": p,
                               "exists": exists,
                               "can_init": exists and not config.is_git_repo(p)}, 400)
        if path == "/api/repo/init":
            rp = p
            if body.get("existingOnly") and not config.is_git_repo(rp):
                return self._json({"ok": False, "error": "Select an existing Git repository or use Initialise folder."}, 400)
            if not config.is_git_repo(rp):
                try:
                    os.makedirs(rp, exist_ok=True)
                except Exception as e:
                    return self._json({"ok": False, "error": str(e)}, 400)
                # Honour a configured default (including master). Otherwise use
                # main for this new repository without changing global settings.
                branch = sh(["git", "config", "--get", "init.defaultBranch"], cwd=rp) or "main"
                sh(["git", "-c", "init.defaultBranch=" + branch, "init"], cwd=rp)
            if config.is_git_repo(rp):
                if not body.get("clientOnly"):
                    config.set_active(rp)
                config.add_to_catalog(rp)
                return self._json({"ok": True, "active": rp if body.get("clientOnly") else config.active_repo()})
            return self._json({"ok": False, "error": "init failed"}, 400)
        if path == "/api/repo/forget":
            # ref = a roster id (preferred) or a path. Optional env: drop only that
            # environment's access path (prune a greyed entry); otherwise drop the
            # whole project + clear the active selection if it pointed here.
            ref = body.get("id") or body.get("path")
            if not ref or not isinstance(ref, str):
                return self._json({"ok": False, "error": "bad id/path"}, 400)
            env = body.get("env") if isinstance(body.get("env"), str) and body.get("env") else None
            if env:
                config.remove_from_catalog(ref, env)
            else:
                p = body.get("path")
                if isinstance(p, str) and p:
                    config.forget_repo(p)   # clear the active selection if it matches
                config.remove_from_catalog(ref)
            return self._json({"ok": True, "active": config.active_repo()})
        if path == "/api/repo/associate":
            # Declare a local path to be the SAME physical project as an existing
            # roster entry (e.g. the phone's /root/proj == Windows' Z:\root\proj).
            rid = body.get("id")
            if not rid or not isinstance(rid, str):
                return self._json({"ok": False, "error": "id and path required"}, 400)
            ok = config.associate_path(rid, p)
            return self._json({"ok": bool(ok), "active": config.active_repo()})
        if path in ("/api/repo/lifecycle", "/api/repo/deinit"):
            if self.client_address[0] not in ("127.0.0.1","::1",self.connection.getsockname()[0]):
                return self._json({"ok":False,"error":"Manage copies on their own device."},403)
            if self.headers.get_content_type()!="application/json":
                return self._json({"ok":False,"error":"Review this copy in Repositories."},400)
            import lifecycle
            if path.endswith("/deinit"):
                body["operation"]="deinit"
            if body.get("operation") not in ("review","list","inspect") and session.aider_status()["active"]:
                return self._json({"ok":False,"error":"Finish Aider first."},423)
            try:
                return self._json(lifecycle.manage(body))
            except (ValueError, RuntimeError, TypeError, OSError, subprocess.SubprocessError) as e:
                return self._json({"ok":False,"error":str(e)},409)
        if path.startswith("/api/servers/"):
            action = path[len("/api/servers/"):]
            try:
                code, payload = servers.do_servers(action, body)
            except Exception as e:
                code, payload = 500, {"ok": False, "error": str(e)}
            return self._json(payload, code)
        if path.startswith("/api/bashrc/"):
            action = path[len("/api/bashrc/"):]
            try:
                code, payload = bashrc.do_bashrc(action, body)
            except Exception as e:
                code, payload = 500, {"ok": False, "error": str(e)}
            return self._json(payload, code)
        if path.startswith("/api/scan/"):
            action = path[len("/api/scan/"):]
            try:
                code, payload = scan.do_scan(action, body)
            except Exception as e:
                code, payload = 500, {"ok": False, "error": str(e)}
            return self._json(payload, code)
        if path == "/api/system/dev-opt-in":
            peer=self.client_address[0]
            if (self.headers.get_content_type()!="application/json" or body.get("confirm") is not True
                    or peer not in ("127.0.0.1","::1",self.connection.getsockname()[0])):
                return self._json({"ok":False,"error":"Enable diagnostics on the device running Layaider."},403)
            flag=config.state_dir() / "developer.local"
            if flag.is_symlink():
                return self._json({"ok":False,"error":"Invalid developer preference."},409)
            if not write_json_secure(flag,True) or not config.set_dev_suppressed(False):
                return self._json({"ok":False,"error":"Check device state permissions."},409)
            return self._json({"ok":True})
        if path.startswith("/api/system/"):
            action = path[len("/api/system/"):]
            try:
                code, payload = api.do_system(action, body)
            except Exception as e:
                code, payload = 500, {"ok": False, "error": str(e)}
            return self._json(payload, code)
        if path.startswith("/api/files/"):
            action = path[len("/api/files/"):]
            try:
                code, payload = git.do_files(action, body)
            except Exception as e:
                code, payload = 500, {"ok": False, "error": str(e)}
            return self._json(payload, code)
        if path.startswith("/api/sync/"):
            action = path[len("/api/sync/"):]
            try:
                code, payload = git.do_sync(action, body)
                if payload.get("ok") and action in ("apply","fetch","pull","push","github-setup","target-save","switch"):
                    import attention
                    attention.invalidate(body.get("expectedRepo") or config.active_repo())
            except Exception as e:
                code, payload = 500, {"ok": False, "error": str(e)}
            return self._json(payload, code)
        # Live controls — must work WHILE aider runs, so they bypass the config lock below.
        _live_ctrl = {
            "/api/aider/input": session.do_aider_input,
            "/api/aider/interrupt": session.do_aider_interrupt,
            "/api/aider/exit": session.do_aider_exit,
            "/api/aider/terminate": session.do_aider_terminate,
            "/api/aider/kill": session.do_aider_kill,
        }
        if path in _live_ctrl:
            try:
                code, payload = _live_ctrl[path](body)
            except Exception as e:
                code, payload = 500, {"ok": False, "error": str(e)}
            return self._json(payload, code)
        if path.startswith("/api/aider/"):
            if session.aider_status()["active"]:
                return self._json({"ok": False, "error": "locked", "reason": "aider is running"}, 423)
            try:
                if path == "/api/aider/keys":
                    code, payload = storage.do_aider_keys(body)
                elif path == "/api/aider/blueprint":
                    code, payload = storage.do_aider_blueprint(body)
                elif path == "/api/aider/options":
                    code, payload = storage.do_aider_options(body)
                elif path == "/api/aider/preset":
                    code, payload = storage.do_aider_preset(body)
                elif path == "/api/aider/launch":
                    code, payload = session.do_aider_launch(body)
                elif path.startswith("/api/aider/list/"):
                    code, payload = storage.do_aider_list(path[len("/api/aider/list/"):], body)
                else:
                    code, payload = 404, {"ok": False, "error": "not found"}
            except Exception as e:
                code, payload = 500, {"ok": False, "error": str(e)}
            return self._json(payload, code)
        if not path.startswith("/api/git/"):
            return self._send(404, "text/plain", b"not found")
        action = path[len("/api/git/"):]
        try:
            code, payload = git.do_write(action, body)
        except Exception as e:
            code, payload = 500, {"ok": False, "error": str(e)}
        self._json(payload, code)

    def _serve_static(self, path):
        rel = path.lstrip("/") or "index.html"
        if path == "/" and "panel=1" not in urlparse(self.path).query.split("&") and (config.public_dir() / "desk.html").is_file():
            rel = "desk.html"
        try:
            target = safe_path(config.public_dir(), rel)
        except PathValidationError:
            return self._send(404, "text/plain", b"not found")
        if not target.is_file():
            return self._send(404, "text/plain", b"not found")
        ctype = mimetypes.guess_type(str(target))[0] or "application/octet-stream"
        self._send(200, ctype, target.read_bytes())


def migrate_credentials():
    for migrate in (git.read_auths, storage.read_keys_raw, servers.migrate_env):
        try:
            migrate()
        except Exception as exc:
            print("Credential migration pending:", type(exc).__name__, "Open Setup to check credential storage.")
    old = config.state_dir() / "aider.env"
    try:
        if old.is_file() and not old.read_bytes().startswith((b"xchacha1.", b"dpapi1.")):
            old.unlink()
    except OSError:
        print("Check permissions and remove the legacy generated aider.env file.")


def run_server(cfg=None):
    if cfg is not None:
        config.set_config(cfg)
    migrate_credentials()
    host, port = config.server_host(), config.server_port()
    srv = ThreadingHTTPServer((host, port), Handler)
    # No repo is resolved at boot: the app starts with none selected and the
    # remembered repo (if any) is applied after the page loads. Show the
    # environment instead of a repo so a phone config can't print a phone path.
    print("Layaider: http://%s:%d   [env: %s]" % (host, port, config.current_env()))
    try:
        started = servers.boot()
        import localtools
        localtools.boot()
        if started:
            print("Layaider: autostarted %d server(s)" % len(started))
    except Exception as e:
        print("Layaider: server autostart skipped (%s)" % e)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        srv.shutdown()
