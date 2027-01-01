#!/usr/bin/env python3
"""Layaider git abstraction layer and working-tree browser. Every process
call uses a subprocess argv array with shell=False. Filesystem access is
confined to the active repo through core.safe_path; git pathspec arguments
are validated by valid_file (argv-isolated, repo-confined by git itself).
"""

import base64
import hashlib
import json
import os
import re
import shutil
import shlex
import subprocess
import threading
import tempfile
import urllib.error
import urllib.request
import uuid
from functools import wraps
from pathlib import Path

import config
import vault
import session
import workcopy
import integrity
from core import (safe_path, PathValidationError, sh, sh_full, sh_raw,
                  read_json, write_json_secure)


def safe_fs(rel):
    """Resolve a repo-relative path or return None (preserves the legacy
    None-checking call sites while enforcing core.safe_path)."""
    try:
        return safe_path(_files_root(), rel)
    except PathValidationError:
        return None


HEX = re.compile(r"^[0-9a-fA-F]{4,40}$")

BRANCH_RE = re.compile(r"^[A-Za-z0-9._/-]+$")


def valid_file(f):
    return isinstance(f, str) and f and not f.startswith("-") and ".." not in f.split("/")


# Files that must never be committed. Two scopes:
#   - UNIVERSAL: credential-bearing by convention; refused in *any* repo. The
#     ".env.example" / ".env.sample" style files have different basenames and
#     are intentionally not matched.
#   - SELF-REPO: Layaider's own config/secrets/sentinel. These names are generic
#     elsewhere (a user's project may legitimately track its own config.json),
#     so they are only refused when the active repo *is* the Layaider install.
NEVER_COMMIT_UNIVERSAL = {".env", "keys.list", "master.v1", "git_auth.json", "aider.env"}
NEVER_COMMIT_SELF = {"config.json", "DEV"}


def _is_self_repo():
    try:
        return str(_files_root()) == str(Path(config.install_path()).resolve())
    except Exception:
        return False


# Credential-bearing basenames refused in ANY repo (a safety net against
# accidentally committing secrets through the UI).
NEVER_COMMIT_NAMES = {"id_rsa", "id_dsa", "id_ecdsa", "id_ed25519",
                      ".netrc", "_netrc", ".npmrc", ".pypirc", "credentials"}
_KEY_SUFFIXES = (".pem", ".key", ".pfx", ".p12")


def _commit_block_reason(rel, repo=None):
    """Return a human reason if ``rel`` must never be committed, else None."""
    base = rel.rsplit("/", 1)[-1]
    low = base.lower()
    if base in NEVER_COMMIT_UNIVERSAL or low in NEVER_COMMIT_NAMES:
        return base + " holds credentials and must never be committed"
    if low.endswith(_KEY_SUFFIXES):
        return base + " looks like a private key/certificate and must never be committed"
    # *.env (prod.env, staging.env, …) but allow the safe templates.
    if (low.endswith(".env") or low.startswith(".env.")) and low not in (".env.example", ".env.sample", ".env.template"):
        return base + " looks like an environment/secrets file and must never be committed"
    if base in NEVER_COMMIT_SELF and (_is_self_repo() if repo is None else Path(repo).resolve() == Path(config.install_path()).resolve()):
        return base + " is a Layaider config/secret file and is gitignored in this repo"
    return None


def _protected_in(relpaths):
    """Filter ``relpaths`` to the subset that must never be committed."""
    out = []
    for r in relpaths:
        reason = _commit_block_reason(r)
        if reason:
            out.append({"file": r, "reason": reason})
    return out


def _branch():
    b = sh(["git", "symbolic-ref", "--short", "HEAD"])
    if b:
        return b
    return sh(["git", "rev-parse", "--abbrev-ref", "HEAD"]) or "HEAD"


def _is_work_tree():
    return sh(["git", "rev-parse", "--is-inside-work-tree"]) == "true"


def git_status():
    if not _is_work_tree():
        return {"repo": False}
    branch = _branch()
    last = sh(["git", "log", "-1", "--format=%h%x1f%s"])
    porcelain = sh(["git", "status", "--porcelain"])
    staged = modified = untracked = 0
    if porcelain:
        for line in porcelain.splitlines():
            if not line:
                continue
            if line.startswith("??"):
                untracked += 1
                continue
            x, y = line[0], line[1]
            if x not in (" ", "?"):
                staged += 1
            if y not in (" ", "?"):
                modified += 1
    ahead = behind = None
    ab = sh(["git", "rev-list", "--left-right", "--count", "@{upstream}...HEAD"])
    if ab:
        parts = ab.split()
        if len(parts) == 2:
            behind, ahead = int(parts[0]), int(parts[1])
    h, _, subj = (last or "").partition("\x1f")
    return {
        "repo": True, "branch": branch,
        "staged": staged, "modified": modified, "untracked": untracked,
        "ahead": ahead, "behind": behind, "last": {"hash": h, "subject": subj},
    }


def reviewable(path, name):
    if not valid_file(name) or _commit_block_reason(name, path):
        return False
    entry=Path(path)/name
    try:
        entry.lstat()
        return not entry.is_symlink() and entry.is_file()
    except FileNotFoundError:
        return True
    except OSError:
        return False


def review_count(path, staged, working, others):
    # Staged exclusions still require an unstage action. Count each path once.
    return len(set(staged) | {name for name in set(working) | set(others) if reviewable(path,name)})


def _stage_plan(changes):
    """Use Git's working-tree excludes, including a pending .gitignore."""
    root = Path(config.active_repo())
    paths = sorted(set([v["file"] for v in changes["modified"]] + changes["untracked"]))
    blocked, eligible, stats = [], [], []
    for name in paths:
        reason = _commit_block_reason(name)
        path = root / name
        if not valid_file(name) or path.is_absolute() and not path.is_relative_to(root):
            reason = "Review this filename in Git"
        if not reason:
            try:
                st = path.lstat()
                if not path.is_file() or path.is_symlink():
                    reason = "Review this link or directory separately"
                stats.append((name,st.st_size,st.st_mtime_ns,st.st_ctime_ns))
            except FileNotFoundError:
                stats.append((name,None))
            except OSError:
                reason = "Cannot read this file"
        if reason:
            blocked.append({"file":name,"reason":reason})
        else:
            eligible.append(name)
    index = changes.get("commitReview")
    token = hashlib.sha256(json.dumps([index,stats]).encode()).hexdigest() if index else ""
    return {"files":eligible,"excluded":blocked,"token":token,
            "paused":bool(_operation_in_progress(str(root)) or sh(["git","ls-files","-u"]))}


def _stage_reviewed(body):
    current = git_changes()
    if not current.get("repo"):
        return 409, {"ok":False,"error":"Select a repository."}
    plan = _stage_plan(current)
    if (plan["paused"] or not plan["token"] or body.get("token") != plan["token"]
            or current["staged"] or not plan["files"]):
        return 409, {"ok":False,"error":"Files or staging changed. Refresh Git and review the selection."}
    files = body.get("paths", plan["files"])
    if (not isinstance(files, list) or not files or
            not all(isinstance(f, str) for f in files) or
            len(set(files)) != len(files) or not set(files).issubset(plan["files"])):
        return 409, {"ok": False, "error": "Select eligible files from the current review."}
    data = b"".join(p.encode("utf-8")+b"\0" for p in files)
    result = subprocess.run(["git","--literal-pathspecs","add","--pathspec-from-file=-","--pathspec-file-nul"],
                            cwd=config.active_repo(),input=data,capture_output=True,timeout=90)
    if result.returncode:
        return 409, {"ok":False,"error":"Could not stage the review. Refresh Git and check permissions and ignore rules."}
    return 200, {"ok": True, "commitReview":_commit_review()}


def review_changes():
    changes = git_changes()
    if changes.get("repo"):
        try:
            changes["plan"] = _stage_plan(changes)
            changes["stashes"] = _recovery_stashes()
            try:
                changes["workState"] = _pending_state(_repo_key())[0]
            except ValueError as exc:
                changes["workError"] = str(exc)
            review = integrity.Review()
            changes["reports"] = [review.scan("working"), review.scan("staged")]
        except (ValueError, OSError, subprocess.SubprocessError) as exc:
            changes["reviewError"] = str(exc)
    return changes


def _commit_review():
    # A different staged blob can have exactly the same +/- line counts.
    index = sh(["git", "ls-files", "--stage", "-z"])
    if index is None:
        return None
    fields = [index, _branch(), sh(["git", "rev-parse", "--verify", "HEAD"]),
              sh(["git", "config", "user.name"]), sh(["git", "config", "user.email"])]
    return hashlib.sha256(json.dumps(fields).encode()).hexdigest()


def _numstat(extra):
    out = sh(["git", "diff", "--numstat", "--no-renames", "-z"] + extra)
    rows = []
    if out:
        for ln in out.split("\0"):
            p = ln.split("\t", 2)
            if len(p) >= 3:
                rows.append({
                    "file": p[2],
                    "add": None if p[0] == "-" else int(p[0]),
                    "del": None if p[1] == "-" else int(p[1]),
                })
    return rows


def git_changes():
    if not _is_work_tree():
        # Not a git work tree. Surface the current folder + whether it can be
        # `git init`ed in place, so the Git tab can offer to create a repo here
        # (mirrors the Repositories tab's create-a-git action).
        active = config.active_repo()
        can_init = bool(active) and os.path.isdir(active) and not config.is_git_repo(active)
        return {"repo": False, "path": active, "can_init": can_init}
    branch = _branch()
    untracked = [f for f in (sh(["git", "ls-files", "--others", "--exclude-standard", "-z"]) or "").split("\0") if f]
    ahead = behind = None
    ab = sh(["git", "rev-list", "--left-right", "--count", "@{upstream}...HEAD"])
    if ab:
        parts = ab.split()
        if len(parts) == 2:
            behind, ahead = int(parts[0]), int(parts[1])
    staged,working = _numstat(["--cached"]),_numstat([])
    count = review_count(config.active_repo(),[x["file"] for x in staged],[x["file"] for x in working],untracked)
    return {
        "repo": True, "branch": branch, "reviewCount": count,
        "staged": staged, "commitReview": _commit_review(),
        "modified": working,
        "untracked": untracked,
        "ahead": ahead, "behind": behind,
    }


def git_diff(file, staged):
    args = ["git", "--literal-pathspecs", "diff"] + (["--cached"] if staged else []) + ["--", file]
    return sh(args) or ""


def _tags_from_refs(refs):
    return [r.strip()[5:] for r in (refs or "").split(",") if r.strip().startswith("tag: ")]


def _parse_log_shortstat(out):
    """Parse `git log --shortstat --format=%h%x1f%s%x1f%cr%x1f%cs%x1f%an%x1f%D`
    output into commit dicts. Shared by git_log and git_range_commits."""
    commits = []
    cur = None
    if out:
        for ln in out.splitlines():
            if "\x1f" in ln:
                p = ln.split("\x1f")
                if len(p) >= 6:
                    cur = {"hash": p[0], "subject": p[1], "rel": p[2],
                           "date": p[3], "author": p[4], "tags": _tags_from_refs(p[5]),
                           "files": 0, "additions": 0, "deletions": 0}
                    commits.append(cur)
            elif cur is not None and "changed" in ln:
                m = re.search(r"(\d+) files? changed", ln)
                if m:
                    cur["files"] = int(m.group(1))
                m = re.search(r"(\d+) insertions?\(\+\)", ln)
                if m:
                    cur["additions"] = int(m.group(1))
                m = re.search(r"(\d+) deletions?\(-\)", ln)
                if m:
                    cur["deletions"] = int(m.group(1))
    return commits


def git_log(n=30, skip=0, grep=None, pickaxe=None, path=None, ctype=None, since=None, until=None, full=False):
    args = ["git", "log", "--no-color", "--shortstat",
            "--format=%h%x1f%s%x1f%cr%x1f%cs%x1f%an%x1f%D",
            "-n", str(n), "--skip", str(skip)]
    if full:
        args[4] = args[4].replace("%h", "%H")
    greps = []
    if ctype:
        greps.append("^" + ctype)
    if grep:
        greps.append(grep)
    for gp in greps:
        args.append("--grep=" + gp)
    if greps:
        args.append("--regexp-ignore-case")
        if len(greps) > 1:
            args.append("--all-match")
    if pickaxe:
        args.append("-S" + pickaxe)
    if since:
        args.append("--since=" + since)
    if until:
        args.append("--until=" + until)
    if path:
        args += ["--", path]
    return _parse_log_shortstat(sh(args))


def _parse_numstat(out):
    d = {}
    if out:
        for ln in out.splitlines():
            if not ln.strip():
                continue
            p = ln.split("\t")
            if len(p) >= 3:
                key = p[2]
                if " => " in key:
                    key = key.split(" => ")[-1].strip("}").strip()
                d[key] = (p[0], p[1])
    return d


def git_commit_detail(h):
    meta = sh(["git", "show", "-s", "--date=format:%Y-%m-%d %H:%M",
               "--format=%h%x1f%an%x1f%ad%x1f%ar%x1f%P%x1f%D%x1f%s", h]) or ""
    parts = meta.split("\x1f")
    while len(parts) < 7:
        parts.append("")
    short, author, adate, rel, parents, refs, subject = parts[:7]
    body = (sh(["git", "show", "-s", "--format=%b", h]) or "").strip()
    tags = _tags_from_refs(refs)
    nstat = _parse_numstat(sh(["git", "show", "--numstat", "--format=", "-1", h]))
    ns = sh(["git", "show", "--name-status", "--format=", "-1", h])
    files = []
    tot_add = tot_del = 0
    if ns:
        for ln in ns.splitlines():
            if not ln.strip():
                continue
            p = ln.split("\t")
            status = p[0]
            newpath = p[-1]
            oldpath = p[1] if (status[:1] in ("R", "C")) and len(p) >= 3 else None
            add, dele = nstat.get(newpath, ("", ""))
            ai = int(add) if add.isdigit() else 0
            di = int(dele) if dele.isdigit() else 0
            tot_add += ai
            tot_del += di
            files.append({
                "status": status, "file": newpath, "old": oldpath,
                "additions": ai if add.isdigit() else None,
                "deletions": di if dele.isdigit() else None,
                "binary": (add == "-" and dele == "-"),
            })
    return {
        "hash": h, "short": short, "subject": subject, "body": body,
        "author": author, "date": adate, "rel": rel,
        "parents": parents.split() if parents else [], "tags": tags,
        "files": files,
        "stat": {"files": len(files), "additions": tot_add, "deletions": tot_del},
    }


def git_file_diff(h, f):
    return sh(["git", "show", "--format=", "-1", h, "--", f]) or ""


