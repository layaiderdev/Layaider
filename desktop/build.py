"""Build the static Pages site or the offline x64 Windows installer."""
import argparse
import hashlib
import json
from pathlib import Path
import os
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
import update

GIT_TAG = "v2.56.1.windows.2"
GIT_PACKAGE = "MinGit-" + GIT_TAG[1:].replace(".windows.", ".") + "-64-bit.zip"
RUNTIMES = {
    "py": ("https://www.python.org/ftp/python/3.13.17/python-3.13.17-embed-amd64.zip",
           "9e35319bffedab8b36ad44d8f377cb4f1733bcec257a0b6d04d94f01486ddb38"),
    "git": (f"https://github.com/git-for-windows/git/releases/download/{GIT_TAG}/{GIT_PACKAGE}",
            "e9a9cad9be796c049d2bf709aadb728d85615011675b8e0c67548bda66f30d28")
}


def runtime(name, directory, cache):
    url, digest = RUNTIMES[name]
    archive = cache / (name + ".zip")
    if not archive.exists():
        cache.mkdir(parents=True, exist_ok=True)
        with urllib.request.urlopen(url, timeout=120) as source, tempfile.NamedTemporaryFile(dir=cache, delete=False) as dest:
            shutil.copyfileobj(source, dest)
        Path(dest.name).replace(archive)
    if hashlib.sha256(archive.read_bytes()).hexdigest() != digest:
        raise ValueError("Runtime checksum mismatch in " + str(archive))
    with zipfile.ZipFile(archive) as z:
        z.extractall(directory)


def site(out):
    out.mkdir(parents=True, exist_ok=True)
    for name in update.SITE_FILES:
        shutil.copy2(ROOT / name, out / Path(name).name)
    for name in ("palette.js", "colours.js", "colours.css", "type.css", "guidance.js", "controls.js", "controls.css"):
        shutil.copy2(ROOT / "public" / name, out / name)
    html=out/"index.html"
    html.write_text(html.read_text(encoding="utf-8").replace("__VERSION__",update.VERSION), encoding="utf-8")
    worker = out / "sw.js"
    content = hashlib.sha256()
    for path in sorted(out.iterdir()):
        if path.is_file():
            content.update(path.read_bytes())
    worker.write_text(worker.read_text().replace("__RELEASE__", update.VERSION + "-" + content.hexdigest()[:12]))


def windows(out, cache, nsis):
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as temp:
        stage = Path(temp)
        app = stage / "payload"
        for name in ("main.py", "LICENSE", "README.md", "config.example.json", "desktop/host.py",
                     "desktop/service.py", "desktop/tray.py", "desktop/layaider.ico", "desktop/setup.html"):
            dest = app / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(ROOT / name, dest)
        for dirname in ("public", "src", "docs"):
            for path in (ROOT / dirname).rglob("*"):
                rel = path.relative_to(ROOT)
                if path.is_file() and update.managed(rel.as_posix()):
                    dest = app / rel
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(path, dest)
        for name in RUNTIMES:
            runtime(name, app / name, cache)
        # Verify every file before redirecting the installed shortcuts.
        hashes = {p.relative_to(app).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
                  for p in sorted(app.rglob("*")) if p.is_file()}
        (app / "layaider-build.json").write_text(json.dumps(hashes), encoding="utf-8")
        # Generate explicit deletions. Never recurse through a junction, and
        # leave directories containing user-created files in place.
        lines = []

        def removal(directory):
            for p in sorted(directory.iterdir()):
                rel = str(p.relative_to(app)).replace("/", "\\").replace("$", "$$")
                path = '"$OldRoot\\' + rel + '"'
                if p.is_dir():
                    lines.append('!insertmacro SafeDirectory ' + path)
                    removal(p)
                    lines.extend(["RMDir " + path, "${EndIf}"])
                elif p.name != "layaider-build.json":
                    lines.append('Delete ' + path)

        removal(app)
        (stage / "remove.nsh").write_text("\n".join(lines), encoding="utf-8-sig")
        shutil.copy2(ROOT / "desktop/installer.nsi", stage)
        filename = "Layaider-Windows-x64-v" + update.VERSION + ".exe"
        switch = "/" if os.name == "nt" else "-"
        subprocess.run([nsis, switch+"V2", switch+"DVERSION="+update.VERSION,
                        switch+"DOUTPUT="+str(out / filename), "installer.nsi"], cwd=stage, check=True)
        print(out / filename)


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("target", choices=["site", "windows"])
    cli.add_argument("output", type=Path)
    cli.add_argument("--cache", type=Path)
    cli.add_argument("--makensis", default="makensis")
    args = cli.parse_args()
    out = args.output.resolve()
    if args.target == "site":
        site(out)
    else:
        windows(out, (args.cache or out / "runtime-cache").resolve(), args.makensis)
