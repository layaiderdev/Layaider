"""Exercise the installed desktop entry point, Git and paired dashboard."""
import argparse
import sys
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


def check_panel(pid, open_panel):
    """Check the actual server window, including on runners without Explorer."""
    import ctypes as c
    from ctypes import wintypes as w
    user = c.WinDLL("user32", use_last_error=True)
    find = user.FindWindowExW
    find.restype = w.HWND
    find.argtypes = (w.HWND, w.HWND, w.LPCWSTR, w.LPCWSTR)
    user.GetWindowThreadProcessId.argtypes = (w.HWND, c.POINTER(w.DWORD))
    user.IsWindowVisible.argtypes = (w.HWND,)
    user.PostMessageW.argtypes = (w.HWND, w.UINT, w.WPARAM, w.LPARAM)
    hwnd = None
    owner = w.DWORD()
    while True:
        hwnd = find(None, hwnd, "LayaiderServer", None)
        assert hwnd, "Server panel is missing"
        user.GetWindowThreadProcessId(hwnd, c.byref(owner))
        if owner.value == pid:
            break

    def visible(expected):
        for _ in range(50):
            if bool(user.IsWindowVisible(hwnd)) == expected:
                return
            time.sleep(.05)
        raise AssertionError("Unexpected server panel visibility")

    visible(False)
    for message, command in ((0x112, 0xf020), (0x10, 0)):  # Minimize, then close.
        assert open_panel()["ok"]
        visible(True)
        assert user.PostMessageW(hwnd, message, command, 0)
        visible(False)


def updater_checks(root):
    import hashlib
    import io
    from unittest.mock import Mock, patch
    sys.path.insert(0,str(root/"desktop"))
    import service

    class Response(io.BytesIO):
        def geturl(self):
            return "https://release-assets.githubusercontent.com/example"
    data=b"Installer fixture"
    digest="sha256:"+hashlib.sha256(data).hexdigest()
    tag="v2099.12.31.999"
    asset={"name":"Layaider-Windows-x64-"+tag+".exe","state":"uploaded","digest":digest,"size":len(data)}
    def response(**overrides):
        return Response(json.dumps(dict({"tag_name":tag,"assets":[asset]},**overrides)).encode())
    launched=[]
    with tempfile.TemporaryDirectory() as directory:
        for first, content, expected, success in [
                (response(prerelease=True),data,digest,False),
                (response(draft=True),data,digest,False),
                (response(),data,"sha256:"+"0"*64,False),
                (response(),data[:-1],digest,False),
                (response(),b"X"+data[1:],digest,False),
                (response(),data,digest,True)]:
            with patch.object(service.urllib.request,"urlopen",side_effect=[first,Response(content)]):
                try:
                    service.install_stable(tag,Path(directory),expected,lambda *p:None,
                                           lambda path:launched.append(path.read_bytes()))
                    assert success
                except ValueError:
                    assert not success
        assert launched==[data]
        local=Path(directory)/"release.exe"
        local.write_bytes(data)
        with patch.object(service.urllib.request,"urlopen",side_effect=[response(),response()]):
            service.install_stable(tag,Path(directory),digest,lambda *p:None,
                                   lambda path:launched.append(path.read_bytes()),str(local))
            local.write_bytes(b"x"*len(data))
            try:
                service.install_stable(tag,Path(directory),digest,lambda *p:None,
                                       lambda path:launched.append(path.read_bytes()),str(local))
                raise AssertionError("A modified local installer was accepted.")
            except ValueError:
                pass
        assert launched==[data,data]
        # The tray check may advertise a version, but never downloads or launches it.
        host=service.Host.__new__(service.Host)
        host.check_file=Path(directory)/"checks.json"
        host.stopping=mock_stop=Mock()
        host.set_checks(True)
        assert service.update.read(host.check_file) is True
        mock_stop.wait.side_effect=[False,False,True]
        with patch.object(service.urllib.request,"urlopen",side_effect=[response()]) as get:
            host.background_checks()
            assert get.call_count==1 and host.available==tag
        # Reloads and the tray share one successful response, even across Host instances.
        with patch.object(service,"stable_release") as lookup:
            cached=host.check_release()
            assert cached["tag"]==tag
            host.check_release(manual=True)
            lookup.assert_not_called()
            other=service.Host.__new__(service.Host)
            other.check_file=host.check_file
            with patch.object(service.time,"time",return_value=cached["checkedAt"]/1000+61):
                other.check_release()
                lookup.assert_not_called()
                lookup.return_value={k:v for k,v in cached.items() if k!="checkedAt"}
                other.check_release(manual=True)
                lookup.assert_called_once_with(manual=True)
            with patch.object(service.time,"time",return_value=cached["checkedAt"]/1000+86500):
                other.check_release()
                assert lookup.call_count==2
        host.set_checks(False)
        assert service.update.read(host.check_file) is False
        mock_stop.wait.side_effect=[False,True]
        with patch.object(service.urllib.request,"urlopen") as get:
            host.background_checks()
            get.assert_not_called()


