#!/usr/bin/env python3
"""Layaider security and regression suite (stdlib unittest, no external deps).

Run on-device from the repo root:

    python3 tests/test_security.py
    # or
    python3 -m unittest -v tests.test_security

Coverage:
  - core.safe_path workspace-boundary enforcement (traversal, absolute, null,
    leading dash, symlink escape, sibling-prefix, missing root)
  - git pathspec validation (valid_file, valid_branch) and safe_fs confinement
  - repository discovery / active-repo state (config)
  - the parent-repository .gitignore guardrail (config.protect_parent_gitignore)
  - first-time initialization
  - secret redaction and 0600 key-file permissions
  - session lifecycle: engine-command quoting, status, and the no-session /
    unknown-blueprint paths (tmux-dependent launch is skipped without tmux)
  - a live static server: serves /public, never the install tree

git-dependent classes skip when git is unavailable; the full tmux launch skips
when tmux is unavailable. Everything else runs anywhere.
"""

import os
import sys
import json
import shutil
import tempfile
import threading
import unittest
from unittest import mock
import urllib.error
import urllib.parse
import urllib.request
import subprocess
import zipfile
from pathlib import Path

# Make the src/ package importable when the file is run directly.
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "src"))

import config            # noqa: E402
import core              # noqa: E402
import git as gitmod     # noqa: E402  (local alias; same module core imports)
import session           # noqa: E402
import storage           # noqa: E402
import servers           # noqa: E402
import bashrc            # noqa: E402
import api               # noqa: E402
import update
import vault
import maintenance
import github_ops
import localtools
import scan              # noqa: E402
import themes            # noqa: E402

HAVE_GIT = shutil.which("git") is not None
HAVE_TMUX = shutil.which("tmux") is not None


def _default_config():
    return json.loads(json.dumps(config.DEFAULT_CONFIG))


def _reset_config():
    config.set_config(_default_config())


# load_config/save_config write the DEVICE config to ~/.layaider/device.json in
# production. Redirect that to a throwaway temp dir for the WHOLE suite so no test
# ever touches the real device config (individual tests may override further).
_TEST_DEVICE_DIR = None


def setUpModule():
    global _TEST_DEVICE_DIR
    _TEST_DEVICE_DIR = tempfile.mkdtemp(prefix="lay-test-dev-")
    config.set_device_dir(_TEST_DEVICE_DIR)
    keypath = mock.patch.object(vault, "_key_path", return_value=Path(_TEST_DEVICE_DIR) / "private" / "master.v1")
    keypath.start()
    unittest.addModuleCleanup(keypath.stop)


def tearDownModule():
    config.set_device_dir(None)
    shutil.rmtree(_TEST_DEVICE_DIR, ignore_errors=True)


