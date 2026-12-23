# Layaider

The [signed Android app](android/README.md) manages project folders, edits files and
syncs working files with GitHub directly on your phone. Choose **Open repositories**
and select **Documents** for the default `Documents/Layaider/Repositories` location.
Follow [the workspace guide](docs/ANDROID_WORKSPACE.md) to copy projects from a laptop
or migrate from Debian. No separate server is needed for this mode.

## Optional development dashboard

For local Git history, shell sessions and AI-assisted coding, the Python
dashboard runs directly in Termux, in an existing Debian installation or on
a Linux computer. Choose your own AI engine for assisted coding.

Layaider gives you, over a phone-friendly web UI on `127.0.0.1`:

- a git tool (status, history, diff, commit, branch) plus a **Sync** tab, with
  reusable **Connections** (host credentials + commit identity) and per-repo
  targets, and a **Repository** manager (switch / add / create / de-init repos);
- a files browser confined to the active repository;
- an AI coding session (aider) hosted in a background `tmux` session that keeps
  running when the browser tab is suspended, with a resumable live log;
- a native **server manager** (discover / watch / manage internal servers with
  live status + health) and host/process monitoring;
- a **bashrc manager** (edit `~/.bashrc` with rolling backups + `bash -n`-checked
  saves) and, in developer mode, a read-only diagnostics panel;
- a **security scanner** (Security tab) that scans a repository for your own
  personal details and generic secret/key patterns before you publish it —
  configurable, per-repo authorized, and run entirely on-device;
- a global quick switcher (Ctrl/Cmd-K) for pages and repos.

Stack: Python 3 standard library only (server, routing, git, sessions, storage)
plus a dependency-free vanilla JS/CSS frontend. No frameworks to install.

## Start the optional service

```sh
cd ~/layaider
python3 main.py          # first run: answer the setup prompts, then it exits
python3 main.py          # starts the server
```

Open `http://127.0.0.1:7070` in your device browser.

Full instructions: [`docs/SETUP.md`](docs/SETUP.md).
Local model endpoints: [`docs/LOCAL_MODELS.md`](docs/LOCAL_MODELS.md).

## Signed Android releases

The app checks GitHub for stable APKs. A matching service ZIP is available for
people running the optional dashboard. See [Android signing, release and installation](android/README.md).

Use the full source tree including the hidden `.github` folder for the first
workflow setup. Releases run manually from the default branch.

## Harbour update · 2026.12.23.1

Use [the Android update guide](docs/UPDATES.md) to install a complete ZIP or folder.
The [Harbour guide](docs/HARBOUR.md) covers navigation, notifications and colours.
For accounts, empty repositories and moving between devices, see
[GitHub setup and sync](docs/GIT_SYNC.md).

## Layout

```
layaider/
├── main.py              entry point (config check, first-run init, server)
├── config.example.json  config template (copied to config.json on first run)
├── LICENSE              Apache-2.0
├── src/                 core, git, session, storage, servers, bashrc, api, config
├── public/              frontend assets (index.html, ui-kit.js, app.js, style.css)
├── scripts/             validate.sh, public_check.sh (release-readiness scanner)
└── tests/               run.sh (full runner), test_security.py (stdlib unittest)
```

`config.json` is generated on first run (gitignored).

## Tests

```sh
bash tests/run.sh                 # full: env + Python/JS syntax + import + the suite
python3 tests/test_security.py    # just the guardrail suite
```

stdlib `unittest`, no install required. git-dependent and tmux-dependent tests
skip automatically when those tools are absent. `bash scripts/public_check.sh`
scans for personal data / secrets before publishing a fork.

## Security model

- Binds to `127.0.0.1` only — never `0.0.0.0`. A Host-allowlist + Origin/Referer
  check on every request blocks DNS-rebinding and cross-site requests; reverse-proxy
  hosts are added to `server.allowed_hosts` in `config.json`.
- All filesystem access is confined to the active repository (or `/public` for
  static assets) by a strict `safe_path` boundary check; path traversal,
  absolute paths, and symlink escapes are rejected.
- All process execution uses `subprocess` argument arrays with `shell=False`; git
  remote URLs are scheme-validated (no `ext::` transport-helper command execution).
- API keys are stored in `~/.layaider/aider/keys.list` at mode `0600` and are never
  written to `config.json` or passed on a command line; a never-commit denylist
  refuses credential files (`.env`, `*.pem`/`*.key`, `id_rsa`, `.netrc`, …).

## License

Licensed under the **Apache License 2.0** — see [`LICENSE`](LICENSE). It is
permissive (run, modify, and redistribute freely), with an explicit patent grant
and an explicit statement that it grants no trademark rights.

