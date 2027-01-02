# Layaider setup

These instructions are for the optional Python dashboard and shell tools on Android.
You can run them directly in Termux. Debian remains an option for existing users.

## Android guided server setup

Open **Server setup** from Home, Servers or Updates. Phone repositories work without Termux. Leave startup off if you only need local Git.

1. Install and open [Termux](https://github.com/termux/termux-app#installation) once. Use a current build with command results. In Layaider, check the installation folder and port under **Configure profile**. The default is native Termux, ~/layaider-service and 127.0.0.1 on port 7070. Select Debian only if it is already installed in proot-distro.
2. Choose **Set up automatically**. Android asks for permission to run commands in Termux. With permission denied, use **Android permissions** to review it or continue manually.
3. For first use, read the command, press **Copy and open Termux**, paste it into a regular Termux shell and press Enter. Use a second shell tab if a server already occupies the current one. The command installs missing packages, verifies the stable release size and SHA-256 digest for a new installation, prepares both private launchers and sets allow-external-apps=true. It preserves existing service code and config. It starts the server if the port is free.
4. For a compatible foreground server running directly in Termux, read the eight-digit code in that terminal and enter it in Layaider within two minutes. This path can repair both launchers and change the setting without a paste. Approve only the operation and installation you requested. An older service, a background process or a Debian session can use the command instead.
5. Return to Layaider and use **Test access** if the automatic check has not finished. Check the running service matches the saved profile. If it differs, inspect **Installation details**, use the running installation where appropriate and repair the launchers. The startup log is ~/.local/state/layaider.log. The server update and the APK update are separate.

**External command access applies across Termux.** Every app you grant the Android command permission can run commands with Termux access, including access to private files. Grant it only to trusted apps. Layaider uses a fixed diagnostic and the private layaider-start and layaider-maintain launchers. Review your installation and launchers before enabling automatic startup.

### Alternatives, repair and undo

- **Repair and alternative setup** includes enable-only, disable and restore commands. With an accessible Termux document provider you can select the existing ~/.termux/termux.properties instead. This edits the setting only. If the picker hides that folder, use the command. Run termux-reload-settings in Termux if needed, then test again.
- **Stop automatic startup** leaves the current process alone. To revoke Layaider access, use Android permissions. **Disable for all apps** affects every external Termux client.
- Restore from the same method that changed the file. The command and foreground server share the last backup under ~/.local/state/layaider-integration. The file picker stores its own backup in private app storage. Restore stops when the current contents no longer match the last write. Restore changes Termux settings only. It keeps packages, service files, launchers and repositories.
- Automatic startup is opt-in. After verification, choose to start when stopped, check stable releases or prepare an update for review. Installing a prepared update requires your approval.

See [Termux command permissions](https://github.com/termux/termux-app/wiki/RUN_COMMAND-Intent) for platform requirements.

## 1. Prerequisites

Install Python 3.9+, Git, Bash and tmux. Encrypted storage on Termux and Linux needs libsodium. Windows uses the built-in user credential protection API.
The AI engine is separate (see section 5).

### Direct Termux setup

For a fresh phone, run the following in the regular Termux shell. These commands
install the service in its own directory and leave existing Debian files alone.

```sh
pkg update
pkg install python git tmux bash openssh libsodium
git clone https://github.com/layaiderdev/Layaider.git "$HOME/layaider-service"
cd "$HOME/layaider-service"
python3 main.py
```

On first run, accept the installation and repository paths or choose your own.
After setup exits, start the service with the following commands. You can repeat
these two commands whenever you reopen Termux.

```sh
cd "$HOME/layaider-service"
python3 main.py
```

Open the address printed by the service, normally `http://127.0.0.1:7070`. Stop
any older service using the same port first. Skip ahead to section 4.

**Repository location.** New Termux setups use `~/Layaider/Repositories` in
Termux's private home. Each project has its own folder. In the service dashboard,
typing `Sample` for a new repository, an existing project or a clone uses
`~/Layaider/Repositories/Sample`. You can still select an explicit full path.
Saved workspace choices stay in place. If the service itself is installed at
`~/Layaider`, the default workspace becomes `~/Layaider-Repositories` to keep
projects outside the service's own Git tree.

**Moving from Debian.** Clone projects that are up to date on GitHub into the
new workspace. For projects with unpublished changes, first back up each
complete repository from Debian, including its hidden `.git` directory, and
copy it into a separate new project folder. Check `git status`, the latest
commit and the remote in each copy before retiring the old environment.
Recreate saved connections in Termux. The old device file can contain Debian
paths, so leave it in place. Keep live Git working trees in Termux's private
home and use shared phone storage for transfers. The Android app and Termux
have separate private storage.

### Optional Debian / proot setup

To use Debian instead, run these commands in the regular Termux shell on a
fresh installation. Existing Debian users only need the login command.

```sh
pkg install proot-distro
proot-distro install debian
proot-distro login debian
```

Continue inside the Debian shell.

```sh
apt-get update
apt-get install -y python3 python3-venv git tmux libsodium-dev
```

Verify:

```sh
python3 --version
git --version
tmux -V
```

## 2. Get the code

Place Layaider where you want it to live (the install path you will confirm at
first run, e.g. `~/layaider`). Clone the repository:

```sh
git clone https://github.com/layaiderdev/Layaider ~/layaider
cd ~/layaider
```

(Or clone your own fork, or just copy the files into `~/layaider` by hand.) To
update an existing install later, pull the latest from inside the install dir:

```sh
cd ~/layaider && git pull
```

## 3. First-time initialization

```sh
python3 main.py
```

On first run Layaider has no `config.json` yet, so it runs the interactive
setup and then exits. Press Enter to accept each default.

1. **Installation root** defaults to the directory containing `main.py`.
2. **Debian/proot root** defaults to `/`. Direct Termux skips this question.
3. **Managed Git workspace** defaults to `~/Layaider/Repositories` in direct
   Termux or `~/layaider-projects` for the Debian flow.

What it does:

- validates each path (read/write test) and creates the workspace directory;
- in developer mode, if Layaider is nested inside another Git repository (including a root
  checkout at `/`), appends an isolation block to that repo's `.gitignore` so it
  never tracks Layaider's tree;
- writes `config.json` and prints a summary.

You can re-run setup later with:

```sh
python3 src/config.py --force
```

## 4. Start the server

```sh
python3 main.py
```

It prints the URL and the active repo. Open it in your device browser:

```
http://127.0.0.1:7070
```

Layaider binds to `127.0.0.1` only. To reach it from another device, put it
behind your own authenticated reverse proxy or an SSH tunnel — do not change the
bind address to `0.0.0.0`.

To run it in the background so it survives closing the terminal, start it in its
own `tmux` window, or use the in-UI "restart" control once it is running.

## 5. Choose an AI engine

Layaider runs aider through its **native adapter** — it builds the aider
invocation itself from your blueprint: models and options come from a generated
`.aider.conf.yml` in the repo, flags and files are passed on the command line,
and the launcher decrypts provider credentials into the child environment. The tmux handoff file under the private state directory is encrypted. Keep secrets out of blueprint flags and command arguments.

Aider is optional. Its Python dependencies can be difficult to build directly
on Android. Repository management and GitHub sync work without Aider.
For installation see the official instructions at
`https://aider.chat`; commonly:

```sh
python3 -m pip install aider-chat
aider --version
```

In the UI's **aider** tab you configure: model strings, role models
(architect / editor / weak) as a **blueprint**, API **keys** (stored at
`~/.layaider/aider/keys.list`, encrypted), optional flag sets, and
files to add to context. Launch a blueprint from the **Live** tab; the session
runs in a background `tmux` session named by `session.name` (`la-aider`). You
can attach a terminal to watch it directly:

```sh
tmux attach -t la-aider
```

## 6. Managing services and servers

Internal servers and services are managed natively from the **Servers** tab — add,
start/stop/restart, discover what's listening (with the listening socket's owner
PID for live status), set health checks, and pin status to the header. Layaider
keeps its own registry at `~/.layaider/servers.json` and never reads or writes any
other tool's configuration. (There is no `project_hooks.py` — that earlier coupling
has been removed.)

