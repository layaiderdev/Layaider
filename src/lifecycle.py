"""Local working copy operations, called under core's mutation lock."""
import hashlib
import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import time

import config

_reviews = {}


def _git(root, *args):
    env = {k:v for k,v in os.environ.items() if not k.startswith("GIT_")}
    env.update(GIT_OPTIONAL_LOCKS="0", GIT_TERMINAL_PROMPT="0")
    p = subprocess.run(["git","-c","core.fsmonitor=false","-C",str(root),*args],
                       stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=30, env=env)
    if p.returncode:
        raise ValueError("Git cannot verify this checkout. Check access and repository integrity.")
    return p.stdout


def _require(test, reason="The copy changed. Review it again."):
    if not test:
        raise ValueError(reason)


def _check_dir(path):
    _require(path.is_absolute() and path.resolve(strict=True) == path and path.is_dir()
             and not path.is_symlink() and not getattr(path, "is_junction", lambda:False)(),
             "Use the original folder. Links and redirected folders cannot be moved.")


def _inspect(root):
    _check_dir(root)
    _require((root / ".git").is_dir() and not (root / ".git").is_symlink(),
             "Linked worktree, submodule or missing Git directory. Use Git worktree tools.")
    meta = root / ".git"
    _check_dir(meta)
    _require(not any((meta / name).exists() for name in (
        "worktrees", "modules", "commondir", "objects/info/alternates", "MERGE_HEAD",
        "rebase-apply", "rebase-merge", "CHERRY_PICK_HEAD", "REVERT_HEAD", "BISECT_START",
        "sequencer", "index.lock")) and not (root/".gitmodules").exists(),
        "Finish Git operations and detach shared worktrees or submodules before removal.")
    _require(Path(os.fsdecode(_git(root,"rev-parse","--show-toplevel").rstrip(b"\n"))).resolve() == root)
    refs = _git(root,"for-each-ref","--format=%(refname) %(objectname)")
    status = _git(root,"status","--porcelain=v1","-z","--untracked-files=all","--ignored=matching")
    rows = list(filter(None,status.split(b"\0")))
    branch = (meta/"HEAD").read_text().strip().removeprefix("ref: refs/heads/")
    tips=["--branches"]
    if not (meta/"HEAD").read_text().startswith("ref: "):
        tips.append("HEAD")
    outgoing=int(_git(root,"rev-list","--count",*tips,"--not","--remotes"))
    counts = dict(branch=branch, branches=refs.count(b"refs/heads/"), outgoing=outgoing,
                  stashes=len(_git(root,"stash","list","--format=%H").splitlines()),
                  ignored=sum(r.startswith(b"!!") for r in rows),
                  pending=sum(len(r)>2 and r[2:3]==b" " and not r.startswith(b"!!") for r in rows))
    return counts, hashlib.sha256(refs+status+str(counts).encode()+_inventory(root)).hexdigest()


def _inventory(root):
    digest = hashlib.sha256()
    seen = 0
    def fail(exc):
        raise exc
    for folder, dirs, files in os.walk(root, onerror=fail):
        dirs.sort()
        for name in ["."] + dirs + sorted(files):
            item = Path(folder)/name
            entry = item.lstat()
            _require(not (getattr(entry, "st_file_attributes",0) & 1024 and not item.is_symlink()),
                     "Move reparse points out of this copy before proceeding.")
            _require(not (name in dirs and (item.is_mount() or (name.lower()==".git" and item.parent!=root))),
                     "A mounted folder or nested repository requires separate review.")
            _require(name.lower()!=".git" or item.parent==root, "Nested Git copy found.")
            digest.update(repr((str(item.relative_to(root)),entry.st_ino,entry.st_mode,entry.st_size,entry.st_mtime_ns)).encode())
            seen += 1
            _require(seen<=250000,"Copy too large to review here.")
    return digest.digest()


def _file():
    return config.state_dir()/"copy-recovery.json"


def _records():
    return json.loads(_file().read_text(encoding="utf8")) if _file().exists() else {}


def _put(items):
    config._atomic_write_json(_file(),items)


def hidden():
    return {v["path"] for v in _records().values() if v["kind"]=="forget"}


