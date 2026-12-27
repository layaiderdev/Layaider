"""File integrity checks over a working tree, the exact index or an outgoing Git tree."""
from pathlib import Path
import hashlib
import json
import re
import subprocess
import uuid

import config
from core import read_json, write_json_secure

LIMIT = 2 * 1024 * 1024
SOURCE = set(".js .mjs .cjs .jsx .tsx .ts .py .java .kt .css .html .htm .vue .svelte .rs .go .c .cpp .h .cs .php .rb .swift .sh .sql .ps1 .xml .json .yaml .yml".split())
COMPACT = set(".js .mjs .cjs .css .json .svg .html .xml".split())
NOTE = re.compile(r"(?i)\b(?:remaining (?:code|functionality)|rest of (?:the )?(?:code|file)|placeholder|implementation omitted|code omitted|insert (?:your )?code|same as (?:above|before)|unchanged|notimplementederror|todo|stub)\b")


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()


def inspect(path, before, after, text, lines):
    ext = Path(path).suffix.lower()
    if after is None:
        return "warning", "Removed file", "This path will disappear. Check for a move or an incomplete copy."
    if before and (after == 0 or (text is not None and not text.strip())):
        return "critical", "File emptied", "A populated file is now empty or contains only whitespace."
    if text and re.search(r"(?m)^<{7}(?: |$)", text) and re.search(r"(?m)^(?:={7}\s*$|>{7} )", text):
        return "critical", "Unresolved conflict", "Choose the intended changes and remove the conflict markers."
    if ext in SOURCE and text and len(text) < 1024 and lines <= 8 and NOTE.search(text):
        code = re.sub(r"/\*.*?\*/|<!--.*?-->|(?m:^\s*(?://|#|--)[^\n]*)", "", text, flags=re.S)
        if not code.strip() or (before and after * 3 < before and lines <= 3):
            return "critical", "Possible placeholder", "A note or unfinished block may have replaced working code."
    if before and after*5 < before:
        return "warning", "Large reduction", "More than 80% of the previous bytes are gone. Check for an incomplete copy."
    if text is not None and lines <= 2:
        if ext in COMPACT and len(text.strip()) >= 350:
            return "info", "Likely minified", "Code can be complete on one line. Verify the library source and size."
        if ext in SOURCE and len(text.strip()) < 120 and (before is None or before > after):
            return "review", "Short source file", "Small modules can be valid. Check whether the implementation is complete."


