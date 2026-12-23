#!/usr/bin/env python3
# DEV-AWARE: defines dev mode (app_mode) and gates dev-only behavior. Active only
# when the gitignored DEV sentinel contains "true"; otherwise this is a no-op.
"""Layaider configuration and first-time initialization.

Handles config.json read/writes, environment path setup, the interactive
first-run routine, and the active-repository .gitignore guardrail.

All process execution uses subprocess argument arrays with shell=False.
No path defined here is hardcoded to a host layout; every anchor is read
from config.json or established at first run.
"""

import os
import sys
import copy
import json
import re
import shlex
import shutil
import socket
import platform
import subprocess
from contextlib import contextmanager
from contextvars import ContextVar
from pathlib import Path

CONFIG_FILENAME = "config.json"

# The app root is the directory that holds config.json: the install path,
# which is the parent of this src/ directory.
DEFAULT_APP_ROOT = Path(__file__).resolve().parent.parent


def _truthy_sentinel(path):
    try:
        if not Path(path).is_file():
            return False
        return Path(path).read_text().strip().lower() not in ("", "0", "false", "no", "off")
    except OSError:
        return False


def dev_available(install_path=None):
    """Whether developer mode is *available* on this install.

    Availability is the gitignored ``DEV`` sentinel (a truthy value, e.g.
    ``true``) in the install root. Because ``DEV`` is never committed, everyone
    who installs Layaider is in user mode automatically; a developer makes dev
    available on their own copy by creating that file. Availability is the outer
    gate and is *only* controllable through the file — the UI can never raise it.
    """
    roots = []
    if install_path:
        roots.append(Path(install_path))
    try:
        if isinstance(_CONFIG_CACHE, dict):
            ip = _CONFIG_CACHE.get("paths", {}).get("install_path")
            if ip:
                roots.append(Path(ip))
    except Exception:
        pass
    roots.append(DEFAULT_APP_ROOT)
    for r in roots:
        try:
            if _truthy_sentinel(Path(r) / "DEV"):
                return True
        except Exception:
            continue
    return False


def _suppress_file():
    """Server-side suppression flag, kept in the state dir (never the repo).

    It must live server-side, not in the browser: the server is what withholds
    the dev diagnostics payload, so suppression has to be visible here to
    faithfully simulate user mode.
    """
    return state_dir() / "dev_suppressed"


def dev_suppressed():
    """Whether dev surfaces are currently suppressed despite being available."""
    try:
        return _truthy_sentinel(_suppress_file())
    except Exception:
        return False


def set_dev_suppressed(flag):
    """Toggle suppression. Only meaningful while dev is available; the API layer
    refuses the action otherwise so the UI can never bootstrap dev from user
    mode. Returns True on success."""
    f = _suppress_file()
    try:
        if flag:
            f.write_text("true\n")
        elif f.exists():
            f.unlink()
    except OSError:
        return False
    return True


def app_mode(install_path=None):
    """Return the *effective* mode: "dev" when dev is available and not
    suppressed, else "user". Mode only gates self-repo behavior and
    developer-only surfaces — never anything a user needs."""
    if dev_available(install_path) and not dev_suppressed():
        return "dev"
    return "user"

DEFAULT_CONFIG = {
    "version": 1,
    "server": {"host": "127.0.0.1", "port": 7070},
    "paths": {
        "install_path": "",
        "debian_base_path": "/",
        "git_workspace_root": "",
        "state_dir": "~/.layaider",
    },
    "repos": {"active": "", "extra": [], "scan_depth": 2},
    "session": {"name": "la-aider", "shell": "bash -lic", "engine": "aider"},
    "scan": {"stub_max_lines": 2, "stub_exts": [".js", ".mjs"]},
    # Optional, local-only. Captured at first run to assist GitHub Sync setup
    # (prefills the identity + username). Never committed; only stored on-device.
    "identity": {"name": "", "email": "", "github_user": ""},
}

# Idempotency markers for the parent-repository isolation block.
GITIGNORE_BEGIN = "# >>> layaider isolation (auto-added) >>>"
GITIGNORE_END = "# <<< layaider isolation (auto-added) <<<"


class ConfigError(Exception):
    """Raised when configuration input or persistence fails validation."""


# --- config.json read / write ----------------------------------------------

def _clone(obj):
    return copy.deepcopy(obj)


# --- environment + two-file config (v3) -------------------------------------
# Config is split into TWO files:
#   * PROJECT config  = config.json in the install dir. Settings + the repo roster
#     (device-agnostic). Travels WITH Layaider (copied between the user's devices);
#     every device reads the same one.
#   * DEVICE config   = ~/.layaider/device.json. This machine's paths, shell, label
#     and active selection. Device-local, like a cookie — NEVER copied.
# load_config merges the two into the flat, v1-shaped dict every accessor reads, so
# the split is invisible above this layer. The environment id is just
# <platform>-<hostname> — a device label + a roster path-key; the device config is
# local, so there is no cross-device collision to solve and no device token.

# Where the device-local config lives (fixed ~/.layaider; mirrors the cookie
# model). A test override keeps the real device config untouched during tests.
_DEVICE_DIR_OVERRIDE = None