The **Bashrc** tab edits `~/.bashrc` directly: every save is syntax-checked with
`bash -n` and snapshots the current file onto a rolling 5-slot backup queue under
`~/.rcman_backups/` (plus manual snapshots), so you can view, diff, and restore.

## 7. config reference (two files)

Config is split into **two files** so the same install runs unedited on Windows, WSL,
and the phone:

- **`config.json`** — the **project config**, in the install dir. Device-agnostic
  settings + the repo **roster**. Travels *with* Layaider between your devices.
- **`~/.layaider/device.json`** — the **device config**, a local *cookie*: this
  machine's paths, shell, label. **Never copied** — each device generates its own.

### `config.json` (travels)

```jsonc
{
  "version": 3,
  "server": {
    "host": "127.0.0.1", "port": 7070,
    "allowed_hosts": []              // extra Host names to accept (reverse-proxy only)
  },
  "session": {
    "name": "la-aider",             // tmux session name
    "engine": "aider"               // native aider adapter
  },
  "scan": { "stub_max_lines": 2, "stub_exts": [".js", ".mjs"] },
  "identity": { "name": "", "email": "", "github_user": "" },
  "repos": {
    "scan_depth": 2,                // how deep to scan the workspace for repos
    "list": [                       // the roster: one entry per PHYSICAL project,
      {                             // with its access path per environment
        "id": "dreamblob-3f9c",
        "name": "DreamBlob",
        "paths": {                  // same files, reached differently per device
          "windows-laptop": "Z:\\root\\DreamBlob",
          "linux-phone":    "/root/DreamBlob"
        }
      }
    ]
  }
}
```