def _git(args, cwd):
    subprocess.run(["git"] + args, cwd=str(cwd), check=True,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def _init_repo(path):
    path.mkdir(parents=True, exist_ok=True)
    _git(["init"], path)
    _git(["config", "user.email", "t@t"], path)
    _git(["config", "user.name", "t"], path)
    (path / "README.md").write_text("hello\n")
    _git(["add", "README.md"], path)
    _git(["commit", "-m", "feat: init"], path)


def _base_config(tmp):
    cfg = _default_config()
    cfg["paths"]["install_path"] = str(tmp / "install")
    cfg["paths"]["git_workspace_root"] = str(tmp / "workspace")
    cfg["paths"]["state_dir"] = str(tmp / "state")
    for sub in ("install", "workspace", "state"):
        (tmp / sub).mkdir(parents=True, exist_ok=True)
    return cfg


class SafePathTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.root = self.tmp / "ws"
        (self.root / "sub").mkdir(parents=True)
        (self.root / "sub" / "f.txt").write_text("x")

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_allows_inside(self):
        self.assertEqual(core.safe_path(self.root, "sub/f.txt"),
                         (self.root / "sub" / "f.txt").resolve())

    def test_empty_is_root(self):
        self.assertEqual(core.safe_path(self.root, ""), self.root.resolve())

    def test_blocks_parent_traversal(self):
        for bad in ["../etc/passwd", "..", "sub/../../escape", "a/../../b"]:
            with self.assertRaises(core.PathValidationError):
                core.safe_path(self.root, bad)

    def test_blocks_absolute(self):
        with self.assertRaises(core.PathValidationError):
            core.safe_path(self.root, "/etc/passwd")

    def test_blocks_leading_dash(self):
        with self.assertRaises(core.PathValidationError):
            core.safe_path(self.root, "-rf")

    def test_blocks_null_byte(self):
        with self.assertRaises(core.PathValidationError):
            core.safe_path(self.root, "a\x00b")

    def test_blocks_non_string(self):
        with self.assertRaises(core.PathValidationError):
            core.safe_path(self.root, 123)

    def test_blocks_symlink_escape(self):
        outside = self.tmp / "outside"
        outside.mkdir()
        (outside / "secret").write_text("s")
        try:
            os.symlink(str(outside), str(self.root / "link"))
        except (OSError, NotImplementedError, AttributeError):
            self.skipTest("symlinks unsupported here")
        with self.assertRaises(core.PathValidationError):
            core.safe_path(self.root, "link/secret")

    def test_blocks_sibling_prefix(self):
        # The legacy str.startswith() check let "ws-evil" pass the "ws" prefix.
        sibling = self.tmp / "ws-evil"
        sibling.mkdir()
        (sibling / "x").write_text("x")
        try:
            os.symlink(str(sibling), str(self.root / "evil"))
        except (OSError, NotImplementedError, AttributeError):
            self.skipTest("symlinks unsupported here")
        with self.assertRaises(core.PathValidationError):
            core.safe_path(self.root, "evil/x")

    def test_missing_root_raises(self):
        with self.assertRaises(core.PathValidationError):
            core.safe_path(self.tmp / "nope", "x")


class GitPathspecValidationTests(unittest.TestCase):
    def test_valid_file(self):
        self.assertTrue(gitmod.valid_file("src/app.js"))
        for bad in ["", "-x", "../etc", None, 123]:
            self.assertFalse(gitmod.valid_file(bad))

    def test_valid_branch(self):
        self.assertTrue(gitmod.valid_branch("feature/new-thing"))
        for bad in ["", "-x", "a..b", None, "bad branch!"]:
            self.assertFalse(gitmod.valid_branch(bad))


@unittest.skipUnless(HAVE_GIT, "git not available")
class RepoDiscoveryTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        cfg = _base_config(self.tmp)
        ws = Path(cfg["paths"]["git_workspace_root"])
        _init_repo(ws / "repoA")
        _init_repo(ws / "repoB")
        (ws / "plain").mkdir()
        config.set_config(cfg)

    def tearDown(self):
        _reset_config()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def _life(self,op,path='repoA',**kwargs):
        import lifecycle
        return lifecycle.manage(dict(operation=op,path=str(self.tmp/'workspace'/path),**kwargs))

    def _undo(self,key,op='restore',**kwargs):
        ticket=self._life("inspect",id=key)["ticket"]
        return self._life(op,id=key,ticket=ticket,**kwargs)

    def test_deinit_restores_history_and_preserves_pending(self):
        a=self.tmp/'workspace'/'repoA'
        original=(a/'.git'/'HEAD').read_bytes()
        (a/'README.md').write_text("uncommitted")
        (a/'.gitignore').write_text("ignored\n")
        (a/'ignored').write_text("private")
        preview=self._life("review")
        self.assertEqual(preview["outgoing"],1)
        self.assertEqual(preview["ignored"],1)
        self.assertGreaterEqual(preview["pending"],2)
        k=self._life("deinit",ticket=preview['ticket'])["id"]
        self.assertFalse((a/'.git').exists())
        self.assertEqual((a/'README.md').read_text(),"uncommitted")
        self.assertEqual((a/'ignored').read_text(),"private")
        self._undo(k)
        self.assertEqual((a/'.git'/'HEAD').read_bytes(),original)
        self.assertEqual(self._life('list')['items'],[])

    def test_archive_no_overwrite_or_accidental_purge(self):
        a=self.tmp/'workspace'/'repoA'
        key=self._life('archive',ticket=self._life('review')['ticket'])['id']
        self.assertFalse(a.exists())
        a.mkdir()
        with self.assertRaises(ValueError):self._undo(key)
        with self.assertRaises(ValueError):self._undo(key,'purge',confirm='repoB')
        self._undo(key,'purge',confirm='repoA')
        self.assertTrue(a.is_dir())
        self.assertTrue((a.parent/'repoB'/'.git').is_dir())

    def test_forget_survives_scans(self):
        a=self.tmp/'workspace'/'repoA'
        config.add_to_catalog(str(a))
        k=self._life("forget",ticket=self._life("review")['ticket'])['id']
        self.assertNotIn(str(a),[r['path'] for r in config.discover_repos()])
        self.assertTrue((a/'.git').is_dir())
        self._undo(k)
        self.assertIn(str(a),[r['path'] for r in config.discover_repos()])

    def test_reject_cross_copy_changed_or_reused_review(self):
        t=self._life('review')['ticket']
        with self.assertRaises(ValueError):self._life('deinit','repoB',ticket=t)
        with self.assertRaises(ValueError):self._life('archive',ticket=t)
        t=self._life('review')['ticket']
        (self.tmp/'workspace/repoA/README.md').write_text("new data")
        with self.assertRaises(ValueError):self._life('deinit',ticket=t)
        self.assertTrue((self.tmp/'workspace/repoA/.git').is_dir())

    def test_unborn_and_shared_history_protection(self):
        ws=self.tmp/'workspace'
        _git(['init'],ws/'plain')
        self.assertEqual(self._life('review','plain')['outgoing'],0)
        (ws/'repoA/.git/worktrees').mkdir()
        with self.assertRaises(ValueError):self._life("review")
        _init_repo(ws/'repoB/sub')
        with self.assertRaises(ValueError):self._life('review','repoB')

    def test_discovers_git_repos_only(self):
        names = {r["name"] for r in config.discover_repos()}
        self.assertIn("repoA", names)
        self.assertIn("repoB", names)
        self.assertNotIn("plain", names)

    def test_is_git_repo(self):
        ws = Path(config.git_workspace_root())
        self.assertTrue(config.is_git_repo(ws / "repoA"))
        self.assertFalse(config.is_git_repo(ws / "plain"))

    def test_set_active_accepts_repo_rejects_plain(self):
        ws = Path(config.git_workspace_root())
        self.assertTrue(config.set_active(str(ws / "repoA")))
        self.assertTrue(os.path.samefile(config.active_repo(), str(ws / "repoA")))
        self.assertFalse(config.set_active(str(ws / "plain")))

    def test_safe_fs_confined_to_active_repo(self):
        ws = Path(config.git_workspace_root())
        config.set_active(str(ws / "repoA"))
        self.assertIsNotNone(gitmod.safe_fs("README.md"))
        self.assertIsNone(gitmod.safe_fs("../repoB/README.md"))
        self.assertIsNone(gitmod.safe_fs("/etc/passwd"))


@unittest.skipUnless(HAVE_GIT, "git not available")
class RepoCatalogTests(unittest.TestCase):
    """The shared, env-tagged repo catalog (config repos.list): entries carry their
    environment + an availability flag; other-env entries are greyed; the catalog
    persists. set_app_root + set_device_dir confine all writes to the temp dir."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        config.set_app_root(str(self.tmp))
        config.set_device_dir(str(self.tmp))
        flat, _ = config.load_config(app_root=str(self.tmp))
        ws = self.tmp / "ws"
        ws.mkdir(parents=True, exist_ok=True)
        flat["paths"]["git_workspace_root"] = str(ws)
        config.set_config(flat)
        self.repo = ws / "proj"
        _init_repo(self.repo)

    def tearDown(self):
        _reset_config()
        config.set_device_dir(_TEST_DEVICE_DIR)
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_add_and_reachability(self):
        rid = config.add_to_catalog(str(self.repo))               # current env
        self.assertTrue(rid)
        other = config.add_to_catalog("/elsewhere/proj", env="linux-other")
        rows = {r["id"]: r for r in config.discover_repos()}
        self.assertTrue(rows[rid]["available"])                   # current + on disk
        self.assertEqual(rows[rid]["path"], str(self.repo))
        self.assertFalse(rows[other]["available"])               # greyed: only in linux-other
        self.assertEqual(rows[other]["path"], "")                # no path in this env
        self.assertIn("linux-other", rows[other]["otherEnvs"])

    def test_associate_links_same_project_across_envs(self):
        cur = config.current_env()
        rid = config.add_to_catalog("/root/proj", env="phone")   # a phone-only entry
        self.assertFalse({r["id"]: r for r in config.discover_repos()}[rid]["available"])
        # Declare the local git repo to be THIS env's path for that same project.
        self.assertTrue(config.associate_path(rid, str(self.repo)))
        row = {r["id"]: r for r in config.discover_repos()}[rid]
        self.assertTrue(row["available"])                        # now reachable here
        self.assertEqual(row["path"], str(self.repo))
        self.assertEqual(sorted(row["envs"]), sorted([cur, "phone"]))

    def test_persist_and_remove_per_env(self):
        cur = config.current_env()
        rid = config.add_to_catalog(str(self.repo))
        config.associate_path(rid, "/root/proj", env="phone")
        config.set_config(config.load_config(app_root=str(self.tmp))[0])   # reload from disk
        ent = {e["id"]: e for e in config.managed_repos()}[rid]
        self.assertEqual(sorted(ent["paths"].keys()), sorted([cur, "phone"]))
        config.remove_from_catalog(rid, "phone")                 # prune just the phone path
        ent = {e["id"]: e for e in config.managed_repos()}[rid]
        self.assertEqual(list(ent["paths"].keys()), [cur])
        config.remove_from_catalog(rid)                          # drop the whole entry
        self.assertNotIn(rid, {e["id"] for e in config.managed_repos()})

    def test_flat_roster_migrates_to_grouped(self):
        env = config._env_id()
        proj = config._project_defaults()
        proj["repos"]["list"] = [{"path": str(self.repo), "name": "proj", "env": env}]
        (self.tmp / "config.json").write_text(json.dumps(proj))
        config.set_config(config.load_config(app_root=str(self.tmp))[0])
        ents = config.managed_repos()
        self.assertEqual(len(ents), 1)
        self.assertTrue(ents[0]["id"])                           # grouped: has an id
        self.assertEqual(ents[0]["paths"].get(env), str(self.repo))

    def test_known_environments_surfaces_roster_envs(self):
        cur = config.current_env()
        rid = config.add_to_catalog(str(self.repo))              # current env
        config.associate_path(rid, "/root/proj", env="phone-x")  # + another env in the roster
        envs = {e["env"] for e in config.known_environments()}
        self.assertIn(cur, envs)
        self.assertIn("phone-x", envs)                           # surfaced from the roster paths


@unittest.skipUnless(HAVE_GIT, "git not available")
class GitignoreGuardrailTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_nested_writes_block_and_is_idempotent(self):
        parent = self.tmp / "parent"
        _init_repo(parent)
        install = parent / "layaider"
        install.mkdir()
        r1 = config.protect_parent_gitignore(str(install))
        self.assertTrue(r1["nested"])
        self.assertTrue(r1["wrote"])
        gi = (parent / ".gitignore").read_text()
        self.assertIn(config.GITIGNORE_BEGIN, gi)
        self.assertIn("/layaider/", gi)
        r2 = config.protect_parent_gitignore(str(install))
        self.assertTrue(r2.get("already"))
        self.assertEqual((parent / ".gitignore").read_text().count(config.GITIGNORE_BEGIN), 1)

    def test_no_enclosing_repo_is_not_nested(self):
        # Make the git reality deterministic: git-init the install itself so its
        # toplevel is fixed to the install dir (never a parent on the dev host).
        # With no ENCLOSING repo above it, the guardrail must report not nested.
        install = self.tmp / "standalone"
        _init_repo(install)
        top = config._git_toplevel(install)
        self.assertIsNotNone(top)
        self.assertTrue(os.path.samefile(top, install))
        r = config.protect_parent_gitignore(str(install))
        self.assertFalse(r["nested"])

    def test_install_is_repo_top_is_not_nested(self):
        install = self.tmp / "selftop"
        _init_repo(install)
        r = config.protect_parent_gitignore(str(install))
        self.assertFalse(r["nested"])


class ConfigInitTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        config.set_device_dir(str(self.tmp))   # isolate device.json from the real ~/.layaider

    def tearDown(self):
        _reset_config()
        config.set_device_dir(_TEST_DEVICE_DIR)
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_validate_directory_creates_and_rejects_empty(self):
        out = config.validate_directory(str(self.tmp / "made"), create=True)
        self.assertTrue(Path(out).is_dir())
        with self.assertRaises(config.ConfigError):
            config.validate_directory("", create=True)

    def test_first_time_init_noninteractive(self):
        install = self.tmp / "inst"
        ws = self.tmp / "ws"
        cfg = config.run_first_time_init(
            app_root=str(install), interactive=False,
            answers={"install_path": str(install), "git_workspace_root": str(ws)})
        self.assertTrue((install / "config.json").is_file())
        self.assertEqual(cfg["session"]["name"], "la-aider")
        _, configured = config.load_config(app_root=str(install))
        self.assertTrue(configured)

    def test_unconfigured_default(self):
        _, configured = config.load_config(app_root=str(self.tmp))
        self.assertFalse(configured)

    def test_termux_detection_uses_python_prefix_even_in_a_virtual_env(self):
        prefix = "/data/data/com.termux/files/usr"
        with mock.patch.dict(os.environ, {"PREFIX": prefix, "TERMUX_VERSION": "test"}):
            with mock.patch.object(sys, "base_prefix", prefix):
                self.assertTrue(config.native_termux())
            with mock.patch.object(sys, "base_prefix", "/usr"):
                self.assertFalse(config.native_termux())  # proot can inherit the variables

    def test_termux_setup_skips_proot_and_preserves_custom_workspace(self):
        install = self.tmp / "layaider-service"
        with mock.patch.object(config, "native_termux", return_value=True), \
                mock.patch.dict(os.environ, {"HOME": str(self.tmp), "USERPROFILE": str(self.tmp)}), \
                mock.patch("builtins.input", return_value="") as prompts, mock.patch("builtins.print"), \
                mock.patch.object(config, "validate_directory", wraps=config.validate_directory) as validate:
            cfg = config.run_first_time_init(install)
            self.assertFalse(any("proot" in call.args[0] for call in prompts.call_args_list))
            self.assertFalse(any(call.args[0] == "/" for call in validate.call_args_list))
            workspace = self.tmp / "Layaider" / "Repositories"
            self.assertEqual(Path(cfg["paths"]["git_workspace_root"]), workspace.resolve())
            self.assertTrue(workspace.is_dir())
            custom = self.tmp / "personal"
            config.run_first_time_init(install, interactive=False, answers={"git_workspace_root": str(custom)})
            self.assertEqual(config.load_config(install)[0]["paths"]["git_workspace_root"], str(custom.resolve()))
            again = config.run_first_time_init(install, interactive=False)
            self.assertEqual(again["paths"]["git_workspace_root"], str(custom.resolve()))

    def test_termux_copied_project_keeps_workspace_outside_service(self):
        install = self.tmp / "Layaider"
        install.mkdir()
        (install / "config.json").write_text(json.dumps(config._project_defaults()))
        with mock.patch.object(config, "native_termux", return_value=True), \
                mock.patch.object(Path, "home", return_value=self.tmp):
            cfg, configured = config.load_config(install)
        self.assertTrue(configured)
        workspace = Path(cfg["paths"]["git_workspace_root"])
        self.assertEqual(workspace, (self.tmp / "Layaider-Repositories").resolve())
        self.assertTrue(workspace.is_dir())
        with mock.patch.object(config, "native_termux", return_value=False):
            self.assertEqual(config._device_defaults(install)["paths"]["git_workspace_root"], str(self.tmp))

    def test_env_id_is_platform_hostname(self):
        eid = config._env_id()
        self.assertTrue(eid and eid == eid.lower())       # non-empty, lower-cased
        self.assertRegex(eid, r"^[a-z0-9._-]+$")          # key-safe
        self.assertEqual(config._env_id(), eid)           # stable across calls

    def test_v2_config_migrates_to_split(self):
        # A legacy v2 config.json (shared + environments) migrates to the split v3
        # layout: project config.json (settings + roster) + a device.json cookie.
        env = config._env_id()
        v2 = {"version": 2,
              "shared": {"server": {"host": "127.0.0.1", "port": 7070},
                         "session": {"name": "la-aider", "engine": "aider"},
                         "scan": {"stub_max_lines": 2, "stub_exts": [".js"]},
                         "identity": {"name": "Pete", "email": "p@x", "github_user": "layaiderdev"},
                         "repos": {"scan_depth": 2, "list": [{"path": "/p", "name": "p", "env": env}]}},
              "environments": {env: {"label": "box",
                  "paths": {"install_path": str(self.tmp), "git_workspace_root": str(self.tmp / "ws"),
                            "debian_base_path": "/", "state_dir": "~/.layaider"},
                  "session": {"shell": "cmd /c"}},
                  "legacy": {"label": "legacy (pre-v2)", "paths": {"install_path": "/root/x"}}}}
        (self.tmp / "config.json").write_text(json.dumps(v2))
        flat, configured = config.load_config(app_root=str(self.tmp))
        self.assertTrue(configured)
        disk = json.loads((self.tmp / "config.json").read_text())
        self.assertEqual(disk["version"], 3)                      # now v3 project config
        self.assertNotIn("environments", disk)
        self.assertNotIn("shared", disk)
        self.assertEqual(disk["identity"]["github_user"], "layaiderdev")   # shared settings promoted
        self.assertEqual(len(disk["repos"]["list"]), 1)              # roster preserved
        dev = json.loads(config._device_config_file().read_text())
        self.assertEqual(dev["paths"]["install_path"], str(self.tmp))  # this device's paths -> device.json
        self.assertEqual(dev["session"]["shell"], "cmd /c")
        self.assertEqual(dev["label"], "box")                        # real label kept (not the legacy one)
        self.assertEqual(flat["paths"]["install_path"], str(self.tmp))
        self.assertEqual(flat["identity"]["github_user"], "layaiderdev")

    def test_migration_unmatched_device_keeps_safe_defaults(self):
        # A v2 config with ONLY another device's section must NOT bleed that device's
        # paths into this machine — this device gets safe local defaults, not foreign
        # absolute paths (the cross-device breakage the split exists to prevent).
        v2 = {"version": 2, "shared": {"repos": {"scan_depth": 2, "list": []}},
              "environments": {"linux-otherbox": {"label": "server",
                  "paths": {"install_path": "/opt/lay", "git_workspace_root": "/opt",
                            "debian_base_path": "/", "state_dir": "~/.layaider"},
                  "session": {"shell": "bash -lic"}}}}
        (self.tmp / "config.json").write_text(json.dumps(v2))
        config.load_config(app_root=str(self.tmp))
        dev = json.loads(config._device_config_file().read_text())
        self.assertNotEqual(dev["paths"]["install_path"], "/opt/lay")   # NOT inherited
        self.assertEqual(dev["paths"]["install_path"], str(self.tmp))   # safe default = app_root

    def test_save_config_refuses_to_clobber_corrupt_file(self):
        # The project config.json holds the roster; an unreadable one must be
        # preserved + backed up, never overwritten. save_config raises instead.
        cfgpath = self.tmp / "config.json"
        cfgpath.write_text("{ this is : not valid json", encoding="utf-8")
        before = cfgpath.read_text()
        config.set_app_root(str(self.tmp))
        flat = config._flatten(config._project_defaults(), config._device_defaults(self.tmp))
        with self.assertRaises(config.ConfigError):
            config.save_config(flat, app_root=str(self.tmp))
        self.assertEqual(cfgpath.read_text(), before)                      # original untouched
        self.assertTrue((self.tmp / "config.json.corrupt").exists())       # backed up for recovery


class SecretAndStorageTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        config.set_config(_base_config(self.tmp))

    def tearDown(self):
        _reset_config()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_redact_secrets(self):
        text = "run --api-key sk-or-v1-ABCDEF123456 then token=supersecretvalue99"
        red = session.redact_secrets(text)
        self.assertNotIn("sk-or-v1-ABCDEF123456", red)
        self.assertNotIn("supersecretvalue99", red)
        self.assertIn("***", red)

    def test_state_store_under_state_dir(self):
        self.assertEqual(Path(storage.aider_dir()), config.state_dir() / "aider")

    def test_redact_url_userinfo(self):
        r = session.redact_secrets(
            "fatal: https://octocat:ghp_SECRETTOKENVALUE@github.com/o/r.git not found")
        self.assertNotIn("ghp_SECRETTOKENVALUE", r)
        self.assertIn("***@github.com", r)

    def test_connection_identity_pref_persists_and_normalizes(self):
        # B2: a connection stores which commit identity to use; bad values normalize.
        code, r = gitmod.do_sync("connection-save",
                                 {"label": "GH", "name": "Me", "email": "me@x.io",
                                  "identityPref": "git"})
        self.assertEqual(code, 200)
        self.assertTrue(r["ok"])
        conn = [c for c in r["connections"] if c["id"] == r["id"]][0]
        self.assertEqual(conn["identityPref"], "git")
        self.assertEqual(conn["name"], "Me")
        code, r2 = gitmod.do_sync("connection-save", {"label": "GH2", "identityPref": "bogus"})
        conn2 = [c for c in r2["connections"] if c["id"] == r2["id"]][0]
        self.assertEqual(conn2["identityPref"], "connection")

    def test_authenticated_envelope_and_binding(self):
        clear = "token-example"
        encrypted = vault.seal(clear, "work")
        self.assertNotIn(clear, encrypted)
        self.assertNotEqual(encrypted, vault.seal(clear, "work"))
        self.assertEqual(vault.unseal(encrypted, "work"), clear)
        with self.assertRaises(vault.VaultError):
            vault.unseal(encrypted, "private")
        damaged = encrypted[:19]+("A" if encrypted[19]!="A" else "B")+encrypted[20:]
        with self.assertRaises(vault.VaultError):
            vault.unseal(damaged, "work")

    def test_legacy_migration_private_files(self):
        token = "legacy-example-value"
        storage.aider_dir().mkdir(exist_ok=True)
        storage._keys_path().write_text("private|TEST_API_KEY|"+token+"|test")
        gitmod._auth_path().write_text(json.dumps({"auths":[{"id":10,"label":"Work","token":token}]}))
        servers.registry_path().write_text(json.dumps({"servers":[{"id":"s123","env":{"TEST_API_KEY":token}}]}))
        legacy = config.state_dir() / "aider.env"
        legacy.write_text("TEST_API_KEY="+token)
        core.migrate_credentials()
        self.assertFalse(legacy.exists())
        for f in (storage._keys_path(), gitmod._auth_path(), servers.registry_path()):
            self.assertNotIn(token, f.read_text())
        self.assertEqual(servers.list_servers()[0]["env"]["TEST_API_KEY"], token)
        self.assertNotIn(token, json.dumps(servers.snapshot()))
        self.assertEqual(storage.read_keys_raw()[0]["token"], token)
        self.assertEqual(gitmod._connection(10)["token"], token)

    def test_no_plaintext_fallback_or_unreadable_store_overwrite(self):
        with mock.patch.object(vault,"seal",side_effect=vault.VaultError("unavailable")):
            with self.assertRaises(vault.VaultError):
                gitmod.do_sync("connection-save",{"label":"Work","token":"private-example"})
            self.assertFalse(gitmod._auth_path().exists())
        gitmod._auth_path().write_text("invalid")
        with self.assertRaises(vault.VaultError):
            gitmod.do_sync("connection-save",{"label":"Work"})
        self.assertEqual(gitmod._auth_path().read_text(),"invalid")

    def test_saved_accounts_do_not_cross_hosts_or_return_secrets(self):
        for label in ("Work", "Personal"):
            _, reply = gitmod.do_sync("connection-save", {"label":label, "username":label, "token":"secret-"+label})
            self.assertNotIn("secret-", json.dumps(reply))
            self.assertTrue(reply["connections"][-1]["hasToken"])
        self.assertNotIn("secret-", gitmod._auth_path().read_text())
        _, result = gitmod.do_sync("connection-list", {})
        self.assertNotIn("credential", json.dumps(result))
        self.assertNotIn("secret-", json.dumps(result))
        update = dict(id=result["connections"][0]["id"], username="Work", label="Office", token="")
        self.assertEqual(gitmod.do_sync("connection-save", dict(update, host="elsewhere.example"))[0],400)
        self.assertEqual(gitmod.do_sync("connection-save", update)[0],200)
        self.assertEqual(gitmod._connection(update["id"])["token"],"secret-Work")
        gitmod.do_sync("connection-save",dict(update,token="replaced"))
        self.assertEqual(gitmod._connection(update["id"])["token"],"replaced")
        gitmod.do_sync("connection-save",dict(update,forgetToken=True))
        self.assertFalse(gitmod._connection(update["id"]).get("token"))
        self.assertEqual(gitmod._connection(result["connections"][1]["id"])["token"],"secret-Personal")

    def test_damaged_connection_isolated_until_explicit_replacement(self):
        for label in ["Office", "Private"]:
            gitmod.do_sync("connection-save",dict(label=label,token="fake-"+label))
        rows = gitmod.read_auths()
        self.assertNotIn("token",rows[0])
        rows[0]["credential"] = "broken"
        gitmod.write_auths(rows)
        self.assertEqual(gitmod._connection(rows[1]["id"])["token"], "fake-Private")
        with self.assertRaises(vault.VaultError):
            gitmod._connection(rows[0]["id"])
        gitmod.do_sync("connection-save",dict(id=rows[0]["id"],label="Office",token="renewed"))
        self.assertEqual(gitmod._connection(rows[0]["id"])["token"], "renewed")

    def test_startup_waits_for_prerequisite(self):
        _, a=servers.add_server({"name":"Dependent","autostart":True})
        _, b=servers.add_server({"name":"First","autostart":True})
        first,second=b["server"]["id"],a["server"]["id"]
        servers.update_server(second,{"after":first})
        running=[]
        def start(sid):
            running.append(sid)
            return 200,{"ok":True}
        with mock.patch.object(servers,"compute_status",side_effect=lambda r:{"up":r["id"] in running}), \
                mock.patch.object(servers,"start_server",side_effect=start):
            self.assertEqual(servers.boot(), [first,second])
        with self.assertRaises(ValueError):
            maintenance.run(dict(action="startup",id=first,after=second,auto=True))

    def test_keys_masked_never_raw(self):
        storage.set_key("openai", "OPENAI_API_KEY", "sk-secret-tokenvalue123", "desc")
        keys = storage.read_keys()
        rec = [k for k in keys if k["nick"] == "openai"][0]
        self.assertTrue(rec["present"])
        self.assertNotIn("sk-secret-tokenvalue123", json.dumps(keys))

    def test_keys_file_mode_600(self):
        storage.set_key("openai", "OPENAI_API_KEY", "tok", "d")
        mode = os.stat(str(storage._keys_path())).st_mode & 0o777
        # No group/other access to the secret store.
        self.assertEqual(mode & 0o077, 0)

    def test_list_roundtrip(self):
        storage.write_list("modelstrings", [["openai/gpt-x", "a description"]])
        self.assertEqual(storage.read_list("modelstrings"),
                         [["openai/gpt-x", "a description"]])


class ServerRegistryTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        config.set_config(_base_config(self.tmp))

    def tearDown(self):
        _reset_config()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_registry_under_state_dir(self):
        # Lives under Layaider's own state dir — never any external tool's config.
        self.assertEqual(Path(servers.registry_path()), config.state_dir() / "servers.json")

    def test_add_defaults_managed_and_generates_id(self):
        code, res = servers.add_server({"name": "web", "port": 8000})
        self.assertEqual(code, 200)
        self.assertTrue(res["ok"])
        self.assertEqual(res["server"]["state"], "managed")
        self.assertTrue(res["server"]["id"])
        self.assertEqual(len(servers.list_servers()), 1)

    def test_add_requires_name_and_valid_port(self):
        self.assertEqual(servers.add_server({"port": 8000})[0], 400)
        self.assertEqual(servers.add_server({"name": "x", "port": 99999})[0], 400)

    def test_set_state_counts(self):
        sid = servers.add_server({"name": "a"})[1]["server"]["id"]
        servers.add_server({"name": "b"})
        servers.set_state([sid], "ignored")
        c = servers.counts(servers.list_servers())
        self.assertEqual(c["ignored"], 1)
        self.assertEqual(c["managed"], 1)

    def test_update_merges_keeps_id(self):
        sid = servers.add_server({"name": "a", "port": 8000})[1]["server"]["id"]
        res = servers.update_server(sid, {"name": "a2", "port": 8001})[1]
        self.assertEqual(res["server"]["id"], sid)
        self.assertEqual(res["server"]["name"], "a2")
        self.assertEqual(res["server"]["port"], 8001)

    def test_delete(self):
        sid = servers.add_server({"name": "a"})[1]["server"]["id"]
        servers.delete_server(sid)
        self.assertEqual(servers.list_servers(), [])

    def test_registry_mode_600(self):
        servers.add_server({"name": "a"})
        mode = os.stat(str(servers.registry_path())).st_mode & 0o777
        self.assertEqual(mode & 0o077, 0)


class ScanTests(unittest.TestCase):
    """Security scanner: the authorization gate, confinement, and detection."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        config.set_config(_base_config(self.tmp))

    def tearDown(self):
        _reset_config()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_registry_under_state_dir(self):
        self.assertEqual(Path(scan.registry_path()), config.state_dir() / "scan.json")

    def test_needles_dedup_and_persist(self):
        code, res = scan.set_needles(["  jane  ", "jane", "acme", ""])
        self.assertEqual(code, 200)
        self.assertEqual(scan._load()["needles"], ["jane", "acme"])

    def test_registry_mode_600(self):
        scan.set_needles(["x"])
        mode = os.stat(str(scan.registry_path())).st_mode & 0o777
        self.assertEqual(mode & 0o077, 0)

    def test_scan_all_requires_optin(self):
        # Refused until the user opts in; allowed once scanAll is set.
        self.assertEqual(scan.run("all", None)[0], 403)
        scan.set_scan_all(True)
        self.assertEqual(scan.run("all", None)[0], 200)

    def test_authorize_rejects_unknown_repo(self):
        # The gate can only be aimed at repos Layaider manages.
        self.assertEqual(scan.authorize(str(self.tmp / "nope"), True)[0], 400)

    def test_run_repo_refused_without_authorization(self):
        code, res = scan.run("repo", str(self.tmp / "workspace" / "whatever"))
        self.assertEqual(code, 403)
        self.assertEqual(res["error"], "repo not authorized")

    @unittest.skipUnless(HAVE_GIT, "git required for shippable-file enumeration")
    def test_authorize_then_scan_finds_needle_and_secret(self):
        repo = self.tmp / "workspace" / "proj"
        _init_repo(repo)
        (repo / "leak.txt").write_text(
            "contact jane@example.com\ntoken ghp_" + "A" * 30 + "\n")
        _git(["add", "leak.txt"], repo)
        _git(["commit", "-m", "add"], repo)
        self.assertEqual(scan.authorize(str(repo), True)[0], 200)
        scan.set_needles(["jane@example.com"])
        code, res = scan.run("repo", str(repo))
        self.assertEqual(code, 200)
        kinds, samples = set(), []
        for r in res["results"]:
            for f in r["findings"]:
                kinds.add(f["kind"])
                samples.append(f["sample"])
        self.assertIn("personal", kinds)
        self.assertIn("secret", kinds)
        # The full secret is never returned — only a masked sample.
        self.assertFalse(any("A" * 20 in s for s in samples))

    @unittest.skipUnless(HAVE_GIT, "git required")
    def test_gitignored_files_are_not_scanned(self):
        repo = self.tmp / "workspace" / "proj2"
        _init_repo(repo)
        (repo / ".gitignore").write_text("secret.txt\n")
        (repo / "secret.txt").write_text("ghp_" + "B" * 30 + "\n")
        _git(["add", ".gitignore"], repo)
        _git(["commit", "-m", "ig"], repo)
        scan.authorize(str(repo), True)
        code, res = scan.run("repo", str(repo))
        self.assertEqual(code, 200)
        self.assertEqual(sum(r["count"] for r in res["results"]), 0)


class SessionLifecycleTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        config.set_config(_base_config(self.tmp))

    def tearDown(self):
        _reset_config()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_status_inactive_without_session(self):
        st = session.aider_status()
        self.assertFalse(st["active"])
        self.assertEqual(st["session"], config.session_name())

    def test_input_without_session_409(self):
        code, _ = session.do_aider_input({"text": "hi"})
        self.assertEqual(code, 409)

    def test_controls_without_session_409(self):
        for fn in (session.do_aider_interrupt, session.do_aider_exit,
                   session.do_aider_kill, session.do_aider_terminate):
            code, _ = fn({})
            self.assertEqual(code, 409)

    def test_launch_missing_blueprint_400(self):
        code, _ = session.do_aider_launch({})
        self.assertEqual(code, 400)

    def test_launch_unknown_blueprint_404(self):
        code, _ = session.do_aider_launch({"blueprint": "does-not-exist"})
        self.assertEqual(code, 404)

    def test_default_engine_is_native(self):
        self.assertEqual(config.session_engine(), "aider")

    def test_blueprint_env_resolves_keys(self):
        storage.set_key("k1", "OPENAI_API_KEY", "sk-secret-xyz", "d")
        b = {"name": "bp", "arch": "m1", "editor": "", "weak": "",
             "arch_key": "k1", "editor_key": "", "weak_key": ""}
        self.assertEqual(storage.blueprint_env(b), {"OPENAI_API_KEY": "sk-secret-xyz"})

    def test_native_inner_hides_secret_and_uses_env_file(self):
        storage.write_list("models", [["m1", "openai/gpt-x", "", "", ""]])
        storage.set_key("k1", "OPENAI_API_KEY", "sk-secret-xyz", "d")
        storage.write_blueprints([{
            "name": "bp", "desc": "", "arch": "m1", "editor": "", "weak": "",
            "arch_key": "k1", "editor_key": "", "weak_key": "", "flags": "", "files": ""}])
        inner = session._aider_native_inner(0)
        self.assertIn("vault.py", inner)
        self.assertNotIn("sk-secret-xyz", inner)          # secret never in argv
        env_path = config.state_dir() / "aider.env"
        self.assertIn(str(env_path), inner)               # references the env file
        self.assertNotIn("sk-secret-xyz", env_path.read_text())
        self.assertEqual(json.loads(session.vault.unseal(env_path.read_text(), "launch:aider.env"))["OPENAI_API_KEY"], "sk-secret-xyz")
        self.assertEqual(os.stat(str(env_path)).st_mode & 0o077, 0)  # 0600

    def test_native_inner_no_keys_no_env_source(self):
        storage.write_list("models", [["m1", "ollama/llama3", "", "", ""]])
        storage.write_blueprints([{
            "name": "local", "desc": "", "arch": "m1", "editor": "", "weak": "",
            "arch_key": "", "editor_key": "", "weak_key": "", "flags": "", "files": ""}])
        inner = session._aider_native_inner(0)
        self.assertTrue(inner.startswith("exec aider"))   # no env sourcing when keyless


class StaticServerTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        cfg = _base_config(self.tmp)
        install = Path(cfg["paths"]["install_path"])
        (install / "public").mkdir(parents=True)
        (install / "public" / "index.html").write_text("<h1>ok</h1>")
        (install / "secret.txt").write_text("TOP SECRET")  # outside public
        config.set_config(cfg)
        self.srv = core.ThreadingHTTPServer(("127.0.0.1", 0), core.Handler)
        self.port = self.srv.server_address[1]
        self.thread = threading.Thread(target=self.srv.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.srv.shutdown()
        self.srv.server_close()
        _reset_config()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def _get(self, path):
        try:
            with urllib.request.urlopen(
                    "http://127.0.0.1:%d%s" % (self.port, path), timeout=5) as r:
                return r.status, r.read()
        except urllib.error.HTTPError as e:
            return e.code, b""

    @unittest.skipUnless(HAVE_GIT, "Git required")
    def test_reviewed_copy_route_and_install_details(self):
        repo=self.tmp/"workspace"/"test-copy"
        _init_repo(repo)
        code,raw=self._get("/api/update/status")
        self.assertEqual(code,200)
        self.assertEqual(json.loads(raw)["installPath"],str((self.tmp/"install").resolve()))
        code,data=self._post("repo/deinit",path=str(repo))
        self.assertEqual(code,409)
        self.assertTrue((repo/".git").is_dir())
        code,data=self._post("repo/lifecycle",path=str(repo),operation="review")
        self.assertEqual(code,200,data)
        code,output=self._post("repo/lifecycle",path=str(repo),operation="deinit",ticket=data["ticket"])
        self.assertEqual(code,200,output)
        self.assertTrue((repo/"README.md").exists())
        self.assertFalse((repo/".git").exists())
        code,items=self._post("repo/lifecycle",operation="list")
        self.assertEqual(items["items"][0]["id"],output["id"])

    def test_serves_public_index(self):
        code, body = self._get("/")
        self.assertEqual(code, 200)
        self.assertIn(b"ok", body)

    def test_termux_settings_require_local_context_and_current_service(self):
        import termux_setup
        host="http://127.0.0.1:%d"%self.port
        def request(**extra):
            req=urllib.request.Request(host+"/api/termux-setup",data=b'{"operation":"setup"}',
                 headers={"Origin":host,"Content-Type":"application/json",**extra})
            try:
                with urllib.request.urlopen(req,timeout=5) as r:
                    return r.status
            except urllib.error.HTTPError as e:
                return e.code
        headers={"X-Layaider-Termux":"1","X-Layaider-Boot":str(core.START_TS)}
        with mock.patch.object(config,"server_port",return_value=self.port), \
             mock.patch.object(termux_setup,"local_request",return_value={"ok":True}) as call:
            self.assertEqual(request(),403)
            self.assertEqual(request(**{**headers,"Origin":"https://example.invalid"}),403)
            self.assertEqual(request(**{**headers,"X-Layaider-Boot":"old"}),403)
            self.assertFalse(call.called)
            self.assertEqual(request(**headers),200)
            call.assert_called_once_with({"operation":"setup"})

    def test_api_ping(self):
        code, _ = self._get("/api/ping")
        self.assertEqual(code, 200)

    def _post(self, endpoint, **body):
        req = urllib.request.Request(
            "http://127.0.0.1:%d/api/%s" % (self.port, endpoint),
            data=json.dumps(body).encode(), headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=5) as response:
                return response.status, json.load(response)
        except urllib.error.HTTPError as error:
            return error.code, json.load(error)

    def _guard(self, repo, **headers):
        return {"X-Layaider-Boot": str(core.START_TS),
                "X-Layaider-Repo": urllib.parse.quote(str(repo), safe=""), **headers}

    def _api(self, endpoint, headers, body=None):
        req = urllib.request.Request(
            "http://127.0.0.1:%d/api/%s" % (self.port, endpoint),
            data=None if body is None else json.dumps(body).encode(),
            headers={"Content-Type": "application/json", **headers})
        try:
            with urllib.request.urlopen(req, timeout=5) as response:
                return response.status, json.load(response)
        except urllib.error.HTTPError as error:
            return error.code, json.load(error)

    @unittest.skipUnless(HAVE_GIT, "git not available")
    def test_unified_guard_and_unicode_repository(self):
        repo = self.tmp / "A + B % café"
        _init_repo(repo)
        ping = self._api("ping", {})[1]
        self.assertEqual(ping["unifiedVersion"], 1)
        self.assertEqual(ping["activeRepo"], "")
        self.assertEqual(self._api("repo", self._guard(""), {"path": str(repo)})[0], 200)
        again = self._api("ping", {})[1]
        self.assertEqual(again["boot"], ping["boot"])
        self.assertEqual(again["activeRepo"], str(repo))
        good = self._guard(repo)
        status, snapshot = self._api("status", good)
        self.assertEqual(status, 200)
        self.assertTrue(snapshot["capabilities"]["repo"])
        self.assertEqual(snapshot["capabilities"]["panelVersion"], 1)
        self.assertEqual(self._api("status", self._guard(""))[0], 409)
        for endpoint in ("repo", "repo/deinit", "git/stage", "files/delete",
                         "sync/identity", "themes", "aider/kill", "update/apply", "system/kill"):
            for bad in (self._guard(""), self._guard(self.tmp),
                        {**good, "X-Layaider-Boot": "old"}, {"X-Layaider-Repo": good["X-Layaider-Repo"]},
                        {"X-Layaider-Boot": str(ping["boot"])}):
                self.assertEqual(self._api(endpoint, bad, {"path": str(repo)})[0], 409)
        self.assertEqual(self._api("files/read?path=README.md", self._guard(""))[0], 409)
        self.assertEqual(self._api("files/new", good, {"path": "safe.txt"})[0], 200)
        self.assertEqual(self._api("files/delete", good,
                                   {"path": "safe.txt", "expectedRepo": str(self.tmp)})[0], 409)
        self.assertTrue((repo / "safe.txt").exists())
        self.assertEqual(self._api("git/stage", good, {"file": "safe.txt"})[0], 200)
        self.assertEqual(core.sh(["git", "diff", "--cached", "--name-only"]), "safe.txt")

    @unittest.skipUnless(HAVE_GIT, "git not available")
    def test_client_copy_does_not_replace_the_active_repository(self):
        a, b, other = [self.tmp / name for name in ("a","mobile + β","outside")]
        for path in (a, b, other):
            _init_repo(path)
        config.set_active(str(b))
        config.set_active(str(a))
        self.assertEqual(self._api("ping", {})[1]["copyVersion"], 1)
        scope = self._guard(b, **{"X-Layaider-Copy":"1"})
        self.assertEqual(self._api("status",scope)[1]["activeRepo"],str(b))
        self.assertEqual(self._api("files/new",scope,{"path":"here.txt"})[0],200)
        self.assertTrue((b / "here.txt").exists())
        self.assertFalse((a / "here.txt").exists())
        self.assertEqual(self._api("files/new",scope,{"expectedRepo":str(a),"path":"there.txt"})[0],409)
        self.assertEqual(self._api("repo",scope,{"path":str(b)})[0],409)
        self.assertEqual(self._api("status",{**scope,"X-Layaider-Boot":"0"})[0],409)
        with mock.patch.object(config,"discover_repos",return_value=[{"path":str(a)}]):
            self.assertEqual(self._api("status",scope)[0],409)
        self.assertEqual(self._api("ping",{})[1]["activeRepo"],str(a))
        self.assertEqual(config.active_repo(),str(a))

    @unittest.skipUnless(HAVE_GIT, "git not available")
    def test_unified_guard_serializes_concurrent_browser_selection(self):
        a, b = self.tmp / "a", self.tmp / "b"
        for path in (a, b):
            _init_repo(path)
        config.set_active(str(a))
        entered, release, switch_started = threading.Event(), threading.Event(), threading.Event()
        replies = {}
        def slow_mutation(action, body):
            entered.set()
            release.wait(3)
            return 200, {"ok": True, "repo": config.active_repo()}
        def write():
            replies["first"] = self._api("system/probe", self._guard(a), {})[1]
        def switch():
            switch_started.set()
            replies["second"] = self._post("repo", path=str(b))[1]
        with mock.patch.object(api, "do_system", slow_mutation):
            one = threading.Thread(target=write)
            two = threading.Thread(target=switch)
            one.start()
            self.assertTrue(entered.wait(2))
            two.start()
            try:
                self.assertTrue(switch_started.wait(2))
                two.join(0.15)
                self.assertTrue(two.is_alive())
            finally:
                release.set()
                one.join(3)
                two.join(3)
        self.assertEqual(replies["first"]["repo"], str(a))
        self.assertEqual(replies["second"]["active"], str(b))

    @unittest.skipUnless(HAVE_GIT, "git not available")
    def test_unified_snapshot_and_overlay(self):
        repo = self.tmp / "repo"
        _init_repo(repo)
        config.set_active(str(repo))
        (repo / ".gitignore").write_text("private/\n")
        (repo / "ignored.env").write_text("omit")
        (repo / ".env.local").write_text("omit")
        (repo / "config.json").write_text("omit")
        (repo / "release.jks").write_text("omit")
        (repo / "private").mkdir()
        (repo / "private" / "other").write_text("omit")
        (repo / "README.md").chmod(0o755)
        (repo / "picture").write_bytes(b"\0\xff")
        (repo / "folder").mkdir()
        (repo / "folder" / "unchanged").write_bytes(b"")
        if os.name != "nt":
            (repo / "link").symlink_to(repo / "picture")
            (repo / "outside").symlink_to(self.tmp, target_is_directory=True)
        headers = self._guard(repo)
        path = "workcopy?" + urllib.parse.urlencode({"repo": repo})
        code, snapshot = self._api(path, headers)
        self.assertEqual(code, 200)
        self.assertEqual(set(snapshot["files"]), {"README.md", "picture", ".gitignore", "folder/unchanged"})
        self.assertEqual(snapshot["files"]["picture"], "AP8=")
        self.assertEqual(self._api("workcopy", headers)[0], 409)
        self.assertEqual(self._api(path, self._guard(self.tmp))[0], 409)
        self.assertEqual(self._api(path, {})[1], snapshot)
        body = {"repo": str(repo), "revision": snapshot["revision"],
                "files": {"README.md": "YQ==", "nested/a/b": "AAE=", "empty": ""}}
        self.assertEqual(self._api("workcopy", {}, body)[0], 409)
        self.assertEqual(self._api("workcopy", headers, {**body, "repo": ""})[0], 409)
        with mock.patch.object(session, "aider_status", return_value={"active": True}):
            self.assertEqual(self._api("workcopy", headers, body)[0], 423)
        with mock.patch.object(session, "aider_status", return_value={"active": False}):
            code, saved = self._api("workcopy", headers, body)
            self.assertEqual(code, 200, saved)
            self.assertEqual(saved["written"], 3)
            self.assertEqual((repo / "README.md").read_bytes(), b"a")
            if os.name != "nt":
                self.assertTrue(os.access(repo / "README.md", os.X_OK))
            self.assertEqual((repo / "nested/a/b").read_bytes(), b"\0\1")
            self.assertEqual((repo / "folder/unchanged").read_bytes(), b"")
            self.assertEqual((repo / "empty").read_bytes(), b"")
            self.assertEqual((repo / "private/other").read_text(), "omit")
            self.assertEqual(saved["revision"], self._api(path, headers)[1]["revision"])
            self.assertEqual(self._api("workcopy", headers, body)[0], 409)
            _git(["checkout", "-qb", "other-branch"], repo)
            body["revision"] = saved["revision"]
            self.assertEqual(self._api("workcopy", headers, body)[0], 409)
        self.assertEqual(core.sh(["git", "diff", "--cached", "--name-only"]), "")

    @unittest.skipUnless(HAVE_GIT, "git not available")
    def test_unified_reject_unsafe_partial_and_excess_transfers(self):
        repo = self.tmp / "repo"
        _init_repo(repo)
        config.set_active(str(repo))
        (repo / ".gitignore").write_text("private/\n")
        if os.name != "nt":
            (repo / "via").symlink_to(self.tmp, target_is_directory=True)
            (repo / "filelink").symlink_to(repo / "README.md")
        headers = self._guard(repo)
        path = "workcopy?" + urllib.parse.urlencode({"repo": repo})
        body = {"repo": str(repo), "revision": self._api(path, headers)[1]["revision"]}
        bad = ["../escape", "a/../escape", "/escape", "a\\b", ".git/config", "x/.GiT/config",
               "config.json", "credentials", ".env", "id_ed25519", "private/omit", "node_modules/x",
               "a//b", "folder/a\0", "README.md/nested", "readme.MD"]
        if os.name != "nt":
            bad.extend(["filelink", "via/escape"])
        with mock.patch.object(session, "aider_status", return_value={"active": False}):
            for filename in bad:
                with self.subTest(filename=filename):
                    data = {**body, "files": {"A-first": "eg==", filename: "YQ=="}}
                    self.assertIn(self._api("workcopy", headers, data)[0], (400, 409))
                    self.assertFalse((repo / "A-first").exists())
                    self.assertEqual((repo / "README.md").read_text(), "hello\n")
            self.assertFalse((self.tmp / "escape").exists())
            for files in ([], {}, {"x": 1}, {"x": "!"}, {"a": "YQ==", "A": "YQ=="}):
                self.assertEqual(self._api("workcopy", headers, {**body, "files": files})[0], 400)
            with mock.patch.object(core.workcopy, "MAX_BODY", 8):
                self.assertEqual(self._api("workcopy", headers, body)[0], 413)
            with mock.patch.object(core.workcopy, "MAX_FILE", 5):
                self.assertEqual(self._api(path, headers)[0], 400)
            with mock.patch.object(core.workcopy, "MAX_COUNT", 1):
                self.assertEqual(self._api(path, headers)[0], 400)
            with mock.patch.object(core.workcopy, "MAX_BYTES", 2):
                self.assertEqual(self._api(path, headers)[0], 400)

    @unittest.skipUnless(HAVE_GIT, "git not available")
    def test_unified_server_text_edit(self):
        repo = self.tmp / "repo"
        _init_repo(repo)
        config.set_active(str(repo))
        headers = self._guard(repo)
        initial = self._api("files/read?path=README.md", headers)[1]
        self.assertTrue(initial["revision"])
        body = {"path": "README.md", "revision": initial["revision"], "content": "café 🎉"}
        with mock.patch.object(session, "aider_status", return_value={"active": False}):
            code, result = self._api("files/save", headers, body)
            self.assertEqual(code, 200)
            self.assertEqual((repo / "README.md").read_text(), body["content"])
            self.assertEqual(self._api("files/save", headers, body)[0], 409)
            self.assertEqual(self._api("files/save", headers, {**body, "revision": ""})[0], 409)
            self.assertEqual(self._api("files/save", headers, {**body, "revision": "", "path": "src/note"})[0], 200)
            self.assertEqual(self._api("files/save", headers, {**body, "revision": "", "path": ".env"})[0], 400)
            self.assertEqual(self._api("files/save", headers, {**body, "content": "x" * 262145})[0], 400)
            self.assertNotEqual(result["revision"], initial["revision"])
        with mock.patch.object(session, "aider_status", return_value={"active": True}):
            self.assertEqual(self._api("files/save", headers, body)[0], 423)

    @unittest.skipUnless(HAVE_GIT, "git not available")
    def test_termux_repository_names_resolve_in_workspace(self):
        base = self.tmp / "workspace"
        with mock.patch.object(config, "native_termux", return_value=True), \
                mock.patch.object(config, "_DEVICE_DIR_OVERRIDE", self.tmp / "state"), \
                mock.patch.object(config, "_APP_ROOT", self.tmp / "install"):
            self.assertEqual(self._post("repo", path="Project")[1]["path"], str(base.resolve() / "Project"))
            code, reply = self._post("repo/init", path="Project")
            self.assertEqual(code, 200)
            self.assertEqual(reply["active"], str((base / "Project").resolve()))
            self.assertTrue((base / "Project" / ".git").is_dir())
            self.assertEqual(self._post("repo", path="Project")[0], 200)
            for bad in (".", "..", "../escape", "folder/../escape", "Project/.git/objects", "bad\nline"):
                self.assertEqual(self._post("repo/init", path=bad)[0], 400)
            self.assertFalse((self.tmp / "escape").exists())
            if os.name != "nt":
                (base / "outside").symlink_to(self.tmp, target_is_directory=True)
                self.assertEqual(self._post("repo/init", path="outside/escape")[0], 400)
                self.assertFalse((self.tmp / "escape").exists())
            self.assertEqual(config.repository_path(str(self.tmp)), str(self.tmp))

    @unittest.skipUnless(HAVE_GIT, "git not available")
    def test_new_repo_branch(self):
        settings = self.tmp / "gitconfig"
        with mock.patch.dict(os.environ, {"GIT_CONFIG_GLOBAL": str(settings),
                                          "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_COUNT": "0"}):
            for branch in ("main", "master", "trunk"):
                if branch != "main":
                    settings.write_text("[init]\n    defaultBranch = " + branch + "\n")
                folder = self.tmp / "workspace" / branch
                status, reply = self._post("repo/init", path=str(folder))
                self.assertEqual(status, 200)
                self.assertEqual(reply["active"], str(folder))
                self.assertEqual(core.sh(["git", "symbolic-ref", "--short", "HEAD"], cwd=folder), branch)
            self.assertEqual(settings.read_text(), "[init]\n    defaultBranch = trunk\n")

    @unittest.skipUnless(HAVE_GIT, "git not available")
    def test_repository_bound_requests(self):
        first, second = self.tmp / "first", self.tmp / "second"
        for repo in (first, second):
            _init_repo(repo)
            (repo / "same.txt").write_text(repo.name)
        config.set_active(str(second))

        self.assertEqual(json.loads(self._get("/api/status")[1])["activeRepo"], str(second))
        self.assertEqual(self._get("/api/sync/status?expectedRepo=")[0], 409)
        stale = {"expectedRepo": str(first)}
        for endpoint, body in (("files/delete", {"path": "same.txt"}),
                               ("files/rename", {"path": "same.txt", "to": "changed.txt"}),
                               ("files/ignore-add", {"path": "same.txt"}),
                               ("sync/identity", {"name": "other", "email": "other@example.com", "scope": "repo"}),
                               ("sync/target-delete", {"id": 1, "removeRemote": True}),
                               ("sync/target-save", {"owner": "owner", "repo": "repo"}),
                               ("git/stage", {"file": "same.txt"})):
            for context in ({}, stale):
                code, result = self._post(endpoint, **body, **context)
                self.assertEqual(code, 409)
                self.assertFalse(result["ok"])
        for repo in (first, second):
            self.assertEqual((repo / "same.txt").read_text(), repo.name)
            self.assertEqual(core.sh(["git", "config", "user.name"], cwd=repo), "t")
            self.assertFalse((repo / ".gitignore").exists())
            self.assertEqual(subprocess.check_output(["git", "diff", "--cached"], cwd=repo), b"")
        for endpoint in ("files/list", "files/raw", "files/meta", "files/read", "git/changes"):
            query = urllib.parse.urlencode(dict(stale, path="same.txt"))
            self.assertEqual(self._get("/api/" + endpoint + "?" + query)[0], 409)
        self.assertTrue(self._post("git/stage", file="same.txt", expectedRepo=str(second))[1]["ok"])
        self.assertTrue(self._post("files/new", path="fresh.txt", expectedRepo=str(second))[1]["ok"])
        self.assertTrue((second / "fresh.txt").exists())
        self.assertFalse((first / "fresh.txt").exists())

    @unittest.skipUnless(HAVE_GIT, "git not available")
    def test_switch_during_request_keeps_original_target(self):
        first, second = self.tmp / "first", self.tmp / "second"
        for repo in (first, second):
            _init_repo(repo)
        config.set_active(str(first))

        # Simulate the other tab switching just after validation and before
        # either the path resolution or the Git subprocess has started.
        def switch_tabs():
            config.set_active(str(second))
            return {"active": False}

        with mock.patch.object(session, "aider_status", switch_tabs):
            code, result = gitmod.do_files("rename", {"path": "README.md", "to": "moved.md",
                                                      "expectedRepo": str(first)})
        self.assertEqual(code, 200)
        self.assertTrue(result["ok"])
        self.assertEqual(config.active_repo(), str(second))
        self.assertTrue((second / "README.md").is_file())
        self.assertTrue((first / "moved.md").is_file())
        self.assertFalse((second / "moved.md").exists())

    def test_install_tree_unreachable(self):
        for p in ["/secret.txt", "/../secret.txt", "/../config.json"]:
            code, _ = self._get(p)
            self.assertEqual(code, 404)


@unittest.skipUnless(HAVE_TMUX, "tmux not available")
class SessionTmuxLifecycleTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        cfg = _base_config(self.tmp)
        cfg["session"]["name"] = "layaider_test_%d" % os.getpid()
        config.set_config(cfg)
        self.sess = cfg["session"]["name"]

    def tearDown(self):
        subprocess.run(["tmux", "kill-session", "-t", self.sess],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        _reset_config()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_real_session_detect_and_kill(self):
        # Uses a dummy `sleep` session: exercises the tmux primitives, status,
        # and the kill control surface without needing db or aider.
        self.assertFalse(session._tmux_has_session(self.sess))
        subprocess.run(["tmux", "new-session", "-d", "-s", self.sess, "sleep 30"],
                       check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        self.assertTrue(session._tmux_has_session(self.sess))
        self.assertTrue(session.aider_status()["active"])
        code, _ = session.do_aider_kill({})
        self.assertEqual(code, 200)
        self.assertFalse(session._tmux_has_session(self.sess))


class BashrcManagerTests(unittest.TestCase):
    """Native bashrc manager — rcman-compatible backup structure, syntax-gated
    writes, and path confinement. Isolated via a temp HOME."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="layaider_rc_"))
        self._old_home = os.environ.get("HOME")
        os.environ["HOME"] = str(self.tmp)
        (self.tmp / ".bashrc").write_text("export A=1\n", encoding="utf-8")

    def tearDown(self):
        if self._old_home is None:
            os.environ.pop("HOME", None)
        else:
            os.environ["HOME"] = self._old_home
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_snapshot_paths_under_home(self):
        snap = bashrc.snapshot()
        self.assertTrue(snap["liveExists"])
        self.assertEqual(snap["liveLines"], 1)
        self.assertTrue(snap["backupDir"].startswith(str(self.tmp)))
        self.assertEqual(snap["backups"], [])

    def test_save_rotates_auto_queue(self):
        code, p = bashrc.do_bashrc("save", {"text": "export A=2\n"})
        self.assertEqual(code, 200)
        self.assertTrue(p["ok"])
        # Live updated; the previous live snapshotted to auto1.
        self.assertEqual(bashrc.live_rc().read_text(), "export A=2\n")
        self.assertEqual(bashrc._auto_path(1).read_text(), "export A=1\n")
        bashrc.do_bashrc("save", {"text": "export A=3\n"})
        # auto1 = the A=2 we just replaced; auto2 = the original A=1.
        self.assertEqual(bashrc._auto_path(1).read_text(), "export A=2\n")
        self.assertEqual(bashrc._auto_path(2).read_text(), "export A=1\n")

    @unittest.skipUnless(bashrc.have_bash(), "bash not available")
    def test_save_rejects_bad_syntax(self):
        code, p = bashrc.do_bashrc("save", {"text": "if [ ; then\n"})
        self.assertEqual(code, 200)
        self.assertFalse(p["ok"])
        self.assertEqual(p["error"], "syntax")
        # Live must be untouched when a write is rejected.
        self.assertEqual(bashrc.live_rc().read_text(), "export A=1\n")

    def test_manual_backup_and_restore(self):
        code, p = bashrc.do_bashrc("backup", {"stamp": "2026-01-01_000000"})
        self.assertTrue(p["ok"])
        name = p["saved"]
        bashrc.do_bashrc("save", {"text": "export A=changed\n"})
        code, p = bashrc.do_bashrc("restore", {"which": name})
        self.assertTrue(p["ok"])
        self.assertEqual(bashrc.live_rc().read_text(), "export A=1\n")

    def test_path_confinement_and_delete_rules(self):
        # Unknown / traversal ids never resolve.
        code, _ = bashrc.do_bashrc("read", {"which": "../../etc/passwd"})
        self.assertEqual(code, 404)
        code, _ = bashrc.do_bashrc("read", {"which": "nope"})
        self.assertEqual(code, 404)
        # Auto-queue entries cannot be deleted; only manual snapshots.
        bashrc.do_bashrc("save", {"text": "export A=2\n"})  # creates auto1
        code, p = bashrc.do_bashrc("delete", {"which": ".bashrc.auto1"})
        self.assertEqual(code, 400)


class DevInfoTests(unittest.TestCase):
    """Dev inspectors must be withheld in user mode (no DEV sentinel in tests)."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        config.set_config(_base_config(self.tmp))

    def tearDown(self):
        _reset_config()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_dev_info_withheld_when_not_dev(self):
        # Suppression forces user mode whether or not a DEV sentinel exists, so the
        # endpoint must refuse. (dev_available can be true via the real repo's DEV.)
        config.set_dev_suppressed(True)
        code, r = api.do_system("dev-info", {})
        self.assertEqual(code, 403)
        self.assertFalse(r["ok"])

    def test_dev_info_payload_shape(self):
        # The builder itself (called only when mode is dev) returns curated,
        # non-secret fields. Exercised directly so it's environment-independent.
        info = api.dev_info("x.txt")
        for k in ("python", "platform", "tools", "paths", "config", "probe"):
            self.assertIn(k, info)

    @unittest.skipUnless(HAVE_GIT, "git not available")
    def test_safe_path_probe_reports_without_granting(self):
        # The probe only *reports* a verdict; traversal is denied, plain names allow.
        # A repo must be actively selected (there is no launch-time default now), so
        # set it via set_active rather than the dead repos.active field.
        repo = self.tmp / "repo"
        _init_repo(repo)
        config.set_active(str(repo))
        self.assertTrue(api._safe_path_probe("notes.txt")["allowed"])
        self.assertFalse(api._safe_path_probe("../../etc/passwd")["allowed"])

    def test_safe_path_probe_reports_no_active_repo(self):
        # With nothing selected the probe reports (not grants) that there is no repo
        # to resolve against — it never falls back to the server cwd or workspace.
        config.set_config(_base_config(self.tmp))
        r = api._safe_path_probe("notes.txt")
        self.assertFalse(r["allowed"])
        self.assertEqual(r["root"], "")


class ServerStatusTests(unittest.TestCase):
    """Live status: bind-address classification + owner-PID resolution."""

    def test_is_local_bind(self):
        for a in ("0.0.0.0", "127.0.0.1", "::", "::1", "*", "", "127.0.1.1",
                  "[::1]", "::ffff:127.0.0.1"):
            self.assertTrue(servers._is_local_bind(a), a)
        # Build dummy addresses for the parser without adding address
        # literals to the public release scan.
        for octets in ((192, 168, 1, 5), (10, 0, 0, 1), (8, 8, 8, 8)):
            a = ".".join(map(str, octets))
            self.assertFalse(servers._is_local_bind(a), a)

    def test_hexaddr_is_local(self):
        self.assertTrue(servers._hexaddr_is_local("00000000", False))         # 0.0.0.0
        self.assertTrue(servers._hexaddr_is_local("0100007F", False))         # 127.0.0.1
        self.assertFalse(servers._hexaddr_is_local("0101A8C0", False))        # private LAN address
        self.assertTrue(servers._hexaddr_is_local("0" * 32, True))            # ::
        self.assertTrue(servers._hexaddr_is_local("0" * 24 + "01000000", True))  # ::1

    def test_compute_status_resolves_owner_pid(self):
        # A watch server (no pidfile, by=port) gets up + the owner pid from the map.
        rec = servers._norm({"id": "x", "port": 7777, "state": "watch",
                             "match": {"by": "port"}})
        st = servers.compute_status(rec, {7777: {"pid": os.getpid(), "local": True, "proc": "py"}})
        self.assertTrue(st["up"])
        self.assertEqual(st["pid"], os.getpid())
        # A LAN-only bind (local=False) is NOT counted as locally up.
        st2 = servers.compute_status(rec, {7777: {"pid": 4242, "local": False, "proc": ""}})
        self.assertFalse(st2["up"])

    def test_compute_status_probe_fallback_when_table_unreadable(self):
        # Android/proot: no ss, /proc/net/tcp denied -> _TABLE_READABLE False. A
        # watch server on a loopback port must still read as up via a connect-probe,
        # with pid unknown; and read down once the port closes.
        import socket as _sock
        s = _sock.socket(_sock.AF_INET, _sock.SOCK_STREAM)
        s.setsockopt(_sock.SOL_SOCKET, _sock.SO_REUSEADDR, 1)
        s.bind(("127.0.0.1", 0))
        s.listen(1)
        port = s.getsockname()[1]
        rec = servers._norm({"id": "p", "port": port, "host": "127.0.0.1",
                             "state": "watch", "match": {"by": "port"}})
        saved = servers._TABLE_READABLE
        try:
            servers._TABLE_READABLE = False
            st = servers.compute_status(rec, {})            # no readable table
            self.assertTrue(st["up"])
            self.assertIsNone(st["pid"])                    # up-without-pid
            # When the table IS readable, an empty table is authoritative: no probe,
            # so the same live port reads as down (unchanged on normal Linux).
            servers._TABLE_READABLE = True
            self.assertFalse(servers.compute_status(rec, {})["up"])
            # Closed port + unreadable table -> down.
            s.close()
            servers._TABLE_READABLE = False
            self.assertFalse(servers.compute_status(rec, {})["up"])
        finally:
            servers._TABLE_READABLE = saved
            try:
                s.close()
            except OSError:
                pass

    @unittest.skipUnless(shutil.which("ss") or os.path.exists("/proc/net/tcp"),
                         "needs ss or /proc/net/tcp")
    def test_listening_detail_real_listener(self):
        import socket as _sock
        s = _sock.socket(_sock.AF_INET, _sock.SOCK_STREAM)
        s.setsockopt(_sock.SOL_SOCKET, _sock.SO_REUSEADDR, 1)
        s.bind(("127.0.0.1", 0))
        s.listen(1)
        port = s.getsockname()[1]
        try:
            servers._DETAIL_CACHE["data"] = None          # bust the TTL cache
            d = servers._listening_detail(ttl=0)
            self.assertIn(port, d, "real loopback listener not detected")
            self.assertTrue(d[port]["local"])
            # owner pid resolves to us via ss -p or the /proc fallback (None tolerated
            # only where neither is permitted).
            self.assertIn(d[port]["pid"], (os.getpid(), None))
        finally:
            s.close()
            servers._DETAIL_CACHE["data"] = None


class CommitDenylistTests(unittest.TestCase):
    """Never-commit credential guard (git._commit_block_reason)."""

    def test_blocks_credential_files_in_any_repo(self):
        for f in ("id_rsa", "id_ed25519", ".netrc", "_netrc", ".npmrc",
                  "sub/dir/credentials", "deploy.pem", "tls.key", "cert.pfx",
                  "prod.env", "staging.env", ".env", "keys.list"):
            self.assertIsNotNone(gitmod._commit_block_reason(f), f)

    def test_allows_safe_files(self):
        for f in ("README.md", ".env.example", ".env.sample", "src/app.py",
                  "notes.txt", "key_helper.py"):
            self.assertIsNone(gitmod._commit_block_reason(f), f)


class OriginGuardTests(unittest.TestCase):
    """DNS-rebinding + cross-site request guard (core.request_origin_ok)."""

    ALLOW = {"127.0.0.1", "localhost", "::1"}

    def ok(self, host, origin=None, referer=None, allow=None):
        return core.request_origin_ok(host, origin, referer, allow or self.ALLOW)

    def test_same_origin_loopback_allowed(self):
        self.assertTrue(self.ok("127.0.0.1:7070", "http://127.0.0.1:7070"))
        self.assertTrue(self.ok("localhost:7070", "http://localhost:7070"))
        self.assertTrue(self.ok("[::1]:7070"))

    def test_no_host_no_origin_allowed(self):
        # A local client (curl) with no Host/Origin is not a browser CSRF vector.
        self.assertTrue(self.ok(None, None, None))

    def test_dns_rebinding_host_rejected(self):
        self.assertFalse(self.ok("evil.example:7070"))
        self.assertFalse(self.ok("attacker.com"))

    def test_cross_origin_rejected(self):
        self.assertFalse(self.ok("127.0.0.1:7070", "http://evil.example"))
        # Referer is checked when Origin is absent.
        self.assertFalse(self.ok("127.0.0.1:7070", None, "http://evil.example/x"))

    def test_configured_allowed_host(self):
        allow = self.ALLOW | {"lay.example"}
        self.assertTrue(self.ok("lay.example", "https://lay.example", allow=allow))
        self.assertFalse(self.ok("lay.example", "https://other.example", allow=allow))


class RemoteUrlValidationTests(unittest.TestCase):
    """git remote URL scheme guard against ext:: transport RCE."""

    def test_accepts_real_transports(self):
        for u in ("https://github.com/o/r.git", "git@github.com:o/r.git",
                  "ssh://git@host:22/o/r.git", "file:///root/work/remote.git",
                  "git://host/o/r.git"):
            self.assertTrue(gitmod._valid_remote_url(u), u)

    def test_rejects_transport_helpers_and_injection(self):
        for u in ("ext::sh -c 'id'", "fd::7", "ext::git-upload-pack",
                  "-oProxyCommand=evil", "", "   ", "https://x/a::b"):
            self.assertFalse(gitmod._valid_remote_url(u), u)


class RemoteUrlBuildParseTests(unittest.TestCase):
    """T2: _build_url / _parse_remote_url — pure URL construction + parsing."""

    def test_build_https_excludes_userinfo(self):
        conn = {"host": "github.com", "username": "me", "token": "t@k/en"}
        self.assertEqual(gitmod._build_url(conn, "own", "repo"),
                         "https://github.com/own/repo.git")

    def test_build_ssh_method(self):
        conn = {"host": "github.com", "method": "ssh"}
        self.assertEqual(gitmod._build_url(conn, "own", "repo"),
                         "git@github.com:own/repo.git")

    def test_build_strips_trailing_dot_git(self):
        conn = {"host": "github.com", "username": "me", "token": "t"}
        url = gitmod._build_url(conn, "own", "repo.git")
        self.assertEqual(url, "https://github.com/own/repo.git")

    def test_build_username_without_token(self):
        conn = {"host": "host", "username": "me"}
        self.assertEqual(gitmod._build_url(conn, "own", "repo"),
                         "https://host/own/repo.git")

    def test_parse_https_roundtrips(self):
        p = gitmod._parse_remote_url("https://github.com/own/repo.git")
        self.assertEqual((p["method"], p["host"], p["owner"], p["repo"]),
                         ("https", "github.com", "own", "repo"))
        p2 = gitmod._parse_remote_url("https://me:tok@github.com/own/repo.git")
        self.assertEqual((p2["host"], p2["owner"], p2["repo"], p2["user"]),
                         ("github.com", "own", "repo", "me"))

    def test_parse_ssh_roundtrips(self):
        p = gitmod._parse_remote_url("git@github.com:own/repo.git")
        self.assertEqual((p["method"], p["host"], p["owner"], p["repo"]),
                         ("ssh", "github.com", "own", "repo"))

    def test_parse_junk_is_none(self):
        for bad in ("", "not a url", "ftp:::///", None):
            self.assertIsNone(gitmod._parse_remote_url(bad), bad)


@unittest.skipUnless(HAVE_GIT, "git not available")
class LayaiderUpdateTests(unittest.TestCase):
    ANDROID_FILES = (
        ".github/workflows/mobile.yml", "android/AndroidManifest.xml", "android/README.md",
        "android/res/values/strings.xml", "android/src/dev/layaider/MainActivity.java",
        "android/tests/UpdatePolicyTest.java", "android/tools/build.sh", "android/tools/check.py",
    )
    EXCLUDED = (
        ".github/workflows/unrelated.yml", ".github/workflows/sub/mobile.yml",
        "android/.gradle/Test.java", "android/src/.private/Test.java",
        "android/src/../Test.java", "android/src/./Test.java", "android/tools/nested/build.sh",
        "android/tools/.hidden.py", "android/src/generated/Test.java", "android/res/build/temp.xml",
        "android/src/Test.class", "android/build/app.apk", "android/tools/secrets.jks",
        "android/keys/release.p12", "android/tools/release.p12.base64", "android/local.properties",
        "android/tools/keystore.properties", "android/src/Test.py", "config.json",
    )

    def test_git_ignores_android_private_files_and_outputs(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            _git(["init"], root)
            shutil.copyfile(ROOT / ".gitignore", root / ".gitignore")
            sensitive = ("layaider.p12", "backup/LAYAIDER_KEYSTORE_PASSWORD.txt",
                         "backup/LAYAIDER_KEYSTORE_BASE64.txt", "release.jks", "build.apk",
                         "android/build/classes/Test.class", "android/local.properties")
            ignored = subprocess.check_output(["git", "check-ignore", "--", *sensitive, *self.ANDROID_FILES],
                                              cwd=root, text=True)
            self.assertEqual(set(ignored.splitlines()), set(sensitive))

    def test_android_sources_are_optional_and_keep_wrapped_zip_and_folder_in_sync(self):
        with tempfile.TemporaryDirectory() as directory, mock.patch.object(update.shutil, "which", return_value=None):
            path = Path(directory)
            tree = path / "bundle" / "Layaider"
            update.files_in(ROOT, tree)
            for folder in ("android", ".github"):
                if (tree / folder).exists():
                    shutil.rmtree(tree / folder)
            # Existing service-only updates must still work without any Android project.
            prior = update.files_in(tree, path / "service-only")
            for name in self.EXCLUDED:
                self.assertFalse(update.managed(name), name)
            for name in self.ANDROID_FILES + self.EXCLUDED:
                if "." in name.split("/") or ".." in name.split("/"):
                    continue
                dest = tree / name
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_text("# test fixture\n")
            archive = path / "bundle.zip"
            with zipfile.ZipFile(archive, "w") as bundle:
                for file in tree.rglob("*"):
                    if file.is_file():
                        bundle.write(file, file.relative_to(path / "bundle").as_posix())
            staged = update.files_in(path / "bundle", path / "from-folder")
            self.assertEqual(set(staged), set(prior).union(self.ANDROID_FILES))
            self.assertEqual(update.files_in(archive, path / "from-zip"), staged)

    def test_github_service_review_allows_android_sources_but_blocks_signing_files(self):
        with tempfile.TemporaryDirectory() as directory, mock.patch.object(update.shutil, "which", return_value=None):
            path = Path(directory)
            (path / "state").mkdir()
            root = path / "app"
            update.files_in(ROOT, root)
            _init_repo(root)
            (root / "README.md").write_text("Layaider\n")
            _git(["add", "."], root)
            _git(["commit", "-m", "base"], root)
            head = update.git_run(root, "rev-parse", "HEAD")
            for name in self.ANDROID_FILES:
                target = root / name
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text("# test change\n")
            _git(["add", "."], root)
            _git(["commit", "-m", "add release sources"], root)
            tip = update.git_run(root, "rev-parse", "HEAD")
            (root / "android" / "private.p12").write_bytes(b"test fixture")
            _git(["add", "--force", "android/private.p12"], root)
            _git(["commit", "-m", "excluded file"], root)
            excluded = update.git_run(root, "rev-parse", "HEAD")
            _git(["checkout", "--detach", head], root)
            preview = {"url": "local", "branch": "main", "head": head, "tip": tip, "behind": 1, "ahead": 0}
            with mock.patch.object(config, "active_repo", return_value=str(root)), \
                    mock.patch.object(gitmod, "do_sync", return_value=(200, {"ok": True, "preview": preview})):
                plan = update.prepare(path / "state", root, {"source": "github"})
                self.assertEqual(set(plan["files"]), set(self.ANDROID_FILES))
                preview["tip"] = excluded
                with self.assertRaisesRegex(ValueError, "outside the public source set"):
                    update.prepare(path / "state", root, {"source": "github"})
            self.assertEqual(update.git_run(root, "rev-parse", "HEAD"), head)

    def test_wrapped_zip_and_extracted_folder_produce_the_same_source(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory)
            folder = path / "copied"
            folder.mkdir()
            expected = update.files_in(ROOT, folder)
            (folder / "config.json").write_text('{"local": true}')
            (folder / "DEV").touch()
            archive = path / "update.zip"
            with zipfile.ZipFile(archive, "w") as output:
                for file in folder.rglob("*"):
                    if file.is_file():
                        output.write(file, "Layaider/" + file.relative_to(folder).as_posix())
            self.assertEqual(update.files_in(archive, path / "from-zip"), expected)
            self.assertEqual(update.files_in(folder, path / "from-folder"), expected)
            self.assertFalse((path / "from-zip" / "config.json").exists())

    def test_ui_assets_required_by_the_selected_update(self):
        # A valid backend without a script referenced by the home page is incomplete.
        with tempfile.TemporaryDirectory() as directory, mock.patch.object(update.shutil, "which", return_value=None):
            path = Path(directory)
            source = path / "copy"
            update.files_in(ROOT, source)
            (source / "public/palette.js").unlink()
            with self.assertRaisesRegex(ValueError, "public/palette.js"):
                update.files_in(source, path / "incomplete")
            (source / "public/palette.js").touch()
            with self.assertRaisesRegex(ValueError, "public/palette.js"):
                update.files_in(source, path / "empty")

    def test_zip_traversal_and_non_layaider_sources_are_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory)
            archive = path / "invalid.zip"
            with zipfile.ZipFile(archive, "w") as output:
                output.writestr("../main.py", "")
            with self.assertRaisesRegex(ValueError, "unsafe path"):
                update.files_in(archive, path / "stage")
            source = path / "folder"
            source.mkdir()
            (source / "main.py").write_text("print('Unrelated application')")
            with self.assertRaisesRegex(ValueError, "Incomplete Layaider"):
                update.files_in(source, path / "stage")
            self.assertFalse((path / "main.py").exists())

    def test_local_review_refuses_files_modified_after_preview(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory)
            root, job = path / "app", path / "job"
            root.mkdir()
            (job / "source").mkdir(parents=True)
            source = job / "source" / "README.md"
            existing = root / "README.md"
            source.write_text("Updated")
            existing.write_text("Original")
            plan = {"before": {"README.md": update.digest(existing)},
                    "files": {"README.md": update.digest(source)}, "git": None}
            update.check_plan(root, job, plan)
            existing.write_text("New local changes")
            with self.assertRaisesRegex(ValueError, "changed after preview"):
                update.check_plan(root, job, plan)


@unittest.skipUnless(HAVE_GIT, "Git required")
class RepositoryToolsTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        base = Path(temp.name).resolve()
        config.set_config(_base_config(base))
        self.addCleanup(_reset_config)
        self.repo = base / "workspace" / "demo"
        _init_repo(self.repo)
        config.set_active(str(self.repo))
        self.doc = self.repo / "README.md"
        self.head = update.git_run(self.repo, "rev-parse", "HEAD")

    def call(self, task, expected=200, **args):
        code, result = gitmod.do_write("workbench", dict(expectedRepo=str(self.repo), task=task, **args))
        self.assertEqual(code, expected, result)
        return result

    def test_update_rejects_another_branch_at_either_commit(self):
        before = update.checkout_identity(self.repo)
        folder = self.repo.parent / "update"
        folder.mkdir()
        plan = dict(root=str(self.repo),checkout=before,files={},before={},
                    git=dict(head=self.head,tip=self.head),port=7070)
        update.check_plan(self.repo,folder,plan)
        update.save(folder/"journal.json",dict(complete=True))
        _git(["checkout","-b","other"],self.repo)
        with self.assertRaisesRegex(ValueError,"branch changed"):
            update.check_plan(self.repo,folder,plan)
        with self.assertRaisesRegex(ValueError,"branch changed"):
            update.restore(self.repo,folder,plan,manual=True)
        _git(["checkout","--detach",self.head],self.repo)
        plan["checkout"]=update.checkout_identity(self.repo)
        with self.assertRaisesRegex(ValueError,"local branch"):
            update.check_plan(self.repo,folder,plan)

    def test_manual_recovery_preserves_later_settings(self):
        folder=self.repo.parent/"rollback"
        folder.mkdir()
        cfg=self.repo.parent/"device.json"
        previous=folder/"backup-config"/"device"
        previous.parent.mkdir()
        update.save(folder/"config-backup.json",{"device":str(cfg)})
        update.save(folder/"plan.json",dict(root=str(self.repo),files={},before={},port=7070,
                    checkout=update.checkout_identity(self.repo),git=None))
        for scenario in ("created","changed","removed"):
            if scenario!="created":previous.write_text("old")
            update.complete_journal(folder,7070)
            if scenario=="removed":cfg.unlink()
            else:cfg.write_text("latest")
            with mock.patch.object(update,"ping",return_value={}):
                update.recover(folder)
            if scenario=="removed":self.assertFalse(cfg.exists())
            else:self.assertEqual(cfg.read_text(),"latest")

    def test_local_service_source_rejects_pending_work(self):
        state=self.repo.parent/"state"
        state.mkdir()
        self.doc.write_text("uncommitted")
        with self.assertRaisesRegex(ValueError,"local service edits"):
            update.prepare(state,self.repo,{"source":"local","path":str(ROOT)})
        self.assertEqual(self.doc.read_text(),"uncommitted")
        _git(["add","README.md"],self.repo)
        with self.assertRaisesRegex(ValueError,"local service edits"):
            update.require_clean_overlay(self.repo)

    @unittest.skipUnless(os.name=="posix","Executable file modes")
    def test_executable_move_and_restore(self):
        self.doc.chmod(0o755)
        _git(["add","README.md"],self.repo)
        _git(["commit","-m","executable"],self.repo)
        head=update.git_run(self.repo,"rev-parse","HEAD")
        def run(task,**args):
            return self.call(task,revision=self.call("inventory")["revision"],**args)
        run("move",paths=["README.md"],to="script.sh")
        self.assertEqual((self.repo/"script.sh").stat().st_mode & 0o777,0o755)
        run("restore",paths=["README.md"],left=head)
        self.assertTrue(self.doc.stat().st_mode & 0o100)
        self.doc.chmod(0o600)
        row=next(r for r in run("compare",left=head)["rows"] if r["path"]=="README.md")
        self.assertTrue(row["modeChanged"])
        self.assertFalse(row["same"])
        snapshot=next(s for s in self.call("inventory")["sources"] if s[0].startswith("backup/") and
                      "README.md" in __import__("workbench")._read_backup(self.repo,s[0][7:]))
        run("restore",paths=["README.md"],left=snapshot[0])
        self.assertTrue(self.doc.stat().st_mode & 0o100)

    def test_restore_verifies_once_and_matches_saved_identity(self):
        item=dict(label="demo",login="test",githubId="5",token="test-only")
        with mock.patch.object(gitmod,"_github_api",return_value=({"id":5,"login":"test"},"")) as lookup, \
                mock.patch.object(gitmod,"read_auths",return_value=[]), \
                mock.patch.object(gitmod,"write_auths",side_effect=lambda rows:rows) as write:
            self.assertTrue(gitmod.vault_connection(dict(op="restore",item=item))["ok"])
            lookup.assert_called_once_with("/user","test-only")
            self.assertIn("error",gitmod.vault_connection(dict(op="restore",item=dict(item,githubId="4"))))
            self.assertIn("error",gitmod.vault_connection(dict(op="restore",item=dict(item,login="wrong"))))
            self.assertEqual(write.call_count,1)

    def test_late_status_reply_cannot_restore_invalidated_tip(self):
        import attention
        path=str(self.repo)
        with mock.patch.object(attention,"_workers") as pool, mock.patch.object(attention,"_pending",set()), \
                mock.patch.object(attention,"_cache",{}),mock.patch.object(attention,"_tickets",{}), \
                mock.patch.object(attention,"_paths",{}),mock.patch.object(attention.github_ops,"request",return_value={"commit":{"sha":"a"*40},"id":4}):
            def check():
                return attention._remote(path,"origin","main",None,"https://github.com/org/repo.git","refresh",{})
            check()
            probe,*old=pool.submit.call_args.args
            attention.invalidate(path)
            self.assertEqual(check(),"")
            probe(*old)
            self.assertEqual(check(),"")
            self.assertEqual(pool.submit.call_count,2)
            probe(*pool.submit.call_args.args[1:])
            self.assertEqual(check(),"a"*40)

    def test_compare_restore_and_recover_selection(self):
        self.doc.write_text("draft")
        rev = self.call("inventory")["revision"]
        args = dict(revision=rev, left=self.head, right="work")
        self.assertEqual(self.call("detail", file="README.md", **args)["before"], "hello\n")
        self.assertFalse(self.call("compare", **args)["rows"][0]["same"])
        self.call("restore", paths=["README.md"], **args)
        self.assertEqual(self.doc.read_text(), "hello\n")
        self.call("restore", expected=409, paths=["README.md"], **args)
        data = self.call("inventory")
        ref = next(r[0] for r in data["sources"] if r[0].startswith("backup/"))
        self.call("restore", paths=["README.md"], revision=data["revision"], left=ref)
        self.assertEqual(self.doc.read_text(), "draft")
        self.call("forget", left=ref, revision=rev)
        self.call("forget", expected=409, left=ref, revision=rev)

    def test_attention_uses_review_eligibility_and_counts_a_path_once(self):
        import attention
        def count():
            result=attention._inspect((str(self.repo),"demo"),{},"local")
            self.assertEqual(result["changes"],gitmod.git_changes()["reviewCount"])
            self.assertFalse(result["action"])
            return result["changes"]
        (self.repo/".env").write_text("fixture")
        self.assertEqual(count(),0)
        self.doc.write_text("first")
        _git(["add","README.md"],self.repo)
        self.doc.write_text("second")
        self.assertEqual(count(),1)
        (self.repo/".gitignore").write_text("ignored.txt\n")
        (self.repo/"ignored.txt").write_text("ignored")
        self.assertEqual(count(),2)

    def test_local_only_preserves_remote_and_skips_probes(self):
        import attention
        url="https://github.com/example/demo.git"
        _git(["remote","add","origin",url],self.repo)
        self.doc.write_text("pending")
        with self.assertRaises(ValueError):
            attention.set_local(str(self.repo.parent),True)
        attention.set_local(str(self.repo),True)
        with mock.patch.object(attention,"_remote",return_value="") as probe:
            row=next(x for x in attention.overview("refresh")["repos"] if x["path"]==str(self.repo))
            self.assertTrue(row["localOnly"])
            self.assertEqual(row["changes"],1)
            self.assertFalse(row["action"])
            probe.assert_not_called()
            attention.set_local(str(self.repo),False)
            attention.overview("refresh")
            probe.assert_called()
        self.assertEqual(update.git_run(self.repo,"remote","get-url","origin"),url)

    def test_stable_preview_uses_installation_not_active_project(self):
        import offline
        root=self.repo.parent/"service"
        state=self.repo.parent/"state"
        state.mkdir()
        tag="v2099.10.10.1"
        with mock.patch.object(update.shutil,"which",return_value=None):
            update.files_in(ROOT,root)
            source=self.repo.parent/"incoming"
            update.files_in(ROOT,source)
            version=source/"src/update.py"
            version.write_text(version.read_text().replace(update.VERSION,tag[1:]))
            with mock.patch.object(offline,"release",return_value=(source,tag)):
                plan=update.prepare(state,root,{"source":"stable"})
                self.assertIn("src/update.py",plan["files"])
            self.assertEqual(offline.version(root),"v"+update.VERSION)
            self.assertEqual(config.active_repo(),str(self.repo))

    def test_private_files_collisions_ignore_and_nested_move(self):
        (self.repo / ".env").write_text("private")
        (self.repo / ".gitignore").write_text("hidden/\n")
        inventory = self.call("inventory")
        rev = inventory["revision"]
        self.assertNotIn(".env", [x["path"] for x in inventory["files"]])
        self.assertEqual(self.call("search", word="HELLO", revision=rev)["paths"], ["README.md"])
        args = dict(paths=["README.md"],revision=rev)
        for dest in ("README.md", "hidden/test", "../test", ".env"):
            self.call("move", expected=409, to=dest, **args)
        self.call("move", to="dir/file.md", **args)
        self.assertFalse(self.doc.exists())
        self.assertEqual((self.repo / "dir/file.md").read_text(), "hello\n")
        self.call("delete", paths=["dir/file.md"], revision=self.call("inventory")["revision"])
        self.assertFalse((self.repo / "dir/file.md").exists())

    def test_branch_tag_and_rename_never_replace(self):
        rev = self.call("inventory")["revision"]
        for task in ("branch","tag"):
            args = dict(left=self.head, name="new-"+task, revision=rev)
            self.call(task, **args)
            self.call(task, expected=409, **args)
        (self.repo / "untouched").write_text("keep")
        response = gitmod.do_files("rename", {"path":"README.md", "to":"untouched"})
        self.assertFalse(response[1]["ok"])
        self.assertEqual((self.repo / "untouched").read_text(),"keep")
        self.assertTrue(self.doc.is_file())

    def test_index_compares_staged_bytes_and_rejects_changed_index(self):
        self.doc.write_text("staged")
        _git(["add", "README.md"],self.repo)
        self.doc.write_text("working")
        state=self.call("inventory")
        args=dict(revision=state["revision"],left=state["sources"][1][0],file="README.md")
        self.assertEqual(self.call("detail",**args)["before"],"staged")
        _git(["add", "README.md"],self.repo)
        self.call("detail",expected=409,**args)

    def test_reset_keeps_ignored_content(self):
        _git(["rm","README.md"], self.repo)
        (self.repo/".gitignore").write_text("README.md\n")
        _git(["add",".gitignore"],self.repo)
        _git(["commit","-m","Ignore local readme"],self.repo)
        self.doc.write_text("local")
        code,_=gitmod.do_write("reset-hard",{"hash":self.head})
        self.assertEqual(code,409)
        self.assertEqual(self.doc.read_text(),"local")

    def test_failed_safety_stash_blocks_hard_reset(self):
        self.doc.write_text("local")
        original = gitmod.sh
        def fail(args, *a, **kw):
            return None if args[:3] == ["git","stash","push"] else original(args,*a,**kw)
        with mock.patch.object(gitmod, "sh", side_effect=fail):
            code, result = gitmod.do_write("reset-hard", {"hash":self.head})
        self.assertEqual(code,409,result)
        self.assertIn("stash",result["error"])
        self.assertEqual(self.doc.read_text(),"local")

    @unittest.skipIf(os.name == "nt", "Termux and Debian only")
    def test_offline_rejects_wrong_port_and_restores_after_failed_boot(self):
        import offline
        import socket
        with socket.socket() as sock:
            sock.bind(("127.0.0.1",0))
            port = sock.getsockname()[1]
        root = self.repo.parent / "install"
        job = self.repo.parent / "job"
        with mock.patch.object(update.shutil, "which", return_value=None):
            update.files_in(ROOT,root)
            update.save(root/"config.json",{"server":{"port":port}})
            with self.assertRaisesRegex(ValueError, "Port differs"):
                offline.verify_install(root, 7070 if port!=7070 else 7071)
            (root/"README.md").write_text("previous")
            plan = offline.prepare(root,job,port,ROOT)
        with mock.patch.object(update, "boot", side_effect=[False,True]), mock.patch.object(Path,"home",return_value=self.repo.parent):
            with self.assertRaisesRegex(ValueError,"startup"):
                offline.apply(root,job,plan)
        self.assertEqual((root/"README.md").read_text(),"previous")
        self.assertFalse((job/"journal.json").exists())




class GithubSetupTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        config.set_config(_base_config(self.tmp))

    def tearDown(self):
        _reset_config()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_github_creation_requires_a_review_and_the_right_token_account(self):
        _, saved = gitmod.do_sync("connection-save", {
            "label": "Work", "username": "work-user", "token": "synthetic-credential"})
        body = {"connectionId": saved["id"], "owner": "work-org", "repo": "example"}

        def github(path, token, payload=None):
            self.assertEqual(token, "synthetic-credential")
            if path == "/user":
                return {"login": "work-user"}, ""
            self.assertEqual(path, "/orgs/work-org/repos")
            self.assertEqual(payload, {"name": "example", "private": True, "auto_init": False})
            return {"full_name": "work-org/example"}, ""

        with mock.patch.object(gitmod, "_github_api", side_effect=github) as api_call:
            _, plan = gitmod.do_sync("github-create", body)
            self.assertTrue(plan["ok"])
            self.assertEqual(api_call.call_count, 1)
            _, changed = gitmod.do_sync("github-create", {**body, "private": False,
                                                        "confirmation": plan["confirmation"]})
            self.assertFalse(changed["ok"])
            self.assertEqual(api_call.call_count, 2)
            _, created = gitmod.do_sync("github-create", {**body, "confirmation": plan["confirmation"]})
            self.assertEqual(created["repository"], "work-org/example")
            self.assertEqual(api_call.call_count, 4)
        with mock.patch.object(gitmod, "_github_api", return_value=({"login": "personal-user"}, "")) as api_call:
            _, rejected = gitmod.do_sync("github-create", {**body, "confirmation": plan["confirmation"]})
            self.assertFalse(rejected["ok"])
            self.assertIn("personal-user", rejected["output"])
            self.assertEqual(api_call.call_count, 1)

    @unittest.skipUnless(HAVE_GIT, "git not available")
    def test_choose_before_first_commit_and_validate_empty_target(self):
        repo = self.tmp / "work"
        _git(["init", "--initial-branch=main", str(repo)], self.tmp)
        config.set_active(str(repo))
        _, saved = gitmod.do_sync("connection-save", {
            "label": "Team", "username": "tester", "token": "synthetic-credential"})
        cid = saved["id"]
        request = dict(expectedRepo=str(repo), previous=None, connectionId=cid)
        with mock.patch.object(gitmod, "_connection", side_effect=AssertionError("No unlock needed")):
            self.assertEqual(gitmod.do_sync("prefer-connection", request)[0], 200)
        state = gitmod.git_sync_status()
        self.assertEqual(state["preferredLabel"], "Team")
        self.assertIsNone(state["connectionId"])
        self.assertFalse(state["hasCommits"] or state["remote"] or state["connected"])
        self.assertNotIn("synthetic-credential", json.dumps(gitmod.read_targets_all()))
        self.assertEqual(gitmod.do_sync("prefer-connection", request)[0], 409)
        with mock.patch.object(gitmod, "_github_api", return_value=({"login": "tester"}, "")), \
                mock.patch.object(gitmod, "_remote_heads", return_value=("", {}, "")):
            _, result = gitmod.do_sync("github-setup", dict(request, url="https://github.com/team/repo"))
        self.assertTrue(result["ok"], result)
        state = gitmod.git_sync_status()
        self.assertEqual(state["connectionId"], cid)
        self.assertIsNone(state["preferredId"])
        self.assertEqual(state["targetBranch"], "main")
        self.assertEqual(gitmod.do_sync("prefer-connection", request)[0], 409)

    @unittest.skipUnless(HAVE_GIT, "git not available")
    def test_assign_connection_for_managed_copy_and_reject_stale_review(self):
        a, b = [self.tmp / name for name in ("desktop","phone")]
        for path in (a,b):
            _init_repo(path)
        config.set_active(str(a))
        _, saved = gitmod.do_sync("connection-save",{"label":"Account"})
        c = gitmod._profile(saved["id"])
        data = dict(connectionId=c["id"],revision=c["revision"],expectedRepo=str(b),previous=None)
        with config.repository_snapshot(str(b)):
            self.assertEqual(gitmod.do_sync("assign-profile",dict(data,revision="wrong"))[0],409)
            self.assertEqual(gitmod.do_sync("assign-profile",data)[0],200)
            self.assertEqual(gitmod.do_sync("assign-profile",data)[0],409)
            self.assertEqual(gitmod.git_sync_status()["preferredId"],c["id"])
            remote = "https://github.com/example/project.git"
            _git(["remote","add","origin",remote],b)
            spec = dict(owner="example",repo="project",host="github.com",method="https",remoteName="origin",branch="main",connectionId=None)
            gitmod._save_target(spec,{},str(b))
            request = {**spec, **data}
            with mock.patch.object(gitmod,"_remote_heads",return_value=("main",{},None)):
                self.assertEqual(gitmod.do_sync("assign-profile",dict(request,owner="other"))[0],409)
                self.assertEqual(gitmod.do_sync("assign-profile",request)[0],200)
                self.assertEqual(gitmod.do_sync("assign-profile",request)[0],409)
        self.assertEqual(config.active_repo(),str(a))
        self.assertIsNone(gitmod.git_sync_status()["preferredId"])

    @unittest.skipUnless(HAVE_GIT, "git not available")
    def test_preference_is_local_and_deleted_id_cannot_be_rebound(self):
        a, b = [self.tmp / name for name in ("a", "b")]
        for folder in (a, b):
            _git(["init", str(folder)], self.tmp)
        config.set_active(str(a))
        _, saved = gitmod.do_sync("connection-save", {"label": "First"})
        cid = saved["id"]
        request = dict(expectedRepo=str(a), previous=None, connectionId=cid)
        self.assertEqual(gitmod.do_sync("prefer-connection", dict(request, connectionId=999))[0], 400)
        self.assertEqual(gitmod.do_sync("prefer-connection", request)[0], 200)
        config.set_active(str(b))
        self.assertEqual(gitmod.do_sync("prefer-connection", request)[0], 409)
        self.assertIsNone(gitmod.git_sync_status()["preferredId"])
        gitmod.do_sync("connection-delete", {"id": cid})
        _, other = gitmod.do_sync("connection-save", {"label": "Other"})
        self.assertNotEqual(other["id"], cid)
        config.set_active(str(a))
        self.assertIsNone(gitmod.git_sync_status()["preferredLabel"])
        self.assertEqual(gitmod.do_sync("prefer-connection", dict(request, previous=cid, connectionId=None))[0], 200)
        self.assertIsNone(gitmod.git_sync_status()["preferredId"])

    def test_clone_empty_remote_without_an_active_repo(self):
        remote = self.tmp / "empty.git"
        _git(["init", "--bare", "--initial-branch=master", str(remote)], self.tmp)
        self.assertFalse(config.active_repo())
        clone = self.tmp / "new-project"
        with mock.patch.object(gitmod, "_build_url", return_value=str(remote)):
            _, result = gitmod.do_sync("github-clone", {
                "url": "https://github.com/example/project", "path": str(clone)})
        self.assertTrue(result["ok"], result["output"])
        self.assertTrue((clone / ".git").is_dir())
        self.assertEqual(config.active_repo(), str(clone))
        state = gitmod.git_sync_status()
        self.assertEqual(state["branch"], "main")
        self.assertEqual(state["targetBranch"], "main")
        self.assertFalse(state["hasCommits"])
        self.assertFalse(state["tracking"])

    @unittest.skipUnless(HAVE_GIT, "git not available")
    def test_relative_clone_stays_in_workspace(self):
        remote = self.tmp / "remote.git"
        _git(["init", "--bare", str(remote)], self.tmp)
        with mock.patch.object(gitmod, "_build_url", return_value=str(remote)), \
                mock.patch.object(config, "_DEVICE_DIR_OVERRIDE", self.tmp / "state"), \
                mock.patch.object(config, "_APP_ROOT", self.tmp / "install"):
            for path in ("../escape", "unsafe/.git/inner"):
                _, denied = gitmod.do_sync("github-clone", {
                    "url": "https://github.com/example/project", "path": path})
                self.assertFalse(denied["ok"])
            _, result = gitmod.do_sync("github-clone", {
                "url": "https://github.com/example/project", "path": "clone"})
        self.assertTrue(result["ok"], result["output"])
        self.assertTrue((self.tmp / "workspace" / "clone" / ".git").is_dir())
        self.assertFalse((self.tmp / "escape").exists())

    def test_clone_detects_master_and_registers_the_checkout(self):
        source = self.tmp / "source"
        _git(["init", "--initial-branch=master", str(source)], self.tmp)
        _git(["config", "user.email", "test@example.com"], source)
        _git(["config", "user.name", "Test"], source)
        (source / "file.txt").write_text("source")
        _git(["add", "file.txt"], source)
        _git(["commit", "-m", "initial"], source)
        clone = self.tmp / "clone"
        with mock.patch.object(gitmod, "_build_url", return_value=str(source)):
            _, result = gitmod.do_sync("github-clone", {
                "url": "https://github.com/example/project", "path": str(clone)})
            self.assertTrue(result["ok"], result["output"])
            _, duplicate = gitmod.do_sync("github-clone", {
                "url": "https://github.com/example/project", "path": str(clone)})
        self.assertFalse(duplicate["ok"])
        self.assertEqual((clone / "file.txt").read_text(), "source")
        self.assertEqual(config.active_repo(), str(clone))
        self.assertEqual(gitmod._upstream(), "origin/master")

    def test_https_does_not_reuse_or_persist_a_different_profiles_credentials(self):
        url = "https://github.com/example/project.git"
        cmd = ["git", "ls-remote", url]
        conn = {"username": "work", "token": "synthetic-work-credential"}
        completed = subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")
        with mock.patch.object(gitmod.subprocess, "run", return_value=completed) as process:
            self.assertTrue(gitmod._run_net(cmd, cwd=self.tmp, conn=conn, url=url)[0])
            authenticated = process.call_args.kwargs["env"]
            self.assertTrue(gitmod._run_net(cmd, cwd=self.tmp, conn={}, url=url)[0])
            anonymous = process.call_args.kwargs["env"]
        prefix = "GIT_CONFIG_KEY_"
        scope = [k for k, v in authenticated.items() if k.startswith(prefix) and v == "http." + url + ".extraHeader"]
        self.assertEqual(len(scope), 1)
        self.assertTrue(authenticated[scope[0].replace("KEY", "VALUE")].startswith("Authorization: Basic "))
        self.assertNotIn("http." + url + ".extraHeader", anonymous.values())
        self.assertNotIn("synthetic-work-credential", cmd)

    def test_deleted_connection_id_is_not_reassigned_to_another_account(self):
        _, saved = gitmod.do_sync("connection-save", {"label": "Work"})
        cid = saved["id"]
        gitmod.write_targets_all({str(self.tmp): {"default": 1, "targets": [
            {"id": 1, "connectionId": cid},
        ]}})
        gitmod.do_sync("connection-delete", {"id": cid})
        _, later = gitmod.do_sync("connection-save", {"label": "Personal"})
        self.assertNotEqual(later["id"], cid)


class GitHubPacingTests(unittest.TestCase):
    def setUp(self):
        for name in ("_limits","_tags","_releases"):
            patch=mock.patch.dict(getattr(github_ops,name),clear=True)
            patch.start()
            self.addCleanup(patch.stop)
        clock=mock.patch.object(github_ops.time,"time",return_value=10000)
        self.clock=clock.start()
        self.addCleanup(clock.stop)
        wire=mock.patch.object(urllib.request,"build_opener")
        self.wire=wire.start().return_value.open
        self.addCleanup(wire.stop)

    @staticmethod
    def error(status,headers,body=b''):
        import io
        return urllib.error.HTTPError("https://api.github.com/",status,"test",headers,io.BytesIO(body))

    @staticmethod
    def response(headers):
        response=mock.MagicMock()
        response.__enter__.return_value=response
        response.headers=headers
        response.read.return_value=b'{"commit":{"sha":"abc"}}'
        return response

    def test_cooldown_guards_retries_without_blocking_different_token(self):
        self.wire.side_effect=[self.error(429,{"Retry-After":"90","X-RateLimit-Remaining":"0","X-RateLimit-Reset":"10150"}),self.response({})]
        for _ in range(2):
            with self.assertRaises(github_ops.Problem) as error:
                github_ops.request("/test","example")
            self.assertEqual(error.exception.code,429)
        self.assertEqual(self.wire.call_count,1)
        self.assertEqual(github_ops.budget("example")["until"],10151)
        self.assertEqual(github_ops.request("/test","second")["commit"]["sha"],"abc")

    def test_secondary_limit_delays_increase_and_plain_403_is_preserved(self):
        self.wire.side_effect=[self.error(403,{},b'permission denied'),
                               self.error(403,{},b'secondary rate limit'),self.error(429,{})]
        for now,code,until in [(10000,403,0),(10001,429,10061),(10062,429,10182)]:
            self.clock.return_value=now
            with self.assertRaises(github_ops.Problem) as err:
                github_ops.request("/test","x")
            self.assertEqual(err.exception.code,code)
            self.assertEqual(github_ops.budget("x").get("until",0),until)

    def test_overview_etag_is_bound_to_token_and_route(self):
        self.wire.side_effect=[self.response({"ETag":'"abc"'}),self.error(304,{}),self.response({})]
        def get(token):
            return github_ops.request("/test",token,headers={"overview":True})
        self.assertEqual(get("first"),get("first"))
        self.assertEqual(self.wire.call_args.args[0].get_header("If-none-match"),'"abc"')
        get("second")
        self.assertIsNone(self.wire.call_args.args[0].get_header("If-none-match"))

    def test_reserve_protects_explicit_git_operations(self):
        self.wire.side_effect=[self.response({"X-RateLimit-Remaining":"8","X-RateLimit-Reset":"10100"}),self.response({})]
        github_ops.request("/test",None)
        with self.assertRaises(github_ops.Problem) as exc:
            github_ops.request("/test",None,headers={"overview":True})
        self.assertEqual(exc.exception.code,429)
        github_ops.request("/test",None)
        self.assertEqual(self.wire.call_count,2)

    def test_refresh_is_scoped_to_known_copy(self):
        import attention
        with mock.patch.object(attention.scan,"_known_repos",return_value={"/a":"A","/b":"B"}), \
                mock.patch.object(attention.git,"read_targets_all",return_value={}), \
                mock.patch.object(attention.git,"read_json",return_value=[]), \
                mock.patch.object(attention,"_inspect",return_value={}) as inspect:
            self.assertTrue(attention.overview("refresh","/a")["ok"])
            self.assertFalse(attention.overview("refresh","/missing")["ok"])
            inspect.assert_called_once_with(("/a","A"),{},"refresh",False)

    def test_linked_copies_share_work_and_enforce_check_floor(self):
        import attention
        key=("org/repo","main",None,None)
        with mock.patch.object(attention,"_workers") as workers, mock.patch.object(attention,"_pending",set()), \
                mock.patch.object(attention,"_cache",{}),mock.patch.object(attention,"_paths",{}):
            def check(path,mode):
                row={}
                attention._remote(path,"origin","main",None,"https://github.com/org/repo.git",mode,row)
                return row
            check("/a","local")
            workers.submit.assert_not_called()
            self.assertTrue(check("/a","refresh")["checking"])
            self.assertTrue(check("/b","refresh")["checking"])
            self.assertEqual(workers.submit.call_count,1)
            attention._pending.clear()
            attention._cache[key]=(9995,"a"*40,"","1")
            self.assertTrue(check("/b","refresh")["reused"])
            self.clock.return_value=10056
            self.assertFalse(check("/b","auto")["checking"])
            self.assertTrue(check("/a","refresh")["checking"])
            self.assertEqual(workers.submit.call_count,2)


class GitSyncStatusTests(unittest.TestCase):
    """T3: git_sync_status state machine over a real bare remote + clone."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        config.set_config(_base_config(self.tmp))
        self.remote = self.tmp / "remote.git"
        self.remote.mkdir()
        _git(["init", "--bare"], self.remote)
        self.repo = self.tmp / "clone"
        self.repo.mkdir()
        _git(["init"], self.repo)
        _git(["config", "user.email", "t@t"], self.repo)
        _git(["config", "user.name", "t"], self.repo)
        config.set_active(str(self.repo))

    def tearDown(self):
        _reset_config()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def _commit(self, where, name="f", body="x"):
        (where / name).write_text(body + "\n")
        _git(["add", name], where)
        _git(["commit", "-m", "c " + body], where)

    def test_history_actions_require_a_clean_unchanged_review(self):
        self._commit(self.repo, "first", "one")
        self._commit(self.repo, "second", "two")
        head = gitmod.sh(["git", "rev-parse", "HEAD"])
        def request(operation):
            return dict(operation=operation, hash=head, expectedRepo=gitmod._repo_key(),
                        commitReview=gitmod.git_changes()["commitReview"])
        with mock.patch.object(session, "aider_status", return_value={"active":False}):
            body = request("revert")
            code, result = gitmod.do_write("history-action", body)
            self.assertEqual(code, 200, result)
            body["preview"] = result["preview"]
            (self.repo/"new").write_text("unsaved")
            self.assertEqual(gitmod.do_write("history-action", body)[0], 409)
            (self.repo/"new").unlink()
            self.assertEqual(gitmod.do_write("history-action", body)[0], 200)
            self.assertFalse((self.repo/"second").exists())
            self.assertEqual(gitmod.sh(["git", "rev-parse", "HEAD"]), head)
            _git(["commit", "-m", "revert"], self.repo)
            body = request("cherry-pick")
            body["preview"] = gitmod.do_write("history-action", body)[1]["preview"]
            self.assertEqual(gitmod.do_write("history-action", body)[0], 200)
            self.assertEqual((self.repo/"second").read_text(), "two\n")
            self.assertEqual(gitmod.do_write("history-action", body)[0], 409)
            _git(["commit", "-m", "restore"], self.repo)
            head = gitmod.sh(["git", "rev-parse", "HEAD"])
            body = request("undo")
            body["preview"] = gitmod.do_write("history-action", body)[1]["preview"]
            self.assertEqual(gitmod.do_write("history-action", body)[0], 200)
            self.assertNotEqual(gitmod.sh(["git", "rev-parse", "HEAD"]), head)
            self.assertTrue(gitmod.git_changes()["staged"])

    def test_ignored_review_is_exact_and_needs_fresh_confirmation(self):
        self._commit(self.repo, ".gitignore", "*.cache\n.env.local")
        for name in ("safe[1].cache", "safe1.cache", ".env.local"):
            (self.repo/name).write_text("sample")
        def review(**kw):
            return gitmod.do_write("ignored-review", dict(expectedRepo=gitmod._repo_key(), **kw))
        with mock.patch.object(session,"aider_status",return_value={"active":False}):
            self.assertEqual(set(review()[1]["files"]), {"safe[1].cache", "safe1.cache"})
            self.assertEqual(review(paths=[".env.local"])[0], 409)
            paths = ["safe[1].cache"]
            first = review(paths=paths)[1]
            self.assertEqual(gitmod.git_changes()["staged"], [])
            (self.repo/paths[0]).write_text("new version")
            self.assertEqual(review(paths=paths, confirm=first["token"])[0], 409)
            current = review(paths=paths)[1]
            self.assertTrue(review(paths=paths, confirm=current["token"])[1]["ok"])
            self.assertEqual([v["file"] for v in gitmod.git_changes()["staged"]], paths)

    def test_review_hunks_stale_and_partial(self):
        original = "\n".join(str(i) for i in range(20))
        self._commit(self.repo, "separate.txt", original)
        path = self.repo/"separate.txt"
        edited = original.replace("0\n1\n", "first\n1\n").replace("\n19", "\nlast") + "\n"
        path.write_text(edited)
        def run(**kw):
            return gitmod.do_write("hunks", dict(expectedRepo=gitmod._repo_key(), file=path.name, **kw))
        with mock.patch.object(session, "aider_status", return_value={"active":False}):
            code, plan = run()
            self.assertEqual(code, 200)
            self.assertEqual(len(plan["hunks"]), 2)
            path.write_text(edited+"change\n")
            self.assertEqual(run(token=plan["token"], selected=[0])[0], 409)
            plan = run()[1]
            self.assertEqual(run(token=plan["token"], selected=[0])[0], 200)
            indexed = gitmod.sh(["git", "show", ":separate.txt"])
            self.assertTrue(indexed.startswith("first\n") and indexed.endswith("19"))
            self.assertTrue(path.read_text().endswith("last\nchange\n"))
            self.assertEqual(run(token=plan["token"], selected=[0])[0], 409)

    def test_review_subset_cannot_silently_expand(self):
        self._commit(self.repo, "tracked", "first")
        (self.repo / "tracked").write_text("edited")
        (self.repo / "another").write_text("new")
        (self.repo / ".env.local").write_text("ignored")
        plan = gitmod.review_changes()["plan"]
        with mock.patch.object(session, "aider_status", return_value={"active":False}):
            for invalid in ([], ["tracked", "tracked"], [".env.local"], ["absent"], [42], "tracked"):
                code, _ = gitmod.do_write("stage-reviewed", {"token":plan["token"], "paths":invalid})
                self.assertEqual(code, 409)
                self.assertEqual(gitmod.git_changes()["staged"], [])
            code, out = gitmod.do_write("stage-reviewed", {"token":plan["token"], "paths":["another"]})
            self.assertEqual(code, 200)
            changes = gitmod.review_changes()
            self.assertEqual(changes["commitReview"], out["commitReview"])
            self.assertEqual([v["file"] for v in changes["staged"]], ["another"])
            self.assertEqual([v["file"] for v in changes["modified"]], ["tracked"])

    def test_batch_stage_preserves_index_and_pending_ignores(self):
        self._commit(self.repo,"tracked","original")
        (self.repo/"tracked").unlink()
        (self.repo/".gitignore").write_text("ignored*\n")
        (self.repo/"ignored.txt").write_text("private")
        (self.repo/".env.local").write_text("private")
        (self.repo/"file [1]").write_text("public")
        plan=gitmod.review_changes()["plan"]
        self.assertEqual(set(plan["files"]),{".gitignore","file [1]","tracked"})
        self.assertEqual(plan["excluded"][0]["file"],".env.local")
        (self.repo/"file [1]").write_text("changed after review")
        self.assertEqual(gitmod.do_write("stage-reviewed",{"token":plan["token"]})[0],409)
        plan=gitmod.review_changes()["plan"]
        with mock.patch.object(session,"aider_status",return_value={"active":False}):
            code,out=gitmod.do_write("stage-reviewed",{"token":plan["token"]})
            self.assertEqual((code,out["ok"]),(200,True))
            after=gitmod.review_changes()
            self.assertEqual(set(x["file"] for x in after["staged"]),set(plan["files"]))
            self.assertEqual(out["commitReview"],after["commitReview"])
            (self.repo/"unrelated").write_text("leave")
            self.assertEqual(gitmod.do_write("stage-reviewed",{"token":gitmod.review_changes()["plan"]["token"]})[0],409)

    def test_queue_tracks_each_direction_and_leaves_selection_alone(self):
        import attention
        self._commit(self.repo)
        branch=gitmod._branch()
        _git(["remote","add","origin","https://github.com/example/demo.git"],self.repo)
        ref="refs/remotes/origin/"+branch
        _git(["update-ref",ref,"HEAD"],self.repo)
        _git(["branch","-u","origin/"+branch],self.repo)
        def summary():
            row=attention._inspect((str(self.repo),"clone"),{},"local")
            self.assertEqual(config.active_repo(),str(self.repo))
            return row["ahead"],row["behind"]
        self.assertEqual(summary(),(0,0))
        self._commit(self.repo,"added")
        self.assertEqual(summary(),(1,0))
        _git(["update-ref",ref,"HEAD"],self.repo)
        _git(["reset","--hard","HEAD~"],self.repo)
        self.assertEqual(summary(),(0,1))
        self._commit(self.repo,"different")
        self.assertEqual(summary(),(1,1))
        with mock.patch.object(attention,"_remote",return_value="a"*40):
            row=attention._inspect((str(self.repo),"clone"),{},"refresh")
            self.assertTrue(row["fetch"])
            self.assertIn("Remote changed",row["action"])

    def test_queue_rejects_changed_connection_before_contact(self):
        import attention
        row={}
        with mock.patch.object(attention.github_ops,"request") as call:
            tip=attention._remote(str(self.repo),"origin","main",{"owner":"old","repo":"repo","host":"github.com","method":"https"},
                                  "https://github.com/other/repo.git","auto",row)
            self.assertFalse(tip)
            self.assertIn("differs",row["issue"])
            call.assert_not_called()

    def test_scan_all_does_not_require_individual_permissions(self):
        import scan
        self._commit(self.repo)
        scan.set_scan_all(True)
        code,result=scan.do_scan("run",{"scope":"all"})
        self.assertEqual(code,200)
        self.assertTrue(result["results"])
        self.assertFalse(any(x["authorized"] for x in scan.snapshot()["repos"]))

    def test_no_remote(self):
        self.assertEqual(gitmod.git_sync_status()["state"], "no remote")

    def test_restore_commits_into_new_folder_only(self):
        self._commit(self.repo,"file","committed")
        (self.repo/"file").write_text("uncommitted")
        maintenance.backup(str(self.repo))
        saved = maintenance._backups()[0]["name"]
        body = {"folder":"Restored","name":saved}
        maintenance.restore(body)
        clone = Path(config.git_workspace_root()) / "Restored"
        self.assertEqual((clone/"file").read_text(),"committed\n")
        self.assertEqual((self.repo/"file").read_text(),"uncommitted")
        with self.assertRaises(ValueError):
            maintenance.restore(body)
        with self.assertRaises(ValueError):
            maintenance.restore(dict(body, folder="../outside"))

    def test_empty_remote_no_commits(self):
        _git(["remote", "add", "origin", str(self.remote)], self.repo)
        st = gitmod.git_sync_status()
        self.assertEqual(st["state"], "empty")

    def test_committed_no_upstream(self):
        _git(["remote", "add", "origin", str(self.remote)], self.repo)
        self._commit(self.repo)
        self.assertEqual(gitmod.git_sync_status()["state"], "no upstream")

    def test_ahead(self):
        _git(["remote", "add", "origin", str(self.remote)], self.repo)
        self._commit(self.repo)
        _git(["push", "-u", "origin", "HEAD"], self.repo)
        self._commit(self.repo, "g", "y")
        st = gitmod.git_sync_status()
        self.assertEqual(st["state"], "ahead")
        self.assertEqual(st["ahead"], 1)

    def test_behind(self):
        _git(["remote", "add", "origin", str(self.remote)], self.repo)
        self._commit(self.repo)
        _git(["push", "-u", "origin", "HEAD"], self.repo)
        # Advance the remote via a second working copy, then fetch.
        other = self.tmp / "other"
        _git(["clone", str(self.remote), str(other)], self.tmp)
        _git(["config", "user.email", "t@t"], other)
        _git(["config", "user.name", "t"], other)
        self._commit(other, "h", "z")
        _git(["push", "origin", "HEAD"], other)
        _git(["fetch", "origin"], self.repo)
        st = gitmod.git_sync_status()
        self.assertEqual(st["state"], "behind")
        self.assertEqual(st["behind"], 1)

    def test_diverged(self):
        _git(["remote", "add", "origin", str(self.remote)], self.repo)
        self._commit(self.repo)
        _git(["push", "-u", "origin", "HEAD"], self.repo)
        other = self.tmp / "other2"
        _git(["clone", str(self.remote), str(other)], self.tmp)
        _git(["config", "user.email", "t@t"], other)
        _git(["config", "user.name", "t"], other)
        self._commit(other, "h", "z")
        _git(["push", "origin", "HEAD"], other)
        # local advances independently, then fetch -> both ahead and behind
        self._commit(self.repo, "loc", "loc")
        _git(["fetch", "origin"], self.repo)
        st = gitmod.git_sync_status()
        self.assertEqual(st["state"], "diverged")
        self.assertEqual(st["ahead"], 1)
        self.assertEqual(st["behind"], 1)

    def test_unrelated_histories_flag(self):
        # Push an initial commit to the remote, then make the local an UNRELATED
        # fresh history pointed at the same remote branch.
        seed = self.tmp / "seed"
        _git(["clone", str(self.remote), str(seed)], self.tmp)
        _git(["config", "user.email", "t@t"], seed)
        _git(["config", "user.name", "t"], seed)
        self._commit(seed, "base", "base")
        _git(["push", "origin", "HEAD"], seed)
        # local: its own unrelated root commit
        self._commit(self.repo, "mine", "mine")
        _git(["remote", "add", "origin", str(self.remote)], self.repo)
        _git(["fetch", "origin"], self.repo)
        # set upstream to the remote branch that now exists
        rb = "origin/" + gitmod._branch()
        if sh_ok(["git", "rev-parse", "--verify", "--quiet", "refs/remotes/" + rb], self.repo):
            _git(["branch", "--set-upstream-to=" + rb], self.repo)
            st = gitmod.git_sync_status()
            self.assertTrue(st["unrelated"])
        else:
            self.skipTest("remote branch name mismatch on this git")

    def _review(self, operation, **kwargs):
        request = {"operation": operation, "expectedRepo": str(self.repo), **kwargs}
        _, result = gitmod.do_sync("preview", request)
        self.assertTrue(result["ok"], result.get("output"))
        return {**request, "preview": result["preview"]}

    def _track(self, name="origin", branch="main"):
        _git(["remote", "add", name, str(self.remote)], self.repo)
        gitmod.write_targets_all({str(self.repo): {"default": 1, "targets": [{
            "id": 1, "remoteName": name, "branch": branch, "localBranch": gitmod._branch(),
        }]}})

    def test_push_reviews_outgoing_tree_even_with_local_fix(self):
        self._commit(self.repo, "main.js", "run();")
        self._track()
        self.assertTrue(gitmod.do_sync("apply", self._review("push"))[1]["ok"])
        self._commit(self.repo, "main.js", "// rest of the code unchanged")
        (self.repo / "main.js").write_text("repaired();")
        request = self._review("push")
        self.assertIn("integrity", request["preview"])
        for token in ("", "wrong"):
            _, blocked = gitmod.do_sync("apply", dict(request, integrityConfirm=token))
            self.assertFalse(blocked["ok"])
            self.assertIn("critical", blocked["output"])
        request["integrityConfirm"] = request["preview"]["integrity"]
        self.assertTrue(gitmod.do_sync("apply", request)[1]["ok"])

    def test_first_publish_uses_selected_remote_and_branch(self):
        self._commit(self.repo)
        decoy = self.tmp / "decoy.git"
        _git(["init", "--bare", str(decoy)], self.tmp)
        _git(["remote", "add", "origin", str(decoy)], self.repo)
        self._track("github", "main")
        reviewed = self._review("push", tag="v-test")
        self.assertEqual(reviewed["preview"]["remote"], "github")
        self.assertFalse(sh_ok(["git", "rev-parse", "--verify", "refs/heads/main"], self.remote))
        _, result = gitmod.do_sync("apply", reviewed)
        self.assertTrue(result["ok"], result["output"])
        self.assertTrue(sh_ok(["git", "rev-parse", "--verify", "refs/heads/main"], self.remote))
        self.assertTrue(sh_ok(["git", "rev-parse", "--verify", "refs/tags/v-test"], self.remote))
        self.assertFalse(sh_ok(["git", "rev-parse", "--verify", "refs/heads/main"], decoy))
        self.assertEqual(gitmod._upstream(), "github/main")

    def test_populate_refuses_untracked_and_committed_repositories(self):
        seed = self.tmp / "seed"
        _git(["init", "--initial-branch=main", str(seed)], self.tmp)
        _git(["config", "user.email", "test@example.com"], seed)
        _git(["config", "user.name", "Test"], seed)
        self._commit(seed, "f", "remote")
        _git(["push", str(self.remote), "main"], seed)
        self._track()
        (self.repo / "f").write_text("local")
        _, refused = gitmod.do_sync("preview", {"operation": "populate"})
        self.assertFalse(refused["ok"])
        self.assertEqual((self.repo / "f").read_text(), "local")
        (self.repo / "f").unlink()
        _, populated = gitmod.do_sync("apply", self._review("populate"))
        self.assertTrue(populated["ok"], populated["output"])
        self.assertEqual((self.repo / "f").read_text(), "remote\n")
        self.assertEqual(gitmod._upstream(), "origin/main")
        _, refused = gitmod.do_sync("preview", {"operation": "populate"})
        self.assertFalse(refused["ok"])

    def test_safe_rebase_restores_index_and_push_leaves_edits(self):
        self._commit(self.repo,"f","base")
        self._track()
        self.assertTrue(gitmod.do_sync("apply",self._review("push"))[1]["ok"])
        other=self.tmp/"laptop"
        _git(["clone","-b","main",str(self.remote),str(other)],self.tmp)
        _git(["config","user.email","test@example.com"],other)
        _git(["config","user.name","Test"],other)
        self._commit(other,"incoming","from laptop")
        _git(["push","origin","main"],other)
        self._commit(self.repo,"mine","from phone")
        (self.repo/"f").write_text("staged\n")
        _git(["add","f"],self.repo)
        (self.repo/"f").write_text("edited again\n")
        (self.repo/"scratch").write_text("not tracked")
        old=self._review("pull",mode="safe")
        (self.repo/"scratch").write_text("new draft")
        self.assertFalse(gitmod.do_sync("apply",old)[1]["ok"])
        result=gitmod.do_sync("apply",self._review("pull",mode="safe"))[1]
        self.assertTrue(result["ok"],result)
        self.assertIn(result["stash"],[s["id"] for s in gitmod._recovery_stashes()])
        self.assertEqual((self.repo/"incoming").read_text(),"from laptop\n")
        self.assertEqual(core.sh(["git","show",":f"]),"staged")
        self.assertEqual((self.repo/"f").read_text(),"edited again\n")
        self.assertEqual((self.repo/"scratch").read_text(),"new draft")
        before=gitmod._pending_state(str(self.repo))
        pushed=gitmod.do_sync("apply",self._review("push"))[1]
        self.assertTrue(pushed["ok"],pushed)
        self.assertEqual(before,gitmod._pending_state(str(self.repo)))
        self.assertEqual(core.sh(["git","show","main:f"],cwd=self.remote),"base")
        self.assertIsNone(core.sh(["git","show","main:scratch"],cwd=self.remote))

    def test_replace_requires_confirmation_and_keeps_recoverable_work(self):
        self._commit(self.repo,"f","base")
        self._track()
        self.assertTrue(gitmod.do_sync("apply",self._review("push"))[1]["ok"])
        self._commit(self.repo,"f","outgoing")
        head=core.sh(["git","rev-parse","HEAD"])
        (self.repo/"draft").write_text("draft")
        plan=self._review("pull",mode="replace")
        self.assertFalse(gitmod.do_sync("apply",dict(plan,confirmBranch="wrong"))[1]["ok"])
        self.assertEqual((self.repo/"draft").read_text(),"draft")
        result=gitmod.do_sync("apply",dict(plan,confirmBranch=plan["preview"]["local"]))[1]
        self.assertTrue(result["ok"],result)
        self.assertEqual(core.sh(["git","rev-parse",result["backup"]]),head)
        self.assertEqual(core.sh(["git","show","HEAD:f"]),"base")
        self.assertFalse((self.repo/"draft").exists())
        restore=dict(expectedRepo=str(self.repo),state=gitmod._pending_state(str(self.repo))[0],
                     paths=[],decision="restoreStash",stash=result["stash"])
        self.assertTrue(gitmod.do_write("file-decision",restore)[1]["ok"])
        self.assertEqual((self.repo/"draft").read_text(),"draft")
        self.assertFalse(gitmod.do_write("file-decision",restore)[1]["ok"])

    def test_publish_to_another_branch_preserves_default(self):
        self._commit(self.repo,"f","base")
        self._track()
        self.assertTrue(gitmod.do_sync("apply",self._review("push"))[1]["ok"])
        self._commit(self.repo,"f","next")
        (self.repo/"f").write_text("draft")
        p=self._review("push",publishAs="checkpoints/work")
        self.assertFalse(gitmod.do_sync("apply",dict(p,publishAs="unexpected"))[1]["ok"])
        result=gitmod.do_sync("apply",p)[1]
        self.assertTrue(result["ok"],result)
        self.assertEqual(core.sh(["git","show","main:f"],cwd=self.remote),"base")
        self.assertEqual(core.sh(["git","show","checkpoints/work:f"],cwd=self.remote),"next")
        self.assertEqual(core.sh(["git","rev-parse","--abbrev-ref","@{upstream}"]),"origin/main")
        self.assertEqual((self.repo/"f").read_text(),"draft")

    def test_selective_stash_excludes_other_staging_and_restores_partial_index(self):
        self._commit(self.repo)
        def decide(action,paths=None,stash=""):
            body=dict(state=gitmod._pending_state(str(self.repo))[0],decision=action,
                      paths=paths or [],stash=stash,expectedRepo=str(self.repo))
            result=gitmod.do_write("file-decision",body)[1]
            self.assertTrue(result["ok"],result)
            return result
        (self.repo/"other").write_text("unrelated")
        (self.repo/"f").write_text("part one")
        _git(["add","f","other"],self.repo)
        (self.repo/"f").write_text("part two")
        (self.repo/"new-file").write_text("scratch")
        sid=decide("stash",["f","new-file"])["stash"]
        self.assertEqual(core.sh(["git","show",":other"]),"unrelated")
        _git(["stash","push","-m","unrelated"],self.repo)
        preview=decide("previewStash",stash=sid)["paths"]
        self.assertEqual([r["path"] for r in preview],["f","new-file"])
        self.assertTrue(preview[0]["staged"] and preview[1]["untracked"])
        decide("restoreStash",stash=sid)
        self.assertFalse((self.repo/"other").exists())
        self.assertEqual(core.sh(["git","show",":f"]),"part one")
        self.assertEqual((self.repo/"f").read_text(),"part two")
        self.assertEqual((self.repo/"new-file").read_text(),"scratch")

    def test_selected_decisions_leave_siblings_untouched(self):
        self._commit(self.repo)
        for f in ("scratch","draft","file[1].log"):
            (self.repo/f).write_text(f)
        def apply(op,files):
            body=dict(state=gitmod._pending_state(str(self.repo))[0],decision=op,paths=files,expectedRepo=str(self.repo))
            result=gitmod.do_write("file-decision",body)[1]
            self.assertTrue(result["ok"],result)
        apply("ignore",["file[1].log"])
        self.assertNotIn("file[1].log",gitmod.git_changes()["untracked"])
        apply("stage",["draft"])
        apply("stash",["scratch"])
        self.assertFalse((self.repo/"scratch").exists())
        self.assertEqual(core.sh(["git","show",":draft"]),"draft")
        self.assertTrue((self.repo/"file[1].log").is_file())

    def test_profile_merge_uses_selected_secret_and_leaves_originals(self):
        who=dict(id=123,login="tester")
        with mock.patch.object(gitmod,"_github_api",return_value=(who,None)):
            profiles=[]
            for title in ("one","two"):
                saved=gitmod.do_sync("connection-save",dict(label=title,verifyGithub=True,token="fixture"+title))[1]
                profiles.append(gitmod._profile(saved["id"]))
            a,b=profiles
            body=dict(primary=a["id"],secondary=b["id"],credential=b["id"],author="A",email="a@example.org",
                      firstRevision=a["revision"],secondRevision=b["revision"],label="combined")
            self.assertFalse(gitmod.do_sync("merge-profiles",dict(body,firstRevision="stale"))[1]["ok"])
            saved=gitmod.do_sync("merge-profiles",body)[1]
            self.assertTrue(saved["ok"],saved)
            self.assertNotIn("fixture",json.dumps(saved))
            self.assertEqual(gitmod._connection(saved["id"])["token"],"fixturetwo")
            self.assertEqual(gitmod._connection(a["id"])["token"],"fixtureone")
            self.assertEqual(gitmod._profile(saved["id"])["name"],"A")
            who["id"]=124
            self.assertFalse(gitmod.do_sync("merge-profiles",dict(body,label="bad"))[1]["ok"])

    def test_stale_pull_preview_and_dirty_worktree(self):
        self._commit(self.repo, "f", "first")
        self._track()
        _, pushed = gitmod.do_sync("apply", self._review("push"))
        self.assertTrue(pushed["ok"], pushed["output"])
        other = self.tmp / "second"
        _git(["clone", "--branch", "main", str(self.remote), str(other)], self.tmp)
        _git(["config", "user.email", "test@example.com"], other)
        _git(["config", "user.name", "Test"], other)
        self._commit(other, "f", "second")
        _git(["push", "origin", "main"], other)
        reviewed = self._review("pull")
        self._commit(other, "f", "third")
        _git(["push", "origin", "main"], other)
        _, stale = gitmod.do_sync("apply", reviewed)
        self.assertFalse(stale["ok"])
        self.assertEqual((self.repo / "f").read_text(), "first\n")
        reviewed = self._review("pull")
        (self.repo / "local.txt").write_text("untracked")
        _, refused = gitmod.do_sync("apply", reviewed)
        self.assertFalse(refused["ok"])
        (self.repo / "local.txt").unlink()
        _, applied = gitmod.do_sync("apply", reviewed)
        self.assertTrue(applied["ok"], applied["output"])
        self.assertEqual((self.repo / "f").read_text(), "third\n")

    def test_unrelated_and_force_publish_are_blocked(self):
        self._commit(self.repo)
        self._track()
        _, pushed = gitmod.do_sync("apply", self._review("push"))
        self.assertTrue(pushed["ok"], pushed["output"])
        _git(["checkout", "--orphan", "snapshot"], self.repo)
        self._commit(self.repo, "new-file", "zip snapshot")
        gitmod.write_targets_all({str(self.repo): {"default": 1, "targets": [{
            "id": 1, "remoteName": "origin", "branch": "main", "localBranch": "snapshot",
        }]}})
        _, unrelated = gitmod.do_sync("preview", {"operation": "push"})
        self.assertFalse(unrelated["ok"])
        self.assertIn("unrelated", unrelated["output"])
        _, force = gitmod.do_sync("preview", {"operation": "push", "force": True})
        self.assertFalse(force["ok"])

    def test_preview_rejects_deleted_secrets_in_outgoing_history(self):
        self._track()
        self._commit(self.repo, ".env", "synthetic-only")
        _git(["rm", ".env"], self.repo)
        _git(["commit", "-m", "remove secret"], self.repo)
        _, result = gitmod.do_sync("preview", {"operation": "push"})
        self.assertFalse(result["ok"])
        self.assertIn(".env", result["output"])

    def test_continue_rebase_requires_staged_resolutions(self):
        self._commit(self.repo, "shared", "base")
        _git(["checkout", "-b", "incoming"], self.repo)
        self._commit(self.repo, "shared", "remote")
        _git(["checkout", "-b", "phone", "HEAD~1"], self.repo)
        self._commit(self.repo, "shared", "phone")
        result = subprocess.run(["git", "rebase", "incoming"], cwd=self.repo, capture_output=True)
        self.assertNotEqual(result.returncode, 0)
        _, refused = gitmod.do_sync("continue", {"expectedRepo": str(self.repo)})
        self.assertFalse(refused["ok"])
        self.assertIn("stage", refused["output"])
        (self.repo / "shared").write_text("resolved\n")
        _git(["add", "shared"], self.repo)
        _, applied = gitmod.do_sync("continue", {"expectedRepo": str(self.repo)})
        self.assertTrue(applied["ok"], applied["output"])
        self.assertEqual(gitmod._branch(), "phone")
        self.assertFalse(gitmod._operation_in_progress(str(self.repo)))

    def test_git_status_counts(self):
        self._commit(self.repo)
        (self.repo / "staged.txt").write_text("s\n")
        _git(["add", "staged.txt"], self.repo)
        (self.repo / "f").write_text("modified\n")   # modify tracked
        (self.repo / "untracked.txt").write_text("u\n")
        st = gitmod.git_status()
        self.assertTrue(st["repo"])
        self.assertEqual(st["staged"], 1)
        self.assertEqual(st["modified"], 1)
        self.assertEqual(st["untracked"], 1)


def sh_ok(args, cwd):
    return subprocess.run(args, cwd=str(cwd), stdout=subprocess.DEVNULL,
                          stderr=subprocess.DEVNULL).returncode == 0


class BashrcAutoQueueDepthTests(unittest.TestCase):
    """T4: the auto-queue keeps the 5 most-recent PRIOR contents (depth 5).
    Isolated via a temp HOME, mirroring BashrcManagerTests."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="layaider_rc5_"))
        self._old_home = os.environ.get("HOME")
        os.environ["HOME"] = str(self.tmp)
        (self.tmp / ".bashrc").write_text("export A=1\n", encoding="utf-8")

    def tearDown(self):
        if self._old_home is None:
            os.environ.pop("HOME", None)
        else:
            os.environ["HOME"] = self._old_home
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_auto_queue_keeps_five_priors(self):
        # Start at 'export A=1' (from setUp). Save A=2..A=7 -> after the last save
        # the five auto slots hold the five contents that were live just before:
        # auto1 == A=6 (most recent prior), ... auto5 == A=2; A=1 has rolled off.
        for n in range(2, 8):
            code, p = bashrc.do_bashrc("save", {"text": "export A=%d\n" % n})
            self.assertEqual(code, 200)
            self.assertTrue(p["ok"])
        self.assertEqual(bashrc.live_rc().read_text(), "export A=7\n")
        self.assertEqual(bashrc._auto_path(1).read_text(), "export A=6\n")
        self.assertEqual(bashrc._auto_path(2).read_text(), "export A=5\n")
        self.assertEqual(bashrc._auto_path(3).read_text(), "export A=4\n")
        self.assertEqual(bashrc._auto_path(4).read_text(), "export A=3\n")
        self.assertEqual(bashrc._auto_path(5).read_text(), "export A=2\n")
        self.assertFalse(bashrc._auto_path(6).is_file())


@unittest.skipUnless(HAVE_GIT, "git not available")
class DiscoverReposDepthTests(unittest.TestCase):
    """T6: discover_repos honours scan_depth and excludes node_modules/.hidden."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.cfg = _base_config(self.tmp)
        self.ws = Path(self.cfg["paths"]["git_workspace_root"])
        _init_repo(self.ws / "a" / "b" / "repoC")
        _init_repo(self.ws / "node_modules" / "repoX")
        _init_repo(self.ws / ".hidden" / "repoY")

    def tearDown(self):
        _reset_config()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_depth_2_finds_nested_excludes_special_dirs(self):
        self.cfg["repos"]["scan_depth"] = 2
        config.set_config(self.cfg)
        names = {r["name"] for r in config.discover_repos()}
        self.assertIn("repoC", names)
        self.assertNotIn("repoX", names)
        self.assertNotIn("repoY", names)

    def test_depth_0_does_not_reach_nested(self):
        self.cfg["repos"]["scan_depth"] = 0
        config.set_config(self.cfg)
        names = {r["name"] for r in config.discover_repos()}
        self.assertNotIn("repoC", names)


class MergeDefaultsTests(unittest.TestCase):
    """T6: load_config fills missing keys from DEFAULT_CONFIG, preserves paths."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())

    def tearDown(self):
        _reset_config()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_load_fills_missing_blocks_preserves_paths(self):
        root = self.tmp / "inst"
        root.mkdir()
        partial = {
            "version": 1,
            "paths": {"install_path": str(root), "git_workspace_root": str(self.tmp / "ws")},
            "session": {"name": "custom-name"},   # missing 'engine' nested key
            # NOTE: no 'scan' block at all
        }
        (root / "config.json").write_text(json.dumps(partial), encoding="utf-8")
        cfg, configured = config.load_config(app_root=str(root))
        self.assertTrue(configured)
        # provided values preserved
        self.assertEqual(cfg["paths"]["install_path"], str(root))
        self.assertEqual(cfg["session"]["name"], "custom-name")
        # missing keys filled from DEFAULT_CONFIG
        self.assertEqual(cfg["session"]["engine"],
                         config.DEFAULT_CONFIG["session"]["engine"])
        self.assertEqual(cfg["scan"]["stub_max_lines"],
                         config.DEFAULT_CONFIG["scan"]["stub_max_lines"])
        self.assertIn("stub_exts", cfg["scan"])


class ApiStatusShapeTests(unittest.TestCase):
    """T7: build_status shape + dev withholding, settings_info shape."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        cfg = _base_config(self.tmp)
        # A benign active repo so status builders don't throw.
        repo = self.tmp / "repo"
        repo.mkdir()
        cfg["repos"]["active"] = str(repo)
        config.set_config(cfg)
        config.set_dev_suppressed(True)

    def tearDown(self):
        config.set_dev_suppressed(False)
        _reset_config()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_build_status_user_mode_withholds_dev(self):
        st = api.build_status()
        self.assertEqual(st["mode"], "user")
        self.assertNotIn("dev", st)
        for k in ("time", "mode", "devAvailable", "system", "aider", "git",
                  "servers", "stubs", "serverPills"):
            self.assertIn(k, st)
        self.assertIsInstance(st["serverPills"], list)

    def test_capabilities_check_without_launching_or_creating_state(self):
        config.get_config()["session"]["shell"] = "my-shell -lic"
        (self.tmp / ".bashrc").write_text("echo ignored")
        before = set((self.tmp / "state").iterdir())
        known = {"my-shell", "tmux", "git"}
        with mock.patch.object(Path, "home", return_value=self.tmp), \
                mock.patch.object(config, "native_termux", return_value=True), \
                mock.patch.object(shutil, "which", side_effect=lambda n: n if n in known else None), \
                mock.patch.object(subprocess, "Popen") as spawn:
            caps = api._capabilities(False)
        spawn.assert_not_called()
        for key in ("termux", "tmux", "shell", "git", "bashrc"):
            self.assertIs(caps[key], True, key)
        for key in ("debian", "aider", "repo", "bash", "blueprint", "model", "blueprintReady"):
            self.assertIs(caps[key], False, key)
        self.assertIsNone(caps["providerKeys"])
        self.assertEqual(set((self.tmp / "state").iterdir()), before)

    def test_capabilities_handle_unknowns_separately(self):
        config.get_config()["session"]["shell"] = "  "
        folder = self.tmp / "state" / "aider"
        folder.mkdir()
        (folder / "blueprints.list").write_bytes(b"unreadable-\xff")
        with mock.patch.object(api, "_debian_host", side_effect=PermissionError), \
                mock.patch.object(config, "native_termux", return_value=False):
            caps = api.build_status()["capabilities"]
        self.assertEqual(caps["panelVersion"], 1)
        for key in ("shell", "debian", "blueprint", "model", "providerKeys", "blueprintReady"):
            self.assertIsNone(caps[key], key)
        self.assertIs(caps["repo"], False)

    def test_capabilities_match_launch_readiness_without_exposing_values(self):
        b = dict.fromkeys(storage.BLUEPRINT_FIELDS, "")
        b.update(name="private-name", arch="m1", arch_key="nick1", editor="m2", editor_key="nick2")
        storage.write_blueprints([b])
        self.assertEqual(api._blueprint_checks(), (True, False, None, False))
        storage.write_list("models", [["m1", "provider/first"], ["m2", "second/editor"]])
        storage.set_key("nick1", "PROVIDER_API_KEY", "private-secret", "private-description")
        for var, ready in (("PROVIDER_API_KEY", False), ("SECOND_API_KEY", True)):
            storage.set_key("nick2", var, "another-secret", "private-description")
            needs = storage._blueprint_readiness(b, storage.keys_info_index())
            self.assertEqual(all(item["present"] for item in needs), ready)
            caps = api._capabilities(True)
            self.assertTrue(caps["model"])
            self.assertIs(caps["providerKeys"], ready)
            self.assertIs(caps["blueprintReady"], ready)
            for k, v in caps.items():
                if k != "panelVersion":
                    self.assertTrue(v is None or type(v) is bool, k)
        root = self.tmp / "state"
        (root / "aider").rename(root / "orchestrator")
        self.assertTrue(api._capabilities(False)["blueprintReady"])
        self.assertFalse((root / "aider").exists())

    def test_debian_host_matches_distribution_not_derivatives(self):
        for data, expected in (('ID="debian"\n', True), ('ID=ubuntu\nID_LIKE=debian\n', False),
                               ('NAME=Debian\n', None)):
            with mock.patch("builtins.open", mock.mock_open(read_data=data)):
                self.assertIs(api._debian_host(), expected)

    def test_settings_info_shape(self):
        info = api.settings_info()
        for k in ("paths", "dev", "configVersion"):
            self.assertIn(k, info)
        self.assertIsInstance(info["paths"], list)
        self.assertTrue(all("path" in p and "label" in p for p in info["paths"]))

    def test_loadavg_reads_three_floats(self):
        # os.getloadavg() is unimplemented on Android/Bionic (would yield 0); the
        # helper must read /proc/loadavg (or fall back) and always return 3 floats.
        load = api._read_loadavg()
        self.assertEqual(len(load), 3)
        self.assertTrue(all(isinstance(x, float) and x >= 0 for x in load))

    def test_uptime_is_process_uptime_not_host(self):
        # Under proot /proc/uptime is a static fake; uptime must instead reflect the
        # dashboard's own run time (monotonic from core.START_TS), so it's a small
        # non-negative number here, not the (possibly frozen) host value.
        uptime, load, cpus = api._uptime_load_cpus()
        self.assertGreaterEqual(uptime, 0.0)
        self.assertGreaterEqual(cpus, 1)
        self.assertEqual(len(load), 3)


class ReadDocAllowlistTests(unittest.TestCase):
    """T8: read_doc / list_docs confined to README.md and docs/*.md."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        cfg = _base_config(self.tmp)
        self.install = Path(cfg["paths"]["install_path"])
        (self.install / "README.md").write_text("# readme\n")
        (self.install / "docs").mkdir()
        (self.install / "docs" / "guide.md").write_text("# guide\n")
        (self.install / "docs" / "sub").mkdir()
        (self.install / "docs" / "sub" / "x.md").write_text("nested\n")
        (self.install / "docs" / "evil.txt").write_text("nope\n")
        config.set_config(cfg)

    def tearDown(self):
        _reset_config()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_allowed_docs_return_text(self):
        self.assertIn("readme", api.read_doc("README.md"))
        self.assertIn("guide", api.read_doc("docs/guide.md"))

    def test_disallowed_paths_return_none(self):
        for bad in ("config.json", "docs/sub/x.md", "docs/evil.txt", "../config.json"):
            self.assertIsNone(api.read_doc(bad), bad)

    def test_list_docs_only_readme_and_docs_md(self):
        paths = {d["path"] for d in api.list_docs()}
        self.assertIn("README.md", paths)
        self.assertIn("docs/guide.md", paths)
        self.assertNotIn("docs/evil.txt", paths)
        self.assertNotIn("docs/sub/x.md", paths)


class RedactAndYamlTests(unittest.TestCase):
    """T9: redact_secrets edges + _emit_conf / _yaml_scalar (all pure)."""

    def test_redact_edges(self):
        self.assertIn("sk-***",
                      session.redact_secrets("sk-" + "A" * 24))
        self.assertNotIn("hunter2longvalue",
                         session.redact_secrets("password: hunter2longvalue"))
        self.assertNotIn("abcdef123456",
                         session.redact_secrets("AUTH_TOKEN=abcdef123456"))

    def test_emit_conf_types(self):
        self.assertIn("a: true", session._emit_conf({"a": True}))
        self.assertIn("n: 5", session._emit_conf({"n": 5}))           # int bare
        out = session._emit_conf({"items": ["one", "two"]})
        self.assertIn("  - one", out)
        self.assertIn("  - two", out)

    def test_yaml_scalar(self):
        self.assertEqual(session._yaml_scalar("x:y"), '"x:y"')
        self.assertEqual(session._yaml_scalar(""), '""')      # empty -> "" not null
        self.assertEqual(session._yaml_scalar("plain"), "plain")


class BlueprintValidationTests(unittest.TestCase):
    """T10: storage blueprint validation / readiness / row validation."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        config.set_config(_base_config(self.tmp))
        storage.write_list("models", [["m1", "openai/gpt-x", "", "", ""]])

    def tearDown(self):
        _reset_config()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_provider_env_var(self):
        self.assertEqual(storage.provider_env_var("openai/gpt-x"), "OPENAI_API_KEY")
        self.assertEqual(storage.provider_env_var("gemini/pro"), "GEMINI_API_KEY")
        self.assertEqual(storage.provider_env_var("gpt-bare"), "OPENAI_API_KEY")

    def test_validate_blueprint_unknown_vs_known_model(self):
        bad = {"name": "bp", "arch": "m2"}
        self.assertIsNotNone(storage._validate_blueprint(bad))   # m2 not in models
        good = {"name": "bp", "arch": "m1"}
        self.assertIsNone(storage._validate_blueprint(good))

    def test_blueprint_readiness_present_flag(self):
        b = {"name": "bp", "arch": "m1", "editor": "", "weak": "",
             "arch_key": "", "editor_key": "", "weak_key": ""}
        # No key configured for the provider -> not present.
        needs = storage._blueprint_readiness(b, storage.keys_info_index())
        self.assertEqual(needs, [{"env": "OPENAI_API_KEY", "present": False}])
        # Add a matching key -> present True.
        storage.set_key("k1", "OPENAI_API_KEY", "sk-secret-tokenvalue", "d")
        b["arch_key"] = "k1"
        needs2 = storage._blueprint_readiness(b, storage.keys_info_index())
        self.assertEqual(needs2, [{"env": "OPENAI_API_KEY", "present": True}])

    def test_validate_row_rules(self):
        # models fields: [id, model_string, arch(score), editor(score), weak(score)]
        self.assertIsNotNone(storage._validate_row("models", ["m", "openai/x", "12", "0", "0"]))
        self.assertIsNone(storage._validate_row("models", ["m", "openai/x", "3", "0", "0"]))
        # aiderflags: [flag, takes_value(bool01), description]
        self.assertIsNotNone(storage._validate_row("aiderflags", ["--f", "2", "d"]))
        self.assertIsNone(storage._validate_row("aiderflags", ["--f", "1", "d"]))
        # pipe rejected anywhere
        self.assertIsNotNone(storage._validate_row("models", ["m", "a|b", "0", "0", "0"]))


class FreeModelPresetTests(unittest.TestCase):
    """T10b: free-model preset seeder, routing store, model-settings emitter,
    prefix transform, and the CONVENTIONS read-injection. Network is stubbed."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        config.set_config(_base_config(self.tmp))
        # Never touch the network in tests — default to the offline (hardcoded) path.
        self._orig_fetch = storage._fetch_free_models
        storage._fetch_free_models = lambda timeout=6: None

    def tearDown(self):
        storage._fetch_free_models = self._orig_fetch
        _reset_config()
        shutil.rmtree(self.tmp, ignore_errors=True)

    # --- prefix transform ---------------------------------------------------
    def test_strip_openrouter_prefix(self):
        self.assertEqual(storage._strip_openrouter_prefix("openrouter/qwen/q:free"), "qwen/q:free")
        self.assertEqual(storage._strip_openrouter_prefix("qwen/q:free"), "qwen/q:free")
        # only one leading segment is stripped
        self.assertEqual(storage._strip_openrouter_prefix("openrouter/openrouter/x"), "openrouter/x")

    # --- model-settings emitter (session) -----------------------------------
    def test_emit_model_settings_shape(self):
        eff = {"options": {
            "model": "openrouter/openai/gpt-oss-120b:free",
            "editor-model": "openrouter/openai/gpt-oss-120b:free",  # dup -> one entry
            "weak-model": "openrouter/meta-llama/llama-3.3-70b:free",
            "edit-format": "whole",
        }}
        out = session._emit_model_settings(eff, ["qwen/qwen3-coder:free", "nvidia/nemotron:free"])
        self.assertIn("openrouter/openai/gpt-oss-120b:free", out)   # name (prefixed)
        self.assertIn("use_temperature: 0", out)
        self.assertIn("edit_format: whole", out)
        self.assertIn("extra_body", out)
        self.assertIn("qwen/qwen3-coder:free", out)                 # bare fallback
        # distinct openrouter models get one entry each (editor deduped into model)
        self.assertEqual(out.count("- name:"), 2)

    def test_emit_model_settings_excludes_self(self):
        eff = {"options": {"model": "openrouter/a/b:free"}}
        out = session._emit_model_settings(eff, ["a/b:free", "c/d:free"])
        self.assertEqual(out.count("a/b:free"), 1)   # only in name, not its own fallback array
        self.assertIn("c/d:free", out)

    def test_emit_model_settings_non_openrouter_empty(self):
        eff = {"options": {"model": "openai/gpt-4o", "weak-model": "anthropic/claude"}}
        self.assertEqual(session._emit_model_settings(eff, ["x/y:free"]), "")

    def test_emit_model_settings_has_marker(self):
        out = session._emit_model_settings({"options": {"model": "openrouter/a/b:free"}}, ["c/d:free"])
        self.assertTrue(out.startswith(session._MODEL_SETTINGS_MARKER))

    def test_launch_warnings(self):
        self.assertEqual(session._launch_warnings({}), [])
        self.assertEqual(session._launch_warnings({"dry-run": False, "git": True}), [])
        w = session._launch_warnings({"dry-run": True, "git": False})
        self.assertEqual(len(w), 2)
        self.assertTrue(any("dry-run" in x for x in w))
        self.assertTrue(any("git is OFF" in x for x in w))

    def test_clear_stale_layaider_settings_only(self):
        p = self.tmp / ".aider.model.settings.yml"
        # our marked file -> removed
        p.write_text(session._emit_model_settings({"options": {"model": "openrouter/a/b:free"}}, ["c/d:free"]))
        session._clear_layaider_model_settings(p)
        self.assertFalse(p.exists())
        # a user's own (unmarked) file -> left untouched
        p.write_text("- name: my/model\n  edit_format: diff\n")
        session._clear_layaider_model_settings(p)
        self.assertTrue(p.exists())
        # absent -> no error
        p.unlink()
        session._clear_layaider_model_settings(p)

    # --- seeder -------------------------------------------------------------
    def test_preset_seeds_and_is_idempotent(self):
        code, res = storage.do_aider_preset({})
        self.assertEqual(code, 200)
        self.assertTrue(res["ok"])
        # offline -> hardcoded curated list; primary + fallbacks come from the pref
        self.assertEqual(res["primary"], storage.FREE_EDITOR_PREF[0])
        self.assertEqual(res["fallbacks"], storage.FREE_EDITOR_PREF[1:])
        # blueprint present exactly once, tuned options, routing set
        bps = storage.read_blueprints()
        self.assertEqual([b["name"] for b in bps].count("free-model"), 1)
        self.assertEqual(storage.read_bp_options()["free-model"]["edit-format"], "whole")
        self.assertEqual(storage.blueprint_fallbacks("free-model"), storage.FREE_EDITOR_PREF[1:])
        # key placeholder exists but is not present (blank token) -> launch would 400
        keys = {k["nick"]: k for k in storage.read_keys()}
        self.assertIn("or-free", keys)
        self.assertFalse(keys["or-free"]["present"])
        # CONVENTIONS scaffold materialized
        self.assertTrue(storage.conventions_path().is_file())
        n_models = len(storage.read_list("models"))
        n_strings = len(storage.read_list("modelstrings"))
        # re-run: no duplicate rows / blueprints / keys
        storage.do_aider_preset({})
        self.assertEqual(len(storage.read_list("models")), n_models)
        self.assertEqual(len(storage.read_list("modelstrings")), n_strings)
        self.assertEqual([b["name"] for b in storage.read_blueprints()].count("free-model"), 1)
        self.assertEqual([k["nick"] for k in storage.read_keys()].count("or-free"), 1)

    def test_preset_prunes_stale_modelstrings_on_reseed(self):
        storage.do_aider_preset({})   # offline seed
        # simulate a churned roster leaving an orphaned preset row, plus a user's own row
        ms = storage.read_list("modelstrings")
        ms.append(["openrouter/dead/model:free", storage.PRESET_MS_TAG + " — OpenRouter fallback"])
        ms.append(["my/custom", "my own model string"])
        storage.write_list("modelstrings", ms)
        storage.do_aider_preset({})   # re-seed prunes stale preset rows, keeps user rows
        strings = {r[0] for r in storage.read_list("modelstrings")}
        self.assertNotIn("openrouter/dead/model:free", strings)   # orphaned preset row pruned
        self.assertIn("my/custom", strings)                        # user row kept
        self.assertIn("openrouter/" + storage.FREE_EDITOR_PREF[0], strings)  # current preset present

    def test_preset_live_filters_to_catalog(self):
        # Only the 2nd + 4th editor prefs are "live" -> those survive; 1st gone so the
        # kept list starts at the first live pref member.
        live = {storage.FREE_EDITOR_PREF[1], storage.FREE_EDITOR_PREF[3],
                storage.FREE_WEAK_PREF[0]}
        storage._fetch_free_models = lambda timeout=6: live
        code, res = storage.do_aider_preset({})
        self.assertEqual(code, 200)
        self.assertEqual(res["source"], "live")
        self.assertEqual(res["primary"], storage.FREE_EDITOR_PREF[1])
        self.assertEqual(res["fallbacks"], [storage.FREE_EDITOR_PREF[3]])
        self.assertEqual(res["weak"], storage.FREE_WEAK_PREF[0])

    # --- routing store sync via do_aider_blueprint --------------------------
    def _seed_routing_bp(self):
        storage.write_list("models", [["m1", "openrouter/x/y:free", "", "", ""]])
        storage.write_blueprints([{"name": "bp", "desc": "", "arch": "m1", "editor": "",
                                   "weak": "", "arch_key": "", "editor_key": "", "weak_key": "",
                                   "flags": "", "files": ""}])
        storage.write_bp_routing({"bp": {"fallbacks": ["a/b:free"]}})

    def test_routing_follows_rename(self):
        self._seed_routing_bp()
        storage.do_aider_blueprint({"op": "update", "index": 0, "values": {"name": "bp2", "arch": "m1"}})
        rt = storage.read_bp_routing()
        self.assertNotIn("bp", rt)
        self.assertEqual(storage.blueprint_fallbacks("bp2"), ["a/b:free"])

    def test_routing_follows_clone_and_delete(self):
        self._seed_routing_bp()
        storage.do_aider_blueprint({"op": "clone", "index": 0})
        self.assertEqual(storage.blueprint_fallbacks("bp copy"), ["a/b:free"])
        storage.do_aider_blueprint({"op": "delete", "index": 0})   # removes "bp"
        self.assertNotIn("bp", storage.read_bp_routing())
        self.assertEqual(storage.blueprint_fallbacks("bp copy"), ["a/b:free"])  # clone untouched

    # --- effective CONVENTIONS injection ------------------------------------
    def test_effective_injects_conventions_only_when_free(self):
        storage.write_list("models", [["m1", "openrouter/x/y:free", "", "", ""]])
        storage.write_blueprints([{"name": "bp", "desc": "", "arch": "m1", "editor": "",
                                   "weak": "", "arch_key": "", "editor_key": "", "weak_key": "",
                                   "flags": "", "files": ""}])
        conv = str(storage.conventions_path())
        eff = storage.blueprint_effective(0)
        self.assertFalse(eff["free_model"])
        self.assertNotIn(conv, eff["options"].get("read", []))
        storage.write_bp_routing({"bp": {"fallbacks": ["a/b:free"]}})
        eff = storage.blueprint_effective(0)
        self.assertTrue(eff["free_model"])
        self.assertIn(conv, eff["options"]["read"])
        self.assertEqual(eff["fallbacks"], ["a/b:free"])


class ThemesTests(unittest.TestCase):
    """T: named theme storage — name sanitization (no path traversal) + save/read/delete."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        config.set_config(_base_config(self.tmp))

    def tearDown(self):
        _reset_config()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_named_theme_preserves_palette_links_and_explicit_overrides(self):
        payload = {"op": "save", "version": 2, "name": "Studio", "preset": "paper",
                   "tokens": {"--text": "#103040", "--accent": "#904201", "--scrim": "#112233aa"},
                   "overrides": ["--accent", "--scrim"]}
        self.assertEqual(themes.do_themes(payload)[0], 200)
        self.assertEqual(themes.do_themes({**payload, "preset": "dark"})[0], 409)
        loaded = themes.read_theme("Studio")["theme"]
        for key in ("tokens", "overrides", "preset"):
            self.assertEqual(loaded[key], payload[key])
        self.assertEqual(themes.do_themes({**payload, "replace": True, "preset": "dark"})[0], 200)
        self.assertEqual(themes.read_theme("Studio")["theme"]["preset"], "dark")

    def test_theme_rejects_invalid_roles_values_and_unknown_schema(self):
        base = {"op": "save", "name": "Trial", "version": 2, "tokens": {"--accent": "#123456"}}
        for entry in ({"tokens": {"--nav-size": "#001122"}}, {"tokens": {"--bg": "inherit"}},
                      {"overrides": ["--text"]}, {"preset": "other"}, {"version": 7}):
            self.assertEqual(themes.do_themes({**base, **entry})[0], 400)
            self.assertFalse(themes.read_theme("Trial")["ok"])

    def test_old_named_theme_filters_retired_roles_without_rewriting(self):
        themes.themes_dir().mkdir(parents=True, exist_ok=True)
        file = themes.themes_dir() / "Vintage.json"
        old = json.dumps({"version": 1, "tokens": {"--bg": "#010203", "--retired": "#555555"}})
        file.write_text(old)
        restored = themes.read_theme("Vintage")["theme"]
        self.assertEqual(restored["tokens"], {"--bg": "#010203"})
        self.assertEqual(restored["ignored"], 1)
        self.assertEqual(file.read_text(), old)

    def test_safe_name_rejects_traversal_and_bad(self):
        for bad in ["../etc", "a/b", "a\\b", "..", "", "   ", "x" * 61, "a.b", "a;b", "a\nb"]:
            self.assertIsNone(themes._safe_name(bad), bad)
        for good in ["dark", "My Theme", "solar_2", "a-b-c"]:
            self.assertEqual(themes._safe_name(good), good)

    def test_save_read_delete_roundtrip(self):
        code, r = themes.do_themes({"op": "save", "name": "neon", "tokens": {
            "--bg": "#000000", "--accent": "#ff00ff", "bad": "x", "--x": "y\ntoolong"}})
        self.assertEqual(code, 200)
        self.assertTrue(r["ok"])
        got = themes.read_theme("neon")
        self.assertTrue(got["ok"])
        self.assertEqual(got["theme"]["tokens"]["--bg"], "#000000")
        self.assertNotIn("bad", got["theme"]["tokens"])   # non "--" key dropped
        self.assertNotIn("--x", got["theme"]["tokens"])    # newline value dropped
        self.assertEqual(got["theme"]["version"], themes.THEME_VERSION)
        self.assertTrue(any(t["name"] == "neon" for t in themes.list_themes()["themes"]))
        code2, _ = themes.do_themes({"op": "delete", "name": "neon"})
        self.assertEqual(code2, 200)
        self.assertFalse(themes.read_theme("neon")["ok"])

    def test_save_and_read_reject_bad_name(self):
        code, r = themes.do_themes({"op": "save", "name": "../evil", "tokens": {"--bg": "#000000"}})
        self.assertEqual(code, 400)
        self.assertFalse(r["ok"])
        self.assertFalse(themes.read_theme("../secret")["ok"])
        # a bad name must never create a file outside the themes dir
        self.assertFalse((self.tmp / "state" / "evil.json").exists())

    def test_save_rejects_empty_tokens(self):
        code, r = themes.do_themes({"op": "save", "name": "empty", "tokens": {"nope": "x"}})
        self.assertEqual(code, 400)


class GitInitAffordanceTests(unittest.TestCase):
    """git_changes() offers an in-place `git init` when the active folder is not a repo."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        config.set_config(_base_config(self.tmp))

    def tearDown(self):
        _reset_config()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_no_active_repo_reports_no_repo(self):
        # No repo is auto-adopted at launch anymore, so with nothing selected the
        # Git tab reports "no repo" (empty path, no can_init). The in-place git-init
        # affordance moved to the repo picker (POST /api/repo), covered below.
        d = gitmod.git_changes()
        self.assertFalse(d["repo"])
        self.assertEqual(d["path"], "")
        self.assertFalse(d.get("can_init"))

    @unittest.skipUnless(HAVE_GIT, "git not available")
    def test_real_repo_does_not_offer_init(self):
        repo = self.tmp / "workspace" / "r"
        _init_repo(repo)
        config.set_active(str(repo))
        d = gitmod.git_changes()
        self.assertTrue(d["repo"])
        self.assertNotIn("can_init", d)

    @unittest.skipUnless(HAVE_GIT, "git not available")
    def test_set_active_rejects_non_git_dir_until_initialized(self):
        # Selecting/adding a folder without git is rejected (the repo picker then
        # offers to create one); once it's a git repo it is accepted.
        d = self.tmp / "workspace" / "plain"
        d.mkdir(parents=True)
        self.assertFalse(config.set_active(str(d)))     # exists but no git -> offer to init
        self.assertFalse(config.is_git_repo(str(d)))
        _git(["init"], d)
        self.assertTrue(config.set_active(str(d)))       # now a repo -> accepted


@unittest.skipUnless(HAVE_GIT, "git not available")
class AiderLockTests(unittest.TestCase):
    """T11: while aider runs, mutating git endpoints 423-lock (fetch stays open)."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        config.set_config(_base_config(self.tmp))
        self.repo = self.tmp / "repo"
        _init_repo(self.repo)
        config.set_active(str(self.repo))
        self._orig_status = session.aider_status
        session.aider_status = lambda: {"active": True, "session": "x"}

    def tearDown(self):
        session.aider_status = self._orig_status
        _reset_config()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_files_read_locked(self):
        self.assertEqual(gitmod.do_files("read", {"path": "README.md"})[0], 423)

    def test_write_stage_locked(self):
        self.assertEqual(gitmod.do_write("stage", {"file": "x"})[0], 423)

    def test_non_fetch_sync_locked(self):
        self.assertEqual(gitmod.do_sync("pull", {})[0], 423)


class CommitDenylistSelfRepoTests(unittest.TestCase):
    """T1 (self-repo scoping): config.json is blocked ONLY inside the install."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.cfg = _base_config(self.tmp)
        config.set_config(self.cfg)

    def tearDown(self):
        _reset_config()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_config_json_blocked_only_in_install_path(self):
        if not HAVE_GIT:
            self.skipTest("git not available")
        install = Path(self.cfg["paths"]["install_path"]).resolve()
        # _is_self_repo() compares the active repo's resolved path to install_path;
        # active_repo() only honours a path that is a real git repo, so init both.
        _init_repo(install)
        other = self.tmp / "userproj"
        _init_repo(other)
        # Active repo == install: config.json is a self-repo secret -> blocked.
        config.set_active(str(install))
        self.assertIsNotNone(gitmod._commit_block_reason("config.json"))
        # Active repo elsewhere: config.json is a legitimate user file -> allowed.
        config.set_active(str(other))
        self.assertIsNone(gitmod._commit_block_reason("config.json"))
        # .env is universal -> blocked in either repo.
        self.assertIsNotNone(gitmod._commit_block_reason(".env"))


@unittest.skipUnless(HAVE_GIT, "git not available")
class ProtectedStageCommitTests(unittest.TestCase):
    """T1: staging a protected file is refused; force-add + commit is caught."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        config.set_config(_base_config(self.tmp))
        self.repo = self.tmp / "repo"
        _init_repo(self.repo)
        config.set_active(str(self.repo))

    def tearDown(self):
        _reset_config()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_stage_protected_refused(self):
        (self.repo / ".env").write_text("SECRET=1\n")
        code, r = gitmod.do_write("stage", {"file": ".env"})
        self.assertEqual(code, 200)
        self.assertFalse(r["ok"])
        self.assertEqual(r["error"], "protected")

    def test_normal_file_stages_ok(self):
        (self.repo / "ok.txt").write_text("hi\n")
        code, r = gitmod.do_write("stage", {"file": "ok.txt"})
        self.assertEqual(code, 200)
        self.assertTrue(r["ok"])

    def test_review_rejects_same_size_staged_replacement_and_changed_identity(self):
        name = "café + one.txt"
        file = self.repo / name
        file.write_text("first\n")
        _git(["add", "--", name], self.repo)
        before = gitmod.git_changes()
        self.assertEqual(before["staged"][0]["file"], name)
        file.write_text("other\n")
        _git(["add", "--", name], self.repo)
        after = gitmod.git_changes()
        self.assertEqual(before["staged"], after["staged"])
        for state in (before, after):
            if state is after:
                _git(["config", "user.email", "changed@example.org"], self.repo)
            code, result = gitmod.do_write("commit", {"message":"stale", "commitReview":state["commitReview"]})
            self.assertEqual(code, 409)
            self.assertFalse(result["ok"])
        self.assertEqual(gitmod.git_changes()["staged"], before["staged"])

    def test_unstage_before_first_commit_preserves_working_files(self):
        fresh = self.tmp / "empty"
        fresh.mkdir()
        _git(["init"], fresh)
        config.set_active(str(fresh))
        (fresh / "first.txt").write_text("staged\n")
        (fresh / "second.txt").write_text("other\n")
        _git(["add", "first.txt", "second.txt"], fresh)
        (fresh / "first.txt").write_text("newer edit\n")
        code, result = gitmod.do_write("unstage", {"file": "first.txt", "expectedRepo": str(fresh)})
        self.assertEqual(code, 200)
        self.assertTrue(result["ok"], result)
        self.assertEqual((fresh / "first.txt").read_text(), "newer edit\n")
        self.assertEqual((fresh / "second.txt").read_text(), "other\n")
        self.assertEqual([item["file"] for item in gitmod.git_changes()["staged"]], ["second.txt"])

    def test_force_added_protected_blocks_commit(self):
        (self.repo / ".env").write_text("SECRET=1\n")
        # The stage endpoint refuses, so force the index directly (simulating a
        # force-add path), then the commit guard must catch the staged secret.
        _git(["add", "-f", ".env"], self.repo)
        code, r = gitmod.do_write("commit", {"message": "oops"})
        self.assertEqual(code, 200)
        self.assertFalse(r["ok"])
        self.assertEqual(r["error"], "protected-staged")
        self.assertIn(".env", [b["file"] for b in r["protected"]])


class ServerControlTests(unittest.TestCase):
    """T5: pidfile-resolved status, _controllable refusals, self-kill guard."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        config.set_config(_base_config(self.tmp))

    def tearDown(self):
        _reset_config()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_pidfile_resolves_self_as_up(self):
        sid = servers.add_server({"name": "s1"})[1]["server"]["id"]
        servers._server_dir(sid).mkdir(parents=True, exist_ok=True)
        servers._pidfile(sid).write_text(str(os.getpid()))
        rec = servers._norm({"id": sid, "state": "managed", "match": {"by": "port"}})
        st = servers.compute_status(rec, {})
        self.assertTrue(st["up"])
        self.assertEqual(st["pid"], os.getpid())

    def test_controllable_refusals(self):
        # ignored / managed+self are refused; a plain managed server is allowed.
        self.assertIsNotNone(servers._controllable(servers._norm({"id": "a", "state": "ignored"})))
        self.assertIsNotNone(servers._controllable(
            servers._norm({"id": "b", "state": "managed", "self": True})))
        self.assertIsNone(servers._controllable(servers._norm({"id": "c", "state": "managed"})))

    def test_stop_server_refuses_to_kill_self(self):
        sid = servers.add_server({"name": "s1"})[1]["server"]["id"]
        servers._server_dir(sid).mkdir(parents=True, exist_ok=True)
        servers._pidfile(sid).write_text(str(os.getpid()))
        code, r = servers.stop_server(sid)
        self.assertEqual(code, 400)
        self.assertEqual(r["error"], "refusing to kill Layaider")


class TargetsAllTests(unittest.TestCase):
    """Device-wide targets-all read joins each repo's default target + connection."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        config.set_config(_base_config(self.tmp))

    def tearDown(self):
        _reset_config()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_targets_all_joins_connection(self):
        _, r = gitmod.do_sync("connection-save", {"label": "GH", "username": "me"})
        cid = r["id"]
        gitmod.write_targets_all({"/x/repoA": {"default": "t1", "targets": [
            {"id": "t1", "connectionId": cid, "owner": "me", "repo": "repoA",
             "branch": "main", "remoteName": "origin"}]}})
        code, r2 = gitmod.do_sync("targets-all", {})
        self.assertEqual(code, 200)
        a = r2["repos"]["/x/repoA"]
        self.assertEqual(a["connectionLabel"], "GH")
        self.assertEqual(a["default"]["owner"], "me")
        self.assertEqual(a["count"], 1)




class ReleaseControlsTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        config.set_config(_base_config(self.tmp))
        self.repo = self.tmp / "Test"
        _init_repo(self.repo)
        config.set_active(str(self.repo))

    def tearDown(self):
        _reset_config()
        shutil.rmtree(self.tmp,ignore_errors=True)

    def test_scheduled_retention_isolated(self):
        repo=str(self.repo)
        maintenance.backup(repo)
        localtools.configure(dict(action="schedule",hours=1,keep=1),repo)
        start=int(localtools.time.time())+1
        localtools.due(start)
        self.assertEqual(len(maintenance._backups()),2)
        localtools.due(start+5)
        self.assertEqual(len(maintenance._backups()),2)
        localtools.due(start+3601)
        names=[r["name"] for r in maintenance._backups()]
        self.assertEqual(len(names),2)
        self.assertEqual(sum(n.startswith("scheduled-") for n in names),1)
        localtools.configure(dict(action="schedule",hours=0,keep=7),repo)
        self.assertFalse(localtools.prefs()["schedules"])
        with self.assertRaises(ValueError):
            localtools.configure(dict(action="schedule",hours=1,keep=0),repo)

    def test_aider_only_for_opted_in_clean_copy(self):
        with mock.patch.object(storage,"read_blueprints",return_value=[{"name":"Demo"}]), \
                mock.patch.object(session,"aider_status",return_value={"active":False}), \
                mock.patch.object(session,"do_aider_launch",return_value=(200,{"ok":True})) as launch:
            localtools._auto_launch()
            launch.assert_not_called()
            localtools.configure(dict(action="autoAider",blueprint="Demo"),str(self.repo))
            localtools._auto_launch()
            launch.assert_called_once_with({"blueprint":"Demo"})
            (self.repo/"README.md").write_text("uncommitted")
            localtools._auto_launch()
            self.assertEqual(launch.call_count,1)
            self.assertIn("protect",localtools.prefs()["launch"])
            other=self.tmp/"Other"
            _init_repo(other)
            config.set_active(str(other))
            localtools._auto_launch()
            self.assertEqual(launch.call_count,1)

    def test_resolve_review_stale_and_stage_separate(self):
        p=self.repo/"README.md"
        branch=core.sh(["git","branch","--show-current"],cwd=self.repo)
        _git(["checkout","-b","other"],self.repo)
        p.write_text("other\n")
        _git(["commit","-am","incoming"],self.repo)
        _git(["checkout",branch],self.repo)
        p.write_text("local\n")
        _git(["commit","-am","local"],self.repo)
        with self.assertRaises(subprocess.CalledProcessError):
            _git(["merge","other"],self.repo)
        review=localtools.resolve(dict(name=p.name,action="conflict"),str(self.repo))
        self.assertEqual(review["ours"],"local\n")
        self.assertEqual(review["theirs"],"other\n")
        body=dict(action="resolve",name=p.name,stamp=review["stamp"],content="chosen\n")
        p.write_text("other edit")
        with self.assertRaisesRegex(ValueError,"changed"):
            localtools.resolve(body,str(self.repo))
        body["stamp"]=localtools.resolve(dict(name=p.name,action="conflict"),str(self.repo))["stamp"]
        with self.assertRaisesRegex(ValueError,"markers"):
            localtools.resolve(dict(body,content="<<<<<<< left"),str(self.repo))
        localtools.resolve(body,str(self.repo))
        self.assertEqual(p.read_text(),"chosen\n")
        self.assertIn(p.name,localtools.conflicts(str(self.repo)))

    def test_injected_install_commands_rejected(self):
        with mock.patch.object(localtools,"installers",return_value={"aider":["pipx","install","aider-chat"]}):
            with self.assertRaises(ValueError):
                localtools.install(dict(tool="aider",command="another program"))

    def test_dashboard_remote_target_confirmation_and_staleness(self):
        conn=dict(token="synthetic-only",id=3,revision="r",username="tester")
        write=[]
        def github(path, token, method="GET",data=None,headers=None):
            self.assertEqual(token,conn["token"])
            if method!="GET":
                write.append((path,method,data))
                return {}
            if "/git/ref/tags/" in path:
                raise github_ops.Problem(404,"missing")
            return {"/user":{"login":"tester"}, "/repos/me/demo":{"id":42},
                    "/repos/me/demo/branches/main":{"commit":{"sha":"a"*40}},
                    "/repos/me/demo/actions/workflows/100":{"state":"active","path":".github/workflows/mobile.yml"},
                    "/repos/me/demo/actions/runs/12":{"head_sha":"a"*40,"conclusion":"failure"},
                    "/repos/me/demo/pages":{"build_type":"legacy"}}.get(path,{})
        with mock.patch.object(github_ops,"target",return_value=("me/demo","main",conn)), \
                mock.patch.object(github_ops,"request",side_effect=github):
            view=github_ops.run({"action":"activity"},str(self.repo))
            self.assertNotIn(conn["token"],json.dumps(view))
            req=dict(view,action="dispatch",id=100,path=".github/workflows/mobile.yml",confirm=True)
            for bad in (dict(req,confirm=False),dict(req,revision="old"),dict(req,head="b"*40),dict(req,repoId=45)):
                with self.assertRaises(ValueError):
                    github_ops.run(bad,str(self.repo))
            self.assertFalse(write)
            github_ops.run(req,str(self.repo))
            github_ops.run(dict(req,action="retry",id=12,sha="a"*40),str(self.repo))
            github_ops.run(dict(req,action="pagesSwitch"),str(self.repo))
            github_ops.run(dict(req,action="draft",tag="v1.2.3"),str(self.repo))
            self.assertEqual([w[1] for w in write],["POST","POST","PUT","POST"])
            self.assertTrue(write[0][0].endswith("/workflows/100/dispatches"))
            self.assertTrue(write[1][0].endswith("/runs/12/rerun-failed-jobs"))
            self.assertTrue(write[-1][2]["draft"])
            self.assertFalse(write[-1][2]["prerelease"])


class IntegrityReviewTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        config.set_config(_base_config(self.tmp))
        self.repo = self.tmp / "repo"
        _init_repo(self.repo)
        config.set_active(str(self.repo))

    def tearDown(self):
        _reset_config()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def change(self, path, text):
        p = self.repo / path
        p.parent.mkdir(exist_ok=True, parents=True)
        p.write_text(text, encoding="utf8")
        return p

    def save(self):
        _git(["add","."],self.repo)
        _git(["commit","-m","test"],self.repo)

    def scan(self, scope="working"):
        return gitmod.integrity.Review().scan(scope)

    def test_minified_and_remembered(self):
        p=self.change("vendor/fflate.js","const x=1;"*120)
        self.change("icons.js","export default {}")
        r=self.scan()
        f=next(x for x in r["items"] if x["file"]=="vendor/fflate.js")
        self.assertEqual(f["level"],"info")
        self.assertEqual(next(x for x in r["items"] if x["file"]=="icons.js")["level"],"review")
        args=dict(kind="minified",scope="working",token=r["token"],id=f["id"])
        self.assertTrue(gitmod.do_write("integrity",args)[1]["ok"])
        self.assertEqual(self.scan()["items"][1]["decision"],"minified")
        p.write_text("const y=1;"*120)
        self.assertFalse(self.scan()["items"][1]["decision"])
        self.assertFalse(gitmod.do_write("integrity",args)[1]["ok"])
        self.save()
        self.assertEqual(self.scan()["items"],[])

    def test_index_not_working_and_requires_confirmation(self):
        p=self.change("app.js","f();\n"*200)
        self.save()
        p.write_text("// remaining functionality unchanged")
        _git(["add","."],self.repo)
        p.write_text("g();\n"*200)
        self.assertFalse(self.scan()["critical"])
        r=self.scan("staged")
        self.assertTrue(r["critical"])
        args={"message":"confirmed"}
        self.assertEqual(gitmod.do_write("commit",args)[0],409)
        args["integrityConfirm"]=r["token"]
        self.assertTrue(gitmod.do_write("commit",args)[1]["ok"])
        self.assertTrue(gitmod.integrity.Review().scan("push", r["base"],gitmod.integrity.Review().head)["critical"])

    def test_restore_worktree_only(self):
        p=self.change("service.py","print(1)\n"*100)
        self.save()
        p.write_bytes(b"")
        _git(["add","."],self.repo)
        r=self.scan()
        self.assertTrue(r["critical"])
        action=dict(id=r["items"][0]["id"],scope="working",token=r["token"])
        details=gitmod.do_write("integrity",dict(action,kind="details"))[1]
        self.assertIn("print",details["previous"])
        self.assertEqual(details["current"],"")
        self.assertTrue(details["history"])
        res=gitmod.do_write("integrity",dict(action,kind="restore"))[1]
        self.assertEqual(Path(res["backup"]).read_bytes(),b"")
        self.assertTrue(p.read_text().startswith("print"))
        self.assertTrue(self.scan("staged")["critical"])
        self.assertFalse(gitmod.do_write("integrity",dict(action,kind="restore"))[1]["ok"])

    def test_mass_deletion_and_conflicts(self):
        for i in range(5):
            self.change(str(i)+".js","f();\n"*400)
        self.save()
        for i in range(4):
            (self.repo/(str(i)+".js")).unlink()
        self.change("4.js","x();\n"*20)
        self.change("test.txt","<<<<<<< a\nfoo\n=======\nbar\n>>>>>>> b")
        r=self.scan()
        self.assertEqual(len(r["project"]),2)
        self.assertIn("Unresolved conflict",[x["title"] for x in r["items"]])
        self.assertIn("Large reduction",[x["title"] for x in r["items"]])
        self.assertEqual(sum(x["after"] is None for x in r["items"]),4)

    def test_trust_never_hides_empty_or_protected(self):
        self.change("vendor/test.js","run()")
        self.change(".env","secret")
        r=self.scan()
        self.assertEqual(len(r["items"]),1)
        key=r["items"][0]["id"]
        gitmod.do_write("integrity",dict(kind="folder",scope="working",token=r["token"],id=key))
        self.assertEqual(self.scan()["items"][0]["decision"],"trusted")
        _git(["add","vendor"],self.repo)
        _git(["commit","-m","vendor"],self.repo)
        self.change("vendor/test.js","")
        self.assertFalse(self.scan()["items"][0]["decision"])
        self.assertTrue(self.scan()["critical"])



class TermuxSetupTests(unittest.TestCase):
    def setUp(self):
        import termux_setup as tx
        self.tx=tx
        tx._pending=tx._last=None
        self.addCleanup(setattr,tx,"_pending",None)
        self.addCleanup(setattr,tx,"_last",None)
        folder=tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.home=Path(folder.name)
        self.properties=self.home/tx.PROPS
        self.properties.parent.mkdir()
        self.old=b"# allow-external-apps=true\r\ncolor=blue\r\n allow-external-apps : false\r\nallow-external-apps=false"
        self.properties.write_bytes(self.old)
        self.root=self.home/"service"
        (self.root/"src").mkdir(parents=True)
        for f in ["main.py","src/vault.py","src/update.py","src/offline.py"]:
            (self.root/f).write_text("pass\n")
        (self.root/"config.json").write_text('{"server":{"host":"127.0.0.1","port":7070}}')
        self.launch=self.home/".local/bin/layaider-start"
        reload=mock.patch.object(tx.subprocess,"run")
        self.reload=reload.start()
        self.addCleanup(reload.stop)

    def run_action(self,action="setup",port=7070):
        return self.tx.configure(self.home,action,"termux","service",port)

    def test_repair_is_repeatable_and_restore_preserves_settings(self):
        self.run_action()
        new=self.properties.read_bytes()
        self.assertEqual(new,b"# allow-external-apps=true\r\ncolor=blue\r\nallow-external-apps=true\r\n")
        self.assertIn("# Layaider termux service 7070",self.launch.read_text())
        self.assertEqual(self.launch.stat().st_mode & 0o777,0o700)
        self.assertTrue((self.home/".local/share/layaider-maintain/offline.py").is_file())
        self.launch.unlink()
        self.run_action()
        self.assertTrue(self.launch.is_file())
        self.run_action("restore")
        self.assertEqual(self.properties.read_bytes(),self.old)
        with self.assertRaises(ValueError):
            self.run_action("restore")

    def test_toggle_and_missing_file_restore(self):
        self.properties.unlink()
        self.run_action("enable")
        self.assertEqual(self.properties.read_bytes(),b"allow-external-apps=true\n")
        self.run_action("restore")
        self.assertFalse(self.properties.exists())
        self.run_action("disable")
        self.assertEqual(self.properties.read_bytes(),b"allow-external-apps=false\n")
        self.assertFalse(self.launch.exists())

    def test_dont_overwrite_later_user_edit(self):
        self.run_action()
        self.properties.write_bytes(b"other=changed")
        with self.assertRaises(ValueError):
            self.run_action("restore")
        self.assertEqual(self.properties.read_bytes(),b"other=changed")

    def test_reject_link_invalid_port_and_complex_file(self):
        with self.assertRaises(ValueError): self.run_action(port=7071)
        with self.assertRaises(ValueError): self.tx.property_bytes(b"other=text\\\ncontinued",True)
        self.assertFalse(self.launch.exists())
        self.properties.unlink()
        self.properties.symlink_to(self.root/"main.py")
        with self.assertRaises(ValueError): self.run_action()
        self.assertEqual((self.root/"main.py").read_text(),"pass\n")

    def test_rollback_mid_write_failure(self):
        write=self.tx.write
        def fail(p,*args):
            if p==self.properties: raise OSError("disk full")
            return write(p,*args)
        with mock.patch.object(self.tx,"write",side_effect=fail), self.assertRaises(OSError):
            self.run_action()
        self.assertFalse(self.launch.exists())
        self.assertFalse((self.home/self.tx.STATE/"properties.json").exists())
        self.assertEqual(self.properties.read_bytes(),self.old)

    def test_code_is_short_lived_single_use_rate_limited_and_action_bound(self):
        import re
        messages=[]
        def post(t,action="setup",**body):
            return self.tx.approve(dict(operation=action,**body),self.home,"service",7070,messages.append,t)
        def request(t):
            self.assertEqual(post(t),{"ok":True,"waiting":True})
            return re.search(r"\b[0-9]{8}\b",messages[-1]).group()
        code=request(1)
        with self.assertRaises(ValueError): post(2)
        with self.assertRaises(ValueError): post(3,"disable",code=code)
        with self.assertRaises(ValueError): post(4,code=code)
        code=request(21)
        with self.assertRaises(ValueError): post(22,code="00000000" if code!="00000000" else "11111111")
        with self.assertRaises(ValueError): post(23,code=code)
        code=request(41)
        with self.assertRaises(ValueError): post(161,code=code)
        with self.assertRaises(ValueError): post(162,shell="invalid")
        self.assertEqual(self.properties.read_bytes(),self.old)
        code=request(181)
        self.assertTrue(post(182,code=code)["ok"])
        with self.assertRaises(ValueError): post(183,code=code)
        self.assertTrue(self.launch.exists())


if __name__ == "__main__":
    unittest.main(verbosity=2)
