"""Repository overview and local-only preferences. Never select a project, fetch refs or run a merge here."""
import concurrent.futures
import os
from pathlib import Path
import re
import subprocess
import threading
import time
from urllib.parse import quote

import git
import config
import github_ops
import scan

_lock = threading.Lock()
_cache = {}
_quota = {}
_pending = set()
_tickets = {}
_paths = {}
_cooldowns = {}
_workers = concurrent.futures.ThreadPoolExecutor(1, thread_name_prefix="github-head")


def invalidate(path):
    if not path:
        return
    resolved = str(Path(path).resolve())
    with _lock:
        for key in _paths.pop(resolved,set()):
            _cache.pop(key,None)
            _pending.discard(key)
            _tickets.pop(key,None)


def _probe(key, slug, branch, cid, revision, ticket):
    # Only query GitHub's API, and only unlock the connection bound to this target.
    tip, error, repo_id = "", "", ""
    profile = {}
    started = time.time()
    try:
        profile = git._connection(cid) if cid is not None else {}
        if cid is not None and (not profile or profile.get("revision") != revision
                                or profile.get("host", "").lower() != "github.com"
                                or profile.get("method") not in ("manual", "https")):
            raise ValueError()
        headers={"overview":True}
        info = github_ops.request("/repos/"+slug+"/branches/"+quote(branch, safe=""), profile.get("token"), headers=headers)
        tip = info["commit"]["sha"]
        try:
            with _lock:
                prior=_cache.get(key)
            if prior and prior[3] and started-prior[0]<3600:
                repo_id=prior[3]
            else:
                repo_id = str(github_ops.request("/repos/"+slug, profile.get("token"),headers=headers)["id"])
            if headers.get("remaining") and headers.get("reset"):
                with _lock:
                    _quota[(cid,revision)]=(int(headers["remaining"]),int(headers["reset"]))
        except Exception:
            pass
        if not re.fullmatch("[a-f0-9]{40}", tip):
            raise ValueError()
    except github_ops.Problem as exc:
        error = str(exc) if exc.code==429 else "GitHub unavailable" if not exc.code else "GitHub HTTP "+str(exc.code)
    except Exception:
        error = "Check saved connection"
    finally:
        with _lock:
            if profile is not None:
                rate=github_ops.budget(profile.get("token"))
                if rate:
                    _quota[(cid,revision)]=(rate.get("remaining"),rate.get("reset",0))
                    _cooldowns[(cid,revision)]=rate.get("until",0)
            if _tickets.get(key) is ticket:
                _cache[key] = (started, "" if error else tip, error, repo_id)
                _tickets.pop(key,None)
                _pending.discard(key)
            if len(_cache) > 1024:
                del _cache[next(iter(_cache))]


def _remote(path, remote, branch, target, url, mode, row):
    spec = git._parse_remote_url(url)
    if not spec or spec["host"].lower() != "github.com":
        return ""
    slug = spec["owner"]+"/"+spec["repo"]
    if not re.fullmatch(r"[A-Za-z0-9-]+/[a-zA-Z0-9_.-]+", slug) or spec["repo"] in (".",".."):
        return ""
    cid = (target or {}).get("connectionId")
    if target and any(str(target.get(k,"")).lower()!=spec[k].lower() for k in ("owner","repo","host","method")):
        row["issue"] = "Remote differs from saved target"
        return ""
    if spec.get("user") or (cid is not None and url != git._build_url(target, spec["owner"], spec["repo"])):
        row["issue"] = "Review remote URL in Sync"
        return ""
    revision = (git._profile(cid) or {}).get("revision") if cid is not None else None
    key = (slug.lower(),branch,cid,revision)
    with _lock:
        _paths.setdefault(str(Path(path).resolve()),set()).add(key)
        when, tip, issue, repo_id = _cache.get(key, (0, "", "", ""))
        age = time.time()-when
        # Anonymous GitHub requests have a small hourly allowance.
        timeout = 1800 if cid is not None else 3600
        left,reset=_quota.get((cid,revision),(None,0))
        until=_cooldowns.get((cid,revision),0)
        if until>time.time():
            mode="local"
            issue="GitHub cooldown"
            row["retryAt"]=until
        if reset>time.time() and left is not None:
            row.update(remaining=left,reset=reset)
            if left<=(100 if cid is not None else 10):
                row["retryAt"]=max(until,reset)
                mode="local"
                issue="GitHub request budget low. Checks paused."
        if mode != "local" and (age >= timeout or (mode == "refresh" and age >= 60)) and key not in _pending:
            _pending.add(key)
            _tickets[key]=object()
            _workers.submit(_probe,key,slug,branch,cid,revision,_tickets[key])
        row.update(reused=mode=="refresh" and age<60, checking=key in _pending, checked=int(when), issue=issue, slug=slug, repoId=repo_id, account=cid, stale=age>=timeout)
    return tip if age <= timeout and not issue else ""


