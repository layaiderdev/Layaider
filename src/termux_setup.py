"""Termux host setup. Also run from the signed APK's one-time setup command."""
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import shlex
import subprocess
import sys
import tempfile
import time

PROPS = ".termux/termux.properties"
STATE = ".local/state/layaider-integration"
LIMIT = 256 * 1024


def property_bytes(original, enabled):
    # Preserve unrelated lines byte for byte. Refuse properties with ambiguous
    # escapes/continuations rather than making a partially effective change.
    output = []
    found = False
    newline = b"\r\n" if b"\r\n" in original else b"\n"
    value = b"allow-external-apps=" + (b"true" if enabled else b"false")
    for line in original.splitlines(keepends=True):
        item = line.strip()
        if not item.startswith((b"#", b"!")):
            if item.endswith(b"\\") or b"\x00" in item or b"\\" in re.split(br"[ \t:=]", item, 1)[0]:
                raise ValueError("Complex properties file. Review allow-external-apps manually.")
            if re.match(br"^allow-external-apps(?:[ \t\f:=]|$)", item):
                if not found:
                    output.append(value + (newline if line.endswith((b"\r", b"\n")) else b""))
                found = True
                continue
        output.append(line)
    if not found:
        if original and not original.endswith((b"\r", b"\n")):
            output.append(newline)
        output.append(value + newline)
    result = b"".join(output)
    if len(result) > LIMIT:
        raise ValueError("Termux settings too large. Review manually.")
    return result


def private_path(home, name):
    p = home
    for part in Path(name).parts:
        if part in ("..", "/", "."):
            raise ValueError("Invalid private path.")
        p = p / part
        if p.is_symlink():
            raise ValueError("Linked paths are unsupported. Review the private folders.")
    return p


def read(path):
    if not path.exists():
        return None
    if not path.is_file() or path.stat().st_size > LIMIT:
        raise ValueError("Review file type and size before changing " + path.name)
    return path.read_bytes()


def write(path, data, mode=0o600):
    if data is None:
        path.unlink(missing_ok=True)
        return
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    fd, raw = tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as f:
            os.fchmod(fd, mode)
            f.write(data)
            f.flush()
            os.fsync(fd)
        os.replace(raw, path)
    finally:
        Path(raw).unlink(missing_ok=True)


def check_profile(platform, folder, port):
    if (platform not in ("termux", "debian") or not 1 <= int(port) <= 65535
            or not isinstance(folder, str) or len(folder) > 160
            or any(not re.fullmatch(r"[a-zA-Z0-9][\w.-]*", part, re.ASCII) for part in folder.split("/"))):
        raise ValueError("Check the server folder, environment and port.")


def check_install(root, port):
    for name in ("main.py", "src/vault.py", "src/update.py", "src/offline.py", "config.json"):
        if not private_path(root, name).is_file():
            raise ValueError("Missing " + name + ". Use the verified service package.")
    settings = json.loads((root / "config.json").read_text(encoding="utf-8"))["server"]
    if settings.get("host") != "127.0.0.1" or int(settings.get("port", 0)) != int(port):
        raise ValueError("Existing configuration preserved. Match the saved loopback address and port first.")


def launchers(home, platform, folder, port):
    check_profile(platform, folder, port)
    if platform == "termux":
        check_install(private_path(home, folder), port)
    for purpose in ("start", "maintain"):
        prefix = ("#!/data/data/com.termux/files/usr/bin/bash\n"
                  "# Layaider " + platform + " " + folder + " " + str(port) + "\nset -eu\numask 077\n")
        if purpose == "start":
            prefix += 'exec >> "$HOME/.local/state/layaider.log" 2>&1\ndate\n'
            command = 'cd "$HOME/' + folder + '" && exec python3 main.py'
        else:
            command = ('exec python3 "$HOME/.local/share/layaider-maintain/offline.py" '
                       '"$HOME/' + folder + '" ' + str(port))
        if platform == "debian":
            command = 'exec proot-distro login debian -- bash -lc ' + shlex.quote(command)
        yield ".local/bin/layaider-" + purpose, (prefix + command + "\n").encode(), 0o700
    if platform == "termux":
        for name in ("offline.py", "update.py"):
            body = read(private_path(home, folder + "/src/" + name))
            compile(body, name, "exec")
            yield ".local/share/layaider-maintain/" + name, body, 0o600


