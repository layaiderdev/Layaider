"""Native bashrc manager — Layaider's replacement for the `rcman` console tool.

This is the ONE place Layaider deliberately integrates with another tool's files:
it reads and writes the same `~/.bashrc` and uses the **same backup structure** as
`rcman` so the two stay interchangeable —

    ~/.bashrc                      the live profile
    ~/.rcman_backups/              backup dir (shared with rcman)
      .bashrc.auto1 .. .auto5      rolling auto-queue (auto1 = most recent)
      bashrc_manual_<YYYY-MM-DD_HHMMSS>   manual timestamped snapshots

Every overwrite of the live file first pushes the current live onto the auto-queue
(exactly like rcman), and every write/restore is gated by a `bash -n` syntax check
so a broken profile can't lock the terminal.

All path access is confined to the live file and the backup dir — the client
never supplies a raw path, only a backup *id* that must already exist in the
listing. Subprocess calls are argv arrays with shell=False.
"""

import os
import re
import shutil
import difflib
import subprocess
import tempfile
from pathlib import Path

AUTO_SLOTS = 5
_MANUAL_RE = re.compile(r"^bashrc_manual_[0-9A-Za-z_:\-]+$")


def _home():
    return Path(os.path.expanduser("~"))


def live_rc():
    return _home() / ".bashrc"


def backup_dir():
    d = _home() / ".rcman_backups"
    try:
        d.mkdir(parents=True, exist_ok=True)
    except OSError:
        pass
    return d


def _auto_path(n):
    return backup_dir() / (".bashrc.auto%d" % n)


def have_bash():
    return shutil.which("bash") is not None


# --- read helpers -----------------------------------------------------------

def _read(path):
    try:
        return path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""


def _lines(path):
    if not path.is_file():
        return 0
    try:
        with path.open("rb") as f:
            return sum(1 for _ in f)
    except OSError:
        return 0


def list_backups():
    """Ordered backups: the auto-queue (auto1..5, present only) then manual
    snapshots newest-first. Each: {id, kind, label, lines, mtime}."""
    out = []
    bd = backup_dir()
    for n in range(1, AUTO_SLOTS + 1):
        p = _auto_path(n)
        if p.is_file():
            out.append({
                "id": p.name, "kind": "auto", "label": "Auto-backup slot %d" % n,
                "lines": _lines(p), "mtime": int(p.stat().st_mtime),
            })
    manuals = []
    try:
        for p in bd.iterdir():
            if p.is_file() and _MANUAL_RE.match(p.name):
                manuals.append(p)
    except OSError:
        pass
    for p in sorted(manuals, key=lambda x: x.name, reverse=True):
        out.append({
            "id": p.name, "kind": "manual", "label": "Manual: %s" % p.name,
            "lines": _lines(p), "mtime": int(p.stat().st_mtime),
        })
    return out


def _resolve(which):
    """Map a client-supplied target to a confined path. `which` is 'live' or a
    backup id that must appear in the current listing. Returns Path or None."""
    if which == "live":
        return live_rc()
    ids = {b["id"] for b in list_backups()}
    if which in ids:
        p = (backup_dir() / which).resolve()
        if p.parent == backup_dir().resolve() and p.is_file():
            return p
    return None


# --- validation -------------------------------------------------------------

def validate_text(text):
    """`bash -n` a snippet. Returns {ok, error, checked}. If bash is absent the
    check is skipped (ok=True, checked=False) rather than blocking."""
    if not have_bash():
        return {"ok": True, "checked": False, "error": ""}
    # A UNIQUE temp file per call (within the confined backup dir): concurrent
    # validate/save calls must not clobber each other's syntax-check file.
    bdir = backup_dir()
    bdir.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=str(bdir), prefix=".bashrc.syntax_check.")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(text)
        res = subprocess.run(["bash", "-n", tmp], shell=False,
                             capture_output=True, text=True, timeout=10)
        ok = res.returncode == 0
        return {"ok": ok, "checked": True, "error": "" if ok else (res.stderr or "").strip()}
    except (OSError, subprocess.SubprocessError) as e:
        return {"ok": False, "checked": True, "error": str(e)}
    finally:
        try:
            os.unlink(tmp)
        except OSError:
            pass


# --- backup rotation --------------------------------------------------------

