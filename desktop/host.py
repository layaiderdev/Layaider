"""Per-user Windows launcher and first-run setup. Also runnable from source."""
import argparse
import ctypes
import contextlib
import html
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
import time
import urllib.error
import urllib.request
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "src"), str(ROOT / "desktop")]
import config
import service
import update
import vault

FOLDER = (Path(os.environ.get("LOCALAPPDATA") or Path.home() / ".local/share")
          / "Layaider" / "Desktop")
SETTINGS = FOLDER / "desktop.json"
DEFAULT = {"host": service.DEFAULT_HOST, "port": service.DEFAULT_PORT,
           "workspace": str(Path.home() / "Layaider" / "Repositories")}
HTTP = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def message(text):
    if os.name == "nt":
        ctypes.windll.user32.MessageBoxW(None, text, "Layaider", 0x40)
    else:
        print(text)


@contextlib.contextmanager
def operation():
    FOLDER.mkdir(parents=True, exist_ok=True)
    with (FOLDER / "operation.lock").open("a+b") as handle:
        handle.seek(0)
        if os.name == "nt":
            import msvcrt
            if not os.fstat(handle.fileno()).st_size:
                handle.write(b"0")
                handle.flush()
            handle.seek(0)
            msvcrt.locking(handle.fileno(), msvcrt.LK_LOCK, 1)
        else:
            import fcntl
            fcntl.flock(handle, fcntl.LOCK_EX)
        try:
            yield
        finally:
            if os.name == "nt":
                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)


def manage(action="status"):
    record = update.read(FOLDER / "running.json", {})
    if not record:
        return {}
    try:
        target = service.url(service.DEFAULT_HOST, record["port"])
        request = urllib.request.Request(target + "/desktop/manage", data=b"", headers={
            "X-Layaider-Owner": (vault.unseal(record["owner"], "desktop-owner") if "owner" in record else record["key"]), "X-Layaider-Action": action})
        with HTTP.open(request, timeout=2) as response:
            value = json.load(response)
        return dict(value, host=record["host"], port=record["port"])
    except urllib.error.HTTPError as exc:
        if exc.code == 409:
            raise RuntimeError(json.load(exc)["error"]) from exc
        return {}
    except (OSError, ValueError, KeyError):
        return {}


def stop():
    if manage("stop"):
        for _ in range(100):
            if not (FOLDER / "running.json").exists():
                return
            time.sleep(.1)
        raise RuntimeError("The running server is still stopping. Try again in a moment.")


def verify_install():
    """Run from the newly extracted runtime before stopping the old one."""
    import bz2
    import hashlib
    hashes = json.loads((ROOT / "layaider-build.json").read_text(encoding="utf-8"))
    for name in ("py/_bz2.pyd", "desktop/host.py", "git/cmd/git.exe", "src/update.py"):
        if name not in hashes:
            raise ValueError("Incomplete installation manifest.")
    for name, expected in hashes.items():
        if hashlib.sha256((ROOT / name).read_bytes()).hexdigest() != expected:
            raise ValueError("Incomplete installation: " + name)
    if bz2.decompress(bz2.compress(b"Layaider")) != b"Layaider":
        raise RuntimeError("The installed Python runtime failed its compression check.")
    subprocess.run([str(ROOT / "git/cmd/git.exe"), "--version"], check=True,
                   creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0), timeout=15,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def stop_for_install():
    with operation():
        stop()
        # A timed-out management request can also mean a busy server.
        # A stale record after a crash is harmless if nothing is listening.
        record = update.read(FOLDER / "running.json", {})
        if record:
            import socket
            try:
                with socket.create_connection((service.DEFAULT_HOST, record["port"]), timeout=2):
                    raise RuntimeError("A server is still listening on the saved port.")
            except ConnectionRefusedError:
                pass


def start():
    status = manage()
    if status:
        return status
    log = FOLDER / "desktop.log"
    with log.open("ab") as output:
        # Give server-launched console programs their own background console.
        exe = Path(sys.executable)
        if os.name == "nt":
            exe = exe.with_name("python.exe")
        extra = {}
        if os.name == "nt":
            info = subprocess.STARTUPINFO()
            info.dwFlags |= subprocess.STARTF_USESHOWWINDOW
            extra.update(creationflags=subprocess.CREATE_NEW_CONSOLE, startupinfo=info)
        else:
            extra["start_new_session"] = True
        proc = subprocess.Popen([str(exe), "-B", "-X", "utf8", __file__, "serve"],
                                stdin=subprocess.DEVNULL, stdout=output, stderr=output, **extra)
    for _ in range(100):
        status = manage()
        if status:
            return status
        if proc.poll() is not None:
            break
        time.sleep(.1)
    raise RuntimeError("The server could not start. Check the IP and port in Desktop setup. Log: " + str(log))


def serve():
    saved = update.read(SETTINGS, {})
    host, port = service.endpoint(saved["host"], saved["port"])
    config.set_device_dir(FOLDER)
    cfg, _ = config.load_config(FOLDER)
    cfg["paths"].update(install_path=str(ROOT), git_workspace_root=saved["workspace"],
                        state_dir=str(FOLDER / "state"), debian_base_path=str(Path.home().anchor))
    cfg["server"].update(host=host, port=port)
    Path(cfg["paths"]["state_dir"]).mkdir(parents=True, exist_ok=True)
    server = service.Host(FOLDER, host, port)
    config.save_config(cfg, FOLDER)
    config.set_config(cfg)
    server.run()
    if server.restart:
        if os.name == "nt":
            import windows_session
            windows_session.finish()
            with operation():
                start()
        else:
            os.execv(sys.executable, [sys.executable, "-B", "-X", "utf8", __file__, "serve"])


