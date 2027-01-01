"""Repository-bound comparisons and reversible working file edits with executable metadata."""
import datetime
import hashlib
import os
import re
import secrets
import zipfile

import config
import session
import workcopy as wc


def _store(root):
    return config.state_dir() / "snapshots" / hashlib.sha256(os.fsencode(root)).hexdigest()


def _save(root, files):
    if not files:
        raise ValueError("No eligible files to back up.")
    store = _store(root)
    store.mkdir(mode=0o700, parents=True, exist_ok=True)
    name = datetime.datetime.now().strftime("%Y%m%d-%H%M%S-") + secrets.token_hex(5)
    path = store / (name + ".zip")
    try:
        with path.open("xb") as stream:
            if os.name != "nt":
                os.fchmod(stream.fileno(), 0o600)
            with zipfile.ZipFile(stream, "w", zipfile.ZIP_DEFLATED) as archive:
                for key, data in files.items():
                    entry=zipfile.ZipInfo(key)
                    entry.compress_type=zipfile.ZIP_DEFLATED
                    if os.name=="posix":
                        entry.comment=b"mode-v1"
                        entry.external_attr=(0o100000|((root/key).lstat().st_mode & 0o777))<<16
                    archive.writestr(entry, data)
        if _read_backup(root, name) != files:
            raise ValueError("Snapshot verification failed.")
        return name
    except Exception:
        path.unlink(missing_ok=True)
        raise


def _read_backup(root, name, modes=None):
    if not re.fullmatch(r"\d{8}-\d{6}-[a-f0-9]{10}", name):
        raise ValueError("Unknown snapshot.")
    path = _store(root) / (name + ".zip")
    if path.is_symlink():
        raise ValueError("Snapshot moved.")
    try:
        with zipfile.ZipFile(path) as archive:
            files = {}
            total = 0
            for item in archive.infolist():
                total += item.file_size
                if (not wc._allowed(item.filename) or item.filename in files or item.file_size > wc.MAX_FILE
                        or total > wc.MAX_BYTES or len(files) >= wc.MAX_COUNT):
                    raise ValueError("Invalid snapshot contents.")
                files[item.filename] = archive.read(item)
                if modes is not None and item.comment==b"mode-v1":
                    modes[item.filename]=bool((item.external_attr>>16)&0o100)
            wc._validate(files)
            return files
    except zipfile.BadZipFile as exc:
        raise ValueError("Damaged snapshot.") from exc


def _index(root):
    entries=wc._git(root,"ls-files","--stage","-z")
    return "index/"+hashlib.sha256(entries).hexdigest(),entries


def _tree(root, ref, modes):
    if ref.startswith("index/"):
        current,entries=_index(root)
        if ref!=current:
            raise wc.Stale()
        result={}
        for row in entries.split(b"\0"):
            if not row:
                continue
            meta,name=row.split(b"\t",1)
            mode,oid,stage=meta.split()
            if stage!=b"0":
                raise ValueError("Resolve conflicting index entries before comparing the staging area.")
            key=name.decode()
            if mode in (b"100644",b"100755") and wc._allowed(key):
                modes[key]=mode==b"100755"
                result[key]=oid.decode()
        if len(result)>wc.MAX_COUNT:
            raise ValueError("The staging area exceeds the file limit.")
        sizes=wc._git(root,"cat-file","--batch-check=%(objectsize)",data=_batch(result))
        values=[int(x) for x in sizes.splitlines()]
        if len(values)!=len(result) or max(values,default=0)>wc.MAX_FILE or sum(values)>wc.MAX_BYTES:
            raise ValueError("The staging area exceeds the comparison limits.")
        return _blobs(root,result)
    if ref.startswith("backup/"):
        return _read_backup(root, ref[7:], modes)
    if not re.fullmatch("[0-9a-f]{40}|[0-9a-f]{64}", ref):
        raise ValueError("Select a revision from this repository.")
    result = {}
    total = 0
    for row in wc._git(root,"ls-tree","-rlz",ref).split(b"\0"):
        if not row:
            continue
        meta, name = row.split(b"\t",1)
        mode, kind, oid, size = meta.split()
        key = name.decode()
        if mode not in (b"100644",b"100755") or kind != b"blob" or not wc._allowed(key):
            continue
        total += int(size)
        if total > wc.MAX_BYTES or int(size)>wc.MAX_FILE or len(result)>=wc.MAX_COUNT:
            raise ValueError("Comparison exceeds 24 MiB total, 8 MiB per file or 2,000 files.")
        modes[key]=mode==b"100755"
        result[key] = oid.decode()
    return _blobs(root,result)


