#!/usr/bin/env python3
import datetime
import json
import re
from html.parser import HTMLParser
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import xml.etree.ElementTree as ET
import zipfile

import release
import pages_check
import io


class ReleaseTests(unittest.TestCase):
    def test_fresh_git_add_in_both_case_modes(self):
        # Already tracked files bypass ignore rules. Stage a fresh copy as a new user would.
        for mode in ("true", "false"):
            with self.subTest(ignorecase=mode), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp).resolve()
                subprocess.run(["git", "init", "-q"], cwd=root, check=True)
                subprocess.run(["git", "config", "core.ignorecase", mode], cwd=root, check=True)
                for name in release.REQUIRED_FILES:
                    target = root / name
                    target.parent.mkdir(parents=True, exist_ok=True)
                    if name == ".gitignore":
                        shutil.copyfile(release.ROOT / name, target)
                    else:
                        target.touch()
                (root / "DEV").touch()
                (root / "android" / "signing.p12").touch()
                subprocess.run(["git", "add", "--all"], cwd=root, check=True)
                indexed = subprocess.check_output(["git", "ls-files"], cwd=root, text=True)
                self.assertEqual(set(indexed.splitlines()), release.REQUIRED_FILES)

    def test_reports_all_missing_app_files_before_build(self):
        with patch.object(release, "tracked", return_value=release.REQUIRED_FILES - release.APP_SOURCES):
            with self.assertRaises(ValueError) as error:
                release.checked_sources()
        for name in release.APP_SOURCES:
            self.assertIn(name, str(error.exception))
        self.assertIn("/DEV", str(error.exception))

    def test_harbour_dependencies_and_release_sources(self):
        assets = {"desk.html"}

        class Dependencies(HTMLParser):
            def handle_starttag(self, tag, attrs):
                if tag in ("script", "link"):
                    assets.add(dict(attrs)["src" if tag == "script" else "href"])

        Dependencies().feed((release.ROOT / "public/desk.html").read_text(encoding="utf-8"))
        self.assertEqual(assets, release.HARBOUR_ASSETS)
        self.assertTrue({"public/" + asset for asset in assets} <= release.REQUIRED_FILES)
        self.assertIn("src/workcopy.py", release.REQUIRED_FILES)
        for tree in ("android/src", "android/tests"):
            for path in (release.ROOT / tree).rglob("*.java"):
                self.assertIn(path.relative_to(release.ROOT).as_posix(), release.REQUIRED_FILES)

    def test_signed_workspace_has_matching_scripts_and_palette(self):
        # A mixed checkout can contain every filename and still lack the
        # shared renderer or the roles required before the first paint.
        public = release.ROOT / "public"
        def read(name):
            return (public / name).read_text(encoding="utf-8")

        self.assertIn("window.HarbourArt", read("harbour.js"))
        self.assertIn("window.HarbourColours", read("colours.js"))
        self.assertIn("window.ServiceDesk", read("desk-service.js"))
        self.assertIn("layaider-port", read("desk.js"))
        css = read("desk.css")
        palette = json.JSONDecoder().raw_decode(read("palette.js").split("=", 1)[1].lstrip())[0]
        declared = set(re.findall(r"(--[a-z0-9-]+)\s*:", css))
        required = set(re.findall(r"var\((--[a-z0-9-]+)\)", css))
        self.assertEqual(required.difference(palette, declared), set())

    def test_only_packaged_shell_receives_harbour_assets(self):
        # A separate dashboard script belongs in the service ZIP only.
        def snapshot(path):
            with zipfile.ZipFile(path, "w") as archive:
                for name in release.HARBOUR_ASSETS | {"app.js"}:
                    archive.writestr("Layaider/public/" + name, name)

        with tempfile.TemporaryDirectory() as tmp, patch.object(release, "bundle", snapshot):
            dest = Path(tmp) / "assets"
            release.stage_assets(dest, "owner/repo")
            self.assertEqual({p.name for p in (dest / "harbour").iterdir()}, release.HARBOUR_ASSETS)
            apk = Path(tmp) / "test.apk"

            def pack():
                with zipfile.ZipFile(apk, "w") as archive:
                    for path in dest.rglob("*"):
                        if path.is_file():
                            archive.write(path, path.relative_to(tmp).as_posix())
                release.verify_apk(apk)

            pack()
            script = dest / "harbour/desk-service.js"
            script.write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError, "desk-service.js"):
                pack()
            script.unlink()
            with self.assertRaisesRegex(ValueError, "Missing"):
                pack()
            release.stage_assets(dest, "owner/repo")
            (dest / "harbour/app.js").write_bytes(b"extra")
            with self.assertRaisesRegex(ValueError, "unexpected"):
                pack()
            with self.assertRaisesRegex(ValueError, "unexpected"):
                release.stage_assets(dest, "owner/repo")

    def test_termux_commands_and_setup_controller(self):
        subprocess.run(["node","-e",r"""
const assert=require('node:assert/strict'),fs=require('node:fs'),cp=require('node:child_process');
global.window=global;global.document={addEventListener(){},hidden:false};
require('./public/setup.js');
const source=fs.readFileSync('public/desk.js','utf8'),helper=fs.readFileSync('src/termux_setup.py','utf8');
const p=SetupGuide.profile(7070);
for(const platform of ['termux','debian']){
  for(const action of ['setup','enable','disable','restore']){
    const script=SetupGuide.automatic({...p,platform},helper,action);
    assert.ok(!script.includes('def approve('));
    assert.ok(script.includes('python3 -I - '+action+' '+platform+' layaider-service 7070'));
    assert.equal(script.includes('pkg install'),action==='setup');
    assert.equal(script.includes('api.github.com'),action==='setup');
    assert.equal(script.includes('proot-distro login debian -- bash -se'),action==='setup' && platform==='debian');
    cp.execFileSync('bash',['-n'],{input:script});
    cp.execFileSync('bash',['-n'],{input:script.split('\n').slice(1,-2).join('\n')});
  }
}
for(const install of ['../a','x; exit','a/../../b','bad$HOME','d\ne','/absolute'])
  assert.throws(()=>SetupGuide.automatic({...p,install},helper));
assert.throws(()=>SetupGuide.automatic(p,helper,'shell'));
assert.throws(()=>SetupGuide.automatic(p,'','setup'));
const part=source.slice(source.indexOf('const startupId='),source.indexOf('function phoneService()'));
const pref={},calls=[];
let screen='',native=true,number=7070,enabled=true,online=true,server={termuxSetup:true,version:'current'};
let state={installed:true,granted:false},test={},detail={platform:p.platform,installFolder:p.install,port:7070};
let serverRelease=null,commandResult='ok',launchAllowed=false;
const save=(k,v)=>pref[k]=v,load=(k,d)=>pref[k]??d,active=()=>online,probe=async()=>{},stage=()=>{},confirm=()=>true;
const btn=(k,v)=>v,row=(...b)=>b.join(' '),small=String,E=String,hint=String,actions=row,fold=row,dialog=(...a)=>{screen=a.join(' ')};
const required=(v,m)=>assert.ok(v,m),rpc=async op=>{
  calls.push(op);
  if(op==='termuxAllow')state.granted=true;
  if(op==='termuxState')return state;
  if(op==='termuxTest')return test;
  if(op==='termuxHelper')return helper;
};
const apiAt=async (ctx,url,body)=>{calls.push(url);return url==='update/status'?detail:{waiting:true}};
const controls=eval(part+'\n;({txAction,txMark,txPanel,startupId})');
(async()=>{
  await controls.txPanel();assert.match(screen,/Allow and test/);assert.ok(!calls.includes('termuxTest'));
  await controls.txAction('tx-auto');assert.ok(calls.includes('termuxAllow'));assert.match(screen,/Approval code/);
  online=false;
  await controls.txAction('tx-auto');assert.match(screen,/Copy and open Termux/);
  online=true;
  test={start:controls.txMark(p),maintain:controls.txMark(p),python:true,git:true,tmux:true};
  await controls.txAction('tx-test');assert.match(screen,/Verified/);
  assert.equal(pref.verifiedLauncher,controls.startupId(p));
  test.start='missing';await controls.txPanel(true);assert.equal(pref.verifiedLauncher,'');
  assert.equal(pref.startup.mode,'never');assert.match(screen,/Missing/);
  state.installed=false;await controls.txPanel(true);assert.match(screen,/Get Termux/);
})().catch(e=>{console.error(e);process.exitCode=1});
        """],cwd=release.ROOT,check=True)

    def test_notice_guidance_navigation(self):
        # Exercise the published client, including messages retained by older installs.
        subprocess.run(["node", "-e", r"""
          const assert=require('node:assert/strict');
          global.window=global;
          let desk=true;
          global.document={documentElement:{hasAttribute:()=>desk},addEventListener(){}};
          require('./public/guidance.js');
          const g=LayaGuidance;
          const dirty='Commit, stash, or move local changes and untracked files before pulling. Safe rebase can preserve pending work.';
          for(const [msg,expected] of [
            [dirty,'commit stash move rebase'],
            ['Non-fast-forward push blocked. Pull or merge first.','pull merge'],
            ['Update the server or refresh Git to review these files.','service changes'],
            ['Stage files before committing.','stage'],
            ['Commit before merging.','commit'],
            ['Select a GitHub connection to push.','account'],
            ['Committed locally. Review Sync before pushing.','sync'],
            ['Save or close the current draft first.','editor closefile'],
            ['Refresh Sync and validate the existing remote first.','sync connect'],
            ['Commit or stash your pending changes first.','commit stash'],
            ['Histories diverged. Review Safe rebase or Merge.','rebase merge'],
            ['Choose Safe rebase to retain pending work, or Stash & pull.','rebase park'],
            ['Choose a separate backup branch or use Push commits.','publish push'],
            ['Finish or abort the current Git operation first.','resume abort'],
            ['Resolve and stage conflicts before continuing.','conflicts stage'],
            ['Select a connection and reconnect.','account connect'],
            ['Make the first commit before creating a branch.','commit'],
            ['Review the index and recovery stashes before continuing.','changes stashes'],
            ['Commit identity differs from the selected account.','identity account'],
            ['Open Updates to check the result.','updates'],
            ['Choose a repository folder first.','storage'],
            ['No new remote commits to pull.',''],
            ['Working copy is clean.','']
          ]){
            const ids=g.options(msg);
            assert.equal(ids.join(' '),expected,msg);
            for(const id of ids)assert.ok(Object.hasOwn(g.targets,id),id);
          }
          const html=g.markup(dirty,'phone|abc|"><img src=x>');
          assert.equal((html.match(/data-guide=/g)||[]).length,4);
          assert.doesNotMatch(html,/data-act=|<img|onclick|data-go=/);
          desk=false;
          const stamp=g.stamp('/my/repo');
          assert.ok(g.markup(dirty,stamp).includes('#guide-rebase-'+stamp));
          assert.equal(g.parse('guide-commit-'+stamp).id,'commit');
          for(const bad of ['guide-constructor-none','guide-wireApply-none','guide-commit-123/extra','guide-delete-0123'])
            assert.equal(g.parse(bad),null);
          let focused=0,scrolled=0,highlighted=false;
          const fold={tagName:'DETAILS',dataset:{pref:'false'},open:false};
          const target={isConnected:true,closest:()=>null,parentElement:fold,tabIndex:0,
             classList:{add(){highlighted=true},remove(){highlighted=false}},
             focus(){focused++},scrollIntoView(){scrolled++},click(){throw Error('Must never execute an operation')}};
          assert(g.highlight(target));
          assert(fold.open&&highlighted&&focused===1&&scrolled===1);
          g.clear();assert(!highlighted);
          assert(!g.highlight({...target,isConnected:false}));
          for (const [id] of Object.entries(g.targets)) assert(g.parse('guide-'+id+'-none'),id);
        """], cwd=release.ROOT, check=True)

    def test_dashboard_access_decisions(self):
        # Exercise the exact script shipped on both sides of the Android boundary.
        subprocess.run(["node", "-e", r"""
          const assert = require('node:assert/strict');
          global.window = global;
          global.document = {documentElement:{hasAttribute:()=>true}};
          global.HarbourArt = {icon:()=>''};
          require('./public/desk-nav.js');
          const sidebar=DeskNav.sidebar({phone:true,working:true,enabled:false},'home');
          assert.ok(sidebar.includes('Trusted devices')&&sidebar.includes('data-go="devices"'));
          assert.equal(DeskNav.state('devices',{phone:true,enabled:false}).open,true);
          const next=s=>DeskNav.recommendation(s)[0];
          const linked={remote:'origin',hasCommits:true,ahead:1,behind:0};
          assert.equal(next({}), 'setup');
          assert.equal(next({...linked,only:true}), 'local');
          assert.equal(next({...linked,hasCommits:false,empty:true}), 'git');
          assert.equal(next({...linked,hasCommits:false,tracking:true}), 'populate');
          assert.equal(next({...linked,moved:true}), 'fetch');
          assert.equal(next({...linked,pending:3}), 'push');
          assert.equal(next({...linked,ahead:0,behind:2,pending:1}), 'safe');
          assert.equal(next({...linked,ahead:0,behind:2}), 'pull');
          assert.equal(next({...linked,behind:2}), 'reconcile');
          assert.equal(next({...linked,conflict:true}), 'resolve');
          assert.equal(next({...linked,unrelated:true}), 'unrelated');
          assert.equal(next({...linked,ahead:0}), 'current');
          const s={enabled:false,online:false,working:true,serverCopy:false,active:''};
          const access=k=>DeskNav.state(k,s).open;
          for(const k of DeskNav.toolKeys){
            assert.equal(access(k),false,k);
            assert(DeskNav.details(k,s).includes('Setup guide'));
            assert.equal(DeskNav.sidebar(s,'home').includes('data-go="'+k+'"'), k!=='bashrc');
          }
          for(const k of ['files','git','sync'])assert(access(k));
          s.phone=true; assert(access('accounts')&&!access('serverGit')); s.phone=false;
          s.enabled=s.online=s.compatible=true;
          s.status={aider:{active:false}};
          assert(!access('live')&&!access('aider'));
          const caps=s.status.capabilities={panelVersion:1,tmux:false,repo:true,git:true,shell:true,aider:true,blueprintReady:false};
          caps.usesBashrc=true;assert(DeskNav.sidebar(s,'home').includes('data-go="bashrc"'));
          caps.usesBashrc=false;assert(!DeskNav.sidebar(s,'home').includes('data-go="bashrc"'));
          assert(access('aider')&&access('system')&&!access('live')&&!access('chathistory'));
          s.serverCopy=true;s.active='/sample';
          assert(access('chathistory')&&!access('live')&&!access('dev'));
          caps.tmux=true;assert(!access('live'));
          caps.blueprintReady=true;assert(access('live'));
          s.serverCopy=false;s.status.aider.active=true;assert(access('live'));
          s.online=false;assert(!access('live')&&access('git'));
          assert(DeskNav.dock(s,'tools',true).includes('/desk.html#tools'));
        """], cwd=release.ROOT, check=True)

    def test_order_and_limits(self):
        self.assertEqual(release.number("2026.12.23.2"),261223002)
        self.assertLess(release.number("2099.12.31.999"),2100000000)
        self.assertLess(release.number("2026.12.31.999"),release.number("2027.01.01.1"))
        for invalid in ["2026.02.29.1","2026.12.23.0","2026.12.23.01","2026.12.23.1000",
                        "2026.12.23.1-beta","v2026.12.23.1","Bad"]:
            with self.assertRaises(ValueError):
                release.number(invalid)

    def test_fail_closed_on_collision(self):
        candidate = {"tag_name":"v" + release.VERSION, "draft":False, "prerelease":False}
        with self.assertRaises(ValueError):
            release.check_previous([candidate])
        with self.assertRaises(ValueError):
            release.check_previous([{**candidate, "draft":True}])
        current = datetime.datetime.strptime(release.VERSION.rsplit(".",1)[0],"%Y.%m.%d")
        tomorrow = "v" + (current + datetime.timedelta(days=1)).strftime("%Y.%m.%d") + ".1"
        future = {**candidate, "tag_name":tomorrow}
        with self.assertRaises(ValueError):
            release.check_previous([future])
        release.check_previous([{**future, "prerelease":True},{**candidate, "tag_name":"old-tag"}])

    def test_manifest_and_network(self):
        a = "{http://schemas.android.com/apk/res/android}"
        root = release.ROOT / "android"
        manifest = ET.parse(root / "AndroidManifest.xml").getroot()
        self.assertEqual(manifest.get("package"),release.APP_ID)
        application = manifest.find("application")
        self.assertEqual(application.get(a+"debuggable"),"false")
        self.assertEqual([node.get(a+"name") for node in application if node.get(a+"exported")=="true"],
                         [".MainActivity"])
        self.assertEqual({n.get(a+"name") for n in manifest.findall("uses-permission")},
                         {"android.permission.INTERNET","android.permission.REQUEST_INSTALL_PACKAGES","com.termux.permission.RUN_COMMAND"})
        network = ET.parse(root / "res/xml/network_security_config.xml")
        self.assertEqual(network.find("base-config").get("cleartextTrafficPermitted"), "false")
        self.assertEqual([domain.text for domain in network.findall(".//domain")],["127.0.0.1"])
        for path in (root / "res").rglob("*.xml"):
            ET.parse(path)

    def test_dashboard_installs_content_before_using_window_insets(self):
        # Cheap source guard for the SDK-only release runner. PhoneWindow's decor
        # can still be null during onCreate until the content view is installed.
        source = (release.ROOT / "android/src/dev/layaider/app/DashboardActivity.java").read_text(encoding="utf-8")
        startup = source.split("void onCreate(Bundle state)", 1)[1].split("\n    }", 1)[0]
        calls = [line.strip() for line in startup.splitlines()]
        self.assertLess(calls.index("setContentView(root);"), calls.index("configureInsets(root);"))
        self.assertLess(calls.index("configureInsets(root);"), calls.index("loadDashboard();"))
        self.assertNotIn("getInsetsController()", startup)

    def test_live_pages_rejects_readme_and_stale_resources(self):
        table={"":"homepage","desktop.js":"script"}
        expected={k:v.encode() for k,v in table.items()}
        def fetch(req,timeout):
            name=req.full_url.split("?")[0].split("/")[-1]
            f=io.BytesIO(table[name].encode())
            f.status=200
            f.geturl=lambda:req.full_url
            return f
        url="https://example.invalid/Layaider/"
        self.assertFalse(pages_check.check(url,expected,fetch))
        table[""]="README"
        self.assertEqual(pages_check.check(url,expected,fetch),["homepage"])
        table["desktop.js"]="stale"
        self.assertEqual(set(pages_check.check(url,expected,fetch)),{"homepage","desktop.js"})

    def test_duplicate_release_plan(self):
        tag = "v" + release.VERSION
        sha = "a" * 40
        ref = {"ref": "refs/tags/" + tag, "object": {"type": "commit", "sha": sha}}
        assets = [{"name": name, "size": 10, "state": "uploaded"} for name in (
            f"Layaider-Release-{tag}.apk", f"Layaider-Service-{tag}.zip",
            "SHA256SUMS.txt", f"Layaider-Windows-x64-{tag}.exe")]
        item = dict(tag_name=tag, draft=False, prerelease=False, assets=assets)
        self.assertEqual(release.release_plan([], [], sha, True), "build")
        self.assertEqual(release.release_plan([], [dict(ref, ref=ref["ref"]+"0")], sha, True), "build")
        self.assertEqual(release.release_plan([item], [ref], sha, True), "published")
        self.assertEqual(release.release_plan([item], [ref], "b"*40, True, True), "unchanged")
        for bad in (dict(item, draft=True),dict(item, prerelease=True),dict(item, assets=assets[1:])):
            with self.assertRaises(ValueError):
                release.release_plan([bad],[ref],"b"*40, True, True)
        phone = dict(item, assets=assets[:-1])
        self.assertEqual(release.release_plan([phone], [ref], sha, False), "published")
        for existing, tags, head in [
            ([], [ref], sha), ([item], [], sha), ([item], [ref], "b" * 40),
            ([dict(item, draft=True)], [ref], sha), ([dict(item, prerelease=True)], [ref], sha),
            ([phone], [ref], sha), ([dict(item, assets=assets[1:])], [ref], sha),
            ([dict(item, assets=assets[:-1]+[dict(assets[-1], size=0)])], [ref], sha),
            ([dict(item, assets=assets[:-1]+[dict(assets[-1], state="starter")])], [ref], sha),
            ([item, dict(item, tag_name="v2099.12.31.999")], [ref], sha),
            (None, [], sha), ([], None, sha),
        ]:
            with self.subTest(existing=existing, tags=tags, head=head), self.assertRaises(ValueError):
                release.release_plan(existing, tags, head, True)

    def test_publication_requires_a_fresh_build(self):
        workflow = (release.ROOT / ".github/workflows/mobile.yml").read_text()
        self.assertIn("release.py --plan", workflow)
        self.assertIn("build=false", workflow)
        self.assertEqual(workflow.count("steps.preflight.outputs.build == 'true'"), 5)
        for name in ("windows", "publish"):
            job = workflow.split("\n  "+name+":\n", 1)[1].split("\n  publish:", 1)[0]
            self.assertIn("needs.android.outputs.build == 'true'", job)

    def test_release_workflow_and_signing_boundaries(self):
        workflow = (release.ROOT / ".github/workflows/mobile.yml").read_text()
        triggers = workflow.split("\non:\n", 1)[1].split("\n\n", 1)[0].splitlines()
        self.assertEqual([line.strip() for line in triggers if line.startswith("  ") and not line.startswith("   ")],
                         ["push:", "workflow_dispatch:"])
        self.assertIn("      windows:", triggers)
        self.assertIn("    branches: [main]", triggers)
        self.assertIn("    if: (github.event_name == 'push' || inputs.windows)", workflow)
        self.assertIn("needs: website",workflow)
        self.assertIn("needs.website.result == 'success'",workflow)
        self.assertIn("vars.LAYAIDER_AUTO_RELEASE != 'off'",workflow)
        self.assertEqual(workflow.count('commits/$GITHUB_REF_NAME'),2)
        self.assertNotIn("schedule:",workflow)
        site=(release.ROOT / ".github/workflows/pages.yml").read_text()
        self.assertIn("workflow_call:",site)
        self.assertNotIn("push:",site)
        self.assertIn('needs: deploy',site)
        self.assertIn('pages_check.py "$RUNNER_TEMP/site" "$PAGE_URL"',site)
        self.assertIn("        default: true", triggers)
        windows = (release.ROOT / ".github/workflows/windows.yml").read_text()
        self.assertNotIn("WINDOWS_PFX", workflow + windows)
        self.assertIn("installer is unsigned", workflow)
        self.assertIn("desktop/check.py", windows)
        self.assertIn("android/tools/sign.sh", workflow)
        publish = workflow.split("\n  publish:\n")[1]
        self.assertNotIn("checkout@",publish)
        self.assertNotIn("secrets.",publish)
        self.assertNotIn("--prerelease",workflow)
        self.assertEqual(workflow.count("contents: write"),1)
        self.assertLess(workflow.index("release.py --check-sources"), workflow.index("sdkmanager"))
        for path in ("config.json",".git/config","android/app.jks","android/tools/key.p12",
                     "android/tools/LAYAIDER_KEYSTORE_PASSWORD.txt","android/release.apk"):
            self.assertFalse(release.update.managed(path),path)


if __name__ == "__main__":
    unittest.main()
