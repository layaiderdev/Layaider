#!/usr/bin/env python3
"""Layaider security scanner (user-facing).

The in-app generalization of the release-readiness scanner (scripts/public_check.sh):
scans a repository's shippable files for the *user's own* personal details plus a
built-in set of generic secret/key patterns, so a user can catch a name, email,
handle, old project name, token, or private key before it is published.

Two hard rules mirror the rest of Layaider's security model:

  * Confinement — every file read goes through core.safe_path against the repo
    root, so a scan can never escape the repo it targets (symlink escapes are
    caught by the containment test, same as everywhere else).

  * Authorization gate — a repo must be *explicitly authorized* by the user
    before it can be scanned. The default scope is the one selected repo; scanning
    *all* discovered repos is a separate opt-in ("scanAll") the user must agree to.
    A scan of an un-authorized path is refused (403), never performed. Only repos
    Layaider already manages (discovered or the active repo) can be authorized, so
    the gate can never be pointed at an arbitrary filesystem location.

State lives entirely under config.state_dir(), owned by Layaider, never touching
any other tool's config:

    scan.json   { needles: [...], authorized: [repoPath, ...], scanAll: bool }

The user's personal needles ARE the "config file" — they are edited in the
Security tab (one per line) and stored here, on-device, never committed.
"""

import os
import re

import config
import core

# --- built-in generic secret/key patterns (safe to ship — no real values) ----
# Friendly name -> compiled regex. Ported from scripts/public_check.sh and kept
# in sync with it; these never contain a real secret, only shapes.
_SECRET_SPECS = [
    ("GitHub token",            r"gh[pousr]_[A-Za-z0-9]{20,}"),
    ("GitHub fine-grained PAT", r"github_pat_[A-Za-z0-9_]{20,}"),
    ("OpenAI / OpenRouter key", r"sk-(?:or-v1-)?[A-Za-z0-9]{20,}"),
    ("AWS access key id",       r"AKIA[0-9A-Z]{16}"),
    ("Slack token",             r"xox[baprs]-[A-Za-z0-9-]{10,}"),
    ("Google API key",          r"AIza[0-9A-Za-z_\-]{35}"),
    ("Private key block",       r"-----BEGIN [A-Z ]*PRIVATE KEY-----"),
]
_SECRET_RES = [(name, re.compile(pat)) for name, pat in _SECRET_SPECS]

# Any dotted quad; loopback / wildcard are filtered out and the rest classified
# private-vs-public so a LAN address isn't reported as a public leak.
_IP_RE = re.compile(r"\b(?:\d{1,3}\.){3}\d{1,3}\b")

# Bounds — a scan is synchronous within one request, so keep it cheap and safe on
# a phone: cap files, per-file bytes, and total findings per repo.
_MAX_FILES = 5000
_MAX_BYTES = 2 * 1024 * 1024
_MAX_FINDINGS = 300

DEFAULT = {"needles": [], "authorized": [], "scanAll": False}


# --- registry ----------------------------------------------------------------

def registry_path():
    return config.state_dir() / "scan.json"


def _load():
    data = core.read_json(registry_path(), {})
    if not isinstance(data, dict):
        data = {}
    needles = data.get("needles")
    authorized = data.get("authorized")
    return {
        "needles": [str(n) for n in needles] if isinstance(needles, list) else [],
        "authorized": [str(p) for p in authorized] if isinstance(authorized, list) else [],
        "scanAll": bool(data.get("scanAll")),
    }


def _save(data):
    return core.write_json_secure(registry_path(), data)


def _norm(p):
    """Normalize a repo path for comparison: expand ~, then canonicalize with
    realpath so symlinked/relative spellings of the same repo compare equal. Both
    the authorized set and the scan targets go through here (and comparisons
    re-normalize both sides), so authorization and scanning share one resolved key."""
    if not p or not isinstance(p, str):
        return ""
    s = os.path.expanduser(p.strip())
    try:
        return os.path.realpath(s) or "/"
    except OSError:
        return s.rstrip("/") or "/"