### `~/.layaider/device.json` (local, never copied)

```jsonc
{
  "env": "windows-laptop",          // this device's id: <platform>-<hostname>
  "label": "",                      // optional friendly name (click the env chip to set)
  "paths": {
    "install_path": "",             // Layaider source root on THIS device
    "debian_base_path": "/",        // proot/Debian root filesystem
    "git_workspace_root": "",       // default managed-projects directory
    "state_dir": "~/.layaider"      // owned state (keys, history, live log)
  },
  "session": { "shell": "bash -lic" }  // this device's shell wrapper for PATH
}
```

The device is *configured* once its `install_path` is set (filled at first run).
`git_workspace_root` is optional — a repository is chosen **after the page loads**, not
at launch. A project reached at different paths on different devices (e.g. via a mounted
drive) is **one** roster entry with a path per environment; a project only present in
one environment shows greyed ("not on this device") until you link a local folder to it.

## 8. Run the tests

The full runner validates a build end to end — environment/tools, Python syntax,
backend import smoke, JS syntax, and the guardrail unit suite — with a single
PASS/FAIL banner (it writes a log to `tests/results/`, which is gitignored):

```sh
bash tests/run.sh
```

Tip — run it from anywhere with an alias that also drops you into the install dir
first. Replace `~/layaider` with your install path. Add to `~/.bashrc`:

```sh
alias laytest='cd ~/layaider && bash tests/run.sh'
alias laycheck='cd ~/layaider && bash scripts/public_check.sh'
```

To run just the unit suite directly:

```sh
python3 tests/test_security.py
```

Expect the path-validation, repository-discovery, `.gitignore`-guardrail, init,
secret-handling, session-lifecycle, and server-registry checks to pass.
git-dependent and tmux-dependent tests skip automatically if those tools are
missing.

## 9. Troubleshooting

- **UI loads but assets 404** — confirm `public/` sits next to `main.py`; the
  static engine only serves `<install>/public`.
- **Launch says "blueprint not ready"** — the blueprint references a provider
  whose API key is not set; add the key in the aider tab. Local/keyless models
  still need a (possibly dummy) key entry — see `docs/LOCAL_MODELS.md`.
- **Session dies instantly** — the engine binary is not on `PATH` in a login
  shell; confirm `aider` runs in a fresh `bash -lic` shell.
- **Permission error writing the parent `.gitignore`** — Layaider is nested in a
  repo whose root you cannot write (e.g. `/`); add the isolation lines manually
  or move Layaider out of that tree.

## 10. Release checklist (for publishing a fork)

- Layaider is licensed under Apache-2.0 (`LICENSE`); update the copyright line to
  your name/org if you fork.
- Run the full suite on-device: `bash tests/run.sh` (alias `laytest`) — or the
  lighter `python3 tests/test_security.py`.