def setup():
    saved = update.read(SETTINGS, DEFAULT)
    nonce = secrets.token_urlsafe(32)
    template = (ROOT / "desktop/setup.html").read_text(encoding="utf-8")

    class Wizard(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def reply(self, body, code=200):
            data = body.encode()
            self.send_response(code)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Referrer-Policy", "strict-origin")
            self.send_header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'")
            self.end_headers()
            self.wfile.write(data)

        def authorized(self):
            return self.headers.get("Host") == address[7:] and self.path == "/" + nonce

        def form(self, data, error=""):
            fields = dict(data, error=error, version=update.VERSION)
            return __import__("string").Template(template).substitute(
                {k: html.escape(str(v), quote=True) for k, v in fields.items()})

        def do_GET(self):
            if not self.authorized():
                return self.reply("This setup link has expired.", 403)
            self.reply(self.form(saved))

        def do_POST(self):
            if not self.authorized() or self.headers.get("Origin") != address:
                return self.reply("Reopen Desktop setup.", 403)
            data = dict(saved)
            with operation():
                self.apply(data)

        def apply(self, data):
            try:
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size <= 8192:
                    raise ValueError("Invalid settings.")
                data = {k: v[0] for k, v in parse_qs(self.rfile.read(size).decode(), keep_blank_values=True).items()}
                if data.get("action") == "stop":
                    stop()
                    self.server.done = True
                    return self.reply("Layaider stopped. Open the desktop shortcut to start it again.")
                host, port = service.endpoint(data.get("host", ""), data.get("port", ""))
                path = Path(data.get("workspace", "")).expanduser()
                if not path.is_absolute():
                    raise ValueError("Enter the full path for your repository folder.")
                path = path.resolve()
                install = ROOT.parent if (ROOT / "layaider-build.json").is_file() else ROOT
                if path == install or install in path.parents or path == FOLDER or FOLDER in path.parents:
                    raise ValueError("Choose a repository folder outside the application and settings folders.")
                path.mkdir(parents=True, exist_ok=True)
                import tempfile
                with tempfile.TemporaryFile(dir=path):
                    pass
                settings = {"host": host, "port": port, "workspace": str(path.resolve())}
                live = manage()
                # Probe new bindings before interrupting the existing instance where possible.
                if not live or live["port"] != port:
                    service.available(host, port)
                if live and (settings != saved or live.get("version") != update.VERSION):
                    stop()
                previous = update.read(SETTINGS, None)
                try:
                    service.write_json(SETTINGS, settings)
                    start()
                except Exception:
                    if previous:
                        service.write_json(SETTINGS, previous)
                        if live:
                            start()
                    else:
                        SETTINGS.unlink(missing_ok=True)
                    raise
                self.server.saved = self.server.done = True
                self.reply('Server running. <a rel="noreferrer" href="' + service.url(host, port) + '/">Open dashboard</a>. You can close this setup tab.')
            except (OSError, ValueError, RuntimeError) as exc:
                shown = {k: data.get(k, v) for k, v in saved.items()}
                self.reply(self.form(shown, str(exc)), 400)

    with ThreadingHTTPServer(("127.0.0.1", 0), Wizard) as server:
        address = service.url("127.0.0.1", server.server_port)
        server.done = server.saved = False
        server.timeout = 1
        webbrowser.open(address + "/" + nonce)
        deadline = time.monotonic() + 900
        while not server.done and time.monotonic() < deadline:
            server.handle_request()
        return server.saved


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("action", nargs="?", default="open")
    action = parser.parse_args().action
    # A URI accepts only these fixed verbs, never paths, commands or arguments.
    action = {"layaider://start": "open", "layaider://pair": "pair",
              "layaider://settings": "settings", "layaider://wake": "wake"}.get(action.rstrip("/"), action)
    if action not in {"open", "pair", "settings", "serve", "stop", "wake", "verify-install", "stop-for-install"}:
        raise ValueError("Unrecognised desktop action.")
    FOLDER.mkdir(parents=True, exist_ok=True)
    bundled = ROOT / "git" / "cmd"
    if bundled.is_dir():
        os.environ["PATH"] = str(bundled) + os.pathsep + os.environ.get("PATH", "")
    if action == "serve":
        serve()
    elif action == "verify-install":
        verify_install()
    elif action == "stop-for-install":
        stop_for_install()
    elif action == "stop":
        with operation():
            stop()
    else:
        if action == "settings" or not SETTINGS.is_file():
            if not setup():
                return
        with operation():
            status = start()
            if action == "pair":
                code = manage("code")["code"]
        if action == "pair":
            message("Enter this code in the installed Chrome app or Layaider website:\n\n" +
                    code + "\n\nConnection port: " + str(status["port"]) +
                    "\nExpires in three minutes. Each browser pairs separately. Manage browsers from Connections in your local dashboard.")
        elif action != "wake":
            webbrowser.open(service.url(status["host"], status["port"]) + "/")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        if set(sys.argv[1:]) & {"serve", "stop", "verify-install", "stop-for-install"}:
            raise
        message(str(error))
        sys.exit(1)
