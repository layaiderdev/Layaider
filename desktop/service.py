"""Desktop-only transport. The dashboard keeps using its existing same-origin API."""
import hashlib
import hmac
import re
from pathlib import Path
import tempfile
import urllib.request
import ipaddress
import json
import os
import secrets
import socket
import threading
import time
from http.server import ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlsplit

import config
import core
import update
import vault

PAGES = "https://layaiderdev.github.io"
DEFAULT_HOST, DEFAULT_PORT = "127.0.0.1", 7070


def endpoint(address, port):
    ip = ipaddress.ip_address(address.strip())
    if ip.is_unspecified or ip.is_multicast or "%" in str(ip):
        raise ValueError("Choose a specific IP assigned to this PC, such as 127.0.0.1.")
    if not str(port).isascii() or not str(port).isdecimal() or not 1 <= int(port) <= 65535:
        raise ValueError("Use a port from 1 to 65535.")
    return str(ip), int(port)


def url(host, port):
    return "http://%s:%d" % (("[" + host + "]") if ":" in host else host, port)


def listeners(host):
    return [host] if host == DEFAULT_HOST else [host, DEFAULT_HOST]


def available(host, port):
    for ip in listeners(host):
        with socket.socket(socket.AF_INET6 if ":" in ip else socket.AF_INET) as s:
            if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
                s.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
            s.bind((ip, port))


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    update.save(path, value)


class Pairing:
    def __init__(self, folder):
        self.file = folder / "browser.json"
        old = update.read(self.file, "")
        if isinstance(old, str) and old:
            write_json(self.file, {"digest": hashlib.sha256(old.encode()).hexdigest()})
        self.lock = threading.Lock()
        self.code = ""
        self.expires = self.attempts = 0
        self.tickets = {}

    def browsers(self):
        data=update.read(self.file, {})
        if not isinstance(data,dict):
            return []
        if data.get('digest'):
            return [dict(digest=data['digest'],id='original',label='Original browser')]
        return data.get('clients',[])

    def manage(self, body):
        with self.lock:
            rows=self.browsers()
            if body.get("id"):
                for row in rows:
                    if row['id']==body['id']:
                        if body.get('remove'):
                            rows.remove(row)
                            self.tickets.clear()
                        elif str(body.get('label') or '').strip():
                            row['label']=str(body['label']).strip()[:60]
                        break
                write_json(self.file,{'clients':rows})
            return {'version':update.VERSION,'items':[{k:v for k,v in r.items() if k!='digest'} for r in rows]}

    def issue(self):
        with self.lock:
            self.code = "%08d" % secrets.randbelow(100000000)
            self.expires = time.monotonic() + 180
            self.attempts = 5
            return self.code

    def exchange(self, value):
        with self.lock:
            if not self.attempts or time.monotonic() >= self.expires:
                return None
            self.attempts -= 1
            if not secrets.compare_digest(self.code.encode(), value.encode()):
                return None
            self.attempts = 0
            token = secrets.token_urlsafe(32)
            rows=self.browsers()
            if len(rows)>=32:
                return None
            rows.append(dict(id=secrets.token_hex(12),digest=hashlib.sha256(token.encode()).hexdigest(),
                             label="Browser "+str(len(rows)+1),created=int(time.time())))
            write_json(self.file,{"clients":rows})
            return token

    def paired(self, token):
        return any(secrets.compare_digest(hashlib.sha256(token.encode()).hexdigest(), row.get("digest",""))
                   for row in self.browsers())

    def ticket(self, token):
        with self.lock:
            if not self.paired(token):
                return None
            now = time.monotonic()
            self.tickets = {k: v for k, v in self.tickets.items() if v > now}
            ticket = secrets.token_urlsafe(32)
            self.tickets[ticket] = now + 45
            return ticket

    def consume(self, ticket):
        with self.lock:
            return self.tickets.pop(ticket, 0) > time.monotonic()


