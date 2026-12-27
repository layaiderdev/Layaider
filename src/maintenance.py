"""On-demand setup checks, Git backups and GitHub status for the active copy."""
import os
from pathlib import Path
import re
import shutil
import subprocess
import time
import uuid

import api
import config
import core
import git
import servers
import storage
import update
import vault


def credentials():
    try:
        check = vault.seal("test", "self-test")
        if vault.unseal(check, "self-test") != "test":
            raise vault.VaultError("Check the credential key.")
        for profile in git.read_auths():
            if "credential" in profile:
                vault.unseal(profile["credential"], git._binding(profile))
        storage.read_keys_raw()
        servers.migrate_env()
        servers.list_servers()
        return "Ready · " + ("Windows DPAPI" if os.name == "nt" else "libsodium")
    except vault.VaultError as exc:
        return str(exc)
    except Exception:
        return "Check private storage permissions and existing connection files."


def _root():
    return config.state_dir().resolve() / "git-backups"


def _backups():
    root = _root()
    if not root.is_dir() or root.is_symlink():
        return []
    return [{"name": p.name, "bytes": p.stat().st_size} for p in sorted(root.glob("*.bundle"), reverse=True)
            if p.is_file() and not p.is_symlink() and re.fullmatch(r"[A-Za-z0-9._-]+\.bundle", p.name)]


def diagnostics():
    repo = config.active_repo()
    state = config.state_dir()
    health = []
    if repo:
        for title, args in [("Branch", ["branch", "--show-current"]), ("Commit", ["rev-parse", "--short", "HEAD"]),
                            ("Local / upstream", ["rev-list", "--left-right", "--count", "HEAD...@{u}"])]:
            health.append([title, core.sh(["git", *args], cwd=repo) or "Unavailable"])
        changes = core.sh(["git", "status", "--porcelain"], cwd=repo)
        health.append(["Working tree", "Unavailable" if changes is None else str(len(changes.splitlines())) + " changes"])
        health.append(["Operation", git._operation_in_progress(repo) or "No merge or rebase in progress"])
        files = ("requirements.txt", "pyproject.toml", "package.json", "Cargo.toml", "build.gradle", "go.mod", "pom.xml")
        health.append(["Dependency files", ", ".join(k for k in files if (Path(repo) / k).is_file()) or "None detected at root"])
    result = dict(version=update.VERSION, repo=repo, workspace=config.git_workspace_root(),
                  address=config.server_host(), port=config.server_port(), tools=api._detect_tools(),
                  vault=credentials(), health=health, backups=_backups(), windows=os.name=="nt",
                  startup=core.read_json(state / "startup.json", {}), managed=[],
                  space=shutil.disk_usage(state).free // (1024**2), update=update.status(state))
    try:
        for row in servers.snapshot()["servers"]:
            if row["state"] == "managed" and not row["self"]:
                result["managed"].append(dict(id=row["id"], name=row["name"], up=row["status"]["up"],
                                              auto=row["autostart"], after=row["after"]))
    except Exception:
        result["serviceError"] = "Cannot read the service registry. Check storage and service settings."
    return result


def _git(folder, *args):
    result = subprocess.run(["git", *map(str, args)], cwd=folder, capture_output=True, timeout=300,
                            env=dict(os.environ, GIT_TERMINAL_PROMPT="0", GIT_ALLOW_PROTOCOL="file"))
    if result.returncode:
        raise ValueError("Git could not verify this backup operation. Check committed history, permissions and available space.")


def backup(repo):
    root = _root()
    if root.is_symlink() or Path(repo).resolve() in root.resolve().parents or root.resolve() == Path(repo).resolve():
        raise ValueError("Keep the private backup folder outside this repository.")
    root.mkdir(mode=0o700, exist_ok=True)
    name = time.strftime("%Y%m%d-%H%M%S-") + re.sub("[^a-zA-Z0-9_-]", "_", Path(repo).name)[:48]
    bundle = root / (name + "-" + uuid.uuid4().hex[:10] + ".bundle")
    try:
        _git(repo, "bundle", "create", bundle, "--all")
        if os.name != "nt":
            bundle.chmod(0o600)
        _git(repo, "bundle", "verify", bundle)
    except Exception:
        bundle.unlink(missing_ok=True)
        raise
    return {"message": "Verified " + bundle.name}


def restore(body):
    name, folder = body.get("name"), body.get("folder")
    if name not in [r["name"] for r in _backups()] or not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_-]{0,60}", folder or ""):
        raise ValueError("Choose a backup and enter a new folder name using letters, digits, - or _.")
    root = Path(config.git_workspace_root()).expanduser().resolve(strict=True)
    dest = root / folder
    if dest.exists() or dest.is_symlink():
        raise ValueError("That folder already exists. Choose another name.")
    source = _root() / name
    dest.mkdir(mode=0o700)
    _git(root, "clone", "--no-local", "--", source, dest)
    _git(dest, "fsck", "--full")
    # Keep every saved remote branch reachable after detaching the backup.
    _git(dest, "remote", "rename", "origin", "backup")
    return {"message": "Restored to " + str(dest) + ". Open it in Repositories and connect GitHub before syncing. The backup remote is local."}


