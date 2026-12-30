"""Interactive Termux / Debian maintenance for an already configured, stopped service."""
import ast
import hashlib
import json
import os
from pathlib import Path
import re
import socket
import sys
import urllib.request
import uuid
import update

OWNER = "layaiderdev/Layaider"
TAG = r"v20\d\d\.\d\d\.\d\d\.[1-9]\d{0,2}"


def metadata(tag="",cached=False,manual=False):
    if tag and not re.fullmatch(TAG, tag):
        raise ValueError("Use a tag like v2026.12.29.1.")
    endpoint = "tags/"+tag if tag else "latest"
    if cached and not tag:
        import github_ops
        meta=github_ops.release_info(manual=manual)
    else:
        with urllib.request.urlopen("https://api.github.com/repos/"+OWNER+"/releases/"+endpoint,timeout=25) as response:
            meta = json.load(response)
    version = meta["tag_name"]
    if meta["draft"] or meta["prerelease"] or not re.fullmatch(TAG,version) or (tag and tag!=version):
        raise ValueError("Choose a published stable release.")
    name="Layaider-Service-"+version+".zip"
    asset=next((a for a in meta["assets"] if a["name"]==name),None)
    if not asset or not 0<asset["size"]<=update.MAX_BYTES:
        raise ValueError("Missing or invalid service ZIP.")
    return version,asset


def release(folder,tag=""):
    version,asset=metadata(tag)
    name="Layaider-Service-"+version+".zip"
    with urllib.request.urlopen("https://github.com/"+OWNER+"/releases/download/"+version+"/"+name,timeout=60) as r:
        data=r.read(asset["size"]+1)
    if len(data)!=asset["size"] or "sha256:"+hashlib.sha256(data).hexdigest()!=asset.get("digest"):
        raise ValueError("Download did not match release metadata.")
    path=folder/"release.zip"
    path.write_bytes(data)
    return path,version


def version(root):
    source=(root/"src/update.py").read_text()
    for node in ast.parse(source).body:
        if isinstance(node,ast.Assign) and getattr(node.targets[0],"id",None)=="VERSION":
            return "v"+ast.literal_eval(node.value)
    raise ValueError("Cannot identify this Layaider version.")


def stopped(port):
    with socket.socket() as sock:
        try:
            # Permit a recently stopped HTTP server's TIME_WAIT sockets.
            sock.setsockopt(socket.SOL_SOCKET,socket.SO_REUSEADDR,1)
            sock.bind(("127.0.0.1",port))
            sock.listen(1)
        except OSError:
            raise ValueError("Port is busy. Stop the service first.")


def checkout(root,folder,tag,files):
    def git(*args):
        return update.git_run(root,*args)
    if git("status","--porcelain","--untracked-files=all"):
        raise ValueError("Local edits detected. Preserve them in Git before updating.")
    old=git("rev-parse","HEAD")
    git("fetch","--no-tags","https://github.com/"+OWNER+".git","refs/tags/"+tag)
    tip=git("rev-parse","FETCH_HEAD^{commit}")
    git("merge-base","--is-ancestor",old,tip)
    listing=git("ls-tree","-r","--name-only","-z",tip).split("\0")
    if set(filter(None,listing))!=set(files):
        raise ValueError("The tagged tree differs from the service archive. Check the installation manually.")
    archive=folder/"tag.zip"
    git("archive","--format=zip","--output="+str(archive),tip)
    if update.files_in(archive,folder/"tag")!=files:
        raise ValueError("The release and tag contents differ. No installation files changed.")
    for name in filter(None,git("diff","--no-renames","--name-only","-z",old,tip).split("\0")):
        if not update.managed(name):
            raise ValueError("The release would modify unmanaged files.")
    return {"head":old,"tip":tip}


def verify_install(root,port):
    stopped(port)
    if not (root/"config.json").is_file():
        raise ValueError("Choose an existing configured Layaider installation.")
    cfg=update.read(root/"config.json")
    if not isinstance(cfg,dict) or not cfg:
        raise ValueError("Invalid service configuration.")
    server=cfg.get("server") or cfg.get("shared",{}).get("server") or {}
    if int(server.get("port",7070))!=port:
        raise ValueError("Port differs from config.json. Check the selected setup profile.")
    if not re.fullmatch(TAG,version(root)):
        raise ValueError("Cannot identify the installed Layaider release.")


def prepare(root,folder,port,source,tag=""):
    verify_install(root,port)
    files=update.files_in(source,folder/"source")
    incoming=version(folder/"source")
    if not re.fullmatch(TAG,incoming) or (tag and tag!=incoming):
        raise ValueError("Service version does not match the release.")
    plan={"root":str(root),"port":port,"files":files,"git":None,"before":{},"version":incoming}
    if (root/".git").exists():
        if tag:
            plan["git"]=checkout(root,folder,tag,files)
        elif update.git_run(root,"status","--porcelain","--untracked-files=all"):
            raise ValueError("Commit or stash the install checkout before overlaying local files.")
    for name,digest in files.items():
        old=update.digest(update.install_path(root,name))
        if old!=digest:
            plan["before"][name]=old
    if plan["git"]:
        for name in filter(None,update.git_run(root,"diff","--name-only","--no-renames","-z",
                                                plan["git"]["head"],plan["git"]["tip"]).split("\0")):
            plan["before"][name]=update.digest(update.install_path(root,name))
    return plan