def stable_release(fresh=False,manual=False):
    import github_ops
    data = github_ops.release_info(fresh,manual)
    tag = data.get("tag_name", "")
    if data.get("draft") or data.get("prerelease") or not re.fullmatch(r"v20\d\d\.\d\d\.\d\d\.[1-9]\d{0,2}", tag):
        raise ValueError("Invalid stable release.")
    newer = tuple(map(int, tag[1:].split("."))) > tuple(map(int, update.VERSION.split(".")))
    name = "Layaider-Windows-x64-" + tag + ".exe"
    asset = next((a for a in data.get("assets", []) if a.get("name")==name and a.get("state")=="uploaded"), {})
    digest = asset.get("digest") or ""
    size = asset.get("size",0)
    if newer and (not re.fullmatch("sha256:[0-9a-f]{64}",digest) or type(size)!=int or not 0 < size <= 200*1024**2):
        raise ValueError("The stable release has no verified Windows installer yet.")
    return {"tag":tag, "current":"v"+update.VERSION, "newer":newer, "name":name, "checksum":digest, "size":size}


def install_stable(tag, folder, checksum, progress, launch, local=""):
    release = stable_release(fresh=True)
    if not release["newer"] or tag != release["tag"] or release["checksum"] != checksum:
        raise ValueError("The release changed. Check for updates again.")
    folder.mkdir(parents=True, exist_ok=True)
    target = Path(tempfile.mkdtemp(dir=folder)) / release["name"]
    address = "https://github.com/layaiderdev/Layaider/releases/download/" + tag + "/" + release["name"]
    try:
        digest = hashlib.sha256()
        if local:
            local=Path(local)
            if (not local.is_absolute() or str(local).startswith(("//","\\\\"))
                    or local.suffix.lower()!=".exe" or not local.is_file() or local.is_symlink()):
                raise ValueError("Choose a local Windows installer EXE.")
        with (local.open("rb") if local else urllib.request.urlopen(address, timeout=45)) as source, target.open("xb") as dest:
            if not local and urlsplit(source.geturl()).scheme != "https":
                raise ValueError()
            for part in iter(lambda:source.read(1024*1024), b""):
                if dest.tell()+len(part) > 200*1024**2:
                    raise ValueError()
                digest.update(part)
                dest.write(part)
                progress("Copying" if local else "Downloading",dest.tell(),release["size"])
        progress("Verifying",target.stat().st_size,release["size"])
        if target.stat().st_size != release["size"]:
            raise ValueError("The installer download is incomplete.")
        if not hmac.compare_digest("sha256:" + digest.hexdigest(), release["checksum"]):
            raise ValueError("Installer checksum mismatch.")

        launch(target)
    except Exception:
        target.unlink(missing_ok=True)
        raise


def windows_launch(target):
    if os.name != "nt":
        raise ValueError("Requires Windows.")
    # Keep the Internet-zone warning on the unsigned download.
    with open(str(target)+":Zone.Identifier", "w") as mark:
        mark.write("[ZoneTransfer]\\nZoneId=3\\n")
    os.startfile(str(target))


