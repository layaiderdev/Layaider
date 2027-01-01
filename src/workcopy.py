"""Bounded server working-file transfers. Never copy or mutate Git metadata."""
import base64
import binascii
import contextlib
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import stat
import subprocess
import unicodedata


MAX_FILE = 8 * 1024 * 1024
MAX_BYTES = 24 * 1024 * 1024
MAX_BODY = 35 * 1024 * 1024
MAX_COUNT = 2000
MAX_TEXT = 256 * 1024

# Use no-follow directory handles for the entire walk on Android/Linux. On
# desktop systems without dir_fd support, verify resolved paths instead.
_DIR_FD = os.open in os.supports_dir_fd and hasattr(os, "O_NOFOLLOW")
_PRIVATE = frozenset({
    ".git", ".ssh", ".gnupg", ".aws", ".layaider", "layaider-credentials", "master.v1", "git_auth.json", "aider.env", ".env", "keys.list",
    ".netrc", "_netrc", ".npmrc", ".pypirc", ".git-credentials", "credentials",
    "credentials.json", "secrets.json", "keystore.properties", "signing.properties",
    "local.properties", ".gradle", ".venv", "node_modules", "__pycache__",
    ".pytest_cache", ".mypy_cache", "build", "dist", ".idea", ".cache", ".ds_store",
})
_BAD = re.compile(r'[\x00-\x1f\x7f\\:*?"<>|]')
_KEY = re.compile(r"\.(pem|key|p12|pfx|jks|keystore)(\.|$)")


class Stale(ValueError):
    def __init__(self):
        super().__init__("The working copy changed. Refresh the repository and review the files again.")


class Unsafe(ValueError):
    pass


def _allowed(name):
    if not isinstance(name, str) or not name or len(name) > 1024 or _BAD.search(name):
        return False
    path = name.casefold()
    parts = path.split("/")
    if len(parts) > 32 or path in {"dev", "config.json"}:
        return False
    for s in parts:
        if (not s or s.strip() != s or s.endswith(".") or len(s.encode()) > 255
                or s in _PRIVATE or s.startswith((".env.", ".aider", "layaider_keystore_",
                                                 "id_rsa", "id_dsa", "id_ecdsa", "id_ed25519"))
                or s.endswith((".env", ".apk", ".class", ".pyc", ".aab", ".dex", ".idsig"))
                or _KEY.search(s)):
            return False
    return True


def _validate(files):
    if len(files) > MAX_COUNT or sum(map(len, files.values())) > MAX_BYTES:
        raise ValueError("Transfer limit is 2,000 files and 24 MiB per working copy.")
    seen = {}
    for name in files:
        for part in (*Path(name).parents, Path(name)):
            if part == Path("."):
                continue
            key = unicodedata.normalize("NFC", part.as_posix()).casefold()
            item = (part.as_posix(), part.as_posix() == name)
            if seen.setdefault(key, item) != item:
                raise ValueError("Conflicting file or directory names in the transfer.")


def _git(root, *args, data=b"", allow_one=False):
    p = subprocess.run(["git", *args], cwd=root, input=data, capture_output=True, timeout=20)
    if p.returncode and not (allow_one and p.returncode == 1):
        raise ValueError("Could not verify the working copy with Git.")
    return p.stdout


@contextlib.contextmanager
def _parent(root, name, create=False, created=None):
    """Return the filename and the parent directory handle, never through a link."""
    if not _allowed(name):
        raise Unsafe("Private, generated or unsupported file path.")
    parts = name.split("/")
    flags = os.O_RDONLY | getattr(os, "O_DIRECTORY", 0) | getattr(os, "O_NOFOLLOW", 0)
    fd = os.open(root, flags) if _DIR_FD else None
    here = root
    try:
        for part in parts[:-1]:
            here /= part
            item = part if _DIR_FD else here
            if create:
                try:
                    os.mkdir(item, dir_fd=fd)
                    created.append(here)
                except FileExistsError:
                    pass
            if _DIR_FD:
                try:
                    next_fd = os.open(item, flags, dir_fd=fd)
                except NotADirectoryError as exc:
                    raise Unsafe("A parent is a link or a file.") from exc
                os.close(fd)
                fd = next_fd
                try:
                    os.stat(".git", dir_fd=fd, follow_symlinks=False)
                except FileNotFoundError:
                    pass
                else:
                    raise Unsafe("Nested repositories are separate working copies.")
            elif here.resolve() != here or os.path.lexists(here / ".git"):
                raise Unsafe("Cannot traverse a link or nested repository.")
        yield (parts[-1] if _DIR_FD else here / parts[-1]), fd
    finally:
        if fd is not None:
            os.close(fd)