def _device_config_file():
    base = _DEVICE_DIR_OVERRIDE or (Path(os.path.expanduser("~")) / ".layaider")
    return Path(base) / "device.json"


def set_device_dir(path):
    """Redirect the device-local config file (tests only) so the real
    ~/.layaider/device.json is never written."""
    global _DEVICE_DIR_OVERRIDE
    _DEVICE_DIR_OVERRIDE = Path(path) if path else None


def _env_id():
    """This machine's environment id: ``<platform>-<hostname>`` (e.g.
    ``windows-laptop``). WSL is distinguished from native Linux via /proc/version.
    Lower-cased + sanitised. Used only as a device label and a roster path-key —
    the device config is local, so there is nothing to collide."""
    host = (socket.gethostname() or "unknown").strip()
    sysname = (platform.system() or "unknown").lower()   # windows / linux / darwin
    if sysname == "linux":
        is_wsl = False
        try:
            is_wsl = "microsoft" in Path("/proc/version").read_text(errors="ignore").lower()
        except OSError:
            is_wsl = bool(os.environ.get("WSL_DISTRO_NAME"))
        if is_wsl or os.environ.get("WSL_DISTRO_NAME"):
            sysname = "wsl"
    return re.sub(r"[^a-z0-9._-]", "_", ("%s-%s" % (sysname, host)).lower())


def _default_shell():
    """Platform-appropriate default session shell for a freshly-seen device."""
    return "cmd /c" if os.name == "nt" else "bash -lic"


def native_termux():
    """Use the Python installation, since a proot shell can inherit Termux variables."""
    prefix = Path(sys.base_prefix).as_posix().rstrip("/")
    return prefix.endswith("/com.termux/files/usr") or (
        prefix.endswith("/files/usr") and bool(os.environ.get("TERMUX_VERSION"))
        and prefix == os.environ.get("PREFIX"))


def _termux_workspace(app_root):
    """Keep the managed working trees separate from the service checkout."""
    install = Path(app_root).resolve()
    for name in ("Layaider/Repositories", "Layaider-Repositories"):
        target = (Path.home() / name).resolve()
        if target != install and install not in target.parents and target not in install.parents:
            return str(target)
    raise ConfigError("Install Layaider in a dedicated directory such as ~/layaider-service.")


def _atomic_write_json(path, data):
    """Write ``data`` as pretty JSON to ``path`` atomically: serialise to a temp
    file in the same directory, flush+fsync, then os.replace() over the target.
    config.json is the ONE file that aggregates every device's section, so a torn
    write (crash, power loss, disk-full) must never leave it truncated — os.replace
    is atomic on both POSIX and Windows, so a reader sees either the old or the new
    file, never a half-written one."""
    path = Path(path)
    tmp = path.with_name(path.name + ".tmp")
    text = json.dumps(data, indent=2) + "\n"
    with open(tmp, "w", encoding="utf-8") as fh:
        fh.write(text)
        fh.flush()
        os.fsync(fh.fileno())
    os.replace(str(tmp), str(path))


def _dict(v):
    """Coerce any JSON value to a dict — a hostile or hand-edited config.json may
    put a string/list/number where a section is expected; every structural read
    goes through this so a malformed file can never raise at boot."""
    return v if isinstance(v, dict) else {}


def _is_v3(data):
    return (isinstance(data, dict) and data.get("version") == 3
            and "shared" not in data and "environments" not in data)


def _project_defaults():
    """Default PROJECT config (travels with Layaider): device-agnostic settings +
    an empty repo roster."""
    d = _clone(DEFAULT_CONFIG)
    return {
        "version": 3,
        "server": d["server"],
        "session": {"name": d["session"]["name"], "engine": d["session"]["engine"]},
        "scan": d["scan"],
        "identity": d["identity"],
        "repos": {"scan_depth": d["repos"]["scan_depth"], "list": []},
    }


def _device_defaults(app_root):
    """Default DEVICE config for a machine Layaider has not run on before: this
    install + the projects folder beside it, portable state dir, platform shell."""
    root = Path(app_root)
    return {
        "env": _env_id(),
        "label": "",
        "paths": {
            "install_path": str(root),
            "debian_base_path": "/",
            "git_workspace_root": _termux_workspace(root) if native_termux() else str(root.parent),
            "state_dir": "~/.layaider",
        },
        "session": {"shell": _default_shell()},
    }


