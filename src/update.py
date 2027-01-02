"""Stage Layaider updates and hand installation to a worker outside the app tree."""
import ast
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import signal
import stat
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
import uuid
import zipfile

VERSION = "2027.01.02.3"
MAX_BYTES = 64 * 1024 * 1024
REQUIRED = {"main.py", "README.md", "config.example.json", "src/config.py", "src/core.py",
            "src/git.py", "public/index.html", "public/app.js", "public/ui-kit.js"}
ROOT_FILES = REQUIRED | {"scripts/accounts.mjs", "scripts/accounts.sql", "scripts/check-accounts.mjs", "LICENSE", ".gitattributes", ".gitignore", "tests/run.sh",
                         "tests/test_security.py", "scripts/validate.sh", "scripts/public_check.sh",
                         "scripts/release_prep.sh", "scripts/release.manifest",
                         ".github/workflows/mobile.yml", "android/AndroidManifest.xml",
                         "android/README.md"}
DESKTOP_FILES = {"desktop/" + n for n in (
    "host.py", "service.py", "tray.py", "layaider.ico", "setup.html", "installer.nsi", "build.py", "check.py", "sign.ps1")}
SITE_FILES = {"site/" + n for n in (
    "index.html", "desktop.js", "desktop.css", "manifest.json", "sw.js", "icon-192.png", "icon-512.png")}
ROOT_FILES.update(DESKTOP_FILES | SITE_FILES | {".github/workflows/windows.yml", ".github/workflows/pages.yml"})
SOURCE_DIRS = {"site", "desktop","src", "public", "docs", "tests", "scripts", ".github", "android"}
EXCLUDED_DIRS = {"__pycache__", "node_modules", "internal", "results"}
ANDROID_SOURCES = {"res": {".xml"}, "src": {".java"}, "tests": {".java"}, "tools": {".py", ".sh"}}
ANDROID_OUTPUTS = {"build", "bin", "out", "generated", "dist"}
LOCK = threading.RLock()
IN_PROGRESS = {"queued", "installing", "recovering"}


def managed(name):
    if name in ROOT_FILES:
        return True
    parts = name.split("/")
    if ("\\" in name or ":" in name or "\0" in name or
            any(not p or p.startswith(".") or p in EXCLUDED_DIRS or
                p in {"config.json", "DEV", "keys.list", "credentials"} for p in parts)):
        return False
    suffix = PurePosixPath(name).suffix.lower()
    if parts[0] == "android":
        # These optional sources keep the Git checkout complete. Service
        # updates never install an APK or copy build output or signing keys.
        return (len(parts) >= 3 and suffix in ANDROID_SOURCES.get(parts[1], ())
                and (parts[1] != "tools" or len(parts) == 3)
                and not ANDROID_OUTPUTS.intersection(parts[2:-1]))
    return ((parts[0] == "src" and len(parts) == 2 and suffix == ".py")
            or (parts[0] == "docs" and suffix == ".md")
            or (parts[0] == "public" and suffix in
                (".js", ".css", ".html", ".json", ".png", ".jpg", ".jpeg", ".webp", ".svg", ".ico", ".woff2")))


def _source_dir(parent, child):
    if not parent:
        return child in SOURCE_DIRS
    if child.startswith(".") or child in EXCLUDED_DIRS:
        return False
    if parent[0] == ".github":
        return len(parent) == 1 and child == "workflows"
    if parent[0] == "android":
        if len(parent) == 1:
            return child in ANDROID_SOURCES
        return parent[1] != "tools" and child not in ANDROID_OUTPUTS
    return True


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest() if path.is_file() else None


def read(path, default=None):
    try:
        return json.loads(path.read_text())
    except (OSError, ValueError):
        return default


def save(path, value):
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as handle:
        json.dump(value, handle)
        handle.flush()
        os.fsync(handle.fileno())
    os.replace(handle.name, path)