def _known_repos():
    """Repos Layaider manages: discovered repos + the active repo. The ONLY paths
    that may be authorized or reached by a scan-all — never an arbitrary path."""
    out = {}
    try:
        for r in config.discover_repos():
            pth = r.get("path")
            if not pth:              # roster rows unreachable in this env have path=""
                continue
            out[_norm(pth)] = r.get("name") or os.path.basename(pth.rstrip("/"))
    except Exception:
        pass
    try:
        ar = config.active_repo()
        if ar:
            out.setdefault(_norm(ar), os.path.basename(ar.rstrip("/")) or ar)
    except Exception:
        pass
    return out


def snapshot():
    """State for the Security tab: needles, the scan-all opt-in, and each managed
    repo with whether it is authorized + which one is active."""
    data = _load()
    known = _known_repos()
    authorized = set(_norm(p) for p in data["authorized"])
    try:
        active = _norm(config.active_repo())
    except Exception:
        active = ""
    repos = []
    for path, name in sorted(known.items(), key=lambda kv: kv[1].lower()):
        repos.append({
            "path": path, "name": name,
            "authorized": path in authorized,
            "active": path == active,
        })
    return {
        "needles": data["needles"],
        "scanAll": data["scanAll"],
        "repos": repos,
        "patterns": [name for name, _ in _SECRET_RES],
        "needleCount": len(data["needles"]),
    }


# --- editing (needles / authorization / scan-all opt-in) ---------------------

def set_needles(needles):
    if not isinstance(needles, list):
        return 400, {"ok": False, "error": "needles must be a list"}
    clean, seen = [], set()
    for n in needles:
        s = str(n).strip()
        if s and s not in seen:
            seen.add(s)
            clean.append(s[:200])
    data = _load()
    data["needles"] = clean[:500]
    _save(data)
    return 200, {"ok": True, "needleCount": len(data["needles"])}


def set_scan_all(agree):
    data = _load()
    data["scanAll"] = bool(agree)
    _save(data)
    return 200, {"ok": True, "scanAll": data["scanAll"]}


def authorize(path, allow):
    """Add/remove a repo from the authorized set. Only a *known* repo (discovered
    or active) may be authorized — the gate can never be aimed at an arbitrary
    path."""
    p = _norm(path)
    if not p:
        return 400, {"ok": False, "error": "no path"}
    if allow and p not in _known_repos():
        return 400, {"ok": False, "error": "unknown repo",
                     "detail": "only repos Layaider manages can be authorized"}
    data = _load()
    cur = [q for q in data["authorized"] if _norm(q) != p]
    if allow:
        cur.append(p)
    data["authorized"] = cur
    _save(data)
    return 200, {"ok": True, "authorized": allow, "path": p}


# --- scanning ----------------------------------------------------------------

def _mask(s):
    s = str(s)
    if len(s) <= 4:
        return (s[:1] or "") + "…"
    return s[:4] + "…"


def _ip_kind(ip):
    try:
        octs = [int(x) for x in ip.split(".")]
    except ValueError:
        return None
    if len(octs) != 4 or any(o > 255 for o in octs):
        return None
    a, b = octs[0], octs[1]
    if a == 127 or ip == "0.0.0.0":
        return None  # loopback / wildcard — not a leak
    if a == 10 or (a == 192 and b == 168) or (a == 172 and 16 <= b <= 31) or a == 169:
        return "private IP"
    return "external IP"


def _compile_needle(n):
    """A needle is a literal substring by default; an `re:` prefix makes it a
    regex. Bad regexes are treated as literals rather than failing the scan."""
    if n.startswith("re:"):
        try:
            return ("regex", re.compile(n[3:]))
        except re.error:
            pass
    return ("literal", n.lower())


def _shippable_files(root):
    """Files a scan should look at: everything git would publish plus untracked,
    working files — but NOT what .gitignore already drops (secrets living in
    ignored files are, by design, not shippable). Falls back to a plain walk for
    a non-git directory."""
    if config.is_git_repo(root):
        out = core.sh(["git", "ls-files", "--cached", "--others",
                       "--exclude-standard"], cwd=root)
        if out is not None:
            return [ln for ln in out.splitlines() if ln.strip()][:_MAX_FILES]
    files = []
    skip = {".git", "node_modules", "__pycache__", ".layaider"}
    for base, dirs, names in os.walk(root):
        dirs[:] = [d for d in dirs if d not in skip]
        for nm in names:
            rel = os.path.relpath(os.path.join(base, nm), root)
            files.append(rel.replace("\\", "/"))
            if len(files) >= _MAX_FILES:
                return files
    return files


