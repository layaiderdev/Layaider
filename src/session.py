#!/usr/bin/env python3
"""Layaider session abstraction: manages the background tmux session that
hosts the AI runner, captures its output via pipe-pane for SSE resume, and
routes input via send-keys. The launch command is built as an argv list so
no shell layer re-parses it; the engine command is read from config to lay
groundwork for alternative local-engine adapters (guide Step 5).
"""

import os
import re
import time
import json
import shlex
import signal
import subprocess
from pathlib import Path

import config
import storage
from core import sh, sh_full


_ANSI_RE = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07|[\x00-\x08\x0b\x0c\x0e-\x1f]")


def _aider_native_inner(idx):
    """Build the native aider launch command for blueprint index `idx`.

    Models and options come from the .aider.conf.yml the launcher already wrote
    to the repo (aider auto-loads it). Flags and files are appended here.
    Provider keys are written to a 0600 env file OUTSIDE the repo (under
    state_dir) and sourced by the login shell, so secrets never appear in the
    process arguments / ps output. Relies only on aider auto-loading
    .aider.conf.yml and reading standard provider env vars.
    """
    eff = storage.blueprint_effective(idx) or {}
    flags = (eff.get("flags") or "").strip()
    files = (eff.get("files") or "").strip()
    bps = storage.read_blueprints()
    env = storage.blueprint_env(bps[idx]) if 0 <= idx < len(bps) else {}

    env_path = config.state_dir() / "aider.env"
    lines = ["%s=%s" % (k, shlex.quote(v)) for k, v in env.items()]
    content = "\n".join(lines) + ("\n" if lines else "")
    try:
        # Create the temp file with 0600 from the start (no world-readable window
        # while secrets are on disk), then atomically replace.
        tmp = env_path.with_name(env_path.name + ".tmp")
        fd = os.open(str(tmp), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        try:
            os.write(fd, content.encode("utf-8"))
        finally:
            os.close(fd)
        os.chmod(str(tmp), 0o600)
        os.replace(str(tmp), str(env_path))
    except OSError:
        pass

    parts = ["aider"]
    if flags:
        parts.append(flags)
    if files:
        parts.append(files)
    aider_cmd = " ".join(parts)
    if env:
        return "set -a; . %s; set +a; exec %s" % (shlex.quote(str(env_path)), aider_cmd)
    return "exec " + aider_cmd


def _ansi_strip(s):
    return _ANSI_RE.sub("", s).replace("\r", "")


def redact_secrets(text):
    text = re.sub(r'(--api-key\s+)\S+', r'\1***', text)
    # Strip credentials embedded in a URL (https://user:token@host) — git network
    # error output echoes the remote URL with its token in it.
    text = re.sub(r'(https?://)[^/@\s]+@', r'\1***@', text)
    text = re.sub(r'((?:api[_-]?key|auth[_-]?token|token|secret|password)\s*[=:]\s*)\S+',
                  r'\1***', text, flags=re.IGNORECASE)
    text = re.sub(r'sk-or-v1-[A-Za-z0-9]+', 'sk-or-v1-***', text)
    text = re.sub(r'sk-[A-Za-z0-9]{20,}', 'sk-***', text)
    return text


def read_aider_history():
    if not config.has_active_repo():   # no repo -> don't read from the server cwd
        return {"ok": True, "exists": False, "path": "", "text": ""}
    p = Path(config.active_repo()) / ".aider.chat.history.md"
    if not p.is_file():
        return {"ok": True, "exists": False, "path": str(p), "text": ""}
    try:
        raw = p.read_text(encoding="utf-8", errors="replace")
        st = p.stat()
    except Exception as e:
        return {"ok": False, "error": str(e)}
    return {"ok": True, "exists": True, "path": str(p),
            "size": st.st_size, "mtime": int(st.st_mtime),
            "text": redact_secrets(raw)}


def _yaml_scalar(s):
    # Mirror the dashboard preview's yamlVal() quoting so the written .aider.conf.yml
    # matches what Preview shows: quote when the value carries ':' or '#', has edge
    # whitespace, or is empty (empty -> "" string rather than a null).
    if s == "" or re.search(r"[:#]", s) or s != s.strip():
        return '"' + s.replace("\\", "\\\\").replace('"', '\\"') + '"'
    return s


def _emit_conf(opts):
    # Minimal YAML for the validated option value types (bool / int / list-of-str / str).
    lines = []
    for k in sorted(opts):
        v = opts[k]
        if isinstance(v, bool):
            lines.append("%s: %s" % (k, "true" if v else "false"))
        elif isinstance(v, int):
            lines.append("%s: %d" % (k, v))
        elif isinstance(v, list):
            lines.append("%s:" % k)
            for it in v:
                lines.append("  - %s" % _yaml_scalar(str(it)))
        else:
            lines.append("%s: %s" % (k, _yaml_scalar(str(v))))
    return "\n".join(lines)


_MODEL_SETTINGS_FILE = ".aider.model.settings.yml"
# Leading YAML comment stamped on every settings file Layaider writes (YAML ignores
# comments). Lets a later launch identify and clear OUR file without ever touching a
# user's hand-written .aider.model.settings.yml.
_MODEL_SETTINGS_MARKER = "# generated by the Layaider launcher — free-model settings"


def _clear_layaider_model_settings(path):
    """Remove a *Layaider-written* settings file (identified by the marker) so a later
    non-free launch — or a free launch that emits nothing — can't inherit stale
    free-model settings. A user's own settings file (no marker) is left untouched."""
    try:
        if path.is_file() and path.read_text(errors="replace").startswith(_MODEL_SETTINGS_MARKER):
            path.unlink()
    except OSError:
        pass


def _emit_model_settings(eff, fallbacks):
    """Build `.aider.model.settings.yml` (a YAML list-of-dicts) for a free-model
    blueprint: one entry per distinct `openrouter/…` role model, pinning
    edit_format + temperature and, when fallbacks are configured, OpenRouter's
    `extra_body.models` array for relaunch-free 429 failover. `_emit_conf` can't
    emit this nested shape, so a small bespoke emitter is used (no PyYAML — the
    project is stdlib-only). The fallback ids are stored bare (no `openrouter/`
    prefix) because OpenRouter expects bare ids inside the `models` array, while
    the entry `name:` keeps the prefix (the aider/litellm model form). Returns ""
    when no role model is an openrouter one, so non-free blueprints write no file.
    """
    opts = eff.get("options") or {}
    ef = (opts.get("edit-format") or "whole").strip() or "whole"
    seen, models = set(), []
    for role_key in ("model", "editor-model", "weak-model"):
        m = (opts.get(role_key) or "").strip()
        if m.startswith("openrouter/") and m not in seen:
            seen.add(m)
            models.append(m)
    if not models:
        return ""
    bare = [storage._strip_openrouter_prefix(m) for m in (fallbacks or []) if m]
    lines = []
    for m in models:
        own = storage._strip_openrouter_prefix(m)
        entry_fb = [b for b in bare if b != own]
        lines.append("- name: %s" % _yaml_scalar(m))
        lines.append("  edit_format: %s" % _yaml_scalar(ef))
        lines.append("  use_temperature: 0")
        lines.append("  streaming: true")
        if entry_fb:
            lines.append("  extra_params:")
            lines.append("    extra_body:")
            lines.append("      models:")
            for b in entry_fb:
                lines.append("        - %s" % _yaml_scalar(b))
    return _MODEL_SETTINGS_MARKER + "\n" + "\n".join(lines) + "\n"


def _launch_warnings(opts):
    """Heads-ups for effective options that silently defeat a run — most often when
    the user's Defaults (base/override) layer over a blueprint. Returned with a
    successful launch so the Live tab can surface them instead of the user wondering
    why nothing was saved or committed."""
    w = []
    if opts.get("dry-run") is True:
        w.append("dry-run is ON — aider will show edits but NOT save them. "
                 "Clear it in Defaults (base/override) or the blueprint, then relaunch.")
    if opts.get("git") is False:
        w.append("git is OFF — commits and /commit are disabled (no version-control safety net).")
    return w


def do_aider_launch(body):
    # Reached only when no session exists yet (the /api/aider/ POST gate 423-locks
    # otherwise), so this never double-launches.
    name = (body.get("blueprint") or "").strip()
    if not name:
        return 400, {"ok": False, "error": "missing blueprint"}
    bps = storage.read_blueprints()
    idx = next((i for i, b in enumerate(bps) if b["name"] == name), -1)
    if idx < 0:
        return 404, {"ok": False, "error": "unknown blueprint '%s'" % name}

    if not config.has_active_repo():
        # No repo selected: conf_dir would be Path("") and the .aider.conf.yml write
        # + tmux -c would land in the server's own cwd (the Layaider checkout).
        # Refuse rather than run aider against Layaider itself.
        return 400, {"ok": False, "error": "select a repository before launching"}

    # Readiness backstop — never trust the client; refuse if a needed provider key is absent.
    needs = storage._blueprint_readiness(bps[idx], storage.keys_info_index())
    missing = [n["env"] for n in needs if not n["present"]]
    if not needs or missing:
        why = ("missing keys: " + ", ".join(missing)) if missing else "no model configured"
        return 400, {"ok": False, "error": "blueprint not ready (%s)" % why}

    eff = storage.blueprint_effective(idx)
    # The conf carries the effective options verbatim, including the role models
    # (keys use the conf form: the CLI long name minus '--'). The native aider
    # adapter auto-loads this file from the repo for models/options. pretty is
    # forced off for the live view.
    opts = dict(eff["options"])
    opts["pretty"] = False
    # Force plain line input: prompt_toolkit ("fancy input") reads in raw mode and often
    # ignores a tmux-injected Enter (text echoes but never submits). With fancy input off,
    # aider uses a canonical-mode line reader where the injected Enter submits normally.
    opts["fancy-input"] = False
    conf_dir = Path(config.active_repo())  # the AI runner cd's here
    conf_path = conf_dir / ".aider.conf.yml"
    header = ("# generated by the Layaider launcher for blueprint: %s\n"
              "# models/options load from this file; flags/files (and keys via env) are supplied at launch.\n" % name)
    body_yaml = _emit_conf(opts)
    try:
        conf_path.write_text(header + (body_yaml + "\n" if body_yaml else ""))
    except Exception as e:
        return 500, {"ok": False, "error": "could not write %s: %s" % (conf_path, e)}

    # Free-model blueprints also get a repo-local .aider.model.settings.yml (OpenRouter
    # extra_body.models fallback array + pinned temperature/edit-format) and their
    # CONVENTIONS scaffold ensured on disk. Gated on our own free-model marker so a
    # user's hand-written settings file for any other blueprint is never touched.
    settings_path = conf_dir / _MODEL_SETTINGS_FILE
    wrote_settings = False
    # Clear a stale Layaider-written settings file first, so a non-free launch (or a free
    # launch that emits nothing) never inherits a prior run's free-model settings. This
    # only removes files carrying our marker — a user's own settings file is left alone.
    _clear_layaider_model_settings(settings_path)
    if storage.blueprint_is_free(name):
        ms_yaml = _emit_model_settings(eff, storage.blueprint_fallbacks(name))
        if ms_yaml:
            try:
                settings_path.write_text(ms_yaml)
                wrote_settings = True
            except Exception as e:
                return 500, {"ok": False, "error": "could not write %s: %s" % (settings_path, e)}
        try:
            storage.write_conventions()  # ensure the read-referenced scaffold exists
        except Exception:
            pass

    if os.name == "nt":
        import windows_session
        return windows_session.launch(name, eff, storage.blueprint_env(bps[idx]), conf_dir, _launch_warnings(opts))

    sess = config.session_name()
    # The native aider adapter is the only engine — Layaider launches aider directly.
    inner = _aider_native_inner(idx)
    # Pass the login+interactive shell wrapper as an argv list so tmux runs it
    # directly with no extra /bin/sh layer re-parsing a concatenated string. The
    # shell program is a trusted config value; the blueprint name is quoted
    # inside `inner` for the login shell that ultimately interprets it. A login
    # shell is required so the engine and aider resolve on PATH as in a normal
    # terminal (a bare pane never sources the shell rc and exits instantly).
    shell_argv = config.session_shell()
    try:
        config.live_log().write_text("")  # fresh capture per launch
    except Exception:
        pass
    ok1, o1 = sh_full(
        ["tmux", "new-session", "-d", "-s", sess, "-c", str(conf_dir)]
        + shell_argv + [inner], cwd="/")
    if not ok1:
        # Launch failed before anything could read the generated conf — best-effort
        # remove it (and the secrets env temp) so the launcher leaves no stray files.
        try:
            conf_path.unlink()
        except Exception:
            pass
        if wrote_settings:
            try:
                settings_path.unlink()
            except Exception:
                pass
        try:
            (config.state_dir() / "aider.env").unlink()
        except Exception:
            pass
        return 500, {"ok": False, "error": "tmux launch failed: " + (o1 or "unknown")}
    # Capture the pane (note: pipe-pane also catches the input echo) so 2b just tails the log.
    sh_full(["tmux", "pipe-pane", "-o", "-t", sess, "cat >> " + shlex.quote(str(config.live_log()))], cwd="/")
    try:
        config.live_meta().write_text(json.dumps({"blueprint": name, "started": int(time.time())}))
    except Exception:
        pass
    return 200, {"ok": True, "session": sess, "blueprint": name,
                 "conf": str(conf_path), "log": str(config.live_log()),
                 "warnings": _launch_warnings(opts)}


def do_aider_input(body):
    if os.name == "nt":
        import windows_session
        return windows_session.control("input", body)
    # Send a line to the running aider. Two send-keys calls: the text as a *literal*
    # string (-l, so words like "Enter"/"Up"/"C-c" in the text aren't interpreted as
    # keys), then the Enter key to submit. Passed as argv (no shell) -> injection-safe.
    sess = config.session_name()
    if not _tmux_has_session(sess):
        return 409, {"ok": False, "error": "no live session"}
    text = body.get("text", "")
    if not isinstance(text, str):
        return 400, {"ok": False, "error": "bad text"}
    text = text.replace("\r", "").replace("\n", " ")  # single line; Enter submits
    if text:
        # The terminal's canonical line discipline drops anything past MAX_CANON
        # (~1024 bytes) before the trailing Enter, silently truncating a long line.
        # Send the literal text in chunks under that limit (each send-keys -l only
        # types into the line buffer, no submit), then submit once with Enter below.
        # Short inputs take a single chunk -> identical behavior to before. Chunk on a
        # byte budget (utf-8) without splitting a multibyte char across calls.
        CHUNK = 512
        data = text.encode("utf-8")
        i = 0
        while i < len(data):
            j = min(i + CHUNK, len(data))
            # back off to a valid utf-8 boundary (don't split a continuation byte)
            while j < len(data) and (data[j] & 0xC0) == 0x80:
                j -= 1
            piece = data[i:j].decode("utf-8")
            ok1, o1 = sh_full(["tmux", "send-keys", "-t", sess, "-l", "--", piece], cwd="/")
            if not ok1:
                return 500, {"ok": False, "error": "send-keys failed: " + (o1 or "")}
            i = j
    ok2, o2 = sh_full(["tmux", "send-keys", "-t", sess, "Enter"], cwd="/")
    if not ok2:
        return 500, {"ok": False, "error": "send-keys Enter failed: " + (o2 or "")}
    return 200, {"ok": True}


def _proc_cmdline(pid):
    try:
        with open("/proc/%s/cmdline" % pid, "rb") as f:
            return f.read().replace(b"\x00", b" ").decode("utf-8", "replace").strip()
    except OSError:
        return ""


def _proc_alive(pid):
    try:
        os.kill(int(pid), 0)
        return True
    except (OSError, ValueError):
        return False


def _aider_pid(sess):
    # Walk descendants of the session pane(s) and return the aider process — the one whose
    # command mentions aider (but isn't a tmux send-keys to it). Starting from our own
    # pane avoids the global pgrep false-positives (state dir and history-file paths).
    out = sh(["tmux", "list-panes", "-t", sess, "-F", "#{pane_pid}"], cwd="/")
    roots = [p.strip() for p in (out or "").splitlines() if p.strip().isdigit()]
    seen, queue = set(), list(roots)
    while queue:
        pid = queue.pop(0)
        if pid in seen:
            continue
        seen.add(pid)
        kids = sh(["pgrep", "-P", pid], cwd="/")
        for k in (kids or "").split():
            if k.strip().isdigit() and k.strip() not in seen:
                queue.append(k.strip())
        cmd = _proc_cmdline(pid)
        if "aider" in cmd and "send-keys" not in cmd:
            return pid
    return None


def do_aider_interrupt(body):
    if os.name == "nt":
        import windows_session
        return windows_session.control("interrupt", body)
    sess = config.session_name()
    if not _tmux_has_session(sess):
        return 409, {"ok": False, "error": "no live session"}
    ok, o = sh_full(["tmux", "send-keys", "-t", sess, "C-c"], cwd="/")
    if not ok:
        return 500, {"ok": False, "error": "send-keys C-c failed: " + (o or "")}
    return 200, {"ok": True}


def do_aider_exit(body):
    if os.name == "nt":
        import windows_session
        return windows_session.control("exit", body)
    sess = config.session_name()
    if not _tmux_has_session(sess):
        return 409, {"ok": False, "error": "no live session"}
    ok1, o1 = sh_full(["tmux", "send-keys", "-t", sess, "-l", "--", "/exit"], cwd="/")
    if not ok1:
        return 500, {"ok": False, "error": "send-keys failed: " + (o1 or "")}
    sh_full(["tmux", "send-keys", "-t", sess, "Enter"], cwd="/")
    return 200, {"ok": True}


def do_aider_terminate(body):
    if os.name == "nt":
        import windows_session
        return windows_session.control("terminate", body)
    # SIGTERM the aider process directly; if it's wedged and ignores TERM, escalate to KILL.
    sess = config.session_name()
    if not _tmux_has_session(sess):
        return 409, {"ok": False, "error": "no live session"}
    pid = _aider_pid(sess)
    if not pid:
        return 404, {"ok": False, "error": "aider process not found in session"}
    try:
        os.kill(int(pid), signal.SIGTERM)
    except (ProcessLookupError, ValueError, PermissionError) as e:
        return 500, {"ok": False, "error": "SIGTERM failed: %s" % e}
    time.sleep(1.0)
    killed = False
    if _proc_alive(pid):
        try:
            os.kill(int(pid), signal.SIGKILL)
            killed = True
        except OSError:
            pass
    return 200, {"ok": True, "pid": pid, "escalated": killed}


def do_aider_kill(body):
    if os.name == "nt":
        import windows_session
        return windows_session.control("kill", body)
    sess = config.session_name()
    if not _tmux_has_session(sess):
        return 409, {"ok": False, "error": "no live session"}
    ok, o = sh_full(["tmux", "kill-session", "-t", sess], cwd="/")
    if not ok:
        return 500, {"ok": False, "error": "kill-session failed: " + (o or "")}
    return 200, {"ok": True}


def _tmux_has_session(sess):
    if os.name == "nt":
        import windows_session
        return windows_session.status()["active"]
    try:
        return subprocess.run(
            ["tmux", "has-session", "-t", sess],
            capture_output=True, timeout=4,
        ).returncode == 0
    except Exception:
        return False


def aider_status():
    if os.name == "nt":
        import windows_session
        return windows_session.status()
    # Active iff the dashboard's tmux session exists. This only sees aider that the
    # dashboard launched; an aider run started manually in another pane will not register
    # (accepted tradeoff — has-session is precise where `pgrep -f aider` collided with the
    # state dir and history-file paths). pids are the pane shell pids, kept so
    # the Status page line still has something to show (and useful for the 2d interrupt).
    sess = config.session_name()
    if not _tmux_has_session(sess):
        return {"active": False, "pids": [], "session": sess}
    pids = []
    out = sh(["tmux", "list-panes", "-t", sess, "-F", "#{pane_pid}"], cwd="/")
    if out:
        pids = [p.strip() for p in out.splitlines() if p.strip().isdigit()]
    res = {"active": True, "pids": pids, "session": sess}
    try:  # which blueprint, since when — written at launch
        meta = json.loads(config.live_meta().read_text())
        if isinstance(meta, dict):
            if meta.get("blueprint"):
                res["blueprint"] = meta["blueprint"]
            if isinstance(meta.get("started"), int):
                res["started"] = meta["started"]
    except Exception:
        pass
    return res