def files_in(source, dest):
    """Snapshot only shipped source paths. Accept a single wrapper folder in archives."""
    files = {}
    total = 0

    def put(name, stream, size):
        nonlocal total
        total += size
        if size < 0 or total > MAX_BYTES or len(files) >= 4000:
            raise ValueError("The update exceeds the supported source size.")
        target = dest / name
        target.parent.mkdir(parents=True, exist_ok=True)
        data = stream.read(size + 1)
        if len(data) != size:
            raise ValueError("A source file changed while it was being read.")
        target.write_bytes(data)
        files[name] = hashlib.sha256(data).hexdigest()

    if source.is_dir():
        if not (source / "main.py").is_file():
            wrappers = [p for p in source.iterdir()
                        if p.is_dir() and not p.is_symlink() and (p / "main.py").is_file()]
            if len(wrappers) != 1:
                raise ValueError("Choose the Layaider folder containing main.py.")
            source = wrappers[0]
        for current, dirs, names in os.walk(source):
            relative = Path(current).relative_to(source)
            dirs[:] = [d for d in dirs if _source_dir(relative.parts, d)]
            for directory in dirs:
                if (Path(current) / directory).is_symlink():
                    raise ValueError("The update contains a linked source folder.")
            for file in names:
                path = Path(current) / file
                name = path.relative_to(source).as_posix()
                if managed(name):
                    if path.is_symlink() or not path.is_file():
                        raise ValueError("Update files must be regular files.")
                    with path.open("rb") as stream:
                        put(name, stream, path.stat().st_size)
    else:
        if not source.is_file() or not zipfile.is_zipfile(source):
            raise ValueError("Choose a Layaider folder or ZIP readable by this service.")
        with zipfile.ZipFile(source) as archive:
            members = {}
            for item in archive.infolist():
                raw = item.filename.rstrip("/")
                parts = raw.split("/")
                if (not raw or any(p in ("", ".", "..") for p in parts)
                        or "\\" in raw or ":" in raw or "\0" in item.orig_filename
                        or stat.S_ISLNK(item.external_attr >> 16)):
                    raise ValueError("The ZIP contains an unsafe path or link.")
                if not item.is_dir():
                    if raw in members:
                        raise ValueError("The ZIP contains duplicate file paths.")
                    members[raw] = item
            wrappers = {name.rsplit("/", 1)[0] + "/" for name in members
                        if name.endswith("/main.py") and name.count("/") == 1}
            prefix = "" if "main.py" in members else (wrappers.pop() if len(wrappers) == 1 else None)
            if prefix is None:
                raise ValueError("The ZIP needs a single Layaider source tree.")
            for raw, item in members.items():
                if raw.startswith(prefix) and managed(name := raw[len(prefix):]):
                    with archive.open(item) as stream:
                        put(name, stream, item.file_size)
    validate(dest, files)
    return files


def validate(dest, files):
    missing = REQUIRED - files.keys()
    if missing:
        raise ValueError("Incomplete Layaider source. Missing " + ", ".join(sorted(missing)))
    if ("Layaider" not in (dest / "README.md").read_text()
            or "core.run_server" not in (dest / "main.py").read_text()
            or "/api/ping" not in (dest / "src/core.py").read_text()
            or "Layaider" not in (dest / "public/index.html").read_text()):
        raise ValueError("The source does not match a Layaider application.")
    if not isinstance(json.loads((dest / "config.example.json").read_text()), dict):
        raise ValueError("Layaider's example config must be a JSON object.")
    if "import vault" in (dest / "src/git.py").read_text() and not {"src/vault.py", "src/maintenance.py"} <= files.keys():
        raise ValueError("Incomplete credential and setup modules. Use the full source archive.")
    if "src/maintenance.py" in files and "import github_ops" in (dest / "src/maintenance.py").read_text():
        if not {"src/github_ops.py", "src/localtools.py"} <= files.keys():
            raise ValueError("Missing GitHub or device maintenance modules. Use the full source archive.")
    if "src/update.py" in files and "import offline" in (dest/"src/update.py").read_text():
        if "src/offline.py" not in files:
            raise ValueError("Missing the service updater.")
    if "import workbench" in (dest / "src/git.py").read_text() and not {"src/workbench.py", "src/workcopy.py"} <= files.keys():
        raise ValueError("Missing workspace tools. Use the complete update.")
    if "import termux_setup" in (dest / "src/core.py").read_text() and "src/termux_setup.py" not in files:
        raise ValueError("Missing Termux setup component.")
    if "import attention" in (dest / "src/core.py").read_text() and "src/attention.py" not in files:
        raise ValueError("Missing repository overview. Use the complete update.")
    # A partial folder transfer can leave the service healthy but the UI unusable.
    index = (dest / "public/index.html").read_text(encoding="utf-8")
    assets = re.findall(r"""<(?:script|link)\b[^>]*?\b(?:src|href)\s*=\s*["']/?(?:\./)?([\w./-]+\.(?:js|css))(?:[?#][^"']*)?["']""",
                        index, flags=re.I)
    for asset in assets:
        name = "public/" + asset
        if name not in files or not (dest / name).stat().st_size:
            raise ValueError("Incomplete Layaider source. Missing or empty " + name)
    node = shutil.which("node")
    for name in files:
        if name.endswith(".py"):
            ast.parse((dest / name).read_bytes(), filename=name)
        elif node and name.endswith(".js"):
            result = subprocess.run([node, "--check", str(dest / name)], capture_output=True,
                                    text=True, timeout=15)
            if result.returncode:
                raise ValueError(f"JavaScript syntax check failed in {name}. " + result.stderr[:600])


