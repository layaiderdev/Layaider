#!/usr/bin/env python3
"""Read the single release version and stage only the tracked public source."""
import argparse
import datetime
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "src"))
import update

VERSION = update.VERSION
APP_ID = "dev.layaider.app"
APP_SOURCES = {
    "android/src/dev/layaider/app/" + name + ".java"
    for name in ("DashboardActivity", "InstallResult", "MainActivity", "ReleaseClient", "UpdatePolicy",
                 "WorkspaceActivity", "WorkspaceFiles", "RepoFolder", "Hub")
}
REQUIRED_FILES = update.REQUIRED | APP_SOURCES | {
    ".gitignore", ".github/workflows/mobile.yml", "src/update.py", "public/palette.js", "docs/SETUP.md", "docs/ANDROID_WORKSPACE.md",
    "android/AndroidManifest.xml", "android/README.md", "android/tests/UpdatePolicyTest.java", "android/tests/WorkspaceFilesTest.java",
    "android/res/drawable/ic_layaider.xml", "android/res/values/styles.xml",
    "android/res/xml/network_security_config.xml", "android/tools/assemble.sh", "android/tools/sign.sh",
    "android/tools/release.py", "android/tools/signing_key.py", "android/tools/test_release.py",
}
RELEASE = re.compile(r"20[0-9]{2}\.[0-9]{2}\.[0-9]{2}\.[1-9][0-9]{0,2}")


def number(version):
    if not RELEASE.fullmatch(version):
        raise ValueError("Use YYYY.MM.DD.N with N from 1 to 999 in src/update.py")
    y, m, d, n = map(int, version.split("."))
    datetime.date(y, m, d)
    return ((y - 2000) * 10000 + m * 100 + d) * 1000 + n


def check_previous(releases):
    current = number(VERSION)
    for item in releases:
        tag = item["tag_name"]
        if tag == "v" + VERSION:
            raise ValueError("This version already has a release or an unfinished draft. Review it first.")
        if item["draft"] or item["prerelease"] or not re.fullmatch(r"v[0-9]{4}\.[0-9]{2}\.[0-9]{2}\.[0-9]+",tag):
            continue
        if number(tag[1:]) >= current:
            raise ValueError("Increment VERSION in src/update.py before the next release.")


def tracked():
    data = subprocess.check_output(["git","ls-files","-z"], cwd=ROOT)
    names = [n.decode("utf-8") for n in data.split(b"\0") if n]
    return sorted(n for n in names if update.managed(n))


def checked_sources():
    # GitHub builds the commit. Files present only on the laptop cannot satisfy this check.
    files = tracked()
    missing = REQUIRED_FILES.difference(files)
    missing.update(name for name in REQUIRED_FILES if not (ROOT / name).is_file())
    if missing:
        message = "Missing release files in the Git index or checkout:\n  " + "\n  ".join(sorted(missing))
        if missing & APP_SOURCES:
            message += ("\nUse /DEV in the root .gitignore. Restore android/src/dev/layaider/app/ "
                        "from the source ZIP, then stage the Java files and commit them.")
        raise ValueError(message)
    return files


def bundle(dest):
    files = checked_sources()
    dest.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(dest,"w") as z:
        for name in files:
            p = ROOT / name
            if not p.is_file() or p.resolve() != p:
                raise ValueError("Not a regular source file: " + name)
            item = zipfile.ZipInfo("Layaider/" + name,(2000,1,1,0,0,0))
            item.create_system = 3
            item.external_attr = (0o100755 if name.endswith(".sh") else 0o100644) << 16
            z.writestr(item,p.read_bytes(),compress_type=zipfile.ZIP_DEFLATED,compresslevel=7)
    with tempfile.TemporaryDirectory() as directory:
        if set(update.files_in(dest,Path(directory))) != set(files):
            raise ValueError("The service archive failed the Layaider update check.")
    print("Validated",len(files),"public source files in",dest.name)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--code", action="store_true")
    parser.add_argument("--check-sources", action="store_true")
    parser.add_argument("--check-previous", action="store_true")
    parser.add_argument("--zip", type=Path)
    parser.add_argument("--stage", type=Path)
    args = parser.parse_args()
    code = number(VERSION)
    if args.check_sources:
        try:
            checked_sources()
        except ValueError as exc:
            parser.exit(1, str(exc) + "\n")
        print(f"Release sources verified, including {len(APP_SOURCES)} Android app Java files.")
    elif args.check_previous:
        check_previous([json.loads(line) for line in sys.stdin if line.strip()])
    elif args.zip:
        bundle(args.zip)
    elif args.stage:
        repo = os.environ["GITHUB_REPOSITORY"]
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}",repo):
            raise ValueError("Invalid release repository")
        args.stage.mkdir(parents=True,exist_ok=True)
        bundle(args.stage / "service.zip")
        (args.stage/"repository.txt").write_text(repo+"\n",encoding="ascii")
    else:
        print(code if args.code else VERSION)


if __name__ == "__main__":
    main()