def _read_device(dev_path):
    """Read the device config file, or None if absent / unreadable / corrupt."""
    try:
        return json.loads(Path(dev_path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def _flatten(project, device):
    """Merge the PROJECT + DEVICE configs into the flat, v1-shaped dict every
    accessor reads. Containers are coerced via _dict() so a hostile/hand-edited
    file can never raise here (this runs at boot); unknown keys survive via overlay.
    `_env`/`_env_label` carry this device's identity through."""
    project = _dict(project)
    device = _dict(device)
    d = _clone(DEFAULT_CONFIG)
    flat = {"version": 3}
    flat["server"] = {**d["server"], **_dict(project.get("server"))}
    flat["paths"] = {**d["paths"], **_dict(device.get("paths"))}
    flat["scan"] = {**d["scan"], **_dict(project.get("scan"))}
    flat["identity"] = {**d["identity"], **_dict(project.get("identity"))}
    ps = _dict(project.get("session"))
    ds = _dict(device.get("session"))
    flat["session"] = {**d["session"], **ps, **ds}
    flat["session"]["name"] = ps.get("name") or "la-aider"
    flat["session"]["engine"] = ps.get("engine") or "aider"
    flat["session"]["shell"] = ds.get("shell") or ps.get("shell") or _default_shell()
    prepos = _dict(project.get("repos"))
    flat["repos"] = {"active": "", "extra": [],
                     "scan_depth": prepos.get("scan_depth", 2),
                     "list": list(prepos.get("list") or [])}
    flat["_env"] = device.get("env") or _env_id()
    flat["_env_label"] = device.get("label", "")
    return flat


def _migrate_to_v3(raw, app_root):
    """Convert an on-disk config (v1 flat, or v2 shared+environments) into a
    (project, device) pair for THIS device. Other devices' v2 sections are dropped
    — each machine keeps its own ~/.layaider/device.json now."""
    raw = _dict(raw)
    project = _project_defaults()
    device = _device_defaults(app_root)
    if "shared" in raw or "environments" in raw or raw.get("version") == 2:
        shared = _dict(raw.get("shared"))
        project["server"] = {**project["server"], **_dict(shared.get("server"))}
        ss = _dict(shared.get("session"))
        project["session"] = {"name": ss.get("name", "la-aider"), "engine": ss.get("engine", "aider")}
        project["scan"] = {**project["scan"], **_dict(shared.get("scan"))}
        project["identity"] = {**project["identity"], **_dict(shared.get("identity"))}
        srepos = _dict(shared.get("repos"))
        project["repos"] = {"scan_depth": srepos.get("scan_depth", 2),
                            "list": list(srepos.get("list") or [])}
        # This device's section = the one keyed by our env-id (with or without an
        # old token suffix). If none matches, keep _device_defaults — NEVER inherit
        # another device's paths (that is the cross-device breakage the split fixes).
        envs = _dict(raw.get("environments"))
        cur = _env_id()
        sec = None
        for k in envs:
            if k == cur or k.startswith(cur + "-"):
                sec = _dict(envs[k]); break
        if sec:
            device["paths"] = {**device["paths"], **_dict(sec.get("paths"))}
            device["session"] = {"shell": _dict(sec.get("session")).get("shell") or _default_shell()}
            lbl = sec.get("label", "")
            device["label"] = "" if str(lbl).startswith("legacy") else lbl
    else:
        # v1 flat file: paths -> device, everything else -> project.
        project["server"] = {**project["server"], **_dict(raw.get("server"))}
        sess = _dict(raw.get("session"))
        project["session"] = {"name": sess.get("name", "la-aider"), "engine": sess.get("engine", "aider")}
        project["scan"] = {**project["scan"], **_dict(raw.get("scan"))}
        project["identity"] = {**project["identity"], **_dict(raw.get("identity"))}
        project["repos"] = {"scan_depth": _dict(raw.get("repos")).get("scan_depth", 2), "list": []}
        p = _dict(raw.get("paths"))
        if any(p.values()):
            device["paths"] = {**device["paths"], **p}
        device["session"] = {"shell": sess.get("shell") or _default_shell()}
    return project, device


def load_config(app_root=None):
    """Return (flat_config_dict, configured_bool) for THIS device.

    Merges the PROJECT config (config.json, travels with Layaider) with the DEVICE
    config (~/.layaider/device.json, local). A v1/v2 config.json is migrated to the
    split v3 layout on first sight. configured is True once install_path is set
    (a synthesised device config always has one); a repository is chosen post-load."""
    root = Path(app_root).resolve() if app_root else DEFAULT_APP_ROOT
    set_app_root(root)   # remember where the project config lives
    proj_path = root / CONFIG_FILENAME
    dev_path = _device_config_file()

    device = _read_device(dev_path)   # this machine's config, or None

    if not proj_path.is_file():
        # No project config yet -> fresh install (runs first-time init).
        return _flatten(_project_defaults(), device or _device_defaults(root)), False
    try:
        raw = json.loads(proj_path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        # Corrupt project config: boot on defaults WITHOUT persisting.
        return _flatten(_project_defaults(), device or _device_defaults(root)), False

    if _is_v3(raw):
        project, migrated_device = raw, None
    else:
        project, migrated_device = _migrate_to_v3(raw, root)
        try:
            _atomic_write_json(proj_path, project)
        except OSError:
            pass

    if _upgrade_roster(project):   # old flat roster -> grouped {id,name,paths}
        try:
            _atomic_write_json(proj_path, project)
        except OSError:
            pass

    if device is None:
        device = migrated_device or _device_defaults(root)
        if native_termux() and not migrated_device:
            # A copied project can skip interactive setup. Cloning still needs a parent.
            validate_directory(device["paths"]["git_workspace_root"], create=True)
        try:
            dev_path.parent.mkdir(parents=True, exist_ok=True)
            _atomic_write_json(dev_path, device)
        except OSError:
            pass

    flat = _flatten(project, device)
    configured = bool(flat["paths"]["install_path"])
    return flat, configured


def _split_flat(flat, base_project, dev_path):
    """Split a flat config into (project, device) dicts for writing, preserving
    unknown keys in each — notably the repo roster in the project config."""
    flat = _dict(flat)
    project = _clone(base_project) if _is_v3(base_project) else _project_defaults()
    project["version"] = 3
    for k in ("shared", "environments", "paths"):
        project.pop(k, None)
    project["server"] = _dict(flat.get("server")) or project.get("server", {})
    project["scan"] = _dict(flat.get("scan")) or project.get("scan", {})
    project["identity"] = _dict(flat.get("identity")) or project.get("identity", {})
    sess = _dict(flat.get("session"))
    project["session"] = {"name": sess.get("name", "la-aider"), "engine": sess.get("engine", "aider")}
    frepos = _dict(flat.get("repos"))
    project["repos"] = {"scan_depth": frepos.get("scan_depth", 2),
                        "list": list(frepos.get("list") or [])}

    device = _dict(_read_device(dev_path))
    device["env"] = flat.get("_env") or device.get("env") or _env_id()
    device["label"] = flat.get("_env_label", device.get("label", ""))
    device["paths"] = _dict(flat.get("paths")) or device.get("paths", {})
    device["session"] = {**_dict(device.get("session")), "shell": sess.get("shell") or _default_shell()}
    return project, device


def save_config(config, app_root=None):
    """Persist a flat config into the two files (project config.json + device
    ~/.layaider/device.json).

    Fail-safe: if the existing project config exists but cannot be parsed, it is
    copied aside to config.json.corrupt and ConfigError is raised rather than
    overwriting it (it holds the roster). The device config is regenerable, so a
    failure to write it never fails the save."""
    root = Path(app_root).resolve() if app_root else (_APP_ROOT or DEFAULT_APP_ROOT)
    proj_path = root / CONFIG_FILENAME
    dev_path = _device_config_file()

    base_project = None
    if proj_path.is_file():
        try:
            base_project = json.loads(proj_path.read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            bad = proj_path.with_name(proj_path.name + ".corrupt")
            try:
                shutil.copy2(str(proj_path), str(bad))
            except OSError:
                bad = None
            raise ConfigError(
                "existing %s is unreadable (%s); refusing to overwrite (it holds the "
                "roster)%s" % (proj_path, exc, (" — copied aside to %s" % bad) if bad else ""))

    project, device = _split_flat(config, base_project, dev_path)
    try:
        _atomic_write_json(proj_path, project)
    except OSError as exc:
        raise ConfigError("could not write %s: %s" % (proj_path, exc))
    try:
        dev_path.parent.mkdir(parents=True, exist_ok=True)
        _atomic_write_json(dev_path, device)
    except OSError:
        pass  # device config is regenerable; never fail the save on it
    return str(proj_path)


# --- directory validation (first-run inputs) --------------------------------

def validate_directory(raw, create=True, writable=True):
    """Expand, resolve, and verify a user-entered directory path.

    Unlike core.safe_path (which confines untrusted paths to a workspace),
    this accepts legitimate absolute install / Debian / workspace roots and
    confirms they are usable: it expands ~ and $VARS, creates the directory
    when requested, and tests access.

    `writable=False` checks read access only — for reference roots Layaider
    resolves paths against but never writes to (e.g. the Debian base path,
    which may be `/` and is not writable for a non-root install).
    """
    if not isinstance(raw, str) or not raw.strip():
        raise ConfigError("empty path")
    expanded = os.path.expanduser(os.path.expandvars(raw.strip()))
    path = Path(expanded).resolve()
    if create:
        try:
            path.mkdir(parents=True, exist_ok=True)
        except OSError as exc:
            raise ConfigError("cannot create %s: %s" % (path, exc))
    if not path.is_dir():
        raise ConfigError("not a directory: %s" % path)
    mode = os.R_OK | os.W_OK if writable else os.R_OK
    if not os.access(str(path), mode):
        kind = "read/write" if writable else "read"
        raise ConfigError("no %s permission: %s" % (kind, path))
    return str(path)


# --- active-repository .gitignore guardrail ---------------------------------

def _run_git(args, cwd):
    try:
        return subprocess.run(
            args, cwd=str(cwd), shell=False,
            capture_output=True, text=True, timeout=8,
        )
    except (OSError, subprocess.SubprocessError):
        return None


def _git_toplevel(cwd):
    res = _run_git(["git", "rev-parse", "--show-toplevel"], cwd=cwd)
    if res is not None and res.returncode == 0:
        out = (res.stdout or "").strip()
        return out or None
    return None


def _isolation_block(rel):
    return "\n".join([
        GITIGNORE_BEGIN,
        "/%s/" % str(rel).strip("/"),
        ".layaider/",
        ".aider.conf.yml",
        ".aider.chat.history.md",
        ".aider.input.history",
        GITIGNORE_END,
        "",
    ])


def protect_parent_gitignore(install_path):
    """Append an isolation block to an enclosing repository's .gitignore.

    Runs `git rev-parse --show-toplevel` from inside install_path. If a repo
    strictly above the install path is found (including a root checkout at /),
    Layaider's subtree plus its runtime artifacts are excluded so the parent
    repo never tracks them. The write is idempotent via marker comments and
    never raises: a permission failure (e.g. /.gitignore owned by root) is
    reported, not fatal.
    """
    install = Path(install_path).resolve()
    top = _git_toplevel(install)
    if not top:
        return {"nested": False, "wrote": False, "toplevel": None}
    top_path = Path(top).resolve()
    if top_path == install:
        return {"nested": False, "wrote": False, "toplevel": str(top_path)}
    try:
        rel = install.relative_to(top_path)
    except ValueError:
        return {"nested": False, "wrote": False, "toplevel": str(top_path)}

    gi_path = top_path / ".gitignore"
    existing = ""
    if gi_path.is_file():
        try:
            existing = gi_path.read_text(encoding="utf-8", errors="replace")
        except OSError as exc:
            return {"nested": True, "wrote": False, "toplevel": str(top_path),
                    "error": str(exc)}
    if GITIGNORE_BEGIN in existing:
        return {"nested": True, "wrote": False, "toplevel": str(top_path),
                "already": True}
    sep = "" if (existing == "" or existing.endswith("\n")) else "\n"
    try:
        gi_path.write_text(existing + sep + "\n" + _isolation_block(rel),
                           encoding="utf-8")
    except OSError as exc:
        return {"nested": True, "wrote": False, "toplevel": str(top_path),
                "error": str(exc)}
    return {"nested": True, "wrote": True, "toplevel": str(top_path),
            "ignored": str(rel)}


# --- first-time initialization ----------------------------------------------

def run_first_time_init(app_root=None, interactive=True, answers=None):
    """Establish the workspace layout and serialize config.json.

    answers: optional dict pre-supplying any of install_path,
    debian_base_path, git_workspace_root. When interactive is False and an
    answer is absent, the documented default is used. This keeps the routine
    drivable from tests without stdin.
    """
    root = Path(app_root).resolve() if app_root else DEFAULT_APP_ROOT
    answers = answers or {}
    cfg = _clone(DEFAULT_CONFIG)
    cfg["session"]["shell"] = _default_shell()   # platform default, not the hardcoded bash

    def ask(key, prompt, default):
        if answers.get(key) is not None:
            return str(answers[key])
        if not interactive:
            return default
        try:
            value = input("%s [%s]: " % (prompt, default)).strip()
        except EOFError:
            value = ""
        return value or default

    install_raw = ask(
        "install_path",
        "Enter Layaider source installation root directory",
        str(root),
    )
    install_path = validate_directory(install_raw, create=True)
    termux = native_termux()
    if termux:
        # Android may deny read access to /. This legacy field is diagnostic only.
        previous = _dict(_dict(_read_device(_device_config_file())).get("paths"))
        debian_base = previous.get("debian_base_path") or "/"
        workspace_default = previous.get("git_workspace_root") or _termux_workspace(install_path)
    else:
        debian_raw = ask(
            "debian_base_path",
            "Enter the absolute host path for the Debian/proot root filesystem",
            "/",
        )
        debian_base = validate_directory(debian_raw, create=False, writable=False)
        workspace_default = str(Path.home() / "layaider-projects")
    workspace_raw = ask(
        "git_workspace_root",
        "Enter default target directory for managed Git workspace projects",
        workspace_default,
    )

    workspace_root = validate_directory(workspace_raw, create=True)

    cfg["paths"]["install_path"] = install_path
    cfg["paths"]["debian_base_path"] = debian_base
    cfg["paths"]["git_workspace_root"] = workspace_root
    cfg["paths"]["state_dir"] = validate_directory(
        cfg["paths"]["state_dir"], create=True)

    # Optional identity capture. Skippable; only assists GitHub Sync setup and is
    # stored locally (never committed). Empty answers (and tests) skip it.
    if interactive and not any(answers.get(k) is not None for k in ("git_name", "git_email", "github_user")):
        print("")
        print("Optional — GitHub details (press Enter to skip any; used only to")
        print("pre-fill Sync setup, stored only on this device, never committed):")
    gname = ask("git_name", "  Your name (for git commits)", "")
    gemail = ask("git_email", "  Your email (for git commits)", "")
    ghuser = ask("github_user", "  Your GitHub username", "")
    cfg["identity"] = {"name": gname, "email": gemail, "github_user": ghuser}
    if (gname or gemail) and shutil.which("git"):
        if gname:
            subprocess.run(["git", "config", "--global", "user.name", gname], shell=False)
        if gemail:
            subprocess.run(["git", "config", "--global", "user.email", gemail], shell=False)

    # Self-repo hygiene (isolating Layaider inside an enclosing checkout) is only
    # for people developing Layaider itself. End users install it as an appliance
    # and never push it, so this never runs for them.
    if app_mode(install_path) == "dev":
        guard = protect_parent_gitignore(install_path)
    else:
        guard = {"nested": False, "skipped": "user mode"}

    config_path = save_config(cfg, app_root=install_path)

    if interactive:
        print("")
        print("Layaider configured.")
        print("  config:        %s" % config_path)
        print("  install:       %s" % install_path)
        if not termux:
            print("  debian base:   %s" % debian_base)
        print("  workspace:     %s" % workspace_root)
        print("  state dir:     %s" % cfg["paths"]["state_dir"])
        if guard.get("wrote"):
            print("  parent guard:  isolated %s in %s/.gitignore" % (
                guard["ignored"], guard["toplevel"]))
        elif guard.get("nested") and guard.get("error"):
            print("  parent guard:  nested in %s but .gitignore not writable (%s)" % (
                guard["toplevel"], guard["error"]))
    return cfg


# --- runtime accessors, repo state ------------------------------------------
# Consumed by the Phase 2 modules (core, git, session, storage, api) in place
# of the legacy global CONFIG dict and module-level repo-state globals.

_CONFIG_CACHE = None
_active_repo = None
# The directory config.json was loaded from — where later writes (catalog, label)
# must go back to. Set by load_config; falls back to DEFAULT_APP_ROOT.
_APP_ROOT = None


def get_config():
    global _CONFIG_CACHE
    if _CONFIG_CACHE is None:
        cfg, _ = load_config()
        _CONFIG_CACHE = cfg
    return _CONFIG_CACHE


def set_config(cfg):
    global _CONFIG_CACHE, _active_repo
    _CONFIG_CACHE = cfg
    _active_repo = None


def set_app_root(path):
    """Point later config writes (catalog, env label) at ``path``. Called by
    load_config in production; tests use it to keep writes inside a temp dir."""
    global _APP_ROOT
    _APP_ROOT = Path(path)


def _persist_config_safe(cfg):
    """Best-effort persist of the in-memory config; never raises into a caller
    (a repo selection must not fail because the config couldn't be written)."""
    try:
        save_config(cfg)
        return True
    except Exception:
        return False


def _expand(value):
    return os.path.expanduser(os.path.expandvars(value)) if value else value


def server_host():
    return get_config()["server"]["host"]


def server_port():
    return int(get_config()["server"]["port"])


def current_env():
    """The resolved environment id for this device (e.g. ``windows-IOLAP``)."""
    return get_config().get("_env") or _env_id()


def env_label():
    """The user-set friendly name for the current environment, or "" if none."""
    return get_config().get("_env_label", "")


def known_environments():
    """Environments Layaider has seen — this device plus every environment tagged
    on a roster entry. The roster travels with the project config, so a repo added
    from another device surfaces that environment here. Drives the multi-environment
    indicator and the label UI."""
    seen = {}
    seen[current_env()] = env_label()
    for e in (_dict(get_config().get("repos")).get("list") or []):
        if isinstance(e, dict):
            for ev in _dict(e.get("paths")):   # roster entries key their access paths by env
                if ev:
                    seen.setdefault(ev, "")
    return [{"env": k, "label": v} for k, v in seen.items()]


def set_env_label(label):
    """Rename the current environment (a friendly name for this device). Persisted
    to the device config only."""
    cfg = get_config()
    cfg["_env_label"] = (label or "").strip()
    save_config(cfg)
    return True


def session_name():
    return get_config()["session"]["name"]


def session_shell():
    return shlex.split(get_config()["session"]["shell"] or "bash -lic")


def session_engine():
    # The runner behind the session interface — the native aider adapter.
    return (get_config()["session"].get("engine") or "aider").strip()


def scan_depth():
    return int(get_config()["repos"].get("scan_depth", 2))


def stub_max_lines():
    return int(get_config()["scan"]["stub_max_lines"])


def stub_exts():
    return tuple(get_config()["scan"]["stub_exts"])


def install_path():
    return get_config()["paths"]["install_path"] or str(DEFAULT_APP_ROOT)


def debian_base_path():
    return get_config()["paths"]["debian_base_path"] or "/"


def git_workspace_root():
    return _expand(get_config()["paths"]["git_workspace_root"]) or (
        _termux_workspace(install_path()) if native_termux() else str(Path.home()))


def repository_path(raw, *, clone=False):
    """Resolve short names in the workspace, keeping explicit paths and desktop selection."""
    if not isinstance(raw, str) or not raw.strip() or any(ord(c) < 32 for c in raw):
        raise ConfigError("Enter a repository folder.")
    try:
        path = Path(raw).expanduser()
        if path.is_absolute() or (not clone and not native_termux()):
            return str(path)
        if path.anchor or not path.parts or ".." in path.parts:
            raise ConfigError("Choose a project folder under the Git workspace.")
        base = Path(git_workspace_root()).resolve()
        candidate = base / path
        target = candidate.resolve()
        if base not in target.parents:
            raise ConfigError("The relative project path leaves the Git workspace.")
        if any(part.lower() == ".git" for part in path.parts + target.relative_to(base).parts):
            raise ConfigError("Choose a folder outside Git metadata.")
        # A clone must fail if a directory entry already exists, even a dangling symlink.
        return str(candidate if clone else target)
    except (OSError, RuntimeError, ValueError) as exc:
        raise ConfigError("Cannot resolve the repository folder.") from exc


def state_dir():
    path = Path(_expand(get_config()["paths"]["state_dir"]) or str(Path.home() / ".layaider"))
    try:
        path.mkdir(parents=True, exist_ok=True)
    except OSError:
        pass
    return path


def public_dir():
    # /public is the sole webroot (frontend moved there in Phase 3). safe_path
    # confines all static requests inside it; if it is missing the static
    # engine returns 404 rather than exposing the install tree.
    return (Path(install_path()) / "public").resolve()


def live_log():
    return state_dir() / "aider_live.log"


def live_meta():
    return state_dir() / "aider_live.meta"


def active_repo_file():
    return state_dir() / "active_repo"


def extra_repos_file():
    return state_dir() / "repos_extra"


def is_git_repo(p):
    # An empty/falsy path must be False: Path("")/".git" is the RELATIVE ".git",
    # which would resolve against the server's cwd (the Layaider checkout has a
    # .git) and wrongly report a repo. Guard it explicitly.
    if not p:
        return False
    try:
        return (Path(p) / ".git").exists()
    except Exception:
        return False


def extra_repos():
    try:
        return [ln.strip() for ln in extra_repos_file().read_text().splitlines() if ln.strip()]
    except Exception:
        return []


def _repo_name(p):
    return os.path.basename(str(p).rstrip("/\\")) or str(p)


def _new_repo_id(name):
    """A short, stable, readable id for a roster entry: <name-slug>-<4hex>."""
    import secrets
    slug = re.sub(r"[^a-z0-9]+", "-", (name or "repo").lower()).strip("-")[:24] or "repo"
    return "%s-%s" % (slug, secrets.token_hex(2))


def _upgrade_roster(project):
    """Convert an old flat roster [{path,name,env}] to the grouped form
    [{id,name,paths:{env:path}}] (one entry per PHYSICAL project). Returns True if
    anything changed. Each flat row becomes its own entry — cross-env grouping is a
    later, explicit user association, never inferred."""
    lst = _dict(project.get("repos")).get("list") or []
    if not any(isinstance(e, dict) and "path" in e and "paths" not in e for e in lst):
        return False
    out = []
    for e in lst:
        if not isinstance(e, dict):
            continue
        if "paths" in e:
            out.append(e)
            continue
        p = e.get("path")
        if not p:
            continue
        out.append({"id": e.get("id") or _new_repo_id(e.get("name") or _repo_name(p)),
                    "name": e.get("name") or _repo_name(p),
                    "paths": {e.get("env") or _env_id(): str(p)}})
    project.setdefault("repos", {})["list"] = out
    return True


def managed_repos():
    """The persisted repo ROSTER (config repos.list): one entry per PHYSICAL project,
    each with its access path per environment (`{env: path}`). It travels with the
    project config, so every device knows the same projects; a project is reached on
    a given device via its path for that environment."""
    out = []
    for e in (_dict(get_config().get("repos")).get("list") or []):
        if not isinstance(e, dict):
            continue
        paths = {k: str(v) for k, v in _dict(e.get("paths")).items() if v}
        if not (e.get("id") or paths):
            continue
        nm = e.get("name") or _repo_name(next(iter(paths.values()), ""))
        out.append({"id": e.get("id") or "", "name": nm, "paths": paths})
    return out


def discover_repos():
    """UI rows for the repo picker: one per roster entry — reachable HERE iff its
    path for this environment is a git repo, else greyed as "not in this
    environment" (with the environments it IS in) — plus live-scanned current-env
    repos not yet in the roster (offered to add)."""
    cur = current_env()
    rows, current_paths = [], set()

    for e in managed_repos():
        paths = e["paths"]
        p = paths.get(cur, "")
        avail = bool(p) and is_git_repo(p)
        if p:
            current_paths.add(str(Path(p).expanduser()))
        rows.append({"id": e["id"], "name": e["name"], "env": cur, "path": p,
                     "available": avail, "onDisk": avail,
                     "envs": sorted(paths.keys()),
                     "otherEnvs": sorted(k for k in paths if k != cur),
                     "discovered": False})

    def scan_add(path):
        rp = str(Path(path).expanduser())
        if rp in current_paths:
            return
        current_paths.add(rp)
        rows.append({"id": "", "name": _repo_name(rp), "env": cur, "path": rp,
                     "available": True, "onDisk": True, "envs": [cur],
                     "otherEnvs": [], "discovered": True})

    def scan(base, depth):
        if depth < 0:
            return
        try:
            for child in sorted(Path(base).iterdir()):
                if not child.is_dir():
                    continue
                name = child.name
                if name == "node_modules" or name.startswith("."):
                    continue
                if is_git_repo(child):
                    scan_add(str(child))
                else:
                    scan(child, depth - 1)
        except Exception:
            pass

    for p in extra_repos():
        if is_git_repo(p):
            scan_add(p)
    raw_ws = (get_config().get("paths", {}) or {}).get("git_workspace_root")
    if raw_ws:
        base = git_workspace_root()
        if is_git_repo(base):
            scan_add(base)
        scan(base, scan_depth())
    return rows


def add_to_catalog(path, env=None, name=None):
    """Add a repo to the roster as a NEW physical project under this environment. If
    an entry already has this path for this env, no-op. Returns the entry id."""
    if not path:
        return None
    rp = str(Path(path).expanduser())
    env = env or current_env()
    cfg = get_config()
    lst = _dict(cfg.setdefault("repos", {})).setdefault("list", [])
    for e in lst:
        if isinstance(e, dict) and _dict(e.get("paths")).get(env) == rp:
            return e.get("id")
    rid = _new_repo_id(name or _repo_name(rp))
    lst.append({"id": rid, "name": name or _repo_name(rp), "paths": {env: rp}})
    _persist_config_safe(cfg)
    return rid


def associate_path(entry_id, path, env=None):
    """Link a local path to an EXISTING roster entry as this environment's access
    path — declaring "this is the same physical project as <entry>" (e.g. the phone's
    /root/proj is the same files Windows reaches at Z:\\root\\proj)."""
    if not entry_id or not path:
        return False
    rp = str(Path(path).expanduser())
    env = env or current_env()
    cfg = get_config()
    for e in _dict(cfg.setdefault("repos", {})).setdefault("list", []):
        if isinstance(e, dict) and e.get("id") == entry_id:
            e.setdefault("paths", {})[env] = rp
            _persist_config_safe(cfg)
            return True
    return False


def remove_from_catalog(ref, env=None):
    """Remove from the roster (files untouched). `ref` is a roster id or a path. With
    env given, drop only that environment's access path (and the whole entry when no
    paths remain); otherwise drop the whole matching entry."""
    if not ref:
        return False
    rp = str(Path(ref).expanduser())
    cfg = get_config()
    repos = cfg.setdefault("repos", {})
    out = []
    for e in (repos.get("list") or []):
        if not isinstance(e, dict):
            continue
        paths = _dict(e.get("paths"))
        if not (e.get("id") == ref or rp in paths.values()):
            out.append(e)
            continue
        if env is not None:
            paths.pop(env, None)
            e["paths"] = paths
            if paths:
                out.append(e)          # keep the entry — other environments remain
        # env is None -> drop the whole entry
    repos["list"] = out
    _persist_config_safe(cfg)
    return True


_request_repo = ContextVar("request_repo", default=None)


@contextmanager
def repository_snapshot():
    """Bind a request's paths and Git subprocesses to one selection.

    The HTTP handler is threaded. A selection in another tab can change the
    global pointer between validation and the final filesystem or Git call.
    Even an empty selection must remain empty for the whole operation.
    """
    repo = active_repo()
    token = _request_repo.set(repo)
    try:
        yield repo
    finally:
        _request_repo.reset(token)


def active_repo():
    """The repository the user has selected on THIS environment, or "" if none.

    The selection is remembered per environment via ``state_dir/active_repo``
    (state_dir is per-environment, so each device restores its own last repo).
    It is NEVER auto-picked from discovery at boot: the app runs with no repo by
    default and the selection is applied after load, as a normal handler action.
    """
    global _active_repo
    pinned = _request_repo.get()
    if pinned is not None:
        return pinned
    if _active_repo and is_git_repo(_active_repo):
        return _active_repo
    try:
        saved = active_repo_file().read_text().strip()
        if saved and is_git_repo(saved):
            _active_repo = saved
            return _active_repo
    except Exception:
        pass
    return ""


def has_active_repo():
    """Whether a valid repository is currently selected on this environment."""
    return bool(active_repo())


def set_active(path):
    global _active_repo
    if not path:
        return False
    rp = str(Path(path).expanduser())
    if not is_git_repo(rp):
        return False
    _active_repo = rp
    if rp not in {r["path"] for r in discover_repos()}:
        ex = extra_repos()
        ex.append(rp)
        try:
            extra_repos_file().write_text("\n".join(ex))
        except Exception:
            pass
    try:
        active_repo_file().write_text(rp)
    except Exception:
        pass
    return True


def forget_repo(path):
    """Drop a repo from Layaider's managed list (files untouched). Clears the
    active selection if it pointed here."""
    global _active_repo
    rp = str(Path(path).expanduser())
    ex = [p for p in extra_repos() if str(Path(p).expanduser()) != rp]
    try:
        extra_repos_file().write_text("\n".join(ex) + ("\n" if ex else ""))
    except Exception:
        pass
    if _active_repo and str(Path(_active_repo).expanduser()) == rp:
        _active_repo = None
        try:
            active_repo_file().unlink()
        except Exception:
            pass
    return True




if __name__ == "__main__":
    # Allow running the first-time setup standalone before the Phase 2 server
    # entry point (main.py) exists: python3 src/config.py
    existing_cfg, is_configured = load_config()
    if is_configured and "--force" not in sys.argv:
        print("Already configured. Re-run with --force to reconfigure.")
    else:
        run_first_time_init(interactive=True)