def apply(root,folder,plan):
    port=plan["port"]
    verify_install(root,port)
    update.check_plan(root,folder,plan)
    for name,old in plan["before"].items():
        if old is not None:
            update.copy_atomic(update.install_path(root,name),folder/"backup"/name)
            if update.digest(folder/"backup"/name)!=old:
                raise ValueError("Backup failed verification.")
    cfg={"project":root/"config.json","device":Path.home()/".layaider/device.json"}
    for key,path in cfg.items():
        if path.is_symlink():
            raise ValueError("Linked configuration is unsupported.")
        if path.is_file():
            update.copy_atomic(path,folder/"backup-config"/key)
    update.save(folder/"config-backup.json",{k:str(v) for k,v in cfg.items()})
    update.save(folder/"plan.json",plan)
    update.check_plan(root,folder,plan)
    stopped(port)
    update.save(folder/"journal.json",{"complete":False,"port":port})
    try:
        if plan["git"]:
            update.git_run(root,"merge","--ff-only","--no-overwrite-ignore",plan["git"]["tip"])
            if update.git_run(root,"rev-parse","HEAD")!=plan["git"]["tip"]:
                raise ValueError("Checkout changed.")
        else:
            for name in plan["before"]:
                update.copy_atomic(folder/"source"/name,update.install_path(root,name),True)
        if any(update.digest(update.install_path(root,k))!=v for k,v in plan["files"].items()):
            raise ValueError("Installed content differs from the preview.")
        if not update.boot(root,folder,port,folder.name):
            raise ValueError("New service failed its startup check.")
    except (Exception,KeyboardInterrupt):
        stopped(port)
        update.restore(root,folder,plan)
        restarted=update.boot(root,folder,port,"rollback-"+folder.name)
        print("Previous files restored. Restart", "succeeded." if restarted else "failed. Inspect server.log.")
        raise
    update.save(folder/"journal.json",{"complete":True,"port":port})
    print("Installed and restarted",plan["version"])


def main(root,port):
    import fcntl
    os.umask(0o077)
    root=root.resolve(strict=True)
    if not 1<=port<=65535:
        raise ValueError("Enter the configured service port.")
    base=Path.home()/".local/state/layaider-maintenance"/hashlib.sha256(os.fsencode(root)).hexdigest()[:20]
    base.mkdir(parents=True,exist_ok=True)
    if root in base.resolve().parents:
        raise ValueError("Keep the maintenance area outside the installation.")
    with (base/"lock").open("a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        print("Layaider ·",root,"· port",port)
        print("Verify the configured port. Finish Aider and stop this installation before updating.")
        stopped(port)
        print("[Enter] Latest stable release   [T] Stable tag   [L] Trusted local ZIP or folder   [R] Roll back   [Q] Quit")
        choice=input("Select source > ").strip().lower()
        if choice=="r":
            jobs=sorted([p.parent for p in base.glob("*/journal.json")],key=lambda p:p.stat().st_mtime,reverse=True)
            if not jobs:
                raise ValueError("No offline update available to restore.")
            job=jobs[0]
            old=update.read(job/"plan.json",{})
            if old.get("root")!=str(root) or old.get("port")!=port:
                raise ValueError("Recovery path or port changed.")
            if input("Restore files and configuration saved before "+old["version"]+"? Type RESTORE > ")=="RESTORE":
                update.recover(job)
                if not update.boot(root,job,port,"restore-"+job.name):
                    raise ValueError("Restored files. Check server.log and start manually.")
            return
        if choice not in ("","t","l"):
            return
        folder=base/uuid.uuid4().hex
        folder.mkdir()
        print("Maintenance files and startup log:",folder)
        if choice=="l":
            source=Path(input("Absolute path inside this environment to a trusted ZIP or folder > ")).expanduser()
            if not source.is_absolute():
                raise ValueError("Use an absolute path.")
            tag=""
        else:
            source,tag=release(folder,input("Stable vYYYY.MM.DD.N tag > ").strip() if choice else "")
        plan=prepare(root,folder,port,source,tag)
        print(version(root),"→",plan["version"],"·", "Git fast-forward" if plan["git"] else "Source overlay (other files remain)")
        for name in sorted(plan["before"]):
            print("Remove" if name not in plan["files"] else "Write",name)
        if input("Back up, install and restart this service? Type INSTALL > ")=="INSTALL":
            apply(root,folder,plan)


if __name__=="__main__":
    try:
        main(Path(sys.argv[1]),int(sys.argv[2]))
    except (Exception,KeyboardInterrupt) as exc:
        sys.exit("Maintenance stopped. "+str(exc))