def install_path(root, name):
    path = root / name
    if path.resolve() != path or (path.exists() and not path.is_file()):
        raise ValueError(f"Cannot update linked or non-file destination {name}.")
    return path


def git_run(root, *args):
    result = subprocess.run(["git", *args], cwd=root, capture_output=True, text=True, timeout=45,
                            env={**os.environ, "GIT_TERMINAL_PROMPT": "0"})
    if result.returncode:
        raise ValueError(result.stderr.strip() or result.stdout.strip() or "Git command failed.")
    return result.stdout.rstrip("\n")


def status(state):
    return read(state / "updates" / "status.json", {"phase": "idle"})


def job_dir(state, job):
    if not re.fullmatch(r"[0-9a-f]{32}", str(job)):
        raise ValueError("Review the update again.")
    return state / "updates" / job


def environment():
    if "com.termux" in sys.executable:
        return "Termux"
    if Path("/etc/debian_version").is_file():
        return "Debian / Linux"
    return "Windows source" if os.name=="nt" else sys.platform+" source"


def newer(tag):
    return tuple(map(int,tag[1:].split("."))) > tuple(map(int,VERSION.split(".")))


def check_release(manual=False):
    import offline
    tag,asset=offline.metadata(cached=True,manual=manual)
    return {"ok":True,"current":"v"+VERSION,"tag":tag,"newer":newer(tag),
            "size":asset["size"],"environment":environment()}


def checkout_identity(root):
    """Bind a review to a worktree and its exact local reference, including detached HEAD."""
    if not (root / ".git").exists():
        return None
    return {"ref": git_run(root, "rev-parse", "--symbolic-full-name", "HEAD"),
            "directory": str(Path(git_run(root, "rev-parse", "--absolute-git-dir")).resolve())}


def verify_checkout(root, plan, applying=True):
    current = checkout_identity(root)
    if current != plan.get("checkout") or (plan["git"] and not current):
        raise ValueError("Installation checkout or branch changed. Return to the reviewed branch and preview again.")
    if current and applying and not current["ref"].startswith("refs/heads/"):
        raise ValueError("Select a local branch before installing or recovering a service update.")


def require_clean_overlay(root):
    if (root / ".git").exists():
        dirty = git_run(root, "status", "--porcelain", "--untracked-files=all")
        if dirty:
            raise ValueError("Commit or stash local service edits before a ZIP or folder update. " +
                             " · ".join(dirty.splitlines()[:6]))


def complete_journal(folder, port):
    paths = read(folder / "config-backup.json", {})
    observed = {k: digest(Path(v)) for k, v in paths.items() if not Path(v).is_symlink()}
    save(folder / "journal.json", {"port": port, "complete": True, "configuration": observed})