def activity(repo):
    dest, error = git._sync_destination(repo)
    if error:
        raise ValueError(error)
    _, _, _, url, conn = dest
    target = git._parse_remote_url(url)
    if not target or target["host"].lower() != "github.com":
        raise ValueError("Connect a GitHub.com target first.")
    slug = target["owner"] + "/" + target["repo"]
    if not re.fullmatch(r"[a-zA-Z0-9-]+/[\w.-]+", slug) or target["repo"] in (".", ".."):
        raise ValueError("Check the GitHub repository address.")
    token = (conn or {}).get("token", "")
    base = "/repos/" + slug
    runs, problem = git._github_api(base + "/actions/runs?per_page=5", token)
    release, missing = git._github_api(base + "/releases/latest", token)
    return dict(slug=slug, issue=problem, releaseIssue=missing, tag=(release or {}).get("tag_name", ""),
                runs=[dict(id=int(r["id"]), title=r.get("name"), status=r.get("conclusion") or r["status"])
                      for r in (runs or {}).get("workflow_runs", [])])


def run(body):
    action = body.get("action")
    repo = config.active_repo()
    if body.get("repo", "") != (repo or ""):
        raise ValueError("The active repository changed. Check again.")
    if action == "backup" and repo:
        return backup(repo)
    if action == "restore":
        return restore(body)
    if action == "activity" and repo:
        return activity(repo)
    if action == "repair":
        core.migrate_credentials()
        return {"message": credentials()}
    if action in ("start", "startup"):
        sid = body.get("id")
        records = {r["id"]: r for r in servers.list_servers() if r["state"]=="managed" and not r["self"]}
        if sid not in records:
            raise ValueError("Check the managed server selection.")
        if action == "start":
            needs = records[sid]["after"]
            if needs and (needs not in records or not servers.compute_status(records[needs])["up"]):
                raise ValueError("Start the prerequisite first.")
            _, reply = servers.start_server(sid)
        else:
            needs, seen = body.get("after", ""), {sid}
            while needs:
                if needs not in records or needs in seen:
                    raise ValueError("Choose an existing prerequisite without a dependency cycle.")
                seen.add(needs)
                needs = records[needs]["after"]
            _, reply = servers.update_server(sid, {"autostart": body.get("auto") is True, "after":body.get("after","")})
        if not reply.get("ok"):
            raise ValueError("Check command, path and permissions in Servers.")
        return {"message":"Start requested. Check the service log." if action=="start" else "Startup preferences saved."}
    raise ValueError("Select a repository and check the operation.")
