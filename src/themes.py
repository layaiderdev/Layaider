#!/usr/bin/env python3
"""Named palettes. Version 2 records both resolved colours and explicit overrides."""
import json
import os
from pathlib import Path
import re
import tempfile
from threading import Lock

import config

THEME_VERSION = 2
_PRESETS = ("harbour", "dark", "paper", "midnight", "ember", "meadow")
_NAME_RE = re.compile(r"[A-Za-z0-9 _-]{1,60}")
_COLOUR_RE = re.compile(r"#[a-fA-F0-9]{6}(?:[a-fA-F0-9]{2})?")
_PALETTE = Path(__file__).resolve().parent.parent / "public" / "palette.js"
_WRITE_LOCK = Lock()


def themes_dir():
    return config.state_dir() / "themes"


def _safe_name(name):
    name = name.strip() if isinstance(name, str) else ""
    return name if _NAME_RE.fullmatch(name) else None


def _path(name):
    return themes_dir() / (name + ".json")


def _keys():
    """Read the exact JS registry without executing JavaScript."""
    data = _PALETTE.read_text(encoding="utf-8")
    _, sep, payload = data.partition("window.HARBOUR_PALETTE")
    _, assignment, values = payload.partition("=")
    if not sep or not assignment:
        raise ValueError("Missing palette registry.")
    registry, _end = json.JSONDecoder().raw_decode(values.lstrip())
    if not isinstance(registry, dict) or "--bg" not in registry:
        raise ValueError("Invalid palette registry.")
    return registry.keys()


def _clean_tokens(tokens):
    """Never allow arbitrary CSS declarations or non-colour settings."""
    if not isinstance(tokens, dict):
        return {}
    allowed = _keys()
    return {k: v for k, v in tokens.items()
            if k in allowed and isinstance(v, str) and _COLOUR_RE.fullmatch(v)}


def _validate(data, name, version):
    if type(version) is not int or version not in (1, THEME_VERSION):
        raise ValueError("Unsupported theme version.")
    tokens = data.get("tokens")
    clean = _clean_tokens(tokens)
    if not clean:
        raise ValueError("No valid colours found.")
    result = {"name": name, "version": version, "tokens": clean}
    if version == 1:
        # The original editor saved a flat map of colours. Retain all supported
        # entries in memory without changing the user's file on disk.
        result["ignored"] = len(tokens) - len(clean)
    else:
        preset = data.get("preset", "harbour")
        explicit = data.get("overrides", list(clean))
        if len(clean) != len(tokens):
            raise ValueError("Unknown colour or invalid hex value.")
        if preset not in _PRESETS:
            raise ValueError("Unknown theme preset.")
        if not isinstance(explicit, list) or len(explicit) > len(clean) or any(
                not isinstance(k, str) or k not in clean for k in explicit):
            raise ValueError("Invalid theme overrides.")
        result.update(preset=preset, overrides=list(dict.fromkeys(explicit)))
    return result


def list_themes():
    d = themes_dir()
    out = []
    if d.is_dir():
        for p in sorted(d.glob("*.json")):
            if not _safe_name(p.stem) or p.stem != p.stem.strip() or p.is_symlink():
                continue
            try:
                data = json.loads(p.read_text(encoding="utf-8"))
            except (OSError, ValueError, RecursionError):
                continue
            if isinstance(data, dict) and isinstance(data.get("tokens"), dict):
                version = data.get("version", 1)
                out.append({"name": p.stem, "version": version if type(version) is int else 0,
                            "tokens": len(data["tokens"])})
    return {"ok": True, "themes": out, "version": THEME_VERSION}


def read_theme(name):
    n = _safe_name(name)
    if not n:
        return {"ok": False, "error": "Invalid theme name."}
    p = _path(n)
    if p.is_symlink() or not p.is_file():
        return {"ok": False, "error": "Theme not found."}
    try:
        obj = json.loads(p.read_text(encoding="utf-8"))
        if not isinstance(obj, dict):
            raise ValueError("Malformed theme.")
        return {"ok": True, "theme": _validate(obj, n, obj.get("version", 1))}
    except (OSError, ValueError, RecursionError) as exc:
        return {"ok": False, "error": "Cannot read theme. " + str(exc)}


def _write_theme(obj, replace):
    d = themes_dir()
    d.mkdir(parents=True, exist_ok=True)
    dest = _path(obj["name"])
    if dest.is_symlink() or (dest.exists() and not replace):
        raise FileExistsError
    if dest.exists():
        current = read_theme(obj["name"])
        if not current["ok"] or current["theme"]["version"] != THEME_VERSION:
            raise ValueError("Choose a new name to keep the original theme.")
    fd, tmp = tempfile.mkstemp(dir=d)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(obj, handle, indent=2)
        os.replace(tmp, dest)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def do_themes(body):
    if not isinstance(body, dict) or body.get("op") not in ("save", "delete"):
        return 400, {"ok": False, "error": "Unknown theme action."}
    name = _safe_name(body.get("name"))
    if not name:
        return 400, {"ok": False, "error": "Use 1–60 letters, digits, spaces, hyphens or underscores."}
    try:
        if body["op"] == "delete":
            path = _path(name)
            with _WRITE_LOCK:
                if path.is_file() and not path.is_symlink():
                    path.unlink()
        else:
            # Older clients lack the version field and used best-effort filtering.
            # V2 rejects invalid values rather than silently saving a partial palette.
            if "version" not in body:
                body = {"tokens": _clean_tokens(body.get("tokens")), "preset": "dark"}
            elif type(body["version"]) is not int or body["version"] != THEME_VERSION:
                raise ValueError("Unsupported theme version.")
            obj = _validate(body, name, THEME_VERSION)
            with _WRITE_LOCK:
                _write_theme(obj, body.get("replace") is True)
    except FileExistsError:
        return 409, {"ok": False, "error": "This theme already exists. Choose a new name or confirm replacement."}
    except ValueError as exc:
        return 400, {"ok": False, "error": str(exc)}
    except OSError as exc:
        return 500, {"ok": False, "error": str(exc)}
    return 200, {"ok": True, "name": name}
