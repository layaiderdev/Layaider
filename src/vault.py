"""Device-bound storage. No cleartext fallback or portable secrets in exports."""
import base64
import ctypes as c
import json
import os
from pathlib import Path
import secrets
import stat
import sys
import threading

_LOCK = threading.RLock()


class VaultError(RuntimeError):
    pass


def _key_path():
    return Path.home() / ".local" / "share" / "layaider-credentials" / "master.v1"


def _key(create):
    path = _key_path()
    with _LOCK:
        path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        d = path.parent.lstat()
        if not stat.S_ISDIR(d.st_mode) or d.st_uid != os.getuid() or d.st_mode & 0o077:
            raise VaultError("Credential directory must be private to this user (mode 700).")
        if create and not path.exists():
            temp = path.with_name(secrets.token_hex(12))
            with os.fdopen(os.open(temp, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "wb") as f:
                f.write(secrets.token_bytes(32))
                f.flush()
                os.fsync(f.fileno())
            try:
                os.link(temp, path)
            except FileExistsError:
                pass
            finally:
                temp.unlink()
        with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as f:
            s = os.fstat(f.fileno())
            if not stat.S_ISREG(s.st_mode) or s.st_uid != os.getuid() or s.st_mode & 0o077:
                raise VaultError("Credential key must be private to this user (mode 600).")
            key = f.read(33)
            if len(key) != 32:
                raise ValueError()
            return key


def _sodium(data, label, encrypt):
    for name in ("libsodium.so.23", "libsodium.so.26", "libsodium.so", "libsodium.dylib"):
        try:
            lib = c.CDLL(name)
            break
        except OSError:
            continue
    else:
        raise VaultError("Install libsodium for this server user (Termux: pkg install libsodium, Debian: apt install libsodium-dev), then retry.")
    if lib.sodium_init() < 0:
        raise ValueError()
    key = _key(encrypt)
    if not encrypt and len(data) < 40:
        raise ValueError()
    nonce = secrets.token_bytes(24) if encrypt else data[:24]
    raw = data if encrypt else data[24:]
    result = c.create_string_buffer(len(raw) + (16 if encrypt else -16))
    length = c.c_ulonglong()
    if encrypt:
        rc = lib.crypto_aead_xchacha20poly1305_ietf_encrypt(
            result, c.byref(length), raw, c.c_ulonglong(len(raw)), label, c.c_ulonglong(len(label)), None, nonce, key)
    else:
        rc = lib.crypto_aead_xchacha20poly1305_ietf_decrypt(
            result, c.byref(length), None, raw, c.c_ulonglong(len(raw)), label, c.c_ulonglong(len(label)), nonce, key)
    if rc or length.value != len(result):
        raise ValueError()
    return nonce + result.raw if encrypt else result.raw


def _dpapi(data, label, encrypt):
    class Blob(c.Structure):
        _fields_ = [("size", c.c_uint32), ("pointer", c.c_void_p)]

    def blob(b):
        return Blob(len(b), c.cast(c.create_string_buffer(b), c.c_void_p))

    output = Blob()
    fn = c.windll.crypt32.CryptProtectData if encrypt else c.windll.crypt32.CryptUnprotectData
    if not fn(c.byref(blob(data)), None, c.byref(blob(label)), None, None, 1, c.byref(output)):
        raise ValueError()
    try:
        return c.string_at(output.pointer, output.size)
    finally:
        c.windll.kernel32.LocalFree(c.c_void_p(output.pointer))


def _transform(text, purpose, encrypt):
    try:
        windows = os.name == "nt"
        prefix = "dpapi1." if windows else "xchacha1."
        operation = _dpapi if windows else _sodium
        label = ("dev.layaider.v1:" + purpose).encode()
        if encrypt:
            return prefix + base64.b64encode(operation(text.encode(), label, True)).decode()
        if not text.startswith(prefix):
            raise ValueError()
        return operation(base64.b64decode(text[len(prefix):], validate=True), label, False).decode()
    except VaultError:
        raise
    except Exception:
        raise VaultError("Cannot unlock or save credentials. Check the original user profile, private key and file permissions.") from None


def seal(value, purpose):
    return _transform(value, purpose, True)


def unseal(value, purpose):
    return _transform(value, purpose, False)


if __name__ == "__main__":
    # Invoked in isolated mode inside tmux. Keys never enter shell source or argv.
    try:
        env = json.loads(unseal(Path(sys.argv[1]).read_text(), "launch:" + Path(sys.argv[1]).name))
        os.environ.update(env)
        os.execvp("aider", ["aider", *sys.argv[2:]])
    except Exception:
        sys.exit("Cannot start Aider. Check installation, provider key and credential storage.")