def _read(file, fd):
    try:
        info = os.stat(file, dir_fd=fd, follow_symlinks=False)
    except FileNotFoundError:
        return None
    if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
        raise Unsafe("Only ordinary files can be transferred.")
    if info.st_size > MAX_FILE:
        raise ValueError("A file exceeds the 8 MiB transfer limit.")
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_BINARY", 0)
    with os.fdopen(os.open(file, flags, dir_fd=fd), "rb") as src:
        if not os.path.samestat(info, os.fstat(src.fileno())):
            raise Stale()
        data = src.read(MAX_FILE + 1)
    if len(data) != info.st_size:
        raise Stale()
    return data


def _snapshot(root):
    names = _git(root, "ls-files", "-z", "--cached", "--others", "--exclude-standard")
    files = {}
    size = 0
    for raw in names.split(b"\0"):
        if not raw:
            continue
        name = raw.decode()
        if not _allowed(name) or name in files:
            continue
        try:
            with _parent(root, name) as (file, fd):
                data = _read(file, fd)
        except (FileNotFoundError, Unsafe):
            continue
        if data is None:  # tracked file was deleted from the working tree
            continue
        files[name] = data
        size += len(data)
        if size > MAX_BYTES or len(files) > MAX_COUNT:
            raise ValueError("Working copy exceeds 2,000 files or 24 MiB.")
    _validate(files)
    return files


def _revision(root, files):
    # Branch switches must invalidate an earlier review even for identical files.
    digest = hashlib.sha256()
    digest.update(os.fsencode(root) + b"\0")
    digest.update(_git(root, "symbolic-ref", "-q", "HEAD", allow_one=True) + b"\0")
    digest.update(_git(root, "rev-parse", "--quiet", "--verify", "HEAD", allow_one=True) + b"\0")
    for name in sorted(files):
        if os.name == "posix":
            digest.update(((root / name).lstat().st_mode & 0o777).to_bytes(2, "big"))
        digest.update(name.encode() + b"\0" + hashlib.sha256(files[name]).digest())
    return digest.hexdigest()


def _check_ignored(root, names):
    data = b"".join(n.encode() + b"\0" for n in names)
    if data and _git(root, "check-ignore", "--stdin", "-z", data=data, allow_one=True):
        raise Unsafe("Remove Git-ignored files from the transfer.")


def _replace(root, name, old, data, created, mode=None):
    """Stage in the same directory and check the original again before replacement."""
    with _parent(root, name, create=data is not None, created=created) as (dest, fd):
        if _read(dest, fd) != old:
            raise Stale()
        if data is None:  # callers verify and back up the original first
            os.unlink(dest, dir_fd=fd)
            return
        temp = ".layaider-" + secrets.token_hex(12)
        if fd is None:
            temp = dest.parent / temp
        flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_BINARY", 0)
        handle = os.open(temp, flags, 0o600, dir_fd=fd)
        try:
            with os.fdopen(handle, "wb") as out:
                out.write(data)
                if mode is not None and hasattr(os, "fchmod"):
                    os.fchmod(out.fileno(), mode & 0o777)
                elif old is not None and hasattr(os, "fchmod"):
                    os.fchmod(out.fileno(), os.stat(dest, dir_fd=fd, follow_symlinks=False).st_mode & 0o777)
            if _read(dest, fd) != old:
                raise Stale()
            os.replace(temp, dest, src_dir_fd=fd, dst_dir_fd=fd)
        finally:
            with contextlib.suppress(FileNotFoundError):
                os.unlink(temp, dir_fd=fd)