def push_auto_queue():
    """Evict auto5, shift auto4→5 … auto1→2, then snapshot current live → auto1
    (identical to rcman's rolling queue)."""
    if not live_rc().is_file():
        return False
    for n in range(AUTO_SLOTS - 1, 0, -1):     # 4,3,2,1
        src = _auto_path(n)
        if src.is_file():
            try:
                src.replace(_auto_path(n + 1))
            except OSError:
                pass
    try:
        shutil.copyfile(str(live_rc()), str(_auto_path(1)))
        return True
    except OSError:
        return False


def save_manual(stamp):
    """Copy live → bashrc_manual_<stamp>. `stamp` is sanitized to the safe set."""
    stamp = re.sub(r"[^0-9A-Za-z_:\-]", "", str(stamp or ""))
    if not stamp:
        return None
    name = "bashrc_manual_%s" % stamp
    if not _MANUAL_RE.match(name) or not live_rc().is_file():
        return None
    dest = backup_dir() / name
    try:
        shutil.copyfile(str(live_rc()), str(dest))
        return name
    except OSError:
        return None


# --- public API (dispatched from core.do_POST) ------------------------------

def snapshot():
    lr = live_rc()
    return {
        "liveExists": lr.is_file(),
        "liveLines": _lines(lr),
        "liveBytes": (lr.stat().st_size if lr.is_file() else 0),
        "backupDir": str(backup_dir()),
        "haveBash": have_bash(),
        "backups": list_backups(),
    }


def do_bashrc(action, body):
    body = body or {}
    if action == "read":
        p = _resolve(body.get("which", "live"))
        if p is None:
            return 404, {"ok": False, "error": "not found"}
        return 200, {"ok": True, "which": body.get("which", "live"), "text": _read(p)}

    if action == "diff":
        a = _resolve(body.get("base", "live"))
        b = _resolve(body.get("target", ""))
        if a is None or b is None:
            return 404, {"ok": False, "error": "not found"}
        diff = "".join(difflib.unified_diff(
            _read(a).splitlines(keepends=True), _read(b).splitlines(keepends=True),
            fromfile=str(body.get("base", "live")), tofile=str(body.get("target", "")),
        ))
        return 200, {"ok": True, "diff": diff}

    if action == "validate":
        return 200, {"ok": True, "result": validate_text(body.get("text", ""))}

    if action == "save":
        # Validate, snapshot the current live to the auto-queue, then write.
        text = body.get("text", "")
        if not isinstance(text, str):
            return 400, {"ok": False, "error": "bad text"}
        v = validate_text(text)
        if not v["ok"] and not body.get("force"):
            return 200, {"ok": False, "error": "syntax", "result": v}
        push_auto_queue()
        try:
            live_rc().write_text(text, encoding="utf-8")
        except OSError as e:
            return 200, {"ok": False, "error": str(e)}
        return 200, {"ok": True, "result": v, "snapshot": snapshot()}

    if action == "backup":
        import time
        name = save_manual(body.get("stamp") or time.strftime("%Y-%m-%d_%H%M%S"))
        if not name:
            return 200, {"ok": False, "error": "could not save snapshot"}
        return 200, {"ok": True, "saved": name, "snapshot": snapshot()}

    if action == "restore":
        p = _resolve(body.get("which", ""))
        if p is None:
            return 404, {"ok": False, "error": "not found"}
        v = validate_text(_read(p))
        if not v["ok"] and not body.get("force"):
            return 200, {"ok": False, "error": "syntax", "result": v}
        push_auto_queue()
        try:
            shutil.copyfile(str(p), str(live_rc()))
        except OSError as e:
            return 200, {"ok": False, "error": str(e)}
        return 200, {"ok": True, "result": v, "snapshot": snapshot()}

    if action == "delete":
        # Only manual snapshots may be deleted; the auto-queue is managed by rotation.
        which = body.get("which", "")
        p = _resolve(which)
        if p is None or not _MANUAL_RE.match(which):
            return 400, {"ok": False, "error": "only manual snapshots can be deleted"}
        try:
            p.unlink()
        except OSError as e:
            return 200, {"ok": False, "error": str(e)}
        return 200, {"ok": True, "snapshot": snapshot()}

    return 404, {"ok": False, "error": "unknown action"}