class Review:
    def __init__(self):
        self.root = Path(config.active_repo()).resolve()
        self.settings = config.state_dir() / "integrity" / (digest(str(self.root)) + ".json")
        self.rules = read_json(self.settings, {})
        self.head = self.git("rev-parse", "--verify", "--quiet", "HEAD", optional=True).decode().strip()
        self.trees = {}

    def git(self, *args, data=None, optional=False):
        result = subprocess.run(["git", "--literal-pathspecs", *args], cwd=self.root,
                                input=data, capture_output=True, timeout=20)
        if result.returncode and not (optional and result.returncode == 1):
            raise ValueError("Git could not read this snapshot. Refresh Git and check the repository.")
        return result.stdout

    def tree(self, rev):
        if not rev:
            return {}
        if rev not in self.trees:
            rows = {}
            for entry in filter(None, self.git("ls-tree", "-rlz", rev).split(b"\0")):
                meta, path = entry.split(b"\t", 1)
                mode, kind, oid, size = meta.split()
                if mode.startswith(b"100"):
                    rows[path.decode()] = (oid.decode(), int(size))
            self.trees[rev] = rows
        return self.trees[rev]

    def index(self, base):
        rows, conflicts = {}, set()
        for entry in filter(None, self.git("ls-files", "--stage", "-z").split(b"\0")):
            meta, path = entry.split(b"\t", 1)
            mode, oid, stage = meta.split()
            path = path.decode()
            if stage != b"0":
                conflicts.add(path)
            elif mode.startswith(b"100"):
                rows[path] = oid.decode()
        changed = {oid for p, oid in rows.items() if oid != base.get(p, ("",))[0]}
        sizes = {}
        if changed:
            output = self.git("cat-file", "--batch-check", data="".join(x+"\n" for x in changed).encode())
            for row in output.splitlines():
                oid, kind, size = row.split()
                sizes[oid.decode()] = int(size)
        return {p: (oid, sizes[oid] if oid in sizes else base[p][1]) for p, oid in rows.items()}, conflicts

    def working(self, path):
        p = self.root / path
        if not path or Path(path).is_absolute() or ".." in Path(path).parts:
            raise ValueError("Unsafe path.")
        if p.resolve() != p or p.is_symlink() or self.root not in p.resolve().parents:
            return None
        return p

    def local(self, base):
        args = ("diff", "--no-renames", "--name-only", "-z", self.head, "--") if self.head else ("ls-files", "-z")
        paths = set(self.git(*args).split(b"\0")) | set(self.git("ls-files", "--others", "--exclude-standard", "-z").split(b"\0"))
        rows = dict(base)
        for item in paths - {b""}:
            path = item.decode()
            p = self.working(path)
            if p and p.is_file():
                rows[path] = (None, p.stat().st_size)
            else:
                rows.pop(path, None)
        return rows

    def data(self, path, row):
        if row is None or row[1] > LIMIT:
            return None
        if row[0]:
            return self.git("cat-file", "blob", row[0])
        p = self.working(path)
        if not p or not p.is_file():
            raise ValueError("Working file changed. Refresh the review.")
        with p.open("rb") as f:
            data = f.read(LIMIT+1)
        if len(data) != row[1]:
            raise ValueError("File size changed. Refresh the review.")
        return data

    def contents(self, rows, paths):
        # Bound each Git subprocess by both count and total bytes.
        pending = list(reversed(paths))
        while pending:
            batch, count = [], 0
            while pending and count < 4*LIMIT and len(batch) < 128:
                path = pending.pop()
                batch.append(path)
                count += rows.get(path, (None,0))[1]
            ids = [rows[p][0] for p in batch if p in rows and rows[p][0] and rows[p][1] <= LIMIT]
            buf = self.git("cat-file","--batch",data="".join(x+"\n" for x in ids).encode()) if ids else b""
            at = 0
            for p in batch:
                row = rows.get(p)
                if row and row[0] and row[1] <= LIMIT:
                    end = buf.index(b"\n",at)
                    yield p, buf[end+1:end+1+row[1]]
                    at = end+row[1]+2
                else:
                    yield p, self.data(p,row)

    def scan(self, scope, tip="", target="", detail=None):
        if scope not in ("working", "staged", "push"):
            raise ValueError("Unknown review scope.")
        if scope == "push" and (target != self.head or not target or
                                (tip and not re.fullmatch("[0-9a-f]{40,64}",tip))):
            raise ValueError("The outgoing revision changed. Preview the push again.")
        rev = tip if scope == "push" else self.head
        base = self.tree(rev)
        conflicts = set()
        if scope == "staged":
            rows, conflicts = self.index(base)
        elif scope == "working":
            rows = self.local(base)
        else:
            rows = self.tree(target)
        changed = sorted(p for p in base.keys() | rows.keys() | conflicts if base.get(p) != rows.get(p) or p in conflicts)
        removed = [p for p in changed if p not in rows and p not in conflicts]
        old_total = sum(r[1] for r in base.values())
        new_total = sum(r[1] for r in rows.values())
        limited, findings = 0, []
        from git import _commit_block_reason
        for path,data in self.contents(rows, [p for p in changed if not _commit_block_reason(p)]):
            old, new = base.get(path), rows.get(path)
            before = old[1] if old else None
            oid, after = new or (None,None)
            text = data.decode("utf-8","replace") if data is not None and b"\0" not in data else None
            lines = sum(bool(x.strip()) for x in text.splitlines()) if text is not None else None
            if after and text is None:
                limited += 1
            issue = inspect(path,before,after,text,lines)
            if path in conflicts:
                issue = "critical","Unmerged path","Git has multiple versions. Resolve the conflict before staging."
            if not issue:
                continue
            level,title,why = issue
            token = hashlib.sha256(data).hexdigest() if data is not None else (oid or "")
            if new and data is None and not oid:
                filename = self.working(path)
                if not filename:
                    raise ValueError("Working file changed. Review again.")
                file_hash = hashlib.sha256()
                with filename.open("rb") as source:
                    for chunk in iter(lambda:source.read(65536),b""):
                        file_hash.update(chunk)
                token = file_hash.hexdigest()
            key = digest([path,token or old,before if not new else None,title])
            folder = path.rpartition("/")[0]
            ext = Path(path).suffix.lower()
            rule = self.rules.get("file:"+path)
            decision = rule["kind"] if rule and rule["id"] == key else ""
            if level in ("info","review") and not decision:
                if (folder and "folder:"+folder in self.rules) or (ext and "type:"+ext in self.rules):
                    decision = "trusted"
            if detail and detail == key:
                def view(raw):
                    if raw is None or b"\0" in raw:
                        return None
                    return raw[:96000].decode("utf-8","replace")
                history = self.git("log","-n","12","--format=%H%x09%cs%x09%s",self.head,
                                   "--",path).decode(errors="replace").splitlines() if self.head else []
                return {"ok":True, "previous":view(self.data(path,old)), "current":view(data),
                        "history":[line.split("\t",2) for line in history]}
            findings.append(dict(file=path,level=level,title=title,why=why,before=before,
                                 after=after,id=key,decision=decision,folder=folder,ext=ext,
                                 lines=lines,chars=len(text) if text is not None else None,
                                 restorable=bool(old and scope=="working" and path not in conflicts
                                                 and self.working(path) and (not new or data is not None))))
        if detail:
            raise ValueError("This finding changed. Refresh the review.")
        project = []
        if len(removed)>=5 or (len(removed)>=3 and len(removed)*4>=len(base)):
            project.append("Multiple removals · %d of %d tracked files are missing. Check for moves or an incomplete extraction." % (len(removed),len(base)))
        if old_total >= 4096 and new_total*10 <= old_total*6:
            project.append("Project size fell by %.1f%%. Verify this is the complete project." % (100*(old_total-new_total)/old_total))
        critical = bool(project or any(f["level"]=="critical" for f in findings))
        return dict(scope=scope,base=rev,target=target,project=project,items=findings,critical=critical,
                    checked=len(changed),limited=limited,before=old_total,after=new_total,
                    token=digest([str(self.root),scope,rev,target,rows if scope=="staged" else None,
                                  project,[f["id"] for f in findings],removed,new_total]))


    def handle(self, body):
        action = body.get("kind", "scan")
        scope = body.get("scope", "working")
        params = (scope, body.get("base", ""), body.get("target", ""))
        if action == "scan":
            return {"ok": True, "report": self.scan(*params), "rules": list(self.rules)}
        if action == "forget":
            self.rules.pop(body["rule"], None)
        else:
            key = body.get("id")
            if not key:
                raise ValueError("Select a finding first.")
            report = self.scan(*params)
            item = next((f for f in report["items"] if f["id"] == key), None)
            if not item or report["token"] != body.get("token"):
                raise ValueError("The review changed. Check the files again.")
            if action == "details":
                return self.scan(*params, detail=key)
            name = item["file"]
            if action == "restore" and item["restorable"]:
                # Save the exact bytes outside the repository. Leave the index untouched.
                p = self.working(name)
                backup = ""
                if not p or (p.exists() and not p.is_file()):
                    raise ValueError("Move the conflicting path before restoring.")
                if item["after"] is not None:
                    data = self.data(name, (None, item["after"]))
                    if digest([name,hashlib.sha256(data).hexdigest(),None,item["title"]]) != key:
                        raise ValueError("The file changed. Refresh the review.")
                    folder = self.settings.parent / "backups" / uuid.uuid4().hex
                    folder.mkdir(parents=True, mode=0o700)
                    copy = folder / p.name
                    with copy.open("xb") as f:
                        f.write(data)
                    backup = str(copy)
                elif p.exists():
                    raise ValueError("The file has reappeared. Review again.")
                self.git("restore", "--source="+self.head, "--worktree", "--", name)
                return {"ok": True, "backup": backup}
            if action in ("accept", "dismiss") or (action == "minified" and item["level"] == "info"):
                self.rules["file:"+name] = {"id":key, "kind":action}
            elif action in ("folder","type") and item["level"] in ("info","review"):
                value = item["folder" if action == "folder" else "ext"]
                if not value:
                    raise ValueError("Select a folder or file type.")
                self.rules[action+":"+value] = {"kind":action}
            else:
                raise ValueError("Unavailable choice for this finding.")
        if not write_json_secure(self.settings,self.rules):
            raise ValueError("Could not save this review decision.")
        return {"ok": True}