def _local_file():
    return Path(config.state_dir())/"local-repositories.json"


def set_local(path, enabled):
    if type(enabled) is not bool or path not in scan._known_repos():
        raise ValueError("Refresh the list of managed repositories first.")
    saved=set(git.read_json(_local_file(),[]))
    if enabled:
        saved.add(path)
    else:
        saved.discard(path)
    if not git.write_json_secure(_local_file(), sorted(saved)):
        raise ValueError("Unable to save local-only preference.")
    invalidate(path)
    return {"ok":True,"localOnly":enabled}


def _inspect(item, targets, mode, local_only=False):
    path, name = item
    row = dict(path=path, name=name, changes=0, ahead=None, behind=None, source="Local",
               issue="", branch="", action="", checking=False, checked=0)
    def read(*args):
        r = subprocess.run(["git","--no-optional-locks","-c","core.fsmonitor=false",*args],
                           cwd=path, timeout=10, capture_output=True,
                           env=dict(os.environ,GIT_TERMINAL_PROMPT="0",GIT_NO_LAZY_FETCH="1"))
        if r.returncode not in (0,1,128):
            raise ValueError()
        return r.stdout.decode("utf-8","replace").rstrip("\r\n") if not r.returncode else None
    try:
        def paths(*args):
            data=read(*args)
            if data is None:
                raise ValueError()
            return set(filter(None,data.split("\0")))
        index=paths("diff","--numstat","--no-renames","-z","--cached")
        working=paths("diff","--numstat","--no-renames","-z")
        others=paths("ls-files","--others","--exclude-standard","-z")
        def names(rows):
            return [row.split("\t",2)[2] for row in rows if row.count("\t")>=2]
        row["changes"]=git.review_count(path,names(index),names(working),others)
        row["conflict"]=bool(read("ls-files","--unmerged","-z"))
        local = read("symbolic-ref","--short","HEAD")
        row["branch"] = local or "Detached HEAD"
        row["localOnly"]=local_only
        if local_only:
            row["source"]="Local only"
            return row
        if not local:
            row["issue"] = "Select a branch"
            return row
        target = git._default_target(targets.get(str(Path(path).resolve()), {}))
        remote = (target or {}).get("remoteName")
        upstream = read("rev-parse","--abbrev-ref","--symbolic-full-name","@{u}") or ""
        up, _, ref = upstream.partition("/")
        if not remote:
            remotes = (read("remote") or "").splitlines()
            remote = up or ("origin" if "origin" in remotes else next(iter(remotes),""))
        head = read("rev-parse","--verify","--quiet","HEAD")
        if not remote:
            row["source"] = "No remote"
            return row
        if target and target.get("localBranch") not in (None, "", local) and up != remote:
            row["action"] = "Review branch target"
            return row
        bound = target and target.get("localBranch") in (None, "", local)
        branch = (target.get("branch") if bound else "") or (ref if up==remote else "") or local
        if not git.valid_remote_name(remote) or not git.valid_branch(branch):
            raise ValueError()
        row["target"] = remote+"/"+branch
        url = read("remote","get-url",remote)
        if not url:
            row["action"] = "Reconnect remote"
            return row
        tracked = read("rev-parse","--verify","--quiet","refs/remotes/"+row["target"])
        latest = _remote(path,remote,branch,target,url,mode,row)
        # A sync may have finished after an in-flight check began.
        if latest and latest != tracked:
            stamp=read("rev-parse","--git-path","FETCH_HEAD")
            if stamp and (Path(path)/stamp).is_file() and (Path(path)/stamp).stat().st_mtime > row["checked"]+1:
                latest=""
        tip = latest or tracked
        row.update(head=head or "", remoteHead=tip or "", remoteBranch=branch)
        row["source"] = "GitHub" if latest else "Last fetch" if tracked else "Local"
        if tip and head:
            if tip == head:
                row.update(ahead=0,behind=0)
            else:
                counts = read("rev-list","--left-right","--count",head+"..."+tip)
                if counts:
                    row["ahead"], row["behind"] = map(int,counts.split())
                else:
                    row["action"] = ("GitHub changed · review pull" if latest and tracked == head else
                                     "Remote changed · fetch to compare")
        elif head:
            row["action"] = "Preview first push or fetch"
        elif tip:
            row["action"] = "Incoming · review pull"
        if latest and latest != tracked:
            row["fetch"] = True
        return row
    except Exception:
        row["issue"] = "Could not read repository"
        return row


def overview(mode, path=None):
    targets = git.read_targets_all()
    known = scan._known_repos()
    if path is not None:
        if not isinstance(path,str) or path not in known:
            return {"ok":False,"error":"Choose a managed repository."}
        known={path:known[path]}
    saved=set(git.read_json(_local_file(),[]))
    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        rows = list(pool.map(lambda item: _inspect(item, targets, mode, item[0] in saved), known.items()))
    return {"ok":True, "repos":rows, "time":int(time.time())}