def _batch(result):
    return b"".join((v+"\n").encode() for v in result.values())


def _blobs(root,result):
    # One Git process for every blob together, including on Windows.
    data = wc._git(root,"cat-file","--batch",data=_batch(result))
    pos = 0
    for k, oid in result.items():
        end = data.index(b"\n",pos)
        found,kind,size = data[pos:end].decode().split()
        if found != oid or kind!="blob":
            raise ValueError("Tree changed. Refresh.")
        pos = end + 1
        result[k] = data[pos:pos+int(size)]
        pos += int(size) + 1
    wc._validate(result)
    return result


def _refs(root):
    sources = [["work","Working files"],[_index(root)[0],"Staging area"]]
    for p in sorted(_store(root).glob("*.zip"), reverse=True):
        sources.append(["backup/"+p.stem,"Backup · "+p.stem])
    head=wc._git(root,"rev-parse","-q","--verify","HEAD",allow_one=True).decode().strip()
    if head:
        sources.append([head,"HEAD · "+head[:9]])
    for line in wc._git(root,"for-each-ref","--format=%(objectname) %(refname)","refs/heads","refs/remotes","refs/tags").decode().splitlines():
        oid, ref = line.split(" ",1)
        sources.append([oid,ref[5:]])
    for line in wc._git(root,"stash","list","--format=%H %gs").decode(errors="replace").splitlines():
        oid,_,subject=line.partition(" ")
        sources.append([oid,"Stash · "+subject])
    if head:
        for line in wc._git(root,"log","-100","--format=%H %s · %an · %as").decode(errors="replace").splitlines():
            sources.append([line.split(" ")[0],line[:9]+" · "+line.partition(" ")[2][:220]])
    return sources


def _text(data):
    if data is None:
        return "(absent)"
    if b"\0" in data[:96000]:
        return f"Binary · {len(data)} bytes"
    return data[:96000].decode("utf-8","replace") + ("\n… preview truncated" if len(data)>96000 else "")