def git_file_meta(h, f):
    mode = blob = None
    lst = sh(["git", "ls-tree", h, "--", f])
    if lst:
        head = lst.split("\t")[0].split()
        if len(head) >= 3:
            mode, _, blob = head[0], head[1], head[2]
    size = sh(["git", "cat-file", "-s", h + ":" + f])
    lines = binary = None
    try:
        raw = subprocess.run(["git", "show", h + ":" + f], cwd=config.active_repo(),
                             shell=False, capture_output=True, timeout=4)
        if raw.returncode == 0:
            binary = b"\x00" in raw.stdout
            lines = (raw.stdout.count(b"\n") + 1) if not binary else None
    except (OSError, subprocess.SubprocessError):
        pass
    return {
        "file": f, "mode": mode, "blob": blob,
        "size": int(size) if size and size.isdigit() else None,
        "lines": lines, "binary": bool(binary),
    }


def git_show_file(h, f, cap=600000):
    try:
        raw = subprocess.run(["git", "show", h + ":" + f], cwd=config.active_repo(),
                             shell=False, capture_output=True, timeout=4)
    except (OSError, subprocess.SubprocessError):
        return {"file": f, "error": "this file does not exist at this commit"}
    if raw.returncode != 0:
        return {"file": f, "error": "this file does not exist at this commit"}
    data = raw.stdout
    binary = b"\x00" in data
    truncated = len(data) > cap
    if truncated:
        data = data[:cap]
    content = "" if binary else data.decode("utf-8", "replace")
    return {
        "file": f, "binary": binary, "truncated": truncated,
        "content": content,
        "lines": (content.count("\n") + 1) if (content and not binary) else 0,
    }


def valid_branch(b):
    return isinstance(b, str) and b and not b.startswith("-") and ".." not in b and BRANCH_RE.match(b)


REMOTE_NAME_RE = re.compile(r"^[A-Za-z0-9._-]{1,40}$")


def valid_remote_name(name):
    return (isinstance(name, str) and not name.startswith(("-", "."))
            and bool(REMOTE_NAME_RE.fullmatch(name)))


def _upstream():
    return sh(["git", "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"])


def _valid_remote_url(url, *, allow_userinfo=True):
    """Reject remote URLs that could execute code via git's transport helpers.
    `ext::<cmd>` (and `fd::`) run an arbitrary command, so any URL containing `::`
    is refused, as is a leading dash (option injection) and unknown schemes. Allows
    the real transports: https/ssh/git/file(+ftp) and scp-like `user@host:path`."""
    u = (url or "").strip()
    if not u or len(u) > 2048 or "\n" in u or u.startswith("-"):
        return False
    if "::" in u:                       # ext::, fd::, transport-helper syntax -> RCE
        return False
    low = u.lower()
    if not allow_userinfo and re.match(r"https?://[^/]*@", low):
        return False
    if low.startswith(("https://", "ssh://", "git://", "file://", "ftp://", "ftps://")):
        return True
    if re.match(r"^[A-Za-z0-9._-]+@[^:/\s]+:.+$", u):   # scp-like: git@host:owner/repo.git
        return True
    return False


def _ssh_args(conn=None):
    args = ["ssh", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=accept-new",
            "-o", "ConnectTimeout=10"]
    if conn and conn.get("sshKey"):
        key = Path(conn["sshKey"]).expanduser().resolve()
        if not key.is_file():
            raise ValueError("SSH private key file is missing on this device.")
        args += ["-F", os.devnull, "-o", "IdentitiesOnly=yes", "-i", str(key)]
    return args


def _git_net_env():
    # Never block on a credential prompt; make SSH non-interactive and time-bounded.
    env = dict(os.environ)
    env["GIT_TERMINAL_PROMPT"] = "0"
    env["GIT_SSH_COMMAND"] = shlex.join(_ssh_args())
    # Defense in depth: allowlist real transports so a stored ext::/fd:: URL can't
    # run a command even if one slipped past _valid_remote_url at store time.
    env["GIT_ALLOW_PROTOCOL"] = "https:ssh:git:file:ftp:ftps"
    return env


def _run_net(args, timeout=60, *, cwd=None, conn=None, url=None):
    """Keep connection credentials in this Git process and scope them to its URL."""
    env = _git_net_env()
    overrides = {}
    token = conn and conn.get("token")
    encoded = None
    if conn is not None and url and url.startswith("https://"):
        overrides.update({"credential.helper": "", "credential.useHttpPath": "true",
                          "http.followRedirects": "false", "http.extraHeader": ""})
        for key in ("GIT_ASKPASS", "GIT_TRACE_CURL", "GIT_CURL_VERBOSE", "GIT_TRACE2_CONFIG_PARAMS"):
            env.pop(key, None)
        overrides["core.askPass"] = ""
        if token:
            user = conn.get("username") or "x-access-token"
            encoded = base64.b64encode(f"{user}:{token}".encode()).decode()
            overrides["http." + url + ".extraHeader"] = "Authorization: Basic " + encoded
    if conn and url and url.startswith("git@"):
        try:
            env["GIT_SSH_COMMAND"] = shlex.join(_ssh_args(conn))
        except ValueError as e:
            return False, str(e)
    if overrides:
        offset = int(env.get("GIT_CONFIG_COUNT", "0"))
        for i, (key, value) in enumerate(overrides.items(), offset):
            env[f"GIT_CONFIG_KEY_{i}"] = key
            env[f"GIT_CONFIG_VALUE_{i}"] = value
        env["GIT_CONFIG_COUNT"] = str(offset + len(overrides))
    try:
        p = subprocess.run(args, cwd=cwd or config.active_repo() or config.state_dir(),
                           capture_output=True, text=True, errors="replace", timeout=timeout, env=env)
        output = ((p.stdout or "") + (p.stderr or "")).strip()
        if token:
            output = output.replace(token, "[redacted]")
            if encoded:
                output = output.replace(encoded, "[redacted]")
        return p.returncode == 0, session.redact_secrets(output)
    except (OSError, subprocess.SubprocessError) as e:
        return False, session.redact_secrets(str(e))


def _classify_git_error(text):
    low = (text or "").lower()
    if "could not resolve" in low or "could not connect" in low or "timed out" in low or "timeout" in low:
        return "network"
    if ("authentication failed" in low or "could not read username" in low
            or "invalid username or password" in low or "terminal prompts disabled" in low or "403" in low):
        return "auth"
    if "permission denied" in low or "publickey" in low:
        return "sshkey"
    if "host key verification failed" in low:
        return "hostkey"
    if "repository not found" in low or "not found" in low or "does not exist" in low or "404" in low:
        return "notfound"
    return "error"


# --- auth/identity library -------------------------------------------------
def _auth_path():
    return Path(config.state_dir()) / "git_auth.json"


def _binding(c):
    return json.dumps(["git", c.get("id"), c.get("host"), c.get("method"), c.get("username")])


def read_auths():
    with _sync_lock:
        if not _auth_path().exists():
            return []
        data = read_json(_auth_path(), None)
        if not isinstance(data, dict) or not isinstance(data.get("auths"), list):
            raise vault.VaultError("Cannot read git_auth.json. Restore the connection store before editing.")
        rows = data["auths"]
        migrate = False
        for c in rows:
            if not isinstance(c, dict):
                raise vault.VaultError("Invalid connection record.")
            if "token" in c:
                if "credential" in c:
                    raise vault.VaultError("Ambiguous credentials. Restore the connection store before editing.")
                migrate = True
        return write_auths(rows) if migrate else rows


def write_auths(auths):
    records = []
    for auth in auths:
        c = dict(auth)
        token = c.pop("token", "")
        if token:
            c["credential"] = vault.seal(token, _binding(c))
        records.append(c)
    if not write_json_secure(_auth_path(), {"auths": records}):
        raise vault.VaultError("Could not save the encrypted connection store. Check permissions and free space.")
    return records


def _profiles(rows):
    fields = ("id", "host", "username", "method", "label", "sshKey", "name", "email", "revision", "identityPref", "githubId")
    return [dict({k: c[k] for k in fields if k in c}, hasToken=bool(c.get("credential"))) for c in rows]


# --- connections + targets (the repo<->remote model) -----------------------
# A *connection* is a reusable host + credentials (+ optional commit identity) —
# stored on this device. A *target* binds a
# connection to a repo: which remote repository (owner/repo), branch, remote name
# and label. Targets live per-repo in targets.json; a repo may hold several, one
# default. Saving a target materializes a real git remote built from its
# connection, so credentials never round-trip through the client.
def _targets_path():
    return Path(config.state_dir()) / "targets.json"


def read_targets_all():
    data = read_json(_targets_path(), None)
    if isinstance(data, dict):
        return data
    return {}


def write_targets_all(data):
    write_json_secure(_targets_path(), data)


def _repo_key():
    r = config.active_repo()
    if not r:
        return ""   # no repo -> stable empty key, never the server cwd
    try:
        return str(Path(r).resolve())
    except Exception:
        return r


def _profile(cid):
    if cid is None:
        return None
    return next((c for c in read_auths() if c.get("id") == cid), None)


def _connection(cid):
    # Unlock only the selected profile, only for a network operation.
    c = _profile(cid)
    if c and "credential" in c:
        c["token"] = vault.unseal(c.pop("credential"), _binding(c))
    return c


def _parse_remote_url(u):
    """Mirror the frontend parser: pull host/owner/repo out of a remote URL."""
    m = re.match(r"^https?://(?:([^:@/]+)(?::([^@/]+))?@)?([^/]+)/(.+?)/([^/]+?)(?:\.git)?/?$", u or "")
    if m:
        return {"method": "https", "user": m.group(1) or "", "host": m.group(3), "owner": m.group(4), "repo": m.group(5)}
    s = re.match(r"^git@([^:]+):(.+?)/([^/]+?)(?:\.git)?/?$", u or "")
    if s:
        return {"method": "ssh", "host": s.group(1), "owner": s.group(2), "repo": s.group(3)}
    return None


def _build_url(conn, owner, repo, method=None):
    method = method or (conn.get("method") if conn else "") or "https"
    host = (conn.get("host") if conn else "") or "github.com"
    repo = re.sub(r"\.git$", "", repo or "")
    if method == "ssh":
        return "git@%s:%s/%s.git" % (host, owner, repo)
    return "https://%s/%s/%s.git" % (host, owner, repo)


