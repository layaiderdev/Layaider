"""GitHub controls for a server-backed repository, bound to the reviewed target."""
from concurrent.futures import ThreadPoolExecutor
import json
import re
import urllib.error
import urllib.request
from urllib.parse import quote

import git


class Problem(ValueError):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def request(path, token, method="GET", data=None, headers=None):
    options = {"User-Agent":"Layaider", "Accept":"application/vnd.github+json",
               "X-GitHub-Api-Version":"2026-03-10", "Content-Type":"application/json"}
    if token:
        options["Authorization"] = "Bearer " + token
    req = urllib.request.Request("https://api.github.com" + path, method=method, headers=options,
                                 data=None if data is None else json.dumps(data).encode())
    try:
        with urllib.request.build_opener(git._NoRedirect()).open(req, timeout=12) as response:
            if headers is not None:
                headers["remaining"] = response.headers.get("X-RateLimit-Remaining")
                headers["reset"] = response.headers.get("X-RateLimit-Reset")
                headers["expiry"] = response.headers.get("github-authentication-token-expiration", "Not reported")
                headers["scopes"] = response.headers.get("x-oauth-scopes") or "Not reported for this token"
            blob = response.read(4 * 1024 * 1024)
            return json.loads(blob) if blob else {}
    except urllib.error.HTTPError as exc:
        advice = {401:"Replace the expired or invalid credential.",403:"Check token permissions, rate limits and organisation policy.",
                  404:"Unavailable or missing read permission.",409:"Refresh and check branch or run state.",
                  422:"Check trigger support, workflow inputs or tag availability."}
        raise Problem(exc.code, "GitHub HTTP %s. %s" % (exc.code, advice.get(exc.code,"Check GitHub before retrying."))) from None
    except (OSError, ValueError):
        raise Problem(0,"GitHub did not confirm this request. Refresh status before retrying.") from None


def target(repo):
    dest, error = git._sync_destination(repo)
    if error:
        raise ValueError(error)
    _, _, branch, url, conn = dest
    spec = git._parse_remote_url(url)
    if not spec or spec["host"].lower() != "github.com":
        raise ValueError("Connect a GitHub.com target first.")
    slug = spec["owner"] + "/" + spec["repo"]
    if not re.fullmatch(r"[a-zA-Z0-9-]+/[a-zA-Z0-9_.-]+", slug) or spec["repo"] in (".", ".."):
        raise ValueError("Check the GitHub repository address.")
    return slug,branch,conn or {}


def identifier(raw):
    if type(raw) != int or raw <= 0:
        raise ValueError("Choose a GitHub run, workflow or draft from the current list.")
    return str(raw)