def run(root, body):
    task = body.get("task")
    if task == "health":
        wc._git(root,"fsck","--connectivity-only","--no-dangling")
        return {"ok":True, "message":"Git object connectivity verified."}
    files = wc._snapshot(root)
    revision = wc._revision(root, files)
    sources = _refs(root)
    if task=="inventory":
        changes={}
        for row in wc._git(root,"status","--porcelain=v1","-z","--no-renames","-uall").split(b"\0"):
            if not row:
                continue
            x,y=row[:2].decode()
            changes[row[3:].decode()]="New" if x=="?" else (
                "Conflict" if "U" in (x,y) or x+y in ("AA","DD") else
                "Staged + changed" if x!=" " and y!=" " else "Staged" if x!=" " else "Changed")
        return {"ok":True,"revision":revision,"sources":sources,
                "files":[{"path":k,"size":len(v),"status":changes.get(k,"Tracked")} for k,v in files.items()]}
    if body.get("revision")!=revision:
        raise wc.Stale()
    if task=="search":
        word = (body.get("word") or "").strip().casefold()
        if not word:
            raise ValueError("Enter a search term.")
        return {"ok":True,"paths":[k for k,v in files.items() if b"\0" not in v and word in v.decode("utf-8","replace").casefold()]}
    mode_sets={}
    def read(key):
        ref=body.get(key,"work")
        if not any(r[0]==ref for r in sources):
            raise wc.Stale()
        mode_sets[key]={}
        if ref=="work":
            if os.name=="posix":
                mode_sets[key]={k:bool((root/k).lstat().st_mode&0o100) for k in files}
            return files
        return _tree(root,ref,mode_sets[key])
    if task in ("compare","detail","restore"):
        left,right=read("left"),read("right")
        lm,rm=mode_sets["left"],mode_sets["right"]
        def differs(k):
            return k in lm and k in rm and lm[k]!=rm[k]
        if task=="compare":
            return {"ok":True,"rows":[dict(path=k,before=len(left[k]) if k in left else None,
                after=len(right[k]) if k in right else None,same=left.get(k)==right.get(k) and not differs(k),
                modeChanged=differs(k),leftExecutable=lm.get(k),rightExecutable=rm.get(k))
                for k in sorted(left.keys()|right.keys())]}
        if task=="detail":
            k=body["file"]
            def detail(side,modes):
                flag=("Executable" if modes[k] else "Regular file") if k in modes else "Mode unavailable"
                return ("["+flag+"]\n" if differs(k) or k not in modes else "")+_text(side.get(k))
            return dict(ok=True,before=detail(left,lm),after=detail(right,rm))
    if session.aider_status()["active"]:
        raise ValueError("Finish Aider before changing the working copy.")
    if task=="forget":
        name=body.get("left","")
        if not name.startswith("backup/") or not any(r[0]==name for r in sources):
            raise wc.Stale()
        _read_backup(root,name[7:])
        (_store(root)/(name[7:]+".zip")).unlink()
        return dict(ok=True,message="Snapshot deleted.")
    if task in ("branch","tag"):
        ref=body.get("left","")
        name=body.get("name","")
        if not re.fullmatch(r"[a-zA-Z0-9_][a-zA-Z0-9_./-]{0,160}",name) or name=="HEAD":
            raise ValueError("Enter a valid branch or tag name.")
        if not re.fullmatch(r"[0-9a-f]{40}|[0-9a-f]{64}",ref) or not any(r[0]==ref for r in sources):
            raise wc.Stale()
        full=("refs/heads/" if task=="branch" else "refs/tags/")+name
        wc._git(root,"check-ref-format",full)
        commit=wc._git(root,"rev-parse","--verify",ref+"^{commit}").decode().strip()
        try:
            wc._git(root,"update-ref",full,commit,"0"*len(commit))
        except ValueError as error:
            raise ValueError("Cannot create this ref. Try an unused name.") from error
        return dict(ok=True,message="Created local "+task+" "+name+". Working files unchanged.")
    if task=="backup":
        return dict(ok=True,message="Verified working files snapshot · "+_save(root,files))
    paths=body.get("paths")
    if not isinstance(paths,list) or not paths or any(not wc._allowed(k) for k in paths):
        raise ValueError("Select eligible files first.")
    changes={}
    modes={}
    if task=="restore" and right is files and left is not right:
        for k in paths:
            if k not in left:
                raise ValueError("Use Delete separately for files absent from the source.")
            changes[k]=left[k]
            if k in lm and os.name=="posix":
                base=(root/k).lstat().st_mode & 0o777 if k in files else 0o600
                modes[k]=(base|0o100) if lm[k] else (base&~0o111)
    elif task in ("move","copy","delete"):
        for k in paths:
            if k not in files:
                raise wc.Stale()
            if task!="delete":
                dest=body["to"] if len(paths)==1 else body["to"].rstrip("/")+"/"+k
                if not wc._allowed(dest) or dest in files or dest in changes or os.path.lexists(root/dest):
                    raise ValueError("Choose an unused eligible destination.")
                changes[dest]=files[k]
                if os.name=="posix":
                    modes[dest]=(root/k).lstat().st_mode & 0o777
            if task!="copy":
                changes[k]=None
    else:
        raise ValueError("Choose an available action.")
    updated={k:v for k,v in {**files,**changes}.items() if v is not None}
    wc._validate(updated)
    wc._check_ignored(root,changes)
    backup=_save(root,files) if files else ""
    if _revision_changed(root,revision):
        raise wc.Stale()
    wc._apply(root,files,changes,modes)
    return {"ok":True,"message":"Working files updated." + (" Recovery snapshot · "+backup if backup else "")}


def _revision_changed(root,expected):
    return wc._revision(root,wc._snapshot(root))!=expected
