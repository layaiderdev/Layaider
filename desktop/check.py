"""Exercise the installed desktop entry point, Git and paired dashboard."""
import argparse
import json
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import time
import urllib.request
from urllib.error import HTTPError

PAGES = "https://layaiderdev.github.io"


def smoke(root, python):
    with tempfile.TemporaryDirectory() as workspace:
        tmp = Path(workspace)
        profile = tmp / "Layaider/Desktop"
        profile.mkdir(parents=True)
        repos = tmp / "Repositories"
        repos.mkdir()
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        (profile / "desktop.json").write_text(json.dumps({"host": "127.0.0.1", "port": port, "workspace": str(repos)}))
        env = dict(os.environ, LOCALAPPDATA=str(tmp), PYTHONDONTWRITEBYTECODE="1", GIT_CONFIG_NOSYSTEM="1")
        cmd = [str(python), "-B", "-X", "utf8", str(root / "desktop/host.py")]
        client = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        base = "http://127.0.0.1:%d" % port
        def req(path, data=None, **headers):
            raw = json.dumps(data).encode() if data is not None else None
            request = urllib.request.Request(base + path, data=raw, headers={"Content-Type": "application/json", **headers})
            with client.open(request, timeout=15) as response:
                return response.read(), response.headers
        def js(*args, **kw):
            return json.loads(req(*args, **kw)[0])
        def deny(path, data=None, **headers):
            try:
                req(path, data, **headers)
            except HTTPError as exc:
                assert exc.code == 403, exc
            else:
                raise AssertionError(path)
        process = subprocess.Popen(cmd + ["serve"], env=env)
        try:
            for _ in range(100):
                if process.poll() is not None:
                    raise AssertionError("Server failed to launch")
                if (profile / "running.json").is_file():
                    break
                time.sleep(.1)
            key = json.loads((profile / "running.json").read_text())["key"]
            assert js("/api/ping")["ok"]
            caps = js("/api/status")["capabilities"]
            assert caps["git"] and caps["windowsSession"] == (os.name == "nt")
            assert b"<title>Layaider" in req("/")[0]
            assert js("/api/repo/init", {"path": str(repos/"Example")})["ok"]
            assert (repos/"Example/.git").is_dir()
            deny("/desktop/manage", {})
            owner={"X-Layaider-Owner":key,"X-Layaider-Action":"code"}
            code=js("/desktop/manage",{},**owner)["code"]
            deny("/desktop/pair", {"value":code}, Origin="https://other.invalid")
            token=js("/desktop/pair",{"value":code},Origin=PAGES)["token"]
            deny("/desktop/pair", {"value":code}, Origin=PAGES)
            ticket=js("/desktop/ticket",{"value":token},Origin=PAGES)["ticket"]
            path="/?desktopTicket="+ticket
            page, headers=req(path, Referer=PAGES+"/")
            assert "frame-ancestors "+PAGES in headers["Content-Security-Policy"] and b"<title>Layaider" in page
            deny(path)
            assert "frame-ancestors 'self'" in req("/")[1]["Content-Security-Policy"]
            deny("/api/status", Origin=PAGES)
            info = js("/desktop/info")
            if os.name == "nt":
                assert info["taskbar"], "The Windows controller failed to open"
            headers = {"Origin":base, "X-Desktop-Boot":str(info["boot"])}
            deny("/desktop/restart", {}, Origin=base)
            deny("/desktop/stop", {}, **{**headers, "Origin":PAGES})
            assert js("/desktop/restart", {}, **headers)["ok"]
            for _ in range(120):
                time.sleep(.15)
                try:
                    fresh = js("/desktop/info")
                    if fresh["boot"] != info["boot"]:
                        break
                except OSError:
                    pass
            else:
                raise AssertionError("Server restart did not complete")
            deny("/desktop/stop", {}, **headers)
            headers["X-Desktop-Boot"] = str(fresh["boot"])
            assert js("/desktop/stop", {}, **headers)["ok"]
            for _ in range(80):
                if not (profile / "running.json").exists():
                    break
                time.sleep(.15)
            assert not (profile / "running.json").exists()

            assert process.wait(timeout=10)==0
            print("Desktop setup profile, chosen port, native Git, dashboard, pairing, replay rejection, restart, stale controls and shutdown passed.")
        finally:
            if (profile / "running.json").exists():
                subprocess.run(cmd + ["stop"], env=env, timeout=15)
            if process.poll() is None:
                process.kill()
                process.wait()


if __name__ == "__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--root",type=Path,default=Path(__file__).resolve().parents[1])
    p.add_argument("--python",type=Path,default=Path(os.sys.executable))
    args=p.parse_args()
    smoke(args.root.resolve(),args.python.resolve())