def _apply(root, files, changes, modes=None):
    modes = modes or {}
    original = {k:(root/k).lstat().st_mode & 0o777 for k in changes if files.get(k) is not None} if os.name=="posix" else {}
    _check_ignored(root, changes)
    created, written = [], []
    try:
        for path, data in sorted(changes.items()):
            if data != files.get(path) or (path in modes and original.get(path)!=modes[path]):
                _replace(root, path, files.get(path), data, created, modes.get(path))
                written.append(path)
    except (OSError, ValueError) as exc:
        partial = False
        for path in reversed(written):
            try:
                _replace(root, path, changes[path], files.get(path), [], original.get(path))
            except (OSError, ValueError):
                partial = True
        for folder in reversed(created):
            with contextlib.suppress(OSError):
                if folder.resolve() == folder:
                    folder.rmdir()
        if partial:
            raise ValueError("Transfer interrupted. Inspect the destination before retrying.") from exc
        raise
    return len(written)


def _decode(raw):
    if not isinstance(raw, dict) or not raw or len(raw) > MAX_COUNT:
        raise ValueError("Select from 1 to 2,000 files to copy.")
    changes = {}
    size = 0
    for name, encoded in raw.items():
        if not _allowed(name) or not isinstance(encoded, str):
            raise Unsafe("Private, generated or unsupported transfer entry.")
        if len(encoded) > ((MAX_FILE + 2) // 3) * 4:
            raise ValueError("A file exceeds the 8 MiB transfer limit.")
        try:
            data = base64.b64decode(encoded, validate=True)
        except (ValueError, binascii.Error) as exc:
            raise ValueError("Invalid file encoding.") from exc
        size += len(data)
        if len(data) > MAX_FILE or size > MAX_BYTES:
            raise ValueError("Transfer exceeds 8 MiB per file or 24 MiB total.")
        changes[name] = data
    return changes


def transfer(repo, body=None):
    """The HTTP handler has already locked and validated the selection and boot."""
    try:
        root = Path(repo).resolve(strict=True)
        files = _snapshot(root)
        revision = _revision(root, files)
        if body is None:
            encoded = {k: base64.b64encode(v).decode("ascii") for k, v in files.items()}
            response = {"ok": True, "repo": repo, "revision": revision, "files": encoded}
            if len(json.dumps(response)) > MAX_BODY:
                raise ValueError("Encoded file list exceeds 35 MiB.")
            return 200, response
        if body.get("revision") != revision:
            raise Stale()
        changes = _decode(body.get("files"))
        updated = {**files, **changes}
        _validate(updated)
        written = _apply(root, files, changes)
        return 200, {"ok": True, "repo": repo, "revision": _revision(root, updated), "written": written}
    except (ValueError, OSError, subprocess.SubprocessError, RuntimeError) as error:
        return _error(error)


def save_text(repo, name, content, revision):
    try:
        if not isinstance(content, str) or "\0" in content or len(content.encode()) > MAX_TEXT:
            raise ValueError("The editor accepts UTF-8 text up to 256 KiB.")
        root = Path(repo).resolve(strict=True)
        try:
            with _parent(root, name) as (file, fd):
                old = _read(file, fd)
        except FileNotFoundError:
            old = None
        if revision != (hashlib.sha256(old).hexdigest() if old is not None else ""):
            raise Stale()
        data = content.encode()
        _apply(root, {name: old}, {name: data})
        return 200, {"ok": True, "path": name, "revision": hashlib.sha256(data).hexdigest()}
    except (ValueError, OSError, subprocess.SubprocessError, RuntimeError) as error:
        return _error(error)


def _error(error):
    code = 409 if isinstance(error, Stale) else 400
    message = str(error) if isinstance(error, ValueError) else "Cannot verify or update this working copy."
    return code, {"ok": False, "error": message}