def _migrate_target(key):
    """Synthesize a default target from an existing git remote (CLI-created repos,
    or anything set up before targets existed) so nothing breaks on first load."""
    remotes = (sh(["git", "remote"], cwd=key) or "").split()
    if not remotes:
        return None
    remote = "origin" if "origin" in remotes else remotes[0]
    p = _parse_remote_url(sh(["git", "remote", "get-url", remote], cwd=key))
    if not p:
        return None
    conn_id = None  # An existing remote does not identify the GitHub login.
    up = sh(["git", "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], cwd=key) or ""
    local = sh(["git", "symbolic-ref", "--short", "HEAD"], cwd=key)
    branch = up.split("/", 1)[1] if up.startswith(remote + "/") else local
    t = {"id": 1, "connectionId": conn_id, "host": p["host"], "owner": p["owner"],
         "repo": p["repo"], "branch": branch, "localBranch": local, "remoteName": remote, "label": "",
         "method": p.get("method", "https")}
    data = read_targets_all()
    data[key] = {"default": 1, "targets": [t]}
    write_targets_all(data)
    return data[key]


def ensure_targets(key=None):
    """Return (entry, migrated) for a repo, migrating an existing remote if there
    are no stored targets yet."""
    key = key or _repo_key()
    entry = read_targets_all().get(key)
    if not entry or not entry.get("targets"):
        m = _migrate_target(key)
        if m:
            return m, True
    return (entry or {"default": None, "targets": []}), False


def _default_target(entry):
    return next((t for t in entry.get("targets", []) if t.get("id") == entry.get("default")), None)


def git_sync_status():
    with _sync_lock:
        return _git_sync_status()


def _git_sync_status():
    if not _is_work_tree():
        return {"repo": False}
    branch = _branch()
    has_commits = bool(sh(["git", "rev-parse", "--verify", "--quiet", "HEAD"]))
    remotes = (sh(["git", "remote"]) or "").split()
    # The repo's default target decides which remote the sync UI follows; fall back
    # to origin / first remote for repos that predate targets.
    tgt_entry, _migrated = ensure_targets()
    default_t = _default_target(tgt_entry)
    if default_t and default_t.get("remoteName") in remotes:
        remote = default_t["remoteName"]
    elif "origin" in remotes:
        remote = "origin"
    else:
        remote = remotes[0] if remotes else None
    url = sh(["git", "remote", "get-url", remote]) if remote else None
    # Never ship an embedded token to the client on every poll — strip the userinfo
    # and surface only whether a credential is stored. (maskUrl stays as defense.)
    has_credential = bool(url and re.search(r'https?://[^/@]+@', url))
    if url:
        url = re.sub(r'(https?://)[^/@]+@', r'\1', url)
    conn = _profile(default_t.get("connectionId")) if default_t else None
    preferred = tgt_entry.get("preferredId") if not default_t and not remote else None
    profile = _profile(preferred)
    upstream = _upstream()
    tracking = upstream
    target_branch = ""
    if default_t and default_t.get("remoteName") == remote:
        if default_t.get("localBranch") in (None, branch):
            target_branch = default_t.get("branch") or branch
            tracking = remote + "/" + target_branch
        elif not upstream or not upstream.startswith(remote + "/"):
            tracking = None
    if tracking and not sh(["git", "rev-parse", "--verify", "refs/remotes/" + tracking]):
        tracking = None
    ahead = behind = None
    unrelated = False
    if tracking and has_commits:
        ref = "refs/remotes/" + tracking
        lr = sh(["git", "rev-list", "--left-right", "--count", ref + "...HEAD"])
        if lr:
            behind, ahead = map(int, lr.split())
        unrelated = not bool(sh(["git", "merge-base", "HEAD", ref]))
    fetch_path = sh(["git", "rev-parse", "--git-path", "FETCH_HEAD"])
    fh = Path(config.active_repo()) / fetch_path if fetch_path else None
    last_fetch = int(fh.stat().st_mtime) if fh and fh.is_file() else None
    conflict = bool(_operation_in_progress(_repo_key()))
    name = sh(["git", "config", "user.name"])
    email = sh(["git", "config", "user.email"])
    ghuser = ""
    try:
        ghuser = (config.get_config().get("identity") or {}).get("github_user") or ""
    except Exception:
        ghuser = ""
    tools = {
        "ssh": bool(shutil.which("ssh")),
        "sshKeygen": bool(shutil.which("ssh-keygen")),
        "gh": bool(shutil.which("gh")),
    }
    if not remote:
        state = "no remote"
    elif not has_commits:
        state = "empty"
    elif not tracking:
        state = "no upstream"
    elif ahead and behind:
        state = "diverged"
    elif ahead:
        state = "ahead"
    elif behind:
        state = "behind"
    else:
        state = "up to date"
    return {
        "repo": True, "repoPath": _repo_key(), "branch": branch, "remote": remote, "url": url,
        "hasCredential": has_credential,
        "upstream": upstream, "tracking": tracking, "targetBranch": target_branch,
        "ahead": ahead, "behind": behind,
        "lastFetch": last_fetch, "state": state, "unrelated": unrelated,
        "hasCommits": has_commits, "conflict": conflict,
        "empty": bool(default_t and default_t.get("emptyAtSetup") and not tracking
                      and default_t.get("localBranch") == branch and default_t.get("remoteName") == remote),
        "operation": _operation_in_progress(_repo_key()), "stashes":_recovery_stashes(),
        "name": name or "", "email": email or "", "tools": tools, "ghuser": ghuser,
        "target": default_t, "targets": tgt_entry.get("targets", []),
        "connected": bool(default_t),
        "preferredId": preferred, "preferredLabel": profile.get("label") if profile else None,
        "connectionLabel": (conn.get("label") if conn else None),
        "connectionId": (default_t.get("connectionId") if default_t else None),
        # B2: surface both identities so the UI can show them and flag a mismatch.
        "connName": (conn.get("name") if conn else "") or "",
        "connEmail": (conn.get("email") if conn else "") or "",
        "identityPref": (conn.get("identityPref", "connection") if conn else "connection"),
        "identityMismatch": bool(conn and ((conn.get("name") or "") != (name or "")
                                           or (conn.get("email") or "") != (email or ""))),
        "repoName": Path(config.active_repo()).name,
    }


def git_range_commits(rng):
    with _sync_lock:
        state = _git_sync_status()
        if not state.get("tracking") or not state.get("hasCommits"):
            return []
        rng = rng.replace("@{u}", "refs/remotes/" + state["tracking"])
        out = sh(["git", "log", "--no-color", "--shortstat",
                  "--format=%h%x1f%s%x1f%cr%x1f%cs%x1f%an%x1f%D", rng], cwd=state["repoPath"])
        return _parse_log_shortstat(out)


def git_branches():
    cur = _branch()
    local = []
    for ln in (sh(["git", "branch", "--format=%(refname:short)"]) or "").splitlines():
        ln = ln.strip()
        if ln:
            local.append(ln)
    remote = []
    for line in (sh(["git", "branch", "-r", "--format=%(refname:short)%09%(symref)"]) or "").splitlines():
        name, _, symbolic = line.partition("\t")
        if name and not symbolic:
            remote.append(name)
    return {"current": cur, "local": local, "remote": remote}


def dedup_tag(name):
    existing = set((sh(["git", "tag", "--list"]) or "").splitlines())
    if name not in existing:
        return name
    i = 2
    while (name + "-" + str(i)) in existing:
        i += 1
    return name + "-" + str(i)


def _files_root():
    # With no repo selected, active_repo() is "" and Path("").resolve() would be
    # the server's own cwd (the Layaider checkout) — refuse rather than root the
    # file browser there. safe_fs() maps this to None; API callers to a no-repo state.
    r = config.active_repo()
    if not r:
        raise PathValidationError("no active repository")
    return Path(r).resolve()


def _work_status_map():
    m = {}
    out = sh(["git", "status", "--porcelain"])
    if out:
        for ln in out.splitlines():
            if len(ln) < 4:
                continue
            x, y, pth = ln[0], ln[1], ln[3:]
            if " -> " in pth:
                pth = pth.split(" -> ")[-1]
            if x == "?":
                m[pth] = "untracked"
            elif x != " ":
                m[pth] = "staged" if y == " " else "staged+modified"
            elif y != " ":
                m[pth] = "modified"
    return m


def files_list(rel, show):
    base = safe_fs(rel)
    if base is None or not base.is_dir():
        return {"error": "bad path"}
    root = _files_root()
    status = _work_status_map()
    flagged = set()
    if status:
        try:
            flagged = {f["file"] for f in integrity.Review().scan("working")["items"] if not f["decision"]}
        except (OSError, ValueError, subprocess.SubprocessError):
            pass
    entries = []
    try:
        for ch in base.iterdir():
            name = ch.name
            if not show and (name.startswith(".") or name == "node_modules"):
                continue
            is_dir = ch.is_dir()
            relpath = str(ch.relative_to(root))
            ent = {"name": name, "path": relpath, "dir": is_dir}
            if not is_dir:
                try:
                    st = ch.stat()
                    ent["size"] = st.st_size
                    ent["mtime"] = int(st.st_mtime)
                except Exception:
                    ent["size"] = ent["mtime"] = None
                ent["status"] = status.get(relpath)
                ent["stub"] = ch.relative_to(root).as_posix() in flagged
            entries.append(ent)
    except Exception as e:
        return {"error": str(e)}
    entries.sort(key=lambda e: (not e["dir"], e["name"].lower()))
    igmap = _ignored_map([e["path"] for e in entries])
    for e in entries:
        if e["path"] in igmap:
            e["ignored"] = True
            e["ignoredDefault"] = not igmap[e["path"]]
    return {"path": rel or "", "root": str(root), "entries": entries}


def files_read(rel, cap=600000):
    p = safe_fs(rel)
    if p is None or not p.is_file():
        return {"error": "not found"}
    try:
        data = p.read_bytes()
    except Exception as e:
        return {"error": str(e)}
    binary = b"\x00" in data[:8000]
    truncated = len(data) > cap
    if truncated:
        data = data[:cap]
    text = "" if binary else data.decode("utf-8", errors="replace")
    return {"file": rel, "binary": binary, "truncated": truncated, "content": text,
            "revision": hashlib.sha256(data).hexdigest()
                        if not (truncated or binary) and text.encode() == data else None,
            "lines": (text.count("\n") + 1) if (text and not binary) else 0}


def files_meta(rel):
    p = safe_fs(rel)
    if p is None or not p.exists():
        return {"error": "not found"}
    st = p.stat()
    data = b""
    try:
        data = p.read_bytes()
    except Exception:
        pass
    binary = b"\x00" in data[:8000]
    text = "" if binary else data.decode("utf-8", errors="replace")
    ig = files_ignore(rel)
    tracked = sh(["git", "ls-files", "--error-unmatch", "--", rel]) is not None
    return {"file": rel, "size": st.st_size, "mtime": int(st.st_mtime),
            "mode": oct(st.st_mode & 0o777), "exec": bool(st.st_mode & 0o111),
            "binary": binary, "status": _work_status_map().get(rel),
            "tracked": tracked,
            "ignored": ig["ignored"], "ignoredRepoLevel": ig["repo_level"], "ignoreSource": ig["source"],
            "lines": (text.count("\n") + 1) if (text and not binary) else None}


def files_diff(rel):
    return sh(["git", "diff", "HEAD", "--", rel]) or ""


def files_grep(q, cap=400):
    if not q:
        return {"matches": []}
    _, out = sh_raw(["git", "grep", "-F", "-n", "-I", "-i", "--untracked", "-e", q])
    groups, order, n = {}, [], 0
    for ln in (out or "").splitlines():
        parts = ln.split(":", 2)
        if len(parts) < 3 or not parts[1].isdigit():
            continue
        f = parts[0]
        if f not in groups:
            groups[f] = []
            order.append(f)
        groups[f].append({"line": int(parts[1]), "text": parts[2][:200]})
        n += 1
        if n >= cap:
            break
    return {"matches": [{"file": f, "hits": groups[f]} for f in order], "truncated": n >= cap}


def files_ignore(rel):
    ok, out = sh_full(["git", "check-ignore", "-v", "--", rel])
    if not ok or not out:
        return {"ignored": False, "repo_level": False, "source": None}
    src = out.splitlines()[0].split("\t")[0]
    source = src.split(":")[0]
    repo_level = source.endswith(".gitignore") and not os.path.isabs(source)
    return {"ignored": True, "repo_level": repo_level, "source": source}


def _ignored_map(relpaths):
    """Returns {path: repo_level_bool} for the ignored subset of relpaths."""
    if not relpaths:
        return {}
    ok, out = sh_full(["git", "check-ignore", "-v", "--"] + relpaths)
    m = {}
    if out:
        for line in out.splitlines():
            if "\t" not in line:
                continue
            src, pth = line.split("\t", 1)
            source = src.split(":")[0]
            m[pth] = source.endswith(".gitignore") and not os.path.isabs(source)
    return m


def _repo_write(operation):
    @wraps(operation)
    def guarded(action, body):
        with config.repository_snapshot() as repo:
            if not isinstance(body, dict):
                return 400, {"ok": False, "error": "Invalid request."}
            # HTTP clients must specify the view they are acting on. Trusted
            # in-process callers may still operate on the current selection.
            if "expectedRepo" in body and (not repo or body["expectedRepo"] != repo):
                return 409, {"ok": False, "error": "Repository changed. Refresh and review the selection."}
            return operation(action, body)
    return guarded


@_repo_write
def do_files(action, body):
    if not _is_work_tree():
        return 400, {"ok": False, "error": "no repo"}
    if session.aider_status()["active"]:
        return 423, {"ok": False, "error": "locked", "reason": "aider is running"}
    rel = body.get("path")
    if not valid_file(rel) or safe_fs(rel) is None:
        return 400, {"ok": False, "error": "bad path"}
    p = safe_fs(rel)
    if action == "save":
        return workcopy.save_text(config.active_repo(), rel, body.get("content"), body.get("revision"))
    if action == "rename":
        to = body.get("to")
        if not valid_file(to) or safe_fs(to) is None:
            return 400, {"ok": False, "error": "bad target"}
        tp = safe_fs(to)
        if (p != _files_root()/rel or tp != _files_root()/to or os.path.lexists(tp)
                or p.is_symlink() or sh(["git","--literal-pathspecs","ls-files","--",to]) != ""):
            return 409, {"ok": False, "error": "Choose an unused destination. Existing files cannot be replaced by rename."}
        made_dir = not tp.parent.exists()
        try:
            os.makedirs(tp.parent, exist_ok=True)
        except Exception:
            made_dir = False
        ok, out = sh_full(["git", "mv", "--", rel, to])
        if not ok:
            # Only fall back for untracked files. A failed Git operation on a
            # tracked path must leave the working file and index alone.
            try:
                if sh(["git", "--literal-pathspecs", "ls-files", "--", rel]) != "":
                    raise ValueError("Git could not move this tracked file.")
                if not p.is_file() or os.path.lexists(tp):
                    raise ValueError("Choose a regular file and an unused destination.")
                # Atomic no-replace for an untracked file. A failed unlink keeps both copies.
                os.link(p, tp)
                os.unlink(p)
            except Exception as e:
                # Total failure: remove the dir we just created if it's now empty,
                # so no stray directory is left behind.
                if made_dir:
                    try:
                        os.rmdir(tp.parent)
                    except OSError:
                        pass
                return 200, {"ok": False, "output": str(e)}
            ok, out = True, "renamed (unstaged)"
        return 200, {"ok": ok, "output": out, "to": to}
    if action == "chmod":
        ex = bool(body.get("exec"))
        try:
            cur = p.stat().st_mode
            os.chmod(p, (cur | 0o111) if ex else (cur & ~0o111))
        except Exception as e:
            return 200, {"ok": False, "output": str(e)}
        sh(["git", "update-index", "--chmod=" + ("+x" if ex else "-x"), "--", rel])
        return 200, {"ok": True, "exec": ex}
    if action == "new":
        if p.exists():
            return 200, {"ok": False, "output": "already exists"}
        try:
            os.makedirs(p.parent, exist_ok=True)
            p.write_text("")
        except Exception as e:
            return 200, {"ok": False, "output": str(e)}
        return 200, {"ok": True}
    if action == "mkdir":
        try:
            os.makedirs(p, exist_ok=True)
        except Exception as e:
            return 200, {"ok": False, "output": str(e)}
        return 200, {"ok": True}
    if action == "delete":
        tracked = sh(["git", "ls-files", "--error-unmatch", "--", rel]) is not None
        if tracked:
            ok, out = sh_full(["git", "rm", "-r", "-f", "--", rel])
            return 200, {"ok": ok, "output": out}
        try:
            if p.is_dir():
                shutil.rmtree(p)
            else:
                os.remove(p)
        except Exception as e:
            return 200, {"ok": False, "output": str(e)}
        return 200, {"ok": True}
    if action == "ignore-add":
        gi = _files_root() / ".gitignore"
        lines = gi.read_text().splitlines() if gi.exists() else []
        entry = "/" + rel
        if entry not in lines and rel not in lines:
            lines.append(entry)
            try:
                gi.write_text("\n".join(lines) + "\n")
            except Exception as e:
                return 200, {"ok": False, "output": str(e)}
        return 200, {"ok": True}
    if action == "ignore-remove":
        gi = _files_root() / ".gitignore"
        if gi.exists():
            lines = gi.read_text().splitlines()
            keep = [l for l in lines if l.strip() not in (rel, "/" + rel)]
            try:
                gi.write_text("\n".join(keep) + ("\n" if keep else ""))
            except Exception as e:
                return 200, {"ok": False, "output": str(e)}
        return 200, {"ok": True}
    if action == "force-add":
        if not reviewable(_repo_key(), rel) or _commit_block_reason(rel):
            return 409, {"ok": False, "error": "Protected or unavailable file."}
        ok, out = sh_full(["git", "--literal-pathspecs", "add", "-f", "--", rel])
        return 200, {"ok": ok, "output": out}
    if action == "untrack":
        # Stop tracking the file (git rm --cached) while keeping it on disk. The
        # file stays in history and on any remote — only future commits drop it.
        tracked = sh(["git", "ls-files", "--error-unmatch", "--", rel]) is not None
        if not tracked:
            return 200, {"ok": True, "output": "not tracked", "tracked": False}
        ok, out = sh_full(["git", "rm", "--cached", "--", rel])
        return 200, {"ok": ok, "output": out, "tracked": True}
    return 400, {"ok": False, "error": "unknown action"}


def _remote_result(ok, output, **details):
    return 200, {"ok": ok, "output": output, "message": output, **details}


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def _github_api(path, token, payload=None):
    request = urllib.request.Request(
        "https://api.github.com" + path,
        data=json.dumps(payload).encode() if payload is not None else None,
        headers={**({"Authorization": "Bearer " + token} if token else {}), "Accept": "application/vnd.github+json",
                 "Content-Type": "application/json", "User-Agent": "Layaider",
                 "X-GitHub-Api-Version": "2022-11-28"},
    )
    try:
        import github_ops
        with github_ops.serial(token) as key, urllib.request.build_opener(_NoRedirect()).open(request, timeout=20) as response:
            github_ops._observe(key,response,200)
            return json.load(response), ""
    except github_ops.Problem as e:
        return None,str(e)
    except urllib.error.HTTPError as e:
        try:
            error = json.load(e)
            detail = error.get("message", "")
            errors = error.get("errors") or []
            detail += "".join(" " + item.get("message", "") for item in errors if isinstance(item, dict))
        except (ValueError, OSError):
            detail = ""
        return None, f"GitHub returned HTTP {e.code}. " + session.redact_secrets(detail.replace(token, "[redacted]") if token else detail)
    except (OSError, ValueError):
        return None, "GitHub could not be reached or its response was incomplete. Check GitHub before retrying creation."


def _remote_spec(body, github=False):
    owner = (body.get("owner") or "").strip()
    repo = (body.get("repo") or "").strip().removesuffix(".git")
    if github and body.get("url"):
        parsed = _parse_remote_url(body["url"].strip())
        if not parsed or parsed["host"].lower() != "github.com" or parsed.get("user"):
            return None, "Use a GitHub repository URL such as https://github.com/owner/repo."
        owner, repo = parsed["owner"], parsed["repo"]
    if any(not re.fullmatch(r"[A-Za-z0-9_.-]{1,100}", part) or part in (".", "..")
           for part in (owner, repo)):
        return None, "Enter a valid owner and repository."
    cid = body.get("connectionId")
    conn = _connection(cid) if cid is not None else None
    if cid is not None and conn is None:
        return None, "Select an existing connection."
    host = (conn or {}).get("host") or "github.com"
    if (github and host.lower() != "github.com") or not re.fullmatch(r"[A-Za-z0-9.-]+(?::[0-9]+)?", host):
        return None, "Use a connection for this repository’s host."
    method = (conn or {}).get("method") or "https"
    if method == "manual":
        method = "https"
    branch = (body.get("branch") or "").strip()
    remote = (body.get("remoteName") or "origin").strip()
    if method not in ("https", "ssh") or not valid_remote_name(remote):
        return None, "Invalid remote name or connection method."
    if branch and (not valid_branch(branch) or sh(["git", "check-ref-format", "refs/heads/" + branch],
                                                  cwd=config.state_dir()) is None):
        return None, "Invalid branch name."
    return {"owner": owner, "repo": repo, "host": host, "method": method, "branch": branch,
            "remoteName": remote, "connectionId": cid}, ""


def _remote_heads(url, conn, cwd):
    ok, output = _run_net(["git", "ls-remote", "--symref", url, "HEAD", "refs/heads/*"],
                          cwd=cwd, conn=conn, url=url)
    if not ok:
        return None, {}, output
    default = None
    heads = {}
    for line in output.splitlines():
        value, _, ref = line.partition("\t")
        if ref == "HEAD" and value.startswith("ref: refs/heads/"):
            default = value[len("ref: refs/heads/"):]
        elif ref.startswith("refs/heads/") and re.fullmatch(r"[0-9a-f]{40,64}", value):
            heads[ref[len("refs/heads/"):]] = value
    return default, heads, ""


def _apply_identity(conn, cwd):
    if conn and conn.get("identityPref", "connection") == "connection":
        for field in ("name", "email"):
            if conn.get(field):
                ok, output = sh_full(["git", "config", "--local", "user." + field, conn[field]], cwd=cwd)
                if not ok:
                    return output or "Could not save the local commit identity."
    return ""


def _save_target(spec, body, cwd):
    data = read_targets_all()
    entry = data.setdefault(cwd, {"default": None, "targets": []})
    entry.pop("preferredId", None)
    targets = entry["targets"]
    target = next((t for t in targets if t["remoteName"] == spec["remoteName"]), None)
    if target is None and body.get("id") is not None:
        target = next((t for t in targets if t["id"] == body["id"]), None)
    if target is None:
        target = {"id": max((t["id"] for t in targets), default=0) + 1}
        targets.append(target)
    target.update(spec, label=(body.get("label") or target.get("label") or "")[:60])
    if body.get("makeDefault", True) or entry["default"] is None:
        entry["default"] = target["id"]
    write_targets_all(data)
    return {"id": target["id"], "default": entry["default"], "targets": targets}


def _setup_remote(action, body):
    spec, error = _remote_spec(body, action.startswith("github-"))
    if error:
        return _remote_result(False, error)
    conn = _connection(spec["connectionId"]) if spec["connectionId"] is not None else {}
    url = _build_url(spec, spec["owner"], spec["repo"])
    remote, branch = spec["remoteName"], spec["branch"]
    cwd = _repo_key()
    if action in ("target-save", "github-setup"):
        if not cwd or (body.get("expectedRepo") and body["expectedRepo"] != cwd):
            return _remote_result(False, "Select the local repository again.")
    if action != "target-test" and session.aider_status()["active"]:
        return 423, {"ok": False, "error": "locked", "reason": "aider is running"}

    token = (conn or {}).get("token")
    if token and spec["host"].lower() == "github.com" and spec["method"] == "https":
        account, error = _github_api("/user", token)
        if error:
            return _remote_result(False, error)
        login = account["login"]
        if conn.get("username") and login.casefold() != conn["username"].casefold():
            return _remote_result(False, f"This token belongs to {login}. Check the selected connection’s username.")
    else:
        login = None
    if spec["host"].lower() == "github.com" and spec["method"] == "ssh" and conn.get("username"):
        try:
            args = _ssh_args(conn)
        except ValueError as e:
            return _remote_result(False, str(e))
        # GitHub authenticates successfully with a greeting and exit status 1.
        _, output = _run_net(args + ["-T", "git@github.com"], cwd=cwd or config.state_dir(), timeout=20)
        match = re.search(r"Hi ([^!]+)!", output)
        if not match:
            return _remote_result(False, output or "GitHub could not verify the SSH key.")
        login = match.group(1)
        if login.casefold() != conn["username"].casefold():
            return _remote_result(False, f"GitHub authenticated SSH as {login}. Select the key for {conn['username']}.")

    if action == "github-create":
        if not token or spec["method"] != "https" or not login:
            return _remote_result(False, "Choose a GitHub HTTPS connection with an access token.")
        slug = spec["owner"] + "/" + spec["repo"]
        private = body.get("private") is not False
        confirmation = {"repository": slug, "login": login, "private": private, "connectionId": spec["connectionId"]}
        if "confirmation" not in body:
            return _remote_result(True, "Review the repository details.", confirmation=confirmation)
        if body["confirmation"] != confirmation:
            return _remote_result(False, "The creation details changed. Review them again.")
        endpoint = "/user/repos" if spec["owner"].casefold() == login.casefold() else "/orgs/" + spec["owner"] + "/repos"
        created, error = _github_api(endpoint, token, {"name": spec["repo"], "private": private, "auto_init": False})
        if error:
            return _remote_result(False, error)
        return _remote_result(True, f"Created {created['full_name']}. Connect it to a local repo to publish your first commit.",
                              repository=created["full_name"])

    network_dir = config.state_dir() if action == "github-clone" else cwd or config.state_dir()
    if sh(["git", "ls-remote", "--get-url", url], cwd=network_dir) != url:
        return _remote_result(False, "Git URL rules rewrite this destination. Review your Git configuration first.")
    default, heads, error = _remote_heads(url, conn, network_dir)
    if error:
        return _remote_result(False, error, kind=_classify_git_error(error))
    if action == "target-test":
        return _remote_result(True, "Repository access verified.", heads=len(heads), defaultBranch=default, login=login)
    branch = branch or default or ("main" if not heads else "")
    remote_exists = branch in heads
    new_branch = action != "github-clone" and body.get("publishBranch") is True and bool(spec["branch"])
    if not branch or (heads and not remote_exists and not new_branch):
        return _remote_result(False, "Choose an existing remote branch or explicitly allow a new branch. Available: "
                              + ", ".join(sorted(heads)))
    spec["branch"] = branch
    spec["anonymous"] = spec["connectionId"] is None
    spec["emptyAtSetup"] = not bool(heads)

    if action == "github-clone":
        path = body.get("path")
        if not isinstance(path, str) or not path.strip():
            return _remote_result(False, "Enter a new local folder for the clone.")
        try:
            dest = Path(config.repository_path(path.strip(), clone=True))
            dest = dest.parent.resolve() / dest.name
            dest.mkdir()
        except config.ConfigError as e:
            return _remote_result(False, str(e))
        except OSError as e:
            return _remote_result(False, "Choose a folder that does not exist whose parent already exists. " + str(e))
        args = ["git", "clone", "--origin", remote]
        if heads:
            args += ["--branch", branch]
        ok, output = _run_net(args + ["--", url, str(dest)], timeout=300, cwd=network_dir, conn=conn, url=url)
        if not ok:
            try:
                dest.rmdir()
            except OSError:
                pass
            return _remote_result(False, output)
        cwd = str(dest)
        if not heads:
            sh_full(["git", "symbolic-ref", "HEAD", "refs/heads/" + branch], cwd=cwd)
        spec["localBranch"] = branch
        _save_target(spec, body, cwd)
        error = _apply_identity(conn, cwd)
        if not body.get('clientOnly'):
            config.set_active(cwd)
        config.add_to_catalog(cwd)
        return _remote_result(True, "Cloned " + url + " into " + cwd + ".", active=cwd, warning=error)

    local_branch = sh(["git", "symbolic-ref", "--short", "HEAD"], cwd=cwd)
    if not local_branch:
        return _remote_result(False, "Switch to a local branch before connecting.")
    current = sh(["git", "config", "--local", "--get", f"remote.{remote}.url"], cwd=cwd)
    if current and _parse_remote_url(current) != _parse_remote_url(url):
        left, right = _parse_remote_url(current), _parse_remote_url(url)
        if not left or any(left[k].casefold() != right[k].casefold() for k in ("host", "owner", "repo")):
            return _remote_result(False, f"{remote} already points to a different repository. Choose another remote name.")
    if remote_exists:
        ref = f"refs/heads/{branch}:refs/remotes/{remote}/{branch}"
        ok, output = _run_net(["git", "fetch", "--no-tags", url, "+" + ref], cwd=cwd, conn=conn, url=url)
        if not ok:
            return _remote_result(False, output)
    command = "set-url" if current else "add"
    ok, output = sh_full(["git", "remote", command, remote, url], cwd=cwd)
    if not ok:
        return _remote_result(False, session.redact_secrets(output))
    spec["localBranch"] = local_branch
    details = _save_target(spec, body, cwd)
    error = ""
    if details["id"] == details["default"]:
        if remote_exists and sh(["git", "rev-parse", "--verify", "HEAD"], cwd=cwd):
            ok, output = sh_full(["git", "branch", "--set-upstream-to=" + remote + "/" + branch, local_branch], cwd=cwd)
            if not ok:
                error = output
        error = "; ".join(filter(None, [error, _apply_identity(conn, cwd)]))
    return _remote_result(True, f"Connected {remote}/{branch}.", branch=branch, login=login, warning=error,
                          stage="linked" if remote_exists else "nobranch", **details)


def _sync_destination(cwd):
    local = sh(["git", "symbolic-ref", "--short", "HEAD"], cwd=cwd)
    if not local:
        return None, "Switch to a local branch before syncing."
    entry, _ = ensure_targets(cwd)
    target = _default_target(entry)
    upstream_remote = sh(["git", "config", "--get", f"branch.{local}.remote"], cwd=cwd)
    upstream_ref = sh(["git", "config", "--get", f"branch.{local}.merge"], cwd=cwd) or ""
    if target:
        remote = target["remoteName"]
        bound = target.get("localBranch")
        if bound and bound != local:
            if upstream_remote != remote or not upstream_ref.startswith("refs/heads/"):
                return None, f"The target is linked to {bound}. Connect this branch explicitly, or switch back to {bound}."
            branch = upstream_ref.removeprefix("refs/heads/")
        else:
            branch = target.get("branch") or local
    else:
        remotes = (sh(["git", "remote"], cwd=cwd) or "").splitlines()
        remote = upstream_remote or ("origin" if "origin" in remotes else next(iter(remotes), ""))
        branch = upstream_ref.removeprefix("refs/heads/") or local
    if not valid_remote_name(remote) or not valid_branch(branch):
        return None, "Connect a remote and select a valid branch before syncing."
    url = sh(["git", "remote", "get-url", remote], cwd=cwd)
    if not url:
        return None, f"Remote {remote} is missing. Connect it again."
    cid = target.get("connectionId") if target else None
    conn = _connection(cid) if cid is not None else ({} if target and target.get("anonymous") else None)
    if cid is not None and not conn:
        return None, "The saved connection is missing. Select a connection and reconnect."
    if cid is not None:
        method = "https" if conn.get("method") == "manual" else conn.get("method")
        if (conn.get("host", "").casefold() != target.get("host", "").casefold()
                or method != target.get("method")):
            return None, "The connection’s host or method changed. Reconnect this repository."
    if target and conn is not None:
        canonical = _build_url(target, target["owner"], target["repo"])
        parsed = _parse_remote_url(url)
        expected = _parse_remote_url(canonical)
        if not parsed or any(parsed[k].casefold() != expected[k].casefold() for k in ("host", "owner", "repo", "method")):
            return None, "The Git remote differs from the saved target. Reconnect before syncing."
        if url != canonical:
            # Migrate the credential-bearing URLs from earlier releases, or stop
            # for a configured rewrite instead of sending credentials elsewhere.
            raw = sh(["git", "config", "--local", "--get", f"remote.{remote}.url"], cwd=cwd)
            if url == raw and parsed.get("user"):
                ok, _ = sh_full(["git", "remote", "set-url", remote, canonical], cwd=cwd)
                if not ok or sh(["git", "remote", "get-url", remote], cwd=cwd) != canonical:
                    return None, "Could not remove the old credentials from this remote. Reconnect."
                url = canonical
            else:
                return None, "A Git URL rewrite is changing the saved destination. Review Git config and reconnect."
    if url.startswith("-") or "::" in url or ("://" in url and not _valid_remote_url(url)):
        return None, "The remote uses an unsupported transport."
    return (local, remote, branch, url, conn), ""


def _operation_in_progress(cwd):
    for name in ("MERGE_HEAD", "rebase-merge", "rebase-apply", "CHERRY_PICK_HEAD", "REVERT_HEAD"):
        path = sh(["git", "rev-parse", "--git-path", name], cwd=cwd)
        if path and (Path(cwd) / path).exists():
            return name
    return ""


def _outbound_paths(cwd, head, tip, url):
    revision = f"{tip}..{head}" if tip else head
    files = sh(["git", "log", "-m", "--format=", "--name-only", "-z", revision, "--"], cwd=cwd)
    if files is None:
        return None
    destination = _parse_remote_url(url)
    public_layaider = (destination and destination["host"].casefold() == "github.com"
                       and destination["owner"].casefold() == "layaiderdev"
                       and destination["repo"].casefold() == "layaider")
    blocked = set()
    for path in filter(None, files.split("\0")):
        if (_commit_block_reason(path) or (public_layaider and
                (path.startswith(("internal/", ".claude/")) or path in ("DEV", "config.json")))):
            blocked.add(path)
    return sorted(blocked)


def _recovery_stashes():
    raw=sh(["git","stash","list","--format=%H%x09%gs"])
    return [dict(id=line.split("\t",1)[0],title=line.split("\t",1)[1][:180])
            for line in (raw or "").splitlines() if "\t" in line and re.fullmatch("[0-9a-f]{40,64}",line.split("\t",1)[0])]


def _pending_state(cwd):
    """Bind a destructive review to both index and the actual contents, including untracked files."""
    token=_commit_review()
    if not token:
        raise ValueError("Cannot inspect staging.")
    digest=hashlib.sha256(token.encode())
    names=set()
    for args in (["diff","--no-renames","--name-only","-z"],["diff","--cached","--no-renames","--name-only","-z"],
                 ["ls-files","-o","--exclude-standard","-z"]):
        ok, raw=sh_raw(["git",*args],cwd=cwd)
        if not ok:
            raise ValueError("Cannot read pending changes.")
        names.update(filter(None,raw.split("\0")))
    for name in sorted(names):
        path=Path(cwd)/name
        if not valid_file(name) or not safe_fs(name) or path.is_symlink() or path.resolve()!=path.absolute():
            raise ValueError("Review non-standard paths in desktop Git.")
        digest.update(name.encode()+b"\0")
        if not path.exists():
            digest.update(b"deleted")
        elif path.is_file():
            digest.update(str(path.stat().st_mode).encode())
            with path.open("rb") as f:
                data=hashlib.sha256()
                for chunk in iter(lambda:f.read(65536),b""):
                    data.update(chunk)
                digest.update(data.digest())
        else:
            raise ValueError("Check nested repositories in desktop Git.")
    return digest.hexdigest(), names


def _stash_paths(cwd, sid):
    def names(*args):
        ok, raw = sh_raw(["git", *args], cwd=cwd)
        if not ok:
            raise ValueError("Cannot inspect the selected stash. Review it in Git.")
        return set(filter(None, raw.split("\0")))
    diff = ("diff", "--name-only", "--no-renames", "-z", sid+"^1")
    staged = names(*diff, sid+"^2")
    edits = names(*diff, sid)
    new = set()
    if sh(["git","rev-parse","-q","--verify",sid+"^3"],cwd=cwd):
        new = names("ls-tree","-r","-z","--name-only",sid+"^3")
    paths = sorted(staged | edits | new)
    if len(paths)>2000 or not paths:
        raise ValueError("Review this stash in desktop Git.")
    return [dict(path=k, staged=k in staged, untracked=k in new) for k in paths]


def _selected_stash(cwd, args, files, old):
    """Use an isolated index so path-limited stashes never snapshot unrelated staging."""
    def call(*argv, env=None, data=None):
        result=subprocess.run(["git","--literal-pathspecs",*argv],cwd=cwd,env=env,
                              input=data,capture_output=True,timeout=60)
        if result.returncode:
            raise ValueError("Could not isolate these files. Inspect staging and recovery stashes before retrying.")
        return result.stdout
    index=call("ls-files","--stage","-z","--",*files)
    staged=call("diff","--cached","--name-only","--no-renames","-z","--",*files)
    with tempfile.TemporaryDirectory(prefix="layaider-index-") as tmp:
        env=dict(_git_net_env(),GIT_INDEX_FILE=os.path.join(tmp,"index"))
        call("read-tree","HEAD",env=env)
        call("update-index","--force-remove","--",*files,env=env)
        if index:
            call("update-index","-z","--index-info",env=env,data=index)
        # stash updates the working paths but only this temporary index.
        call(*args[2:],env=env)
    latest=sh(["git","rev-parse","--verify","refs/stash"],cwd=cwd)
    if not latest or latest==old or {x["path"] for x in _stash_paths(cwd,latest)}!=set(files):
        raise ValueError("Cannot confirm every selected path. Review the index and recovery stashes before continuing.")
    if staged:
        if call("ls-files","--stage","-z","--",*files)!=index:
            raise ValueError("Staging changed during backup. Review the saved stash and index.")
        call("reset","-q","HEAD","--",*files)
    return latest


def _save_pending(cwd, label, files=None):
    old=sh(["git","rev-parse","--verify","refs/stash"],cwd=cwd)
    args=["git","--literal-pathspecs","stash","push","--include-untracked","-m",label]
    if not files:args.remove("--literal-pathspecs")
    if files:
        args.extend(["--",*files])
        return _selected_stash(cwd,args,files,old)
    ok,out=_run_net(args,cwd=cwd)
    latest=sh(["git","rev-parse","--verify","refs/stash"],cwd=cwd)
    if not ok or not latest or latest==old:
        raise ValueError("Verify stashes and pending changes before continuing. "+(out or "")[:250])
    return latest


def _decide_files(body):
    cwd=_repo_key()
    if not cwd or cwd!=body.get("expectedRepo") or session.aider_status()["active"] or _operation_in_progress(cwd):
        return _remote_result(False,"Finish the active operation and check this repository.")
    op=body.get("decision")
    paths=body.get("paths") or []
    if not isinstance(paths,list) or len(paths)>2000 or not all(valid_file(p) for p in paths):
        return _remote_result(False,"Choose valid files.")
    paths=sorted(set(paths))
    token,changed=_pending_state(cwd)
    if token!=body.get("state"):
        return _remote_result(False,"The working files or index changed. Review again.")
    if op in ("previewStash","restoreStash"):
        sid=body.get("stash")
        if changed or not any(r["id"]==sid for r in _recovery_stashes()):
            return _remote_result(False,"Use a clean checkout and select an existing stash.")
        if op=="previewStash":
            return 200, {"ok":True,"paths":_stash_paths(cwd,sid)}
        ok,out=_run_net(["git","stash","apply","--index",sid],cwd=cwd)
        return _remote_result(ok,"Restored edits and staging. Backup retained." if ok else "Resolve conflicts in Git. Stash retained. "+out)
    if not paths or not set(paths)<=changed:
        return _remote_result(False,"Refresh the file list and choose changes.")
    if op in ("stash","discard"):
        if _protected_in(paths) or not sh(["git","rev-parse","--verify","HEAD"]):
            return _remote_result(False,"Review protected files and create a first commit before stashing.")
        label="Layaider "+op+" "+uuid.uuid4().hex[:10]
        sid=_save_pending(cwd,label,paths)
        return _remote_result(True,"Saved "+str(len(paths))+" paths in "+label,stash=sid)
    if op in ("stage","unstage"):
        if op=="stage" and _protected_in(paths):
            return _remote_result(False,"Protected files cannot be staged.")
        ok,out=_run_net(["git","--literal-pathspecs","add" if op=="stage" else "reset","--",*paths],cwd=cwd)
        return _remote_result(ok,out or "Index updated.")
    if op not in ("ignore","extension","folder","untrack"):
        return _remote_result(False,"Unknown file action.")
    gi=Path(cwd)/".gitignore"
    if gi.is_symlink() or not safe_fs(".gitignore") or ".gitignore" in paths:
        return _remote_result(False,"Review .gitignore manually.")
    old=gi.read_bytes() if gi.exists() else b""
    lines=[]
    for path in paths:
        tracked=sh(["git","--literal-pathspecs","ls-files","--error-unmatch","--",path]) is not None
        if tracked!=(op=="untrack") or not (Path(cwd)/path).is_file() or any(ord(c)<32 for c in path) or path.endswith(" "):
            return _remote_result(False,"Ignore new files only. Use Stop tracking for tracked files.")
        literal=re.sub(r'([\\*?\[\]])',r'\\\1',path)
        rule="/"+literal
        if op=="extension":
            if not Path(path).suffix: return _remote_result(False,"No extension on "+path)
            rule="*"+Path(literal).suffix
        if op=="folder":
            if "/" not in path:return _remote_result(False,"Select a file inside a folder.")
            rule="/"+literal.rsplit("/",1)[0]+"/"
        if rule not in lines:lines.append(rule)
    if op=="untrack":
        ok,out=_run_net(["git","--literal-pathspecs","rm","--cached","--",*paths],cwd=cwd)
        if not ok:return _remote_result(False,out)
    try:
        with gi.open("ab") as f:
            f.write((b"\n" if old and not old.endswith(b"\n") else b"")+("\n".join(lines)+"\n").encode())
    except OSError:
        return _remote_result(False,"Could not write ignore rules. Inspect the index and .gitignore before retrying.")
    return _remote_result(True,"Review the pending .gitignore and staged changes.")


def _merge_profiles(body):
    left,right,source=(body.get(k) for k in ("primary","secondary","credential"))
    if any(type(i) is not int for i in (left,right,source)) or left==right or source not in (left,right):
        return _remote_result(False,"Choose two connections and one credential.")
    a,b=_profile(left),_profile(right)
    if not a or not b or not a.get("githubId") or a.get("githubId")!=b.get("githubId") or any(
            r.get("host","").lower()!="github.com" or r.get("method")!="https"
            for r in (a,b)):
        return _remote_result(False,"Verify two GitHub HTTPS profiles for the same numeric GitHub ID.")
    if a.get("revision")!=body.get("firstRevision") or b.get("revision")!=body.get("secondRevision"):
        return _remote_result(False,"Account changed. Review again.")
    label=str(body.get("label","")).strip()
    name=str(body.get("author","")).strip()
    email=str(body.get("email","")).strip()
    if not label or len(label)>60 or any(c.get("label","").casefold()==label.casefold() for c in read_auths()):
        return _remote_result(False,"Use a unique connection name.")
    if not re.fullmatch(r"[^<>\x00-\x1f]{1,120}",name) or not re.fullmatch(r"[^<>\s@]+@[^<>\s@]+",email):
        return _remote_result(False,"Check the author and email.")
    chosen=_connection(source)
    if not chosen.get("token"):
        return _remote_result(False,"Choose an available token.")
    who,problem=_github_api("/user",chosen["token"])
    if problem or not who or str(who.get("id"))!=a["githubId"]:
        return _remote_result(False,"Cannot verify this token against the reviewed GitHub ID.")
    code,result=_do_sync("connection-save",dict(label=label,method="https",host="github.com",name=name,email=email,
                    username=who["login"],token=chosen["token"],verifyGithub=True,expectedGithubId=a["githubId"]),verified=(chosen["token"],who))
    return (code,{"ok":True,"id":result["id"]}) if result.get("ok") else (code,result)


def _sync_remote(action, body):
    cwd = _repo_key()
    if body.get("expectedRepo") and body["expectedRepo"] != cwd:
        return _remote_result(False, "The active repository changed. Open Sync again.")
    if action not in ("fetch", "test-write", "preview") and session.aider_status()["active"]:
        return 423, {"ok": False, "error": "locked", "reason": "aider is running"}
    destination, error = _sync_destination(cwd)
    if error:
        return _remote_result(False, error)
    local, remote, branch, url, conn = destination
    if conn and conn.get("token") and conn.get("host","").lower()=="github.com" and conn.get("username"):
        profile, problem = _github_api("/user",conn["token"])
        if problem:
            return _remote_result(False,problem)
        if profile.get("login","").casefold()!=conn["username"].casefold():
            return _remote_result(False,"The saved token belongs to another GitHub account. Edit this connection before syncing.")
    alternate=body.get("publishAs","")
    if alternate:
        if (action not in ("preview","apply") or body.get("operation")!="push" or
                not isinstance(alternate,str) or not valid_branch(alternate) or
                sh(["git","check-ref-format","refs/heads/"+alternate],cwd=cwd) is None):
            return _remote_result(False,"Choose a valid destination branch for push.")
        branch=alternate
    tracking = f"refs/remotes/{remote}/{branch}"
    ref = f"refs/heads/{branch}"
    # Always refresh the exact destination before deciding whether an update is safe.
    ok, output = _run_net(["git", "fetch", "--no-tags", "--prune", url,
                           f"+refs/heads/*:refs/remotes/{remote}/*"], cwd=cwd, conn=conn, url=url)
    if not ok:
        return _remote_result(False, output, kind=_classify_git_error(output))
    if action == "fetch":
        return _remote_result(True, f"Fetched {remote}.")
    if sh(["git", "symbolic-ref", "--short", "HEAD"], cwd=cwd) != local:
        return _remote_result(False, "The local branch changed during Fetch. Preview again.")
    head = sh(["git", "rev-parse", "--verify", "HEAD"], cwd=cwd)
    tip = sh(["git", "rev-parse", "--verify", tracking], cwd=cwd)
    status = sh(["git", "status", "--porcelain", "--untracked-files=all"], cwd=cwd)
    if status is None:
        return _remote_result(False, "Could not read the working tree.")
    dirty = bool(status)
    ahead = behind = 0
    shared = True
    if head and tip:
        counts = sh(["git", "rev-list", "--left-right", "--count", f"{head}...{tip}"], cwd=cwd)
        if not counts:
            return _remote_result(False, "Could not compare the two branches.")
        ahead, behind = map(int, counts.split())
        shared = bool(sh(["git", "merge-base", head, tip], cwd=cwd))
    elif head or tip:
        count = sh(["git", "rev-list", "--count", head or tip], cwd=cwd)
        if not count:
            return _remote_result(False, "Could not count the commits being transferred.")
        ahead, behind = (int(count), 0) if head else (0, int(count))
    operation = body.get("operation") if action in ("apply", "preview") else action
    if action == "test-write":
        operation = "push"
    if operation not in ("pull", "push", "populate"):
        return _remote_result(False, "Choose Pull, Push or Populate.")
    if body.get("force"):
        return _remote_result(False, "Use a branch based on GitHub’s history to publish these files.")
    if _operation_in_progress(cwd):
        return _remote_result(False, "Finish or abort the current Git operation first.")
    if head and tip and not shared:
        return _remote_result(False, "The histories are unrelated. Clone GitHub, then copy and review your ZIP changes in the clone.")
    mode=body.get("mode","ff") if operation=="pull" else "ff"
    if mode not in ("ff","rebase","safe","park","merge","replace"):
        return _remote_result(False,"Unknown integration method.")
    pending_review=None
    tag = (body.get("tag") or "").strip() if operation == "push" else ""
    if operation == "push":
        if conn == {}:
            return _remote_result(False, "Select a writable GitHub connection before pushing.")
        if not head:
            return _remote_result(False, "Create a local commit before pushing.")
        if behind:
            return _remote_result(False, f"{remote}/{branch} has {behind} incoming commit(s). Pull and review them before pushing.")
        blocked = _outbound_paths(cwd, head, tip, url)
        if blocked is None:
            return _remote_result(False, "Could not inspect the commits being pushed.")
        if blocked:
            return _remote_result(False, "Push blocked by protected paths in outgoing history: " + ", ".join(blocked[:12]))
        if tag and (not valid_branch(tag) or sh(["git", "check-ref-format", "refs/tags/" + tag], cwd=cwd) is None
                    or sh(["git", "rev-parse", "--verify", "refs/tags/" + tag], cwd=cwd)):
            return _remote_result(False, "Choose a valid tag name that is unused locally.")
        push_url = sh(["git", "remote", "get-url", "--all", "--push", remote], cwd=cwd)
        if push_url != url:
            return _remote_result(False, "The push URL differs from the fetch URL. Review this remote’s URLs before pushing.")
        push = ["git", "push", "--no-follow-tags", "--recurse-submodules=no"]
        refs = [head + ":" + ref]
        if tag:
            push.append("--atomic")
            refs.append(head + ":refs/tags/" + tag)
        ok, output = _run_net(push + ["--dry-run", url] + refs, cwd=cwd, conn=conn, url=url)
        if not ok:
            return _remote_result(False, output, kind=_classify_git_error(output))
    else:
        if not tip:
            return _remote_result(False, f"{remote}/{branch} has no commits to pull.")
        if dirty and mode not in ("safe","park","replace"):
            return _remote_result(False,"Commit, stash, or move local changes and untracked files before pulling. Safe rebase can preserve pending work.")
        if mode in ("safe","park","replace"):
            try:
                pending_review,paths=_pending_state(cwd)
            except (OSError,ValueError):
                return _remote_result(False,"Check changed paths before continuing.")
            if _protected_in(paths):
                return _remote_result(False,"Move protected pending files before automatic stashing.")
            if paths and not dirty:
                return _remote_result(False,"Review the working tree before continuing.")
        if operation == "populate" and head:
            return _remote_result(False, "This repo already has commits. Use Pull to update it.")
        if operation == "pull" and not head:
            return _remote_result(False, "Use Pull into empty repo to check out the remote.")
        if operation == "pull" and ahead and behind and mode not in ("rebase","safe","merge","replace"):
            return _remote_result(False, f"Branches diverged ({ahead} ahead, {behind} behind). Preview Pull with rebase to replay local commits.")
        if mode in ("rebase","safe","replace","merge","park"):
            ignored = sh(["git", "ls-files", "-o", "-i", "--exclude-standard", "-z"], cwd=cwd)
            paths = sh(["git", "ls-tree", "-rz", "--name-only", tip], cwd=cwd)
            if ignored is None or paths is None:
                return _remote_result(False, "Could not check ignored files for collisions.")
            remote_paths = set(paths.split("\0")) - {""}
            for path in filter(None, ignored.split("\0")):
                if (set(str(p) for p in Path(path).parents) & remote_paths or
                        any(p == path or p.startswith(path + "/") for p in remote_paths)):
                    return _remote_result(False, "Move the ignored file " + path + " before rebasing.")

    preview = {"repo": cwd, "local": local, "remote": remote, "branch": branch,
               "url": re.sub(r"(https?://)[^/@]+@", r"\1", url),
               "connection": conn.get("label", "") if conn else "",
               "connectionId": conn.get("id") if conn else None,
               "connectionRevision": conn.get("revision") if conn else None, "head": head, "tip": tip,
               "ahead": ahead, "behind": behind, "dirty": dirty,
               "operation": operation, "mode": mode, "tag": tag}
    if alternate:preview["publishAs"]=alternate
    if pending_review:preview["pendingReview"]=pending_review
    report = None
    if operation == "push" and ahead:
        try:
            report = integrity.Review().scan("push", tip or "", head)
        except (OSError, ValueError, subprocess.SubprocessError) as exc:
            return _remote_result(False, "File review failed. " + str(exc))
        preview["integrity"] = report["token"]
    if action != "apply":
        return _remote_result(True, "Git validation completed.", preview=preview, report=report, dry=True)
    if report and report["critical"] and body.get("integrityConfirm") != report["token"]:
        return _remote_result(False, "Review and confirm the critical findings before pushing.")
    if body.get("preview") != preview:
        return _remote_result(False, "The branch, remote or working state changed since preview. Review a fresh preview.")
    if session.aider_status()["active"]:
        return 423, {"ok": False, "error": "locked", "reason": "aider is running"}
    if (sh(["git", "symbolic-ref", "--short", "HEAD"], cwd=cwd) != local
            or sh(["git", "rev-parse", "--verify", "HEAD"], cwd=cwd) != head):
        return _remote_result(False, "The local branch changed. Review a fresh preview.")

    stash=None
    backup=None
    if operation=="pull" and mode in ("safe","park","replace","rebase","merge"):
        if mode=="replace" and body.get("confirmBranch")!=local:
            return _remote_result(False,"Type the exact local branch to confirm replacement.")
        if not behind and mode!="replace":
            return _remote_result(False,"No incoming commits.")
        if pending_review and _pending_state(cwd)[0]!=pending_review:
            return _remote_result(False,"Pending files changed. Review again.")
        backup="backup/layaider-"+uuid.uuid4().hex[:12]
        ok,out=sh_full(["git","branch",backup,head],cwd=cwd)
        if not ok:return _remote_result(False,"Cannot create a recovery branch.")
        if dirty:
            try:
                stash=_save_pending(cwd,backup+" · "+mode)
            except ValueError as error:
                return _remote_result(False,str(error))
        if (sh(["git","status","--porcelain","--untracked-files=all"],cwd=cwd)!="" or
             sh(["git","rev-parse","HEAD"],cwd=cwd)!=head or
             sh(["git","symbolic-ref","--short","HEAD"],cwd=cwd)!=local):
            return _remote_result(False,"Working state changed. Inspect backups for "+backup)
    if operation == "push":
        ok, output = _run_net(push + [url] + refs, cwd=cwd, conn=conn, url=url)
        if ok:
            sh_full(["git", "update-ref", tracking, head, tip or "0" * len(head)], cwd=cwd)
            if tag:
                tag_ok, tag_output = sh_full(["git", "tag", tag, head], cwd=cwd)
                if not tag_ok:
                    output += "\nRemote tag created. Local tag failed: " + tag_output
    elif operation == "populate":
        checkout = branch if local in ("main", "master") else local
        ok, output = _run_net(["git", "checkout", "--no-overwrite-ignore", "-b", checkout, tip], cwd=cwd)
        if ok:
            local = checkout
            entry, _ = ensure_targets(cwd)
            target = _default_target(entry)
            if target and (target.get("remoteName"), target.get("branch")) == (remote, branch):
                target["localBranch"] = local
                data = read_targets_all()
                data[cwd] = entry
                write_targets_all(data)
    elif mode=="replace":
        ok,output=_run_net(["git","reset","--keep",tip],cwd=cwd)
    elif mode=="merge" and ahead and behind:
        ok,output=_run_net(["git","merge","--no-edit","--no-overwrite-ignore",tip],cwd=cwd)
    elif mode in ("rebase","safe") and ahead and behind:
        ok, output = _run_net(["git", "rebase", "--no-autostash", "--rebase-merges", tip], cwd=cwd)
    else:
        ok, output = _run_net(["git", "merge", "--ff-only", "--no-overwrite-ignore", tip], cwd=cwd)
    if ok and stash and mode=="safe":
        ok,restored=_run_net(["git","stash","apply","--index",stash],cwd=cwd)
        output+=("\nStaging restored. Recovery stash retained." if ok else "\nUpdated branch. Resolve pending work from the retained stash. "+restored)
    if backup:
        output+="\nRecovery branch "+backup+(" · stash "+stash[:10] if stash else "")
    if ok and not alternate:
        linked, link_output = sh_full(["git", "branch", "--set-upstream-to=" + remote + "/" + branch, local], cwd=cwd)
        if not linked:
            output += "\nUpdate succeeded. Could not set upstream: " + link_output
    return _remote_result(ok, output or ("Update completed." if ok else "Git update failed."), branch=local,backup=backup,stash=stash)


_sync_lock = threading.RLock()


def do_sync(action, body):
    with _sync_lock, config.repository_snapshot():
        if action in ("identity", "target-delete", "target-save") and body and "expectedRepo" in body:
            if not body["expectedRepo"] or body["expectedRepo"] != _repo_key():
                return 409, {"ok": False, "error": "Repository changed. Review this connection again."}
        return _do_sync(action, body or {})


def _do_sync(action, body, *, verified=None):

    # Connections are device-wide (reusable host credentials, not repo-specific),
    # so they are managed with NO repo selected — this is what lets the Connections
    # tab work standalone.
    if action == "connection-list":
        return 200, {"ok": True, "connections": _profiles(read_auths())}
    if action == "connection-save":
        conns = read_auths()
        label = (body.get("label") or "").strip()[:60]
        if not label:
            return 400, {"ok": False, "error": "label required"}
        ipref = body.get("identityPref")
        fields = {
            "label": label,
            "method": (body.get("method") or "https").strip()[:12],
            "host": (body.get("host") or "github.com").strip()[:120],
            "username": (body.get("username") or "").strip()[:120],
            "name": (body.get("name") or "").strip()[:120],
            "email": (body.get("email") or "").strip()[:160],
            "sshKey": (body.get("sshKey") or "").strip()[:1024],
            "revision": uuid.uuid4().hex,
            "identityPref": ipref if ipref in ("connection", "git") else "connection",
        }
        token = (body.get("token") or "").strip()
        if (not re.fullmatch(r"[A-Za-z0-9.-]+(?::[0-9]+)?", fields["host"])
                or fields["method"] not in ("https", "ssh", "manual")
                or any(ch in token for ch in "\r\n")):
            return 400, {"ok": False, "error": "invalid connection host, method or token"}
        if token and fields["host"].lower()=="github.com" and body.get("verifyGithub") is True:
            # Only internal callers can supply a result, scoped to this exact token.
            profile, issue=(verified[1],None) if verified and verified[0]==token else _github_api("/user",token)
            if issue or not profile or not profile.get("login"):
                return 400, {"ok":False,"error":"GitHub could not verify this token. Check the login and token expiry."}
            if fields["username"] and fields["username"].casefold()!=profile["login"].casefold():
                return 400, {"ok":False,"error":"This token belongs to a different GitHub login."}
            fields["username"]=profile["login"]
            fields["githubId"]=str(profile.get("id") or "")
            if "expectedGithubId" in body and fields["githubId"]!=body["expectedGithubId"]:
                return _remote_result(False,"GitHub identity changed.")
        cid = body.get("id")
        existing = next((c for c in conns if c.get("id") == cid), None) if cid is not None else None
        if cid is not None and not existing:
            return 409, {"ok": False, "error": "Connection removed. Refresh and try again."}
        if existing:
            if existing.get("credential") and not token and not body.get("forgetToken") and any(
                    fields[k] != existing.get(k, "") for k in ("method", "host", "username")):
                return 400, {"ok": False, "error": "Enter a new token or forget the saved token before changing host, account or method."}
            if body.get("forgetToken"):
                existing.pop("credential", None)
            if token or body.get("forgetToken"):
                existing.pop("githubId", None)
            existing.update(fields)
            if token:  # empty token on edit keeps the stored one
                existing["token"] = token
        else:
            entries = [e for e in read_targets_all().values() if isinstance(e, dict)]
            referenced = [t.get("connectionId") for e in entries for t in e.get("targets", [])]
            referenced.extend(e.get("preferredId") for e in entries)
            known = [c.get("id") for c in conns] + referenced
            cid = max((value for value in known if isinstance(value, int)), default=0) + 1
            fields["id"] = cid
            fields["token"] = token
            conns.append(fields)
        conns = write_auths(conns)
        return 200, {"ok": True, "id": cid, "connections": _profiles(conns)}
    if action == "connection-delete":
        cid = body.get("id")
        write_auths([c for c in read_auths() if c.get("id") != cid])
        return 200, {"ok": True, "connections": _profiles(read_auths())}

    if action == "merge-profiles":
        return _merge_profiles(body)
    if action == "verify-profile":
        cid = body.get("connectionId")
        conn = _connection(cid) if type(cid) is int else None
        if not conn or conn.get("host","").lower() != "github.com" or conn.get("method") != "https" or not conn.get("token"):
            return 400, {"ok":False, "error":"Select an HTTPS GitHub account with a token."}
        who, issue = _github_api("/user", conn["token"])
        if issue or not who or not who.get("id") or (conn.get("username") and
                conn["username"].casefold() != who["login"].casefold()):
            return 409, {"ok":False,"error":"Check this account’s GitHub login and token."}
        rows = read_auths()
        match = next(row for row in rows if row["id"] == cid)
        if match.get("githubId") and match["githubId"]!=str(who["id"]):
            return _remote_result(False,"GitHub identity changed. Keep these credentials separate.")
        match["githubId"] = str(who["id"])
        write_auths(rows)
        return 200, {"ok": True, "login": who["login"], "githubId": str(who["id"])}

    if action == "assign-profile":
        cwd = _repo_key()
        cid = body.get("connectionId")
        profile = _profile(cid) if type(cid) is int else None
        if (not cwd or cwd != body.get("expectedRepo") or not _is_work_tree() or not profile
                or profile.get("revision") != body.get("revision") or profile.get("host","").lower() != "github.com"):
            return 409, {"ok":False,"error":"Refresh the repository and saved GitHub connection."}
        data = read_targets_all()
        entry = data.get(cwd) or {}
        target = _default_target(entry)
        if not target:
            return _do_sync("prefer-connection", body)
        if (target.get("connectionId") != body.get("previous") or "previous" not in body or
                any(body.get(key) != target.get(key) for key in ("owner","repo","remoteName","branch")) or
                target.get("host","").lower() != "github.com" or target.get("method") != profile.get("method")):
            return 409, {"ok":False,"error":"Target changed or transport differs. Review GitHub setup in Sync."}
        url = _build_url(target, target["owner"], target["repo"])
        remote = target["remoteName"]
        if (not valid_remote_name(remote) or sh(["git","remote","get-url",remote],cwd=cwd) != url or
                sh(["git","remote","get-url","--push","--all",remote],cwd=cwd) != url):
            return 409, {"ok":False,"error":"Check the fetch and push addresses in Sync before assigning this account."}
        code, result = _setup_remote("target-test", body)
        if not result.get("ok"):
            return code, result
        target["connectionId"] = cid
        write_targets_all(data)
        return 200, {"ok":True}

    if action == "prefer-connection":
        # A local preference is never a credential source for an unverified remote.
        cwd = _repo_key()
        if not cwd or cwd != body.get("expectedRepo") or not _is_work_tree():
            return 409, {"ok": False, "error": "Select the local repository again."}
        data = read_targets_all()
        entry = data.setdefault(cwd, {"default": None, "targets": []})
        if entry.get("targets") or sh(["git", "remote"], cwd=cwd):
            return 409, {"ok": False, "error": "Refresh Sync and validate the existing remote first."}
        if "previous" not in body or entry.get("preferredId") != body["previous"]:
            return 409, {"ok": False, "error": "The selected connection changed. Refresh Sync."}
        cid = body.get("connectionId")
        if "connectionId" in body and cid is None:
            entry.pop("preferredId", None)
        else:
            profile = _profile(cid) if type(cid) is int else None
            if not profile or profile.get("host", "").lower() != "github.com" or profile.get("method") not in ("https", "ssh"):
                return 400, {"ok": False, "error": "Choose a saved GitHub HTTPS or SSH connection."}
            entry["preferredId"] = cid
        write_targets_all(data)
        return 200, {"ok": True}

    if action == "targets-all":
        # Device-wide read: every repo's default target + the connection it uses,
        # so the Repositories/Connections tabs can show associations for ALL repos,
        # not just the active one.
        conns = {c.get("id"): c for c in read_auths()}
        out = {}
        for key, entry in read_targets_all().items():
            if not isinstance(entry, dict):
                continue
            targets = entry.get("targets") or []
            dt = next((t for t in targets if t.get("id") == entry.get("default")), None)
            preferred = entry.get("preferredId") if not dt else None
            preferred_conn = conns.get(preferred)
            conn = conns.get(dt.get("connectionId")) if dt else None
            out[key] = {
                "repoName": Path(key).name,
                "count": len(targets),
                "preferredId": preferred, "preferredLabel": preferred_conn.get("label") if preferred_conn else None,
                "default": ({"host":dt.get("host"), "method":dt.get("method"), "owner": dt.get("owner"), "repo": dt.get("repo"),
                             "branch": dt.get("branch"), "remoteName": dt.get("remoteName"),
                             "connectionId": dt.get("connectionId")} if dt else None),
                "connectionId": (dt.get("connectionId") if dt else None),
                "connectionLabel": (conn.get("label") if conn else None),
            }
        return 200, {"ok": True, "repos": out}

    if action in ("github-setup", "github-create", "github-clone"):
        return _setup_remote(action, body)
    if action == "ssh-pubkey":
        key = (body.get("sshKey") or "").strip()
        pub = os.path.expanduser(key + ".pub" if key else "~/.ssh/id_ed25519.pub")
        if os.path.isfile(pub):
            try:
                public_key = Path(pub).read_text()[:8192].strip()
                if re.match(r"^(ssh-(ed25519|rsa|dss)|ecdsa-sha2-|sk-ssh-|sk-ecdsa-)", public_key):
                    return 200, {"ok": True, "pubkey": public_key, "path": pub}
            except OSError:
                pass
        return 200, {"ok": False, "pubkey": "", "path": pub}

    if action == "ssh-keygen":
        home = os.path.expanduser("~")
        sshdir = os.path.join(home, ".ssh")
        key = os.path.join(sshdir, "id_ed25519")
        pub = key + ".pub"
        try:
            os.makedirs(sshdir, exist_ok=True)
            os.chmod(sshdir, 0o700)
        except OSError:
            pass
        if not os.path.isfile(key):
            comment = (body.get("comment") or "layaider").strip()[:120] or "layaider"
            ok, out = sh_full(["ssh-keygen", "-t", "ed25519", "-q", "-N", "", "-f", key, "-C", comment], cwd=home)
            if not os.path.isfile(pub):
                return 200, {"ok": False, "output": out or "ssh-keygen failed"}
        try:
            return 200, {"ok": True, "pubkey": open(pub).read().strip(), "path": pub}
        except OSError as e:
            return 200, {"ok": False, "output": str(e)}

    if not _is_work_tree():
        return 400, {"ok": False, "error": "no repo"}

    if action in ("fetch", "preview", "apply", "pull", "push", "populate", "test-write"):
        return _sync_remote(action, body)

    # test validates a connection without changing anything (read-only).
    if action == "test":
        url = (body.get("url") or "").strip()
        if url and not _valid_remote_url(url, allow_userinfo=False):   # a raw client URL -> reject ext::/-opt injection
            return 200, {"ok": False, "kind": "error", "message": "unsupported remote URL"}
        ok, out = _run_net(["git", "ls-remote", "--heads", url or "origin"], timeout=25)
        if ok:
            heads = len([ln for ln in out.splitlines() if ln.strip()])
            return 200, {"ok": True, "kind": "ok", "heads": heads, "message": "connection OK"}
        return 200, {"ok": False, "kind": _classify_git_error(out), "message": out[:600]}

    # connect = set remote (if a url is given) -> fetch -> link upstream when a
    # matching remote branch exists. This is what makes status populate; saving
    # a remote alone never sets up tracking.
    if action == "connect":
        url = (body.get("url") or "").strip()
        name = (body.get("name") or "origin").strip()
        if not valid_remote_name(name):
            return 400, {"ok": False, "error": "bad remote name"}
        if url:
            if not _valid_remote_url(url, allow_userinfo=False):
                return 400, {"ok": False, "error": "unsupported remote URL"}
            remotes = (sh(["git", "remote"]) or "").split()
            if name in remotes:
                sh_full(["git", "remote", "set-url", name, url])
            else:
                sh_full(["git", "remote", "add", name, url])
        ok_f, out_f = _run_net(["git", "fetch", "--prune", name], timeout=40)
        if not ok_f:
            return 200, {"ok": False, "stage": "fetch", "kind": _classify_git_error(out_f),
                         "message": out_f[:600]}
        branch = _branch()
        rb = name + "/" + branch
        # does the remote have a branch matching our current local branch?
        has_rb = bool(sh(["git", "rev-parse", "--verify", "--quiet", "refs/remotes/" + rb]))
        if has_rb:
            ok_u, out_u = sh_full(["git", "branch", "--set-upstream-to=" + rb])
            return 200, {"ok": ok_u, "stage": "linked", "upstream": rb, "message": out_u}
        return 200, {"ok": True, "stage": "nobranch",
                     "message": "fetched OK, but the remote has no '" + branch
                                + "' branch yet — push to publish it and set tracking"}

    # --- targets (a connection applied to this repo) ---
    if action == "targets-list":
        entry, migrated = ensure_targets()
        return 200, {"ok": True, "default": entry.get("default"),
                     "targets": entry.get("targets", []), "connections": _profiles(read_auths()),
                     "migrated": migrated}

    if action in ("target-test", "target-save"):
        return _setup_remote(action, body)

    if action == "target-default":
        key = _repo_key()
        data = read_targets_all()
        entry = data.get(key) or {"default": None, "targets": []}
        t = next((x for x in entry["targets"] if x.get("id") == body.get("id")), None)
        if not t:
            return 400, {"ok": False, "error": "unknown target"}
        entry["default"] = t.get("id")
        data[key] = entry
        write_targets_all(data)
        rb = (t.get("remoteName") or "origin") + "/" + (t.get("branch") or _branch())
        if sh(["git", "rev-parse", "--verify", "--quiet", "refs/remotes/" + rb]):
            sh_full(["git", "branch", "--set-upstream-to=" + rb])
        return 200, {"ok": True, "default": entry["default"], "targets": entry["targets"]}

    if action == "target-delete":
        key = _repo_key()
        data = read_targets_all()
        entry = data.get(key) or {"default": None, "targets": []}
        t = next((x for x in entry["targets"] if x.get("id") == body.get("id")), None)
        was_default = entry.get("default") == body.get("id")
        entry["targets"] = [x for x in entry["targets"] if x.get("id") != body.get("id")]
        if was_default:
            entry["default"] = entry["targets"][0]["id"] if entry["targets"] else None
        data[key] = entry
        write_targets_all(data)
        if was_default:
            # The branch may have been tracking the deleted target's remote. Repoint
            # the upstream to the new default (or drop it) BEFORE removing the remote,
            # so the branch isn't left tracking a remote that no longer exists.
            nd = next((x for x in entry["targets"] if x.get("id") == entry["default"]), None)
            rb = (nd.get("remoteName") or "origin") + "/" + (nd.get("branch") or _branch()) if nd else None
            if rb and sh(["git", "rev-parse", "--verify", "--quiet", "refs/remotes/" + rb]):
                sh_full(["git", "branch", "--set-upstream-to=" + rb])
            else:
                sh_full(["git", "branch", "--unset-upstream"])
        if t and body.get("removeRemote"):
            rn = t.get("remoteName") or "origin"
            if rn in (sh(["git", "remote"]) or "").split():
                sh_full(["git", "remote", "remove", rn])
        return 200, {"ok": True, "default": entry["default"], "targets": entry["targets"]}

    if session.aider_status()["active"]:
        return 423, {"ok": False, "error": "locked", "reason": "aider is running"}

    if action in ("abort", "continue"):
        cwd = _repo_key()
        if body.get("expectedRepo") and body["expectedRepo"] != cwd:
            return _remote_result(False, "The active repository changed. Open Sync again.")
        pending = _operation_in_progress(cwd)
        command = {"MERGE_HEAD": "merge", "rebase-merge": "rebase", "rebase-apply": "rebase",
                   "CHERRY_PICK_HEAD": "cherry-pick", "REVERT_HEAD": "revert"}.get(pending)
        if not command:
            return _remote_result(False, "There is no Git operation in progress.")
        if action == "continue":
            unresolved = sh(["git", "diff", "--name-only", "--diff-filter=U"], cwd=cwd)
            if unresolved is None or unresolved:
                return _remote_result(False, "Resolve and stage the conflicted files before continuing.")
            staged = sh(["git", "diff", "--cached", "--name-only", "-z"], cwd=cwd)
            if staged is None or _protected_in(filter(None, (staged or "").split("\0"))):
                return _remote_result(False, "Review protected staged files before continuing.")
            ok, output = _run_net(["git", "-c", "core.editor=true", command, "--continue"], cwd=cwd)
        else:
            ok, output = sh_full(["git", command, "--abort"], cwd=cwd)
        return _remote_result(ok, output or (command + (" aborted." if action == "abort" else " continued.")))

    if action in ("switch", "create"):
        cwd = _repo_key()
        if body.get("expectedRepo") and body["expectedRepo"] != cwd:
            return _remote_result(False, "The active repository changed. Open Sync again.")
        branch = body.get("branch") if action == "switch" else body.get("name")
        if not valid_branch(branch):
            return 400, {"ok": False, "error": "bad branch"}
        if action == "create":
            args = ["git", "switch", "-c", branch]
        elif body.get("remoteRef") is True:
            if "/" not in branch:
                return 400, {"ok": False, "error": "bad remote branch"}
            args = ["git", "switch", "--track", "-c", branch.split("/", 1)[1], branch]
        else:
            args = ["git", "switch", branch]
        ok, output = sh_full(args, cwd=cwd)
        return _remote_result(ok, output)

    if action == "remote":
        url = (body.get("url") or "").strip()
        name = (body.get("name") or "origin").strip()
        if not url:
            return 400, {"ok": False, "error": "empty url"}
        if not _valid_remote_url(url, allow_userinfo=False):
            return 400, {"ok": False, "error": "unsupported remote URL"}
        if not valid_remote_name(name):
            return 400, {"ok": False, "error": "bad remote name"}
        remotes = (sh(["git", "remote"]) or "").split()
        if name in remotes:
            ok, out = sh_full(["git", "remote", "set-url", name, url])
        else:
            ok, out = sh_full(["git", "remote", "add", name, url])
        return 200, {"ok": ok, "output": out, "name": name}

    if action == "disconnect":
        key = _repo_key()
        status = _git_sync_status()
        name = status.get("remote")
        if (not key or body.get("expectedRepo") != key or not name or
                status.get("operation") or body.get("name") != name or body.get("url") != status["url"]):
            return 409, {"ok": False, "error": "Destination changed. Review Sync again."}
        data = read_targets_all()
        entry = data.get(key, {})
        targets = entry.get("targets", [])
        if len((sh(["git", "remote"]) or "").split()) > 1 or len(targets) > 1:
            return 409, {"ok": False, "error": "Multiple destinations. Use Advanced Sync to manage one at a time."}
        if not valid_remote_name(name):
            return 400, {"ok": False, "error": "Unsupported remote name."}
        ok, _ = sh_full(["git", "remote", "remove", name])
        if not ok:
            return 409, {"ok": False, "error": "Git could not remove this remote."}
        entry.update(default=None, targets=[])
        data[key] = entry
        write_targets_all(data)
        return 200, {"ok": True}

    if action == "remote-remove":
        name = (body.get("name") or "origin").strip()
        remotes = (sh(["git", "remote"]) or "").split()
        if name not in remotes:
            return 200, {"ok": True, "output": "no such remote"}
        ok, out = sh_full(["git", "remote", "remove", name])
        return 200, {"ok": ok, "output": out}

    if action == "set-upstream":
        up = (body.get("upstream") or "").strip()
        if not up:
            ok, out = sh_full(["git", "branch", "--unset-upstream"])
            return 200, {"ok": ok, "output": out}
        if not valid_branch(up) or "/" not in up:
            return 400, {"ok": False, "error": "upstream must be REMOTE/BRANCH, e.g. origin/main"}
        ok, out = sh_full(["git", "branch", "--set-upstream-to=" + up])
        return 200, {"ok": ok, "output": out}

    if action == "identity":
        name = (body.get("name") or "").strip()
        email = (body.get("email") or "").strip()
        scope = body.get("scope") or "repo"
        if scope not in ("repo", "global"):
            return 400, {"ok": False, "error": "bad scope"}
        if not name or not email or "\n" in name or "\n" in email \
                or len(name) > 120 or len(email) > 160:
            return 400, {"ok": False, "error": "name and email required"}
        # Capture before/after so the UI can show the consequence (precaution for a
        # config-mutating action). scope "global" writes ~/.gitconfig; "repo" writes
        # the active repo's .git/config.
        gargs = ["git", "config"] + (["--global"] if scope == "global" else [])
        before = {"name": sh(gargs + ["user.name"]) or "",
                  "email": sh(gargs + ["user.email"]) or ""}
        ok1, o1 = sh_full(gargs + ["user.name", name])
        ok2, o2 = sh_full(gargs + ["user.email", email])
        return 200, {"ok": ok1 and ok2, "scope": scope,
                     "before": before, "after": {"name": name, "email": email},
                     "output": (o1 + " " + o2).strip()}

    return 400, {"ok": False, "error": "unknown action"}


def _review_hunks(body):
    """Rebuild a single-file patch locally. A client can choose indices only."""
    cwd, path = _repo_key(), body.get("file")
    changed = git_changes()
    if (not cwd or body.get("expectedRepo") != cwd or not changed.get("commitReview")
            or path not in [r["file"] for r in changed["modified"]]
            or not reviewable(cwd, path) or not (Path(cwd) / path).is_file()
            or _operation_in_progress(cwd)):
        return 409, {"ok": False, "error": "Choose a modified tracked text file."}
    cmd = ["git", "--literal-pathspecs", "diff", "--no-ext-diff", "--no-textconv",
           "--no-color", "--no-renames", "--unified=3", "--", path]
    diff = subprocess.run(cmd, cwd=cwd, capture_output=True, timeout=20)
    if diff.returncode or len(diff.stdout) > 1024 * 1024:
        return 409, {"ok": False, "error": "Use whole-file staging for large files."}
    pieces = re.split(rb"(?m)(?=^@@ -[0-9]+)", diff.stdout)
    header, hunks = pieces[0], pieces[1:]
    if not hunks or b"\nold mode " in header or b"\nnew file " in header:
        return 409, {"ok": False, "error": "Use whole-file staging for mode or binary changes."}
    token = hashlib.sha256(changed["commitReview"].encode() + diff.stdout).hexdigest()
    if "selected" not in body:
        return 200, {"ok": True, "token": token,
                     "hunks": [h.decode("utf-8", "replace") for h in hunks]}
    selected = body["selected"]
    if (body.get("token") != token or not isinstance(selected, list) or not selected
            or not all(type(i) is int and 0 <= i < len(hunks) for i in selected)
            or len(set(selected)) != len(selected)):
        return 409, {"ok": False, "error": "Choose sections from a fresh review."}
    patch = header + b"".join(hunks[i] for i in sorted(selected))
    result = subprocess.run(["git", "apply", "--cached", "--whitespace=nowarn"],
                            input=patch, cwd=cwd, capture_output=True, timeout=30)
    if result.returncode:
        return 409, {"ok": False, "error": "Could not apply these sections. Review the file again."}
    return 200, {"ok": True, "output": "Selected sections staged."}


def _history_action(body):
    """Prepare changes for review, or undo to the index with a recovery branch."""
    cwd, action = _repo_key(), body.get("operation")
    oid = body.get("hash")
    head = sh(["git", "rev-parse", "--verify", "HEAD"])
    if (not cwd or body.get("expectedRepo") != cwd or not head or
            not isinstance(oid, str) or not re.fullmatch(r"[0-9a-f]{40}|[0-9a-f]{64}", oid)
            or action not in ("undo", "revert", "cherry-pick") or _operation_in_progress(cwd)
            or not body.get("commitReview") or body["commitReview"] != _commit_review()):
        return 409, {"ok": False, "error": "History changed. Refresh the selected copy."}
    if sh(["git", "status", "--porcelain", "--untracked-files=all"]) != "":
        return 409, {"ok": False, "error": "Commit or stash your working and staged edits first."}
    parents = (sh(["git", "rev-list", "--parents", "-n", "1", oid]) or "").split()
    if len(parents) != 2 or parents[0] != oid:
        return 409, {"ok": False, "error": "Choose a commit with one parent."}
    if action == "undo" and oid != head:
        return 409, {"ok": False, "error": "Only the latest commit can be undone."}
    raw = sh(["git", "diff", "--name-only", "--no-renames", "-z", parents[1], oid])
    paths = [f for f in (raw or "").split("\0") if f]
    if not paths or len(paths) > 800 or any(not valid_file(f) for f in paths) or _protected_in(paths):
        return 409, {"ok": False, "error": "Cannot safely apply this revision. Review its files individually."}
    preview = {"head": head, "hash": oid, "paths": paths, "operation": action}
    if "preview" not in body:
        return 200, {"ok": True, "preview": preview}
    if body["preview"] != preview or body["commitReview"] != _commit_review():
        return 409, {"ok": False, "error": "History changed. Review again."}
    if action == "undo":
        recovery = "recovery/undo-" + uuid.uuid4().hex[:12]
        if sh(["git", "branch", recovery, head]) is None:
            return 409, {"ok": False, "error": "Could not save a recovery branch."}
        ok = sh(["git", "reset", "--soft", parents[1]]) is not None
        return 200, {"ok": ok, "output": "Previous tip saved on " + recovery}
    # Preflight the exact patch. Refuse conflicts instead of leaving a partial application.
    start, end = (oid, parents[1]) if action == "revert" else (parents[1], oid)
    patch = subprocess.run(["git", "diff", "--no-ext-diff", "--no-textconv", "--binary",
                            "--no-renames", start, end, "--"], cwd=cwd, capture_output=True, timeout=45)
    if patch.returncode or len(patch.stdout) > 24 * 1024 * 1024:
        return 409, {"ok": False, "error": "This revision is too large or unavailable."}
    for check in (True, False):
        result = subprocess.run(["git", "apply", "--index", "--whitespace=nowarn"] +
                                (["--check"] if check else []), input=patch.stdout, cwd=cwd,
                                capture_output=True, timeout=45)
        if result.returncode:
            return 409, {"ok": False, "error": "Patch cannot apply cleanly. Review the working copy."}
    return 200, {"ok": True, "output": "Changes staged. Review them before committing."}


@_repo_write
def do_write(action, body):
    if action == "file-decision":
        try:
            return _decide_files(body)
        except (OSError, ValueError, subprocess.SubprocessError) as exc:
            return _remote_result(False,session.redact_secrets(str(exc))[:400])
    if action == "workbench":
        import workbench
        try:
            if not _is_work_tree() or body.get("expectedRepo") != _repo_key():
                raise ValueError("Repository changed. Open the tools again.")
            return 200, workbench.run(Path(_repo_key()),body)
        except (OSError,ValueError,KeyError,TypeError,subprocess.SubprocessError) as exc:
            return 409, {"ok":False,"error":session.redact_secrets(str(exc))[:300]}
    if action == "integrity":
        if body.get("kind") == "restore" and session.aider_status()["active"]:
            return 423, {"ok": False, "error": "End the Aider session before restoring a file."}
        try:
            if not _is_work_tree():
                raise ValueError("Select a Git repository.")
            return 200, integrity.Review().handle(body)
        except (OSError, ValueError, TypeError, KeyError, subprocess.SubprocessError) as exc:
            return 409, {"ok": False, "error": str(exc)}
    if session.aider_status()["active"]:
        return 423, {"ok": False, "error": "locked", "reason": "aider is running"}

    f = body.get("file")
    h = body.get("hash")

    if action == "ignored-review":
        cwd = _repo_key()
        if not cwd or body.get("expectedRepo") != cwd or _operation_in_progress(cwd):
            return 409, {"ok": False, "error": "Review the selected repository first."}
        raw = sh(["git", "ls-files", "--others", "--ignored", "--exclude-standard", "-z"])
        if raw is None:
            return 409, {"ok": False, "error": "Git could not list ignored files."}
        ignored = [f for f in raw.split("\0") if f and reviewable(cwd, f)]
        if "paths" not in body:
            query = str(body.get("filter", ""))[:200].casefold()
            matches = [f for f in ignored if query in f.casefold()]
            return 200, {"ok": True, "files": matches[:250], "total": len(matches)}
        paths = body["paths"]
        if (not isinstance(paths, list) or not 1 <= len(paths) <= 250 or
                not all(isinstance(f, str) for f in paths) or len(set(paths)) != len(paths)
                or not set(paths).issubset(ignored)):
            return 409, {"ok": False, "error": "Check the ignore rules and your selection."}
        plan = _stage_plan(dict(untracked=paths, modified=[], commitReview=_commit_review()))
        if not plan["token"] or plan["paused"] or plan["excluded"]:
            return 409, {"ok": False, "error": "Refresh the file list and review exclusions."}
        if "confirm" not in body:
            return 200, {"ok": True, "token": plan["token"], "paths": paths}
        if body["confirm"] != plan["token"]:
            return 409, {"ok": False, "error": "Ignored files or the index changed. Review again."}
        result = subprocess.run(["git", "--literal-pathspecs", "add", "-f", "--pathspec-from-file=-",
                                 "--pathspec-file-nul"], cwd=cwd, capture_output=True, timeout=90,
                                input=b"".join(p.encode("utf-8")+b"\0" for p in paths))
        return 200, {"ok": not result.returncode, "output": "Check the staged files in Git."}
    if action == "hunks":
        return _review_hunks(body)
    if action == "history-action":
        return _history_action(body)
    if action == "stage-reviewed":
        return _stage_reviewed(body)
    if action == "stage":
        if not valid_file(f):
            return 400, {"ok": False, "error": "bad file"}
        reason = _commit_block_reason(f)
        if reason:
            return 200, {"ok": False, "error": "protected", "file": f,
                         "reason": reason, "protected": [{"file": f, "reason": reason}]}
        return 200, {"ok": sh(["git", "--literal-pathspecs", "add", "--", f]) is not None}

    if action == "unstage":
        if not valid_file(f):
            return 400, {"ok": False, "error": "bad file"}
        # A path-limited reset only updates the index. It also works before
        # the first commit, when restore --staged has no HEAD to read.
        ok, output = sh_full(["git", "--literal-pathspecs", "reset", "--", f])
        return 200, {"ok": ok, "output": output}

    if action == "commit":
        msg = (body.get("message") or "").strip()
        if not msg:
            return 400, {"ok": False, "error": "empty message"}
        # Final guard: refuse if anything currently staged is on the never-commit
        # list (e.g. force-added or already-tracked-by-accident). Lists the
        # offenders so the UI can show which to unstage.
        if "commitReview" in body and (not body["commitReview"] or body["commitReview"] != _commit_review()):
            return 409, {"ok": False, "error": "Staged files, branch or author changed. Review again."}
        names = sh(["git", "diff", "--cached", "--name-only", "--no-renames", "-z"])
        if names is None:
            return 409, {"ok": False, "error": "Unable to verify the staged paths."}
        staged = [name for name in names.split("\0") if name]
        blocked = _protected_in(staged)
        if blocked:
            names = ", ".join(b["file"] for b in blocked)
            return 200, {"ok": False, "error": "protected-staged", "protected": blocked,
                         "output": "refused — unstage protected file(s) first: " + names}
        try:
            report = integrity.Review().scan("staged")
        except (ValueError, OSError, subprocess.SubprocessError) as exc:
            return 409, {"ok": False, "error": "File review failed. " + str(exc)}
        if report["critical"] and body.get("integrityConfirm") != report["token"]:
            return 409, {"ok": False, "error": "Review critical staged changes and confirm again."}
        if "commitReview" in body and body["commitReview"] != _commit_review():
            return 409, {"ok": False, "error": "The Git index changed during review. Refresh Git."}
        if body.get("amend") is True:
            head = sh(["git", "rev-parse", "--verify", "HEAD"])
            recovery = "recovery/amend-" + uuid.uuid4().hex[:12]
            if (not head or body.get("expectedRepo") != _repo_key() or
                    body.get("commitReview") != _commit_review() or _operation_in_progress(_repo_key()) or
                    sh(["git", "branch", recovery, head]) is None):
                return 409, {"ok": False, "error": "Amend stopped. Check the branch and recovery point."}
            ok, out = sh_full(["git", "commit", "--amend", "-m", msg[:500]])
            return 200, {"ok": ok, "output": out, "recovery": recovery}
        ok, out = sh_full(["git", "commit", "-m", msg[:500]])
        return 200, {"ok": ok, "output": out}

    if action == "discard":
        if not valid_file(f):
            return 400, {"ok": False, "error": "bad file"}
        out = sh(["git", "stash", "push", "-m", "discard " + f, "--", f])
        return 200, {"ok": out is not None, "output": out,
                     "stashed": bool(out and "No local changes" not in out)}

    if action == "restore":
        if not valid_file(f) or not (h and HEX.match(h)):
            return 400, {"ok": False, "error": "bad args"}
        if sh(["git", "--literal-pathspecs", "stash", "push", "-m", "pre-restore " + f, "--", f]) is None:
            return 409, {"ok": False, "error": "Could not save the current file. Restore cancelled."}
        return 200, {"ok": sh(["git", "--literal-pathspecs", "checkout", h, "--", f]) is not None}

    if action == "reset-hard":
        if not (h and HEX.match(h)):
            return 400, {"ok": False, "error": "bad hash"}
        head = sh(["git", "rev-parse", "--verify", "HEAD"])
        if not head or not sh(["git", "rev-parse", "--verify", h+"^{commit}"]):
            return 409, {"ok": False, "error": "Select a valid commit before resetting."}
        # A hard reset can silently replace even ignored, untracked content.
        # Compare both file paths and file/directory collisions before stashing.
        ignored = sh(["git","ls-files","--others","--ignored","--exclude-standard","-z"])
        target = sh(["git","ls-tree","-rz","--name-only",h])
        if ignored is None or target is None:
            return 409, {"ok":False,"error":"Cannot verify ignored files. Reset cancelled."}
        names = {v.casefold() for v in target.split("\0") if v}
        dirs = {str(d).replace(os.sep,"/") for v in names for d in Path(v).parents}
        for item in filter(None,ignored.split("\0")):
            path = item.rstrip("/").casefold()
            if path in names or path in dirs or any(str(d).replace(os.sep,"/") in names for d in Path(path).parents):
                return 409, {"ok":False,"error":"Reset would replace an ignored path. Move it to safety first."}
        recovery = "recovery/before-reset-" + uuid.uuid4().hex[:12]
        if sh(["git", "branch", recovery, head]) is None:
            return 409, {"ok": False, "error": "Could not preserve the current branch tip. Reset cancelled."}
        dirty = sh(["git", "status", "--porcelain", "--untracked-files=all"])
        if dirty is None:
            return 409, {"ok": False, "error": "Cannot check working files. Reset cancelled."}
        if dirty:
            before = sh(["git","rev-parse","--verify","refs/stash"])
            saved = sh(["git","stash","push","-u","-m",recovery])
            after = sh(["git","rev-parse","--verify","refs/stash"])
            if saved is None or not after or before == after or sh(["git","rev-parse",after+"^1"]) != head:
                return 409, {"ok":False,"error":"Cannot verify the safety stash. Reset cancelled. Inspect stashes."}
        if sh(["git","status","--porcelain","--untracked-files=all"]) != "" or sh(["git","rev-parse","HEAD"]) != head:
            return 409, {"ok":False,"error":"Working copy changed. Reset cancelled. Check recovery branches and stashes."}
        return 200, {"ok": sh(["git", "reset", "--hard", h]) is not None}

    if action == "undo":
        return 200, {"ok": sh(["git", "reset", "--soft", "HEAD~1"]) is not None}

    if action == "tag":
        name = body.get("name") or ""
        if not (h and HEX.match(h)) or not valid_branch(name):
            return 400, {"ok": False, "error": "bad args"}
        return 200, {"ok": sh(["git", "tag", name, h]) is not None}

    return 404, {"ok": False, "error": "unknown action"}


def vault_connection(body):
    """Confirm on the PC before making a saved GitHub token available to the local vault."""
    op=body.get("op")
    if op=="list":
        return {"items":[c for c in _profiles(read_auths()) if c.get("host","").lower()=="github.com" and c.get("hasToken")]}
    if op=="export":
        profile=_profile(body.get("id"))
        if not profile or profile.get("host","").lower()!="github.com" or not profile.get("credential"):
            raise ValueError()
        if os.name!="nt":
            return {"error":"For this service use Add token to enter the GitHub token directly into the encrypted vault."}
        import ctypes
        msg="Allow the local dashboard to encrypt the saved GitHub token for "+profile["label"]+" into your Layaider vault? Only allow a backup you just requested."
        if ctypes.windll.user32.MessageBoxW(None,msg,"Layaider credential backup",0x00010134)!=6:
            return {"error":"Token export cancelled."}
        c=_connection(profile["id"])
        if c.get("revision")!=profile.get("revision"):
            raise ValueError()
    elif op in ("restore","verify"):
        c=body["item"]
    else:
        raise ValueError()
    token=c.get("token","").strip()
    if not token or len(token)>4096 or "\n" in token or "\r" in token:
        raise ValueError()
    who,problem=_github_api("/user",token)
    if problem or not who:
        return {"error":"GitHub could not verify this token. Check access and expiry."}
    login=who["login"]
    if (any(c.get(k) and c[k].casefold()!=login.casefold() for k in ("username","login")) or
            (c.get("githubId") and str(c["githubId"])!=str(who["id"]))):
        return {"error":"GitHub identity differs from the selected account."}
    item=dict(login=login,githubId=str(who["id"]),label=(c.get("label") or login)[:60],
              name=c.get("name",""),email=c.get("email",""),token=token)
    if op!="restore":
        return item
    with _sync_lock:
        records=read_auths()
        if any(r.get("label")==item["label"] for r in records):
            return {"error":"That label is already in use. Choose a different name to preserve the existing connection."}
        code,result=_do_sync("connection-save",dict(label=item["label"],username=login,token=token,host="github.com",
                            name=item["name"],email=item["email"],method="https",verifyGithub=True,
                            expectedGithubId=item["githubId"]),verified=(token,who))
        return {"ok":True} if code==200 and result.get("ok") else {"error":"Cannot save connection."}