def configure(home, action, platform="termux", folder="", port=7070):
    import fcntl
    previous = os.umask(0o077)
    try:
        state = private_path(home, STATE)
        state.mkdir(parents=True, exist_ok=True, mode=0o700)
        with private_path(home, STATE + "/lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return _configure(home, state, action, platform, folder, port)
    finally:
        os.umask(previous)


def _configure(home, state, action, platform, folder, port):
    prop = private_path(home, PROPS)
    prior = read(prop)
    backup = private_path(home, STATE + "/properties.json")
    receipt = read(backup)
    files = []
    if action == "restore":
        if not receipt:
            raise ValueError("No setup command backup. Check the Android file picker backup.")
        saved = json.loads(receipt)
        if prior is None or hashlib.sha256(prior).hexdigest() != saved["after"]:
            raise ValueError("Properties changed since setup. Restore stopped to preserve newer edits.")
        new = None if saved["before"] is None else base64.b64decode(saved["before"], validate=True)
        files.append((STATE + "/properties.json", None, 0o600))
    elif action in ("enable", "disable", "setup"):
        if action == "setup":
            files.extend(launchers(home, platform, folder, port))
            private_path(home, ".local/state/layaider.log")
        new = property_bytes(prior or b"", action != "disable")
        if new != prior:
            old = None if prior is None else base64.b64encode(prior).decode()
            record = json.dumps(dict(before=old, after=hashlib.sha256(new).hexdigest())).encode()
            if len(record) > LIMIT:
                raise ValueError("Settings too large to protect.")
            files.append((STATE + "/properties.json", record, 0o600))
    else:
        raise ValueError("Unknown Termux setup action.")
    files.append((PROPS, new, 0o600))
    plan = []
    for name, body, mode in files:
        target = private_path(home, name)
        old = read(target)
        old_mode = target.stat().st_mode & 0o777 if old is not None else 0o600
        if old != body or (body is not None and mode != old_mode):
            plan.append((target, old, old_mode, body, mode))
    changed = []
    if plan:
        snapshot = Path(tempfile.mkdtemp(prefix="before-", dir=state))
        for path, old, mode, _, _ in plan:
            if old is not None:
                write(snapshot / path.relative_to(home), old, mode)
        try:
            for path, old, mode, body, new_mode in plan:
                if path.is_symlink() or read(path) != old:
                    raise ValueError("A setup file changed. Review and retry.")
                write(path, body, new_mode)
                changed.append((path, old, mode))
                if read(path) != body:
                    raise ValueError("Could not verify " + path.name)
        except Exception:
            for path, old, mode in reversed(changed):
                write(path, old, mode)
            raise
    try:
        subprocess.run(["termux-reload-settings"], check=True, timeout=10,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return "Saved. Test command access in Layaider."
    except (OSError, subprocess.SubprocessError):
        return "Saved. Reopen Termux or run termux-reload-settings, then test command access."


_pending = None
_last = None


def approve(body, home, folder, port, display, now):
    """Called under the service mutation lock. The client cannot set a path or command."""
    global _pending, _last
    check_profile("termux", folder, port)
    action = body.get("operation")
    if action not in ("setup", "restore", "disable") or set(body) - {"operation", "code"}:
        raise ValueError("Choose a Termux integration action.")
    if "code" not in body:
        if _last is not None and now - _last < 20:
            raise ValueError("Use the current code or wait 20 seconds to request another.")
        _last = now
        _pending = None
        code = "%08d" % secrets.randbelow(100000000)
        label = {"setup":"enable external apps and repair both launchers",
                 "restore":"restore the last Termux settings backup",
                 "disable":"disable external apps for every Termux client"}[action]
        display("Layaider wants to " + label + " for ~/" + folder + " on port " + str(port)
                + ".\nOnly enter this code in the Layaider APK if you requested this change: "
                + code + " (2 minutes, single use).")
        _pending = (action, folder, port, now + 120, code)
        return {"ok": True, "waiting": True}
    pending, _pending = _pending, None
    supplied = body["code"]
    if (not pending or pending[:3] != (action, folder, port) or now >= pending[3]
            or not isinstance(supplied, str) or not re.fullmatch("[0-9]{8}", supplied)
            or not secrets.compare_digest(supplied, pending[4])):
        raise ValueError("Invalid or expired approval. Request another code in Server setup.")
    return {"ok": True, "message": configure(home, action, "termux", folder, port)}


def local_request(body):
    import config
    home = Path.home().resolve()
    root = Path(__file__).resolve().parents[1]
    if (not config.native_termux() or config.server_host() != "127.0.0.1"
            or root != Path(config.install_path()).resolve() or home not in root.parents):
        raise ValueError("Use the setup command in the regular Termux shell.")
    def display(text):
        try:
            with open("/dev/tty", "w", encoding="utf-8") as tty:
                if not tty.isatty() or os.tcgetpgrp(tty.fileno()) != os.getpgrp():
                    raise ValueError("Server is in the background. Use Copy and open Termux.")
                print("\n" + text, file=tty, flush=True)
        except OSError as e:
            raise ValueError("No interactive terminal. Use Copy and open Termux.") from e
    return approve(body, home, root.relative_to(home).as_posix(), config.server_port(), display, time.monotonic())


if __name__ == "__main__":
    if not sys.base_prefix.endswith("/com.termux/files/usr"):
        raise SystemExit("Run this in the regular Termux shell, outside Debian.")
    print(configure(Path.home().resolve(), *sys.argv[1:]))