class Handler(core.Handler):
    def local(self):
        host = self.server.server_address[0]
        peer = self.client_address[0]
        return ((ipaddress.ip_address(peer).is_loopback or peer == host)
                and self.headers.get("Host") == url(host, self.server.server_port)[7:])

    def end_headers(self):
        self.send_header("Content-Security-Policy", "frame-ancestors " + (
            PAGES if getattr(self, "embedded", False) else "'self'"))
        self.send_header("Referrer-Policy", "same-origin")
        self.send_header("Cache-Control", "no-store")
        if getattr(self, "cors", False):
            self.send_header("Access-Control-Allow-Origin", PAGES)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
        super().end_headers()

    def _origin_ok(self):
        host = "http://" + self.headers.get("Host", "")
        origin = self.headers.get("Origin")
        referer = self.headers.get("Referer")
        if origin and origin != host:
            return False
        if referer and not referer.startswith(host + "/"):
            return False
        return super()._origin_ok()

    def pages_call(self):
        return (self.local() and self.headers.get("Origin") == PAGES
                and self.path in ("/desktop/pair", "/desktop/ticket", "/desktop/status"))

    def do_OPTIONS(self):
        if not self.pages_call():
            return self._json({"error": "Unavailable"}, 403)
        self.cors = True
        self._send(204, "text/plain", b"")

    def _serve_static(self, path):
        if path not in ("/", "/index.html", "/desk.html"):
            return super()._serve_static(path)
        advanced = path == "/index.html" or "panel=1" in urlsplit(self.path).query.split("&")
        entry = "index.html" if advanced else "desk.html"
        page = (config.public_dir() / entry).read_bytes().replace(b'<html lang="en"', b'<html lang="en" data-desktop', 1)
        scripts = b'<script defer src="/desktop-controls.js"></script>'
        if getattr(self, "embedded", False):
            scripts += b'<script src="/desktop-frame.js"></script>'
        self._send(200, "text/html; charset=utf-8", page.replace(b"</head>", scripts + b"</head>", 1))

    def _post_response(self, path, body):
        if self.server.owner.stopping.is_set():
            return self._json({"ok": False, "error": "The server is shutting down."}, 409)
        return super()._post_response(path, body)

    def do_GET(self):
        if not self.local():
            return self._json({"error": "This desktop installation accepts this PC only."}, 403)
        parsed = urlsplit(self.path)
        if parsed.path == "/desktop/info":
            if not self._origin_ok():
                return self._json({"error": "Unavailable"}, 403)
            owner = self.server.owner
            record = owner.record
            return self._json({"boot": core.START_TS, "aider": owner.active_aider(),
                               "version":update.VERSION, "updater":owner.updater,
                               "address": url(record["host"], record["port"]),
                               "panel": bool(owner.controls and owner.controls.window),
                               "taskbar": bool(owner.controls and owner.controls.window
                                               and not owner.controls.tray_only()),
                               "tray": bool(owner.controls and owner.controls.icon_visible),
                               "uptime": int(time.monotonic() - owner.started)})
        if parsed.path == "/" and parsed.query.startswith("desktopTicket="):
            value = parse_qs(parsed.query).get("desktopTicket", [""])[0]
            if not self.server.owner.pairing.consume(value):
                return self._json({"error": "Return to Layaider and reconnect."}, 403)
            self.embedded = True
            return self._serve_static("/")
        return super().do_GET()

    def do_POST(self):
        if not self.local():
            return self._json({"error": "Local access required"}, 403)
        if self.path == "/desktop/browsers":
            if not self._origin_ok() or self.headers.get("Origin") != "http://"+self.headers["Host"] or self.headers.get("X-Layaider-Vault")!="1":
                return self._json({"error":"Local dashboard required."},403)
            try:
                n=int(self.headers.get("Content-Length",0))
                if not 0<n<=1024: raise ValueError()
                return self._json(self.server.owner.pairing.manage(json.loads(self.rfile.read(n))))
            except Exception:
                return self._json({"error":"Unable to manage browser links."},400)
        if self.path.startswith("/desktop/"):
            owner = self.server.owner
            if self.path in ("/desktop/stop", "/desktop/restart", "/desktop/panel", "/desktop/release", "/desktop/upgrade"):
                if (not self._origin_ok() or self.headers.get("Origin") != "http://" + self.headers["Host"]
                        or self.headers.get("X-Desktop-Boot") != str(core.START_TS)):
                    return self._json({"error": "Reload the current dashboard and try again."}, 403)
                if self.path in ("/desktop/release", "/desktop/upgrade"):
                    try:
                        if self.path == "/desktop/release":
                            return self._json(owner.check_release(manual=self.headers.get("X-Release-Check")=="manual"))
                        if os.name != "nt":
                            return self._json({"error":"Use the Windows desktop app to install updates."},409)
                        if owner.active_aider() or owner.stopping.is_set():
                            return self._json({"error":"Finish Aider and any shutdown before upgrading."},409)
                        if not owner.upgrade.acquire(blocking=False):
                            return self._json({"error":"An update is already downloading."},409)
                        try:
                            tag = self.headers.get("X-Install-Version","")
                            checksum = self.headers.get("X-Install-Checksum","")
                            def progress(phase,done=0,total=0):
                                owner.updater = dict(phase=phase,done=done,total=total)
                            def launch(path):
                                if not core._MUTATION_LOCK.acquire(blocking=False):
                                    raise ValueError("Finish the current operation and retry.")
                                try:
                                    if owner.active_aider() or owner.stopping.is_set():
                                        raise ValueError("Finish Aider or shutdown and retry.")
                                    windows_launch(path)
                                finally:
                                    core._MUTATION_LOCK.release()
                            progress("Checking")
                            install_stable(tag,owner.folder / "installers",checksum,progress,launch,unquote(self.headers.get("X-Local-Installer","")))
                            progress("Installer opened")
                            return self._json({"ok":True})
                        except Exception:
                            owner.updater={}
                            raise
                        finally:
                            owner.upgrade.release()
                    except ValueError as exc:
                        return self._json({"error":str(exc)},409)
                    except Exception:
                        return self._json({"error":"Could not verify or open the latest stable Windows installer. Check GitHub Releases and retry."},502)
                if self.path == "/desktop/panel":
                    if owner.stopping.is_set() or not owner.controls or not owner.controls.show_panel():
                        return self._json({"error": "Windows server controls are unavailable."}, 409)
                    return self._json({"ok": True}, 202)
                error = owner.request(self.path.split("/")[-1], self.headers.get("X-End-Aider") == "yes")
                if error:
                    return self._json({"error": error}, 409)
                return self._json({"ok": True}, 202)
            if self.path == "/desktop/manage":
                key = self.headers.get("X-Layaider-Owner", "")
                if not hmac.compare_digest(key.encode(), owner.key.encode()):
                    return self._json({"error": "Unavailable"}, 403)
                action = self.headers.get("X-Layaider-Action")
                if action == "stop":
                    error = owner.request("stop", self.headers.get("X-End-Aider") == "yes")
                    if error:
                        return self._json({"error": error}, 409)
                if action == "code":
                    return self._json({"code": owner.pairing.issue()})
                return self._json({"ok": True, "version": update.VERSION, "boot": core.START_TS})
            if not self.pages_call() or self.headers.get_content_type() != "application/json":
                return self._json({"error": "Unavailable"}, 403)
            self.cors = True
            try:
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size <= 512:
                    raise ValueError()
                value = json.loads(self.rfile.read(size))["value"]
                if not isinstance(value, str):
                    raise ValueError()
            except (ValueError, KeyError, TypeError):
                return self._json({"error": "Invalid pairing request"}, 400)
            pairing = owner.pairing
            if self.path == "/desktop/status":
                if pairing.paired(value):
                    return self._json({"ok": True, "version": update.VERSION, "boot": core.START_TS})
            elif self.path == "/desktop/pair":
                token = pairing.exchange(value)
                if token:
                    return self._json({"token": token})
            else:
                ticket = pairing.ticket(value)
                if ticket:
                    return self._json({"ticket": ticket})
            return self._json({"error": "Pair again using a new code from this PC."}, 403)
        path = urlsplit(self.path).path
        if path.startswith("/api/update/") and path != "/api/update/check" or path == "/api/system/restart":
            return self._json({"ok": False, "error": "Use Desktop setup to restart, or install a stable Windows release to update."}, 409)
        if path.startswith(("/api/git/","/api/sync/","/api/scan/","/api/attention","/api/maintenance")):
            owner=self.server.owner
            with owner.task_lock:
                owner.tasks+=1
            try:
                return super().do_POST()
            finally:
                with owner.task_lock:
                    owner.tasks-=1
        return super().do_POST()