def prepare(state, root, body):
    import config
    import git

    parent = state / "updates"
    parent.mkdir(mode=0o700, exist_ok=True)
    if status(state)["phase"] in IN_PROGRESS:
        raise ValueError("An update is already in progress.")
    if (root / ".git").exists() and git._operation_in_progress(str(root)):
        raise ValueError("Finish the current Git operation before updating Layaider.")
    identity = checkout_identity(root)
    previous = status(state).get("job")
    for old in parent.iterdir():
        if old.is_dir() and re.fullmatch(r"[0-9a-f]{32}", old.name) and old.name != previous:
            shutil.rmtree(old)

    job = uuid.uuid4().hex
    folder = job_dir(state, job)
    folder.mkdir(mode=0o700)
    payload = folder / "source"
    payload.mkdir()
    git_plan = None
    try:
        if body.get("source") == "stable":
            import offline
            archive,tag=offline.release(folder)
            if not newer(tag):
                raise ValueError("Installed v"+VERSION+" · latest stable "+tag+". No newer release.")
            files=files_in(archive,payload)
            if offline.version(payload)!=tag:
                raise ValueError("The release and bundled service versions differ.")
            label="GitHub stable "+tag
            if (root/".git").exists():
                git_plan=offline.checkout(root,folder,tag,files)
                git_plan["stable"]=tag
                changed=git_run(root,"diff","--no-renames","--name-only","-z",
                                git_plan["head"],git_plan["tip"]).split("\0")
        elif body.get("source") == "github":
            if Path(config.active_repo() or "/").resolve() != root:
                raise ValueError("Select the Layaider installation as the active repository in Repositories.")
            if git_run(root, "status", "--porcelain", "--untracked-files=all"):
                raise ValueError("Commit or stash local changes before updating from GitHub.")
            _, result = git.do_sync("preview", {"operation": "pull", "expectedRepo": str(root)})
            if not result.get("ok"):
                raise ValueError(result.get("output") or "GitHub preview failed.")
            git_plan = result["preview"]
            if not git_plan["behind"] or git_plan["ahead"]:
                raise ValueError("GitHub must be ahead of this checkout with a fast-forward available.")
            # Review both the old and new names of a rename against the allowlist.
            changed = git_run(root, "diff", "--no-renames", "--name-only", "-z",
                              git_plan["head"], git_plan["tip"]).split("\0")
            for name in filter(None, changed):
                if not managed(name):
                    raise ValueError(f"GitHub update touches a path outside the public source set: {name}.")
            archive = folder / "remote.zip"
            git_run(root, "archive", "--format=zip", "--output=" + str(archive), git_plan["tip"])
            files = files_in(archive, payload)
            archive.unlink()
            label = git_plan["url"] + " · " + git_plan["branch"]
        elif body.get("source") == "local":
            value = body.get("path")
            if not isinstance(value, str) or not value.strip():
                raise ValueError("Enter the absolute local path to the ZIP or folder.")
            source = Path(value.strip()).expanduser()
            if not source.is_absolute():
                raise ValueError("Use an absolute local path.")
            source = source.resolve(strict=True)
            if source == root:
                raise ValueError("Choose a source outside the running installation folder itself.")
            files = files_in(source, payload)
            require_clean_overlay(root)
            import offline
            incoming = offline.version(payload)
            if not re.fullmatch(offline.TAG, incoming):
                raise ValueError("Invalid Layaider version in local source.")
            label = str(source) + " · v" + VERSION + " → " + incoming
            if incoming == "v" + VERSION:
                label += " (same-version replacement)"
            elif not newer(incoming):
                label += " (older release)"
        else:
            raise ValueError("Choose a local ZIP/folder or GitHub.")
        if git_plan:
            changed = {name: digest(install_path(root, name)) for name in changed if name}
        else:
            installed = {name: digest(install_path(root, name)) for name in files}
            changed = {name: sha for name, sha in installed.items() if sha != files[name]}
        if not changed:
            raise ValueError("This source matches the installed files.")
        plan = {"checkout": identity, "job": job, "root": str(root), "label": label, "files": files, "before": changed, "git": git_plan,
                "device_config": str(config._device_config_file())}
        verify_checkout(root, plan, applying=False)
        save(folder / "plan.json", {**plan, "port": config.server_port()})
        return {"ok": True, "job": job, "source": label, "files": sorted(changed), "installPath":str(root),
                "commit": git_plan["tip"] if git_plan else None}
    except Exception:
        shutil.rmtree(folder)
        raise


