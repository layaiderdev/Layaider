"""Run one native Windows Aider process with the same input and log as Live."""
import atexit
import ctypes
import os
import shutil
import signal
import subprocess
import threading
import time

import config

_lock = threading.RLock()
_child = None
_meta = {}


def arguments(text):
    if not text.strip():
        return []
    from ctypes import wintypes
    argc = ctypes.c_int()
    parse = ctypes.windll.shell32.CommandLineToArgvW
    parse.argtypes = [wintypes.LPCWSTR, ctypes.POINTER(ctypes.c_int)]
    parse.restype = ctypes.POINTER(wintypes.LPWSTR)
    argv = parse("aider " + text, ctypes.byref(argc))
    if not argv:
        raise ValueError("Invalid Windows launch arguments.")
    try:
        return list(argv[1:argc.value])
    finally:
        ctypes.windll.kernel32.LocalFree(ctypes.cast(argv, ctypes.c_void_p))


def status():
    with _lock:
        running = _child is not None and _child.poll() is None
        return {"active": running, "session": config.session_name(),
                "pids": [str(_child.pid)] if running else [], **(_meta if running else {})}


def launch(name, effective, env, directory, warnings):
    global _child, _meta
    with _lock:
        if status()["active"]:
            return 409, {"ok": False, "error": "Aider is already running."}
        exe = shutil.which("aider.exe")
        if not exe:
            return 409, {"ok": False, "error": "Install Aider for Windows, then restart the desktop server so it can find aider.exe on PATH."}
        argv = [exe] + arguments(effective.get("flags") or "") + arguments(effective.get("files") or "")
        with config.live_log().open("wb") as log:
            _child = subprocess.Popen(argv, cwd=directory, stdin=subprocess.PIPE, stdout=log,
                                      stderr=subprocess.STDOUT, creationflags=subprocess.CREATE_NEW_PROCESS_GROUP,
                                      env={**os.environ, **env, "PYTHONUTF8": "1", "PYTHONUNBUFFERED": "1"})
        _meta = {"started": int(time.time()), "blueprint": name}
        return 200, {"ok": True, **status(), "warnings": warnings, "log": str(config.live_log())}


def control(action, body):
    with _lock:
        if not status()["active"]:
            return 409, {"ok": False, "error": "No live Aider session."}
        try:
            if action in ("input", "exit"):
                text = body.get("text", "") if action == "input" else "/exit"
                if not isinstance(text, str):
                    return 400, {"ok": False, "error": "Enter a line of text."}
                _child.stdin.write((text.replace("\r", "").replace("\n", " ") + "\n").encode())
                _child.stdin.flush()
            elif action == "interrupt":
                _child.send_signal(signal.CTRL_BREAK_EVENT)
            else:
                _child.terminate()
        except OSError as exc:
            return 409, {"ok": False, "error": str(exc)}
        return 200, {"ok": True}


@atexit.register
def finish():
    if _child is not None and _child.poll() is None:
        _child.terminate()
        _child.wait(timeout=5)