def _source(root, kind):
    return root/".git" if kind=="deinit" else root


def _dest(root, key):
    return root.parent/(".layaider-recovery-"+key)/"copy"


def _move(src,dst):
    _require(not os.path.lexists(dst),"Destination already exists. Nothing was overwritten.")
    src.rename(dst)


def _review(purpose, path, fingerprint):
    now = time.monotonic()
    for k,v in list(_reviews.items()):
        if v[0] < now or len(_reviews)>64:
            del _reviews[k]
    token=secrets.token_urlsafe(24)
    _reviews[token]=(now+300,purpose,path,fingerprint)
    return token


def _verify(body,purpose,path,fingerprint):
    review=_reviews.pop(body.get("ticket",""),None)
    _require(review and review[0] >= time.monotonic() and review[1:]==(purpose,path,fingerprint),
             "This review expired or the files changed. Review the copy again.")


def manage(body):
    items=_records()
    op=body.get("operation")
    if op=="list":
        return dict(ok=True,items=[dict(id=k,**v) for k,v in items.items()])
    if op in ("restore","purge","inspect"):
        key=body.get("id")
        _require(isinstance(key,str) and len(key)==32 and key.isalnum() and key in items,"Recovery item missing.")
        item=items[key]
        root=Path(item["path"])
        kind=item["kind"]
        _check_dir(root.parent)
        slot=_dest(root,key)
        if kind!="forget":
            _check_dir(slot.parent)
            _check_dir(slot)
            if kind=="deinit":
                _check_dir(root)
                _require(root.stat().st_ino==item["parent"], "The original folder was replaced.")
        sig=_inventory(slot).hex() if kind!="forget" else str(root.stat().st_ino)
        if op=="inspect":
            return dict(ok=True,**item,ticket=_review("recover",key,sig))
        _verify(body,"recover",key,sig)
        if op=="purge":
            _require(kind!="forget" and body.get("confirm")==root.name, "Enter the original folder name.")
            shutil.rmtree(slot)
        elif kind!="forget":
            _move(slot,_source(root,kind))
        else:
            _require(config.is_git_repo(str(root)) and root.stat().st_ino==item["parent"],
                     "The folder moved or changed. Add it as a new copy.")
        del items[key]
        _put(items)
        if kind!="forget":
            try:
                slot.parent.rmdir()
            except OSError:
                pass
        if op=="restore":
            config.add_to_catalog(str(root))
        return dict(ok=True)
    path=body.get("path")
    _require(isinstance(path,str) and path and any(r["path"]==path and r.get("available")
        for r in config.discover_repos()), "Choose an available managed server repository.")
    root=Path(path)
    _require(all(x and x not in (".","..") for x in root.parts), "Choose the original folder.")
    _require(root!=root.parent and root!=Path.home() and root!=Path(config.git_workspace_root()).resolve()
             and not any(p==root or root in p.parents for p in
                         (Path(__file__).resolve(),config.state_dir().resolve(),Path.cwd().resolve())),
             "The service, workspace and home folders are protected.")
    data,sig=_inspect(root)
    if op=="review":
        return dict(ok=True,**data,path=path,ticket=_review("review",path,sig),
                    canMove=root.parent==Path(config.git_workspace_root()).resolve())
    _require(op in ("deinit","forget","archive"))
    _verify(body,"review",path,sig)
    if op=="archive":
        _require(root.parent==Path(config.git_workspace_root()).resolve(),
                 "Only direct workspace children can be archived as a whole.")
    key=secrets.token_hex(16)
    dest=_dest(root,key)
    item=dict(path=path,kind=op,parent=root.stat().st_ino,time=int(time.time()*1000))
    if op!="forget":
        _require(not any((p/".git").exists() for p in root.parents),
                 "Move this project out of the parent Git repository first.")
        dest.parent.mkdir(mode=0o700)
    items[key]=item
    try:
        _put(items)
        if op!="forget":
            _move(_source(root,op),dest)
    except Exception:
        del items[key]
        _put(items)
        raise
    config.forget_repo(path)
    config.remove_from_catalog(path,config.current_env())
    return dict(ok=True,id=key,active=config.active_repo())