- Confirm no secrets/personal data are committed — run `bash scripts/public_check.sh`
  (alias `laycheck`). `config.json` carries no keys, and `~/.layaider` (state,
  keys) lives outside the repo.

## GitHub and Git sync

Use [GitHub setup and sync](GIT_SYNC.md) to connect a local repository, clone,
create a GitHub repo, or review updates between devices. The guide also covers
publishing changes from a downloaded ZIP while preserving Git history.

## Install a Layaider update

See [Update Layaider on Android](UPDATES.md) for local ZIP, extracted folder,
GitHub update and recovery steps.

## Credential storage

Install the matching update on each device. Keep the original Android application data, Windows profile, Termux home or Debian home. Open **Setup & recovery → Health & backups** to check storage, then try a fetch with each account. Saved secrets are scoped to the selected installation. Never paste a token into a remote URL, project notes, launch arguments or a setup profile.

| Location | Saved material and protection |
| --- | --- |
| Android phone | Named GitHub tokens use AES-GCM and Android Keystore. Install the signed update over the existing APK. Clearing app data removes connections and private local Git history. |
| Chrome installation | The pairing token uses AES-GCM and a non-exportable Web Crypto key in IndexedDB. The PC retains a verifier. Browser storage access is necessary. A new pairing invalidates the previous browser token. |
| Windows server | User-scoped Windows DPAPI protects Git credentials, provider keys, saved environment values and the server control credential. Keep the Windows user profile. |
| Termux and Debian services | libsodium XChaCha20-Poly1305 uses a private key at ~/.local/share/layaider-credentials/master.v1. Keep that key private, outside repositories and separate from server state backups. Each environment has its own home. |

The service migrates the connection store, provider key list and managed environment settings. If migration fails, a previous unencrypted file can remain on disk. Install libsodium if needed, correct ownership and permissions and retry migration. New saves never fall back to plaintext. An old backup or an existing Git credential helper is outside this migration. Rotate previously exposed tokens on GitHub. An older version cannot read the new encrypted stores.

Encryption protects stored data. A program running as you, or code running in an authorised browser session, can still use an unlocked connection. Keep the dashboard on a trusted loopback address. Use separate identities for different scopes. If a token expires, replace the token on its original connection. Forgetting it locally does not revoke it at GitHub. When moving devices, enter the token again under the new account. Exported setup JSON carries only device preferences.

## Startup and recovery

Use **Tools → Open setup → Configuration** to choose a service folder, workspace, port and model. Review the generated steps before running them. Setup saves a reusable profile. Changes to an existing server still use its own Settings. Android launch is optional and runs only the installed ~/.local/bin/layaider-start script in Termux. Install the launcher from Startup first. The Termux app needs command access enabled for that button. Use manual startup instead if you prefer. Termux:Boot is optional. Service logs are under ~/.local/state/layaider.log. The startup tab also shows managed service results, prerequisite ordering and retry controls. Launch Aider in Live or opt into service startup for a reviewed repository and blueprint. Automatic startup is off by default and skips dirty repositories.

Git bundles are stored in the private state directory under git-backups. These are local copies of committed Git history. Restore uses a new workspace folder and keeps the backup as a local remote named backup. Connect an origin and review it before publishing. Copy uncommitted files, external Git LFS content and submodules separately. No backup is sent to GitHub. Schedule backups per repository while the service runs. Retention applies to that schedule after a verified backup. Manual bundles stay in place. The conflict editor lets you compare Git stages and edit supported text files. Inspect the result, stage the file and continue the operation separately.

In **GitHub**, refresh the selected server target and check the account, branch and commit. A saved HTTPS connection can inspect jobs, rerun failures and dispatch supported workflows. Review each write. Grant Actions write access for workflow actions, Pages write access for changing an existing site's source or Contents write access for draft releases. GitHub may omit token scopes or expiry. Layaider's own releases always use the stable workflow. On other projects, review draft tags, release notes and the target commit before publishing.

Configuration transfers cover device preferences only. Use a passphrase of at least 12 characters for encrypted exports and keep it separately. Reconnect accounts on the receiving device. For supported dependency installs review the proposed command. If the host lacks the required package manager or permissions, follow the manual steps.