def smoke(root, python):
    sys.path.insert(0, str(root / "src"))
    import vault
    updater_checks(root)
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
            key = vault.unseal(json.loads((profile / "running.json").read_text())["owner"], "desktop-owner")
            assert key not in (profile / "running.json").read_text()
            credential = "synthetic-test-only"
            connection = js("/api/sync/connection-save", {"label":"Demo", "token":credential})
            assert connection["connections"][0]["hasToken"] and credential not in json.dumps(connection)
            assert credential not in (profile / "state/git_auth.json").read_text()
            assert js("/api/ping")["ok"]
            caps = js("/api/status")["capabilities"]
            assert caps["git"] and caps["windowsSession"] == (os.name == "nt")
            dashboard = req("/")[0]
            assert b"<title>Layaider" in dashboard and b"data-desk" in dashboard and b"desktop-controls.js" in dashboard
            assert b"app.js" in req("/?panel=1")[0]
            assert js("/api/repo/init", {"path": str(repos/"Example")})["ok"]
            assert (repos/"Example/.git").is_dir()
            deny("/desktop/manage", {})
            owner={"X-Layaider-Owner":key,"X-Layaider-Action":"code"}
            code=js("/desktop/manage",{},**owner)["code"]
            deny("/desktop/pair", {"value":code}, Origin="https://other.invalid")
            token=js("/desktop/pair",{"value":code},Origin=PAGES)["token"]
            assert token not in (profile / "browser.json").read_text()
            another=js("/desktop/manage",{},**owner)["code"]
            second=js("/desktop/pair",{"value":another},Origin=PAGES)["token"]
            assert token!=second
            assert js("/desktop/status",{"value":token},Origin=PAGES)["ok"]
            pairs={"Origin":base,"X-Layaider-Vault":"1"}
            rows=js("/desktop/browsers",{},**pairs)["items"]
            assert len(rows)==2 and "digest" not in rows[0]
            js("/desktop/browsers",{"id":rows[1]["id"],"remove":True},**pairs)
            deny("/desktop/status",{"value":second},Origin=PAGES)
            deny("/desktop/pair", {"value":code}, Origin=PAGES)
            ticket=js("/desktop/ticket",{"value":token},Origin=PAGES)["ticket"]
            path="/?desktopTicket="+ticket
            page, headers=req(path, Referer=PAGES+"/")
            assert "frame-ancestors "+PAGES in headers["Content-Security-Policy"] and b"<title>Layaider" in page
            deny(path)
            assert "frame-ancestors 'self'" in req("/")[1]["Content-Security-Policy"]
            deny("/api/status", Origin=PAGES)
            info = js("/desktop/info")
            headers = {"Origin":base, "X-Desktop-Boot":str(info["boot"])}
            assert not info["taskbar"], "The server must not create a second taskbar entry"
            deny("/desktop/panel", {}, Origin=base)
            deny("/desktop/panel", {}, **{**headers, "Origin":PAGES})
            if os.name == "nt":
                assert info["panel"], "The Windows controller failed to start"
                check_panel(process.pid, lambda: js("/desktop/panel", {}, **headers))
                assert js("/desktop/info")["boot"] == info["boot"]
            else:
                assert not info["panel"]
                try:
                    js("/desktop/panel", {}, **headers)
                except HTTPError as exc:
                    assert exc.code == 409, exc
                else:
                    raise AssertionError("Panel requires a native controller")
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
            deny("/desktop/panel", {}, **headers)
            assert js("/api/sync/connection-list", {})["connections"][0]["hasToken"]
            assert js("/desktop/status", {"value":token}, Origin=PAGES)["ok"]
            assert not fresh["taskbar"]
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