def scan_repo(root, needles):
    """Scan one repo's shippable files. Returns (findings, meta). Never raises for
    a single unreadable file; the whole call is confined to `root` by safe_path."""
    compiled = [(n, _compile_needle(n)) for n in needles]
    findings = []
    files_scanned = 0
    truncated = False
    for rel in _shippable_files(root):
        if len(findings) >= _MAX_FINDINGS:
            truncated = True
            break
        try:
            fp = core.safe_path(root, rel)
        except core.PathValidationError:
            continue  # symlink/escape — refuse silently, stay inside the repo
        if fp is None or not fp.is_file():
            continue
        try:
            raw = fp.read_bytes()[:_MAX_BYTES]
        except OSError:
            continue
        if b"\x00" in raw[:8192]:
            continue  # binary
        files_scanned += 1
        text = raw.decode("utf-8", "replace")
        for i, line in enumerate(text.splitlines(), 1):
            low = line.lower()
            # 1. personal needles (user-owned strings/patterns)
            for raw_needle, (kind, matcher) in compiled:
                hit = (matcher in low) if kind == "literal" else bool(matcher.search(line))
                if hit:
                    findings.append({"file": rel, "line": i, "kind": "personal",
                                     "label": raw_needle, "sample": ""})
                    break
            # 2. generic secret/key patterns
            for name, rx in _SECRET_RES:
                m = rx.search(line)
                if m:
                    findings.append({"file": rel, "line": i, "kind": "secret",
                                     "label": name, "sample": _mask(m.group(0))})
            # 3. non-local IPs
            for ip in _IP_RE.findall(line):
                k = _ip_kind(ip)
                if k:
                    findings.append({"file": rel, "line": i, "kind": "ip",
                                     "label": k, "sample": ip})
            if len(findings) >= _MAX_FINDINGS:
                truncated = True
                break
    return findings[:_MAX_FINDINGS], {"filesScanned": files_scanned, "truncated": truncated}


def run(scope, path):
    """Run a scan under the authorization gate.

    scope "repo": `path` must be an authorized repo, else 403.
    scope "all":  requires the scanAll opt-in, else 403; scans every managed repo.
    """
    data = _load()
    known = _known_repos()
    if scope == "all":
        if not data["scanAll"]:
            return 403, {"ok": False, "error": "scan-all not authorized",
                         "detail": "enable 'scan all repos' first"}
        targets = sorted(known.items(), key=lambda kv: kv[1].lower())
    else:
        p = _norm(path)
        if not p:
            return 400, {"ok": False, "error": "no repo path"}
        if p not in set(_norm(q) for q in data["authorized"]):
            return 403, {"ok": False, "error": "repo not authorized",
                         "detail": "allow this repo before scanning it"}
        if not (config.is_git_repo(p) or os.path.isdir(p)):
            return 400, {"ok": False, "error": "not a directory: %s" % p}
        targets = [(p, known.get(p, os.path.basename(p.rstrip("/")) or p))]
    results = []
    for repo_path, name in targets:
        if not (config.is_git_repo(repo_path) or os.path.isdir(repo_path)):
            continue
        findings, meta = scan_repo(repo_path, data["needles"])
        results.append({
            "path": repo_path, "name": name,
            "findings": findings,
            "count": len(findings),
            "filesScanned": meta["filesScanned"],
            "truncated": meta["truncated"],
            "clean": len(findings) == 0,
        })
    total = sum(r["count"] for r in results)
    return 200, {"ok": True, "scope": scope, "results": results,
                 "repos": len(results), "total": total}


# --- dispatch ----------------------------------------------------------------

def do_scan(action, body):
    body = body or {}
    if action == "run":
        return run(body.get("scope", "repo"), body.get("path"))
    if action == "authorize":
        return authorize(body.get("path"), bool(body.get("allow")))
    if action == "needles":
        return set_needles(body.get("needles"))
    if action == "scan-all":
        return set_scan_all(bool(body.get("agree")))
    return 400, {"ok": False, "error": "unknown action"}