def dispatch(action, body):
    import config
    import git
    import session

    if not isinstance(body, dict):
        raise ValueError("Expected an update request object.")
    state = config.state_dir().resolve()
    root = Path(config.install_path()).resolve()
    with LOCK:
        if action == "preview":
            return prepare(state, root, body)
        if action != "apply":
            raise ValueError("Unknown update action.")
        if status(state)["phase"] in IN_PROGRESS:
            raise ValueError("An update is already in progress.")
        if session.aider_status()["active"]:
            raise ValueError("Finish the active Aider session before installing.")
        folder = job_dir(state, body.get("job"))
        plan = read(folder / "plan.json")
        if not plan or plan["root"] != str(root) or (folder / "started").exists():
            raise ValueError("Review the update again.")
        if (root / ".git").exists() and git._operation_in_progress(str(root)):
            raise ValueError("Finish the current Git operation before updating Layaider.")
        if plan["git"] and not plan["git"].get("stable"):
            _, check = git.do_sync("preview", {"operation": "pull", "expectedRepo": str(root)})
            if check.get("preview") != plan["git"]:
                raise ValueError("Git changed since preview. Review the update again.")
        check_plan(root, folder, plan)
        worker = folder / "worker.py"
        shutil.copyfile(__file__, worker)
        folder.joinpath("started").touch()
        save(folder.parent / "status.json", {"phase": "queued", "job": plan["job"],
                                             "message": "Update confirmed. Restarting Layaider."})
        try:
            with (folder / "worker.log").open("ab") as log:
                subprocess.Popen(
                    [sys.executable, str(worker), "install", str(os.getpid()), str(config.server_port())],
                    cwd=state, stdin=subprocess.DEVNULL, stdout=log, stderr=log, start_new_session=True)
        except OSError:
            report(folder, "failed", "The update worker could not start.")
            raise
        return {"ok": True, "job": plan["job"]}


def check_plan(root, folder, plan):
    verify_checkout(root, plan)
    if not plan["git"]:
        require_clean_overlay(root)
    for name, before in plan["before"].items():
        if digest(install_path(root, name)) != before:
            raise ValueError(f"{name} changed after preview.")
    for name, sha in plan["files"].items():
        if digest(folder / "source" / name) != sha:
            raise ValueError(f"Staged file {name} changed after preview.")
    if plan["git"] and (git_run(root, "rev-parse", "HEAD") != plan["git"]["head"]
                       or git_run(root, "status", "--porcelain", "--untracked-files=all")):
        raise ValueError("The local Git checkout changed after preview.")


def report(folder, phase, message):
    save(folder.parent / "status.json", {"phase": phase, "job": folder.name, "message": message})


def copy_atomic(source, target, preserve_mode=False):
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as handle:
        temp = Path(handle.name)
    try:
        shutil.copy2(source, temp)
        if preserve_mode and target.is_file():
            temp.chmod(stat.S_IMODE(target.stat().st_mode))
        os.replace(temp, target)
    finally:
        temp.unlink(missing_ok=True)


def alive(pid):
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False


def ping(port):
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/ping", timeout=1) as response:
            return json.load(response)
    except (OSError, ValueError):
        return {}


def boot(root, folder, port, token):
    with (folder / "server.log").open("ab") as log:
        process = subprocess.Popen([sys.executable, str(root / "main.py")], cwd=root,
                                   stdin=subprocess.DEVNULL, stdout=log, stderr=log,
                                   start_new_session=True, env={**os.environ, "LAYAIDER_UPDATE_BOOT": token})
    for _ in range(45):
        if process.poll() is not None:
            break
        answer = ping(port)
        # Older Layaider builds predate the boot marker. A verified worker PID
        # still identifies the launched entry point in those builds.
        if answer.get("ok") and answer.get("pid") == process.pid and answer.get("updateBoot", token) == token:
            return True
        time.sleep(0.4)
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()
    return False


def restore(root, folder, plan, manual=False):
    verify_checkout(root, plan)
    if not (folder / "journal.json").is_file():
        raise ValueError("No installation changes were recorded.")
    if plan["git"]:
        head = git_run(root, "rev-parse", "HEAD")
        if head == plan["git"]["tip"]:
            git_run(root, "reset", "--merge", plan["git"]["head"])
        elif head != plan["git"]["head"]:
            raise ValueError("The Git checkout moved since this update.")
    for name, before in plan["before"].items():
        target = install_path(root, name)
        if before is None:
            target.unlink(missing_ok=True)
        else:
            copy_atomic(folder / "backup" / name, target)
    # Manual recovery is source-only. Settings may have been added, edited or
    # removed since the original boot. Keep the old copies for separate review.
    paths = {} if manual else read(folder / "config-backup.json", {})
    for name, destination in paths.items():
        path = Path(destination)
        saved = folder / "backup-config" / name
        if saved.is_file():
            copy_atomic(saved, path)
        else:
            path.unlink(missing_ok=True)
    (folder / "journal.json").unlink()