def run(body, repo):
    slug, branch, conn = target(repo)
    token = conn.get("token", "")
    action = body["action"]
    base = "/repos/" + slug
    head_path = "/branches/" + quote(branch,safe="")
    if action == "activity":
        who = {"login":"Public", "expiry":"—", "scopes":"No HTTPS token"}
        if token:
            info = request("/user", token, headers=who)
            who["login"] = info["login"]
            if conn.get("username") and who["login"].casefold() != conn["username"].casefold():
                raise ValueError("This credential belongs to a different login. Check GitHub accounts.")
        endpoints = dict(runs="/actions/runs?per_page=8", workflows="/actions/workflows?per_page=100",
                         releases="/releases?per_page=20", pages="/pages", branch=head_path, repository="")
        def read(item):
            key, path = item
            try:
                return key, request(base+path,token), ""
            except Problem as exc:
                return key, {}, str(exc)
        with ThreadPoolExecutor(5) as pool:
            rows = list(pool.map(read,endpoints.items()))
        table = {k:r for k,r,_ in rows}
        issues = [k.capitalize()+" · "+err for k,_,err in rows if err]
        repo_meta = table["repository"]
        head = table["branch"].get("commit",{}).get("sha","")
        review = dict(slug=slug, branch=branch, head=head, login=who["login"], revision=conn.get("revision"),
                      connection=conn.get("id"), repoId=repo_meta.get("id"))
        releases = table["releases"] if isinstance(table["releases"],list) else []
        return dict(**review, permissions=[k for k,v in repo_meta.get("permissions",{}).items() if v],
                    credential=who, issues=issues, pages=table["pages"].get("build_type","Unknown"),
                    pageStatus=table["pages"].get("status","Unknown"), default=repo_meta.get("default_branch"),
                    tag=next((r["tag_name"] for r in releases if not r["draft"] and not r["prerelease"]), ""),
                    drafts=[dict(id=r["id"],tag=r["tag_name"],target=r["target_commitish"]) for r in releases if r["draft"] and not r["prerelease"]],
                    runs=[dict(id=r["id"],title=r.get("name"),branch=r.get("head_branch"),sha=r["head_sha"],
                               status=r.get("conclusion") or r["status"]) for r in table["runs"].get("workflow_runs",[])],
                    workflows=[dict(id=w["id"],name=w["name"],path=w["path"]) for w in table["workflows"].get("workflows",[])
                               if w["state"]=="active" and w["path"].startswith(".github/workflows/")])
    if (body.get("slug"),body.get("branch"),body.get("connection"),body.get("revision")) != (
            slug,branch,conn.get("id"),conn.get("revision")):
        raise ValueError("The target or connection changed. Refresh GitHub.")
    if action == "jobs":
        jobs = request(base+"/actions/runs/"+identifier(body["id"])+"/jobs?per_page=50",token)
        return {"jobs":[dict(name=j["name"],state=j.get("conclusion") or j["status"],
                             steps=[s["name"] for s in j.get("steps",[]) if s.get("conclusion") in ("failure","timed_out")])
                        for j in jobs["jobs"]]}
    if not token or body.get("confirm") is not True:
        raise ValueError("Review with a saved HTTPS account and confirm first.")
    user = request("/user",token)
    if user["login"] != body.get("login") or request(base,token)["id"] != body.get("repoId"):
        raise ValueError("Login or repository changed. Review again.")
    if action == "retry":
        path = base+"/actions/runs/"+identifier(body["id"])
        run_info = request(path,token)
        if run_info.get("conclusion") != "failure" or run_info["head_sha"] != body.get("sha"):
            raise ValueError("Only failed jobs of the reviewed commit can be retried.")
        request(path+"/rerun-failed-jobs",token,"POST",{})
        return {"message":"GitHub accepted the retry. Refresh to follow the run."}
    if action == "pagesSwitch":
        if request(base+"/pages",token).get("build_type") != "legacy":
            raise ValueError("Refresh Pages settings before making changes.")
        request(base+"/pages",token,"PUT",{"build_type":"workflow"})
        return {"message":"Pages source changed. Run the desktop workflow or retry the release."}
    head = request(base+head_path,token)["commit"]["sha"]
    if not head or head != body.get("head"):
        raise ValueError("The remote branch moved. Refresh and review again.")
    if action == "dispatch":
        inputs = body.get("inputs",{})
        if (not isinstance(inputs,dict) or len(json.dumps(inputs))>4000 or
                any(type(v) not in (str,bool,int) for v in inputs.values())):
            raise ValueError("Use a small JSON object of non-secret workflow inputs.")
        path = base+"/actions/workflows/"+identifier(body["id"])
        workflow = request(path,token)
        if workflow.get("state")!="active" or workflow["path"]!=body.get("path"):
            raise ValueError("The workflow changed. Refresh first.")
        request(path+"/dispatches",token,"POST",dict(ref=branch,inputs=inputs))
        return {"message":"Workflow requested. Refresh to see the new run."}
    if slug.casefold()=="layaiderdev/layaider":
        raise ValueError("Use the full Layaider stable release workflow so signature checks run.")
    tag = body.get("tag","")
    if not re.fullmatch(r"v[0-9]+(?:\.[0-9]+){1,3}",tag):
        raise ValueError("Choose a numeric stable tag such as v1.2.3.")
    try:
        request(base+"/git/ref/tags/"+tag,token)
    except Problem as e:
        if e.code!=404:
            raise
    else:
        raise ValueError("This tag already exists. Choose a fresh version.")
    if action=="draft":
        request(base+"/releases",token,"POST",dict(tag_name=tag,name=tag,target_commitish=head,
               body=str(body.get("notes",""))[:5000],draft=True,prerelease=False))
        return {"message":"Draft saved on GitHub. Review it before publishing."}
    if action=="publishDraft":
        path = base+"/releases/"+identifier(body["id"])
        item = request(path,token)
        if (item.get("draft"),item.get("prerelease"),item.get("tag_name"),item.get("target_commitish")) != (True,False,tag,head):
            raise ValueError("Only a draft pinned to this exact commit can be published.")
        request(path,token,"PATCH",dict(draft=False,prerelease=False,make_latest="legacy"))
        return {"message":"Stable release published on GitHub."}
    raise ValueError("Unknown GitHub action.")
