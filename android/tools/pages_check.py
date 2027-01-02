"""Compare the staged desktop application with the live Pages deployment."""
import concurrent.futures
import hashlib
import json
import os
from pathlib import Path
import sys
import time
import urllib.parse
import urllib.request

REQUIRED = ("index.html", "desktop.js", "desktop.css", "palette.js", "colours.js", "colours.css",
            "type.css", "guidance.js", "controls.js", "controls.css", "manifest.json", "sw.js", "icon-192.png", "icon-512.png")


def expected(root):
    files = {n: (root / n).read_bytes() for n in REQUIRED}
    if (not all(files.values()) or b'desktop.js' not in files["index.html"]
            or b'__RELEASE__' in files["sw.js"] or any(json.loads(files["manifest.json"]).get(k)!=v for k,v in
                (("id","/Layaider/"),("start_url","./"),("scope","./")))):
        raise ValueError("Incomplete desktop build. Use desktop/build.py site.")
    files[""] = files["index.html"]
    return files


def check(url, files, fetch=urllib.request.urlopen):
    if urllib.parse.urlsplit(url).scheme != "https":
        raise ValueError("Pages must serve the application over HTTPS.")
    def compare(name):
        body = files[name]
        address = (url.rstrip("/") + "/" + name + "?verify=" +
                   hashlib.sha256(body).hexdigest()[:16] + "-" + str(time.time_ns()))
        try:
            with fetch(urllib.request.Request(address, headers={"Cache-Control": "no-cache"}), timeout=7) as r:
                if r.geturl().startswith("https://") and r.status == 200 and r.read(len(body)+1) == body:
                    return None
        except OSError:
            pass
        return name or "homepage"
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        return list(filter(None, pool.map(compare, files)))


if __name__ == "__main__":
    files = expected(Path(sys.argv[1]))
    if len(sys.argv) > 2:
        for delay in (0, 8, 16, 30):
            time.sleep(delay)
            failed = check(sys.argv[2], files)
            if not failed:
                break
            print("Waiting for Pages to serve the new files:", ", ".join(failed), flush=True)
        else:
            sys.exit("::error::Live files still differ. Check Settings → Pages → Source → GitHub Actions, then rerun failed jobs.")
    print("Desktop app verified for", os.environ.get("GITHUB_SHA", "local build"))