def install(folder, pid, port):
    plan = read(folder / "plan.json")
    root = Path(plan["root"])
    stopped = False
    try:
        time.sleep(0.6)
        check_plan(root, folder, plan)
        if ping(port).get("pid") != pid:
            raise ValueError("The original Layaider instance changed before installation.")
        for name, before in plan["before"].items():
            if before is not None:
                copy_atomic(install_path(root, name), folder / "backup" / name)
        config_paths = {"project": str(root / "config.json"),
                        "device": plan["device_config"]}
        for name, value in config_paths.items():
            path = Path(value)
            if path.is_file() and not path.is_symlink():
                copy_atomic(path, folder / "backup-config" / name)
            elif path.is_symlink():
                raise ValueError("Cannot back up linked configuration.")
        save(folder / "config-backup.json", config_paths)
        report(folder, "installing", "Applying the reviewed update.")
        os.kill(pid, signal.SIGTERM)
        for _ in range(40):
            if not alive(pid) or ping(port).get("pid") != pid:
                stopped = True
                break
            time.sleep(0.25)
        if not stopped:
            raise ValueError("The original Layaider instance did not stop.")
        check_plan(root, folder, plan)
        save(folder / "journal.json", {"port": port, "complete": False})
        verify_checkout(root, plan)
        if plan["git"]:
            git_run(root, "merge", "--ff-only", "--no-overwrite-ignore", plan["git"]["tip"])
        else:
            for name in plan["before"]:
                copy_atomic(folder / "source" / name, install_path(root, name), preserve_mode=True)
        if plan["git"]:
            verify_checkout(root, plan)
            if (git_run(root, "rev-parse", "HEAD") != plan["git"]["tip"]
                    or git_run(root, "status", "--porcelain", "--untracked-files=all")):
                raise ValueError("The Git checkout differs from the reviewed commit.")
        else:
            for name, sha in plan["files"].items():
                if digest(install_path(root, name)) != sha:
                    raise ValueError(f"The installed source differs from the preview: {name}.")
        if not boot(root, folder, port, folder.name):
            raise ValueError("The updated app did not become healthy.")
        complete_journal(folder, port)
        report(folder, "installed", "Layaider updated and restarted successfully.")
    except Exception as error:
        if stopped:
            try:
                if (folder / "journal.json").is_file():
                    restore(root, folder, plan)
                if boot(root, folder, port, "rollback-" + folder.name):
                    report(folder, "rolled-back", f"The previous Layaider build is running. {error}")
                    return
            except Exception as rollback_error:
                report(folder, "failed", f"{error} Recovery failed: {rollback_error}")
                return
        report(folder, "failed", str(error))


def recover(directory):
    previous = read(directory / "plan.json")
    journal = read(directory / "journal.json")
    if not previous or ping(previous["port"]):
        sys.exit("Recovery requires a recorded update and a stopped Layaider instance.")
    if not journal:
        report(directory, "failed", "Interrupted before installation. No source files were changed.")
        return
    root = Path(previous["root"])
    if journal.get("complete"):
        if not previous["git"] and any(digest(install_path(root, name)) != previous["files"].get(name)
                                       for name in previous["before"]):
            sys.exit("Installed files changed after this update. Back them up before restoring.")
        if previous["git"] and git_run(root, "status", "--porcelain", "--untracked-files=all"):
            sys.exit("The Git checkout has local changes. Preserve them before restoring.")
    restore(root, directory, previous, manual=True)
    report(directory, "rolled-back", "Source restored. Current settings preserved. Review backup-config separately, then restart Layaider.")


if __name__ == "__main__":
    directory = Path(__file__).resolve().parent
    with (directory / "worker.lock").open("a") as lock:
        if os.name == "posix":
            import fcntl
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                sys.exit("The update worker is already running.")
        if len(sys.argv) == 4 and sys.argv[1] == "install":
            install(directory, int(sys.argv[2]), int(sys.argv[3]))
        elif sys.argv[1:] == ["recover"]:
            recover(directory)
        else:
            sys.exit("Run this worker with recover after stopping Layaider.")
