"""Desktop-only transport. The dashboard keeps using its existing same-origin API."""
import hmac
import ipaddress
import json
import os
import secrets
import socket
import threading
import time
from http.server import ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

import config
import core
import update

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
        self.lock = threading.Lock()
        self.code = ""
        self.expires = self.attempts = 0
        self.tickets = {}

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
            write_json(self.file, token)
            self.tickets.clear()
            return token

    def paired(self, token):
        saved = update.read(self.file, "")
        return bool(saved and secrets.compare_digest(token.encode(), saved.encode()))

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

    def do_GET(self):
        if not self.local():
            return self._json({"error": "This desktop installation accepts this PC only."}, 403)
        parsed = urlsplit(self.path)
        if parsed.path == "/" and parsed.query.startswith("desktopTicket="):
            value = parse_qs(parsed.query).get("desktopTicket", [""])[0]
            if not self.server.owner.pairing.consume(value):
                return self._json({"error": "Return to Layaider and reconnect."}, 403)
            self.embedded = True
            page = (config.public_dir() / "index.html").read_bytes()
            page = page.replace(b"</head>", b'<script src="/desktop-frame.js"></script></head>', 1)
            return self._send(200, "text/html; charset=utf-8", page)
        return super().do_GET()

    def do_POST(self):
        if not self.local():
            return self._json({"error": "Local access required"}, 403)
        if self.path.startswith("/desktop/"):
            owner = self.server.owner
            if self.path == "/desktop/manage":
                key = self.headers.get("X-Layaider-Owner", "")
                if not hmac.compare_digest(key.encode(), owner.key.encode()):
                    return self._json({"error": "Unavailable"}, 403)
                action = self.headers.get("X-Layaider-Action")
                if action == "stop":
                    owner.stopping.set()
                if action == "code":
                    return self._json({"code": owner.pairing.issue()})
                return self._json({"ok": True, "version": update.VERSION})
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
                    return self._json({"ok": True, "version": update.VERSION})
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
        if path.startswith("/api/update/") or path == "/api/system/restart":
            return self._json({"ok": False, "error": "Use Desktop setup to restart, or install a stable Windows release to update."}, 409)
        return super().do_POST()


class Host:
    def __init__(self, folder, host, port):
        self.folder = folder
        self.key = secrets.token_urlsafe(32)
        self.stopping = threading.Event()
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
        self.record = {"host": host, "port": port, "key": self.key}

    def run(self):
        for server in self.sockets:
            threading.Thread(target=server.serve_forever, daemon=True).start()
        path = self.folder / "running.json"
        write_json(path, self.record)
        try:
            core.servers.boot()
        except Exception:
            pass
        try:
            self.stopping.wait()
        finally:
            for server in self.sockets:
                server.shutdown()
                server.server_close()
            if update.read(path, {}) == self.record:
                path.unlink(missing_ok=True)