class Host:
    _release_lock = threading.Lock()

    def __init__(self, folder, host, port):
        self.folder = folder
        self.key = secrets.token_urlsafe(32)
        self.started = time.monotonic()
        self.restart = False
        self.controls = None
        self.stopping = threading.Event()
        self.upgrade = threading.Lock()
        self.tasks=0
        self.task_lock=threading.Lock()
        self.updater = {}
        self.available = ""
        self.check_file = folder / "release-check.json"
        self.checks = update.read(self.check_file, False) is True
        self.check_due = 0
        self.pairing = Pairing(folder)
        self.sockets = []
        try:
            for ip in listeners(host):
                class Server(ThreadingHTTPServer):
                    address_family = socket.AF_INET6 if ":" in ip else socket.AF_INET
                    allow_reuse_address = os.name != "nt"
                    def server_bind(self):
                        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
                            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
                        super().server_bind()
                server = Server((ip, port), Handler)
                server.owner = self
                self.sockets.append(server)
        except BaseException:
            for server in self.sockets:
                server.server_close()
            raise
        self.record = {"host": host, "port": port, "owner": vault.seal(self.key, "desktop-owner")}

    def set_checks(self, enabled):
        write_json(self.check_file, bool(enabled))
        self.checks = bool(enabled)
        self.check_due = 0

    def check_release(self,manual=False):
        # Tray and all dashboard windows share one schedule across service restarts.
        with self._release_lock:
            path = self.check_file.with_name("release-result.json")
            record = update.read(path, {})
            if not isinstance(record,dict):
                record = {}
            now = time.time()
            checked = record.get("checked",0)
            result = record.get("result")
            valid = (isinstance(checked,(int,float)) and 0 <= now-checked < (60 if manual else 86400)
                     and isinstance(result,dict) and result.get("current")=="v"+update.VERSION
                     and all(k in result for k in ("tag","newer","name","size","checksum")))
            if not valid:
                result = stable_release(manual=manual)
                checked = time.time()
                write_json(path, {"result":result,"checked":checked})
            self.available = result["tag"] if result["newer"] else ""
            self.check_due = time.monotonic() + max(1, 86400 - (time.time()-checked))
            return dict(result,checkedAt=int(checked*1000))

    def background_checks(self):
        while not self.stopping.wait(60):
            if self.checks and time.monotonic() >= self.check_due:
                try:
                    self.check_release()
                except Exception:
                    self.check_due = time.monotonic() + 3600

    def active_aider(self):
        return core.session.aider_status()["active"]

    def request(self, action, end_aider):
        if not core._MUTATION_LOCK.acquire(blocking=False):
            return "Layaider is finishing an operation. Try again when it completes."
        try:
            if self.stopping.is_set():
                return "A shutdown is already in progress."
            if self.active_aider() and not end_aider:
                return "Aider is running. Finish the session or confirm from the dashboard or system tray."
            self.restart = action == "restart"
            self.stopping.set()
            return None
        finally:
            core._MUTATION_LOCK.release()

    def run(self):
        core.migrate_credentials()
        if os.name == "nt":
            from tray import Controls
            self.controls = Controls(self)
            self.controls.start()
            threading.Thread(target=self.background_checks, daemon=True).start()
        for server in self.sockets:
            threading.Thread(target=server.serve_forever, daemon=True).start()
        path = self.folder / "running.json"
        write_json(path, self.record)
        try:
            core.servers.boot()
            import localtools
            localtools.boot()
        except Exception:
            pass
        try:
            self.stopping.wait()
        finally:
            if self.controls:
                self.controls.close()
            for server in self.sockets:
                server.shutdown()
                server.server_close()
            if update.read(path, {}) == self.record:
                path.unlink(missing_ok=True)
