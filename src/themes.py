#!/usr/bin/env python3
"""Layaider named theme storage: one JSON file per theme under state_dir/themes,
so themes are shareable "packs". Each file carries a version + token map. Names are
sanitized to a safe charset before ever touching the filesystem (no path traversal).
The live per-device colour override is a client concern (localStorage); this module
only handles the explicitly-saved, named themes.
"""

import os
import re
import json

import config

THEME_VERSION = 1
# Names map 1:1 to <name>.json — restrict to a safe charset so a name can never
# escape the themes directory (no '/', '\\', '.', '..', etc.).
_NAME_RE = re.compile(r"^[A-Za-z0-9 _-]{1,60}$")


def themes_dir():
    return config.state_dir() / "themes"


def _safe_name(name):
    name = (name or "").strip()
    return name if _NAME_RE.match(name) else None


def _path(name):
    return themes_dir() / (name + ".json")


def list_themes():
    d = themes_dir()
    out = []
    if d.is_dir():
        for p in sorted(d.glob("*.json")):
            try:
                obj = json.loads(p.read_text())
            except Exception:
                continue
            if isinstance(obj, dict):
                out.append({"name": obj.get("name") or p.stem,
                            "version": obj.get("version"),
                            "tokens": len(obj.get("tokens") or {})})
    return {"ok": True, "themes": out, "version": THEME_VERSION}


def read_theme(name):
    n = _safe_name(name)
    if not n:
        return {"ok": False, "error": "invalid name"}
    p = _path(n)
    if not p.is_file():
        return {"ok": False, "error": "not found"}
    try:
        obj = json.loads(p.read_text())
    except Exception as e:
        return {"ok": False, "error": "unreadable: %s" % e}
    if not isinstance(obj, dict):
        return {"ok": False, "error": "malformed theme"}
    return {"ok": True, "theme": obj}


def _clean_tokens(tokens):
    """Keep only plausible token entries: a CSS custom-property key (starts with --)
    mapped to a short single-line string value."""
    clean = {}
    if isinstance(tokens, dict):
        for k, v in tokens.items():
            if (isinstance(k, str) and k.startswith("--") and len(k) <= 64
                    and isinstance(v, str) and 0 < len(v) <= 32
                    and "\n" not in v and "\r" not in v):
                clean[k] = v
    return clean


def do_themes(body):
    op = body.get("op")
    if op == "save":
        n = _safe_name(body.get("name"))
        if not n:
            return 400, {"ok": False, "error": "invalid name (letters, numbers, space, - and _ only; max 60)"}
        clean = _clean_tokens(body.get("tokens"))
        if not clean:
            return 400, {"ok": False, "error": "no valid tokens to save"}
        obj = {"version": THEME_VERSION, "name": n, "tokens": clean}
        try:
            d = themes_dir()
            d.mkdir(parents=True, exist_ok=True)
            tmp = str(_path(n)) + ".tmp"
            with open(tmp, "w") as f:
                f.write(json.dumps(obj, indent=2))
            os.replace(tmp, str(_path(n)))
        except OSError as e:
            return 500, {"ok": False, "error": str(e)}
        return 200, {"ok": True, "name": n}
    if op == "delete":
        n = _safe_name(body.get("name"))
        if not n:
            return 400, {"ok": False, "error": "invalid name"}
        try:
            p = _path(n)
            if p.is_file():
                p.unlink()
        except OSError as e:
            return 500, {"ok": False, "error": str(e)}
        return 200, {"ok": True}
    return 400, {"ok": False, "error": "unknown op"}
