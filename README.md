# Layaider

## Layaider 2027.01.02.3

### Android server setup

Go to **Home → Server setup → Set up automatically**. You can also open Server setup from Servers or Updates. Review the profile, approve Android command access, then paste the prepared command once in a regular Termux shell. A compatible foreground server can offer a single-use code instead. Come back to check both launchers and the server. Existing service installations keep their version until you review and apply a server update.

External command access in Termux affects all apps granted the command permission. Enable it only if you trust those apps. Phone Git works offline with it disabled. See [setup, repair and how to revoke access](docs/SETUP.md#android-guided-server-setup).

### Follow a notification

Use the arrow buttons under a notice to open the relevant screen. Layaider expands the section, scrolls to the control and marks it with a dashed outline. A shortcut never runs a Git operation. Inspect the selected copy and confirm the operation in the usual way.

When a pull stops because of pending work, choose **Review commit**, **Stash changes**, **Move files** or **Safe rebase**. Move / rename works inside the working copy. Use a file manager to move an untracked file outside the repository. Moving a tracked file leaves a Git change.

If the state has changed since a notification arrived, check the current copy and available actions before continuing.

### Managing this copy

Use **Repositories → Manage** on a specific row, or **Manage copy** on Home, Git, Files or Sync. Pick an operation and confirm it. The location on the confirmation identifies the only copy that will change. Export important work first. On Android, use both **Export ZIP** for current files and **Export Git bundle** for committed history, branches and named stashes.

| Action | Effect |
|---|---|
| Forget | Hide from automatic scans. Keep the original folder and history. |
| Deinitialise Git | Retain files. Detach local history into the recovery bin. Android also detaches the saved destination and local snapshots. |
| Remove local copy | Park the entire folder in local recovery and free up its original name. |
| Restore | Return a recovery item without replacing another checkout. |
| Erase | Permanently delete a recovery item after confirming its original folder name. This is a filesystem deletion with no secure-erasure guarantee. |

Open **Repositories → Recovery bin** on the same device and storage location to restore or erase. Recovery uses local storage. An Android archived folder has a generated name starting with `Layaider-removed-`. Server copies use a hidden sibling directory starting with `.layaider-recovery-`. Leave these directories in place. Recovery is separate from an exported backup. Clearing app data can remove Android history and the recovery index.

Whole folder removal is limited to directly managed workspace folders on the server and writable Android external-storage folders with rename and deletion support. Use Git's own tools for linked worktrees, submodules and shared object stores. Chrome browser projects are managed from **Recent projects**. Deleting a browser project removes its browser snapshots and browser-only files. None of these actions deletes another device's copy or a GitHub repository.

### Trusted devices and offline handover

Open **Trusted devices** from Home or the menu. Sign in, check the device fingerprint on both screens and approve only your own device. Vault membership lets approved devices decrypt credentials you chose to share. Device reports are dated snapshots. Local-only projects are excluded. Revocation rotates the vault key. Revoke any credentials already copied to a lost device at their provider too.

Use **Repositories → Import Git bundle** on Android to preview a full Layaider v2 bundle and restore into a new folder. Verify the source and protect the bundle like a private backup. It can contain private material in older commits. Only the committed files at the selected branch tip are checked out. Review and transfer unfinished work separately. The phone accepts up to 32 MiB of packed history, with additional object, path and working file limits. Use desktop Git for incremental bundles, tags, unsupported references or larger projects.

LAN discovery, direct network Git transfers, a primary Git host and remote removals remain separate development stages. No network listener is added. The device catalogue shows account membership, not physical proximity.

### Android installation and maintenance

Choose **Updates** on Home, or **More → Installation & updates**. The Android package and Python service update independently. Fresh guided setup uses a verified stable service download. Existing service paths are preserved.

- **Server running** — choose **Installation details** to check the actual runtime, port, service folder and workspace. Review a stable update or a trusted ZIP or folder accessible to the service. Confirm **Install and restart**. Leave the dashboard open to verify the restart. On older services, check the existing server controls or use stopped maintenance.
- **One-time setup** — configure the actual environment and paths, then use **Install launchers**. Run the generated commands in regular Termux after reviewing them. Reinstall both launchers after changing the profile. The APK needs Termux command permission and Termux's external-app setting for launch buttons. Manual commands remain available.
- **Server stopped** — use **Start server** or **Open updater in Termux**. Finish Aider and stop the relevant service before applying stopped maintenance. Review the destination and files in Termux before entering `INSTALL`. The updater also supports choosing a release tag, a trusted local source and rollback.
- **On open** — leave the service alone, offer to start, or explicitly enable automatic launch after verifying the profile. New versions always require approval before installation. Disconnecting turns off automatic start.

### Shared workspace

Windows, Android and the paired Chrome app now open the same workspace. The repository picker stays beside the page title. **More** opens account, service and application tools. Windows server controls are on Home and under Layaider servers. Use **Updates** to check the installed Windows version or review a local installer.

- **Standard**, **Review** and **All actions** change the details shown. Expanding a review leaves the selected files alone. Settings lets you change the default, remember sections, choose display density and reorder the six destinations.
- Open **Git** for Changes, History, Branches, Stashes and Recovery. Checked working files are included. Any existing staged changes take priority. Review the staged versions or unstage to choose another set. Select **Stage sections** on a modified text file to stage selected hunks on the service. Ignored files require separate approval.
- **Sync** recommends a step based on the current working copy. Press **Check GitHub now** to check the branch tip, then fetch when prompted. Review incoming and outgoing commits before transferring. Pushing existing commits leaves pending edits on the current device.
- Use the top-right profile for GitHub credentials and commit identity. Use **Layaider account & devices** for the encrypted vault. Copies with the same GitHub destination remain independent. A shared service tool may require a separate, confirmed change to the shared repository.
- The offline Chrome workspace supports files and snapshots. Git and Sync require a paired service. Phone folders use the app’s Git storage. Full index operations, patch staging and history edits require a service checkout.

See [the workspace guide](docs/HARBOUR.md) for the release checks and recovery options.

### Reliability and recovery

- Verify a connection without closing an open draft. Save skips unchanged files and preserves Windows line endings. Mixed endings require a choice. Activity keeps a record of interrupted writes.
- On the phone, **Fetch to compare** means GitHub has moved since the last complete comparison. Fetch before relying on the counts. Manual push preview is still available.
- On the server, selective stash and discard use a temporary Git index. Review the actual staged, working and untracked paths before restoring a stash. Workbench tracks executable changes on POSIX systems.
- Preview service updates on the branch you plan to update. Commit or stash local service edits before using a local folder or ZIP. Manual recovery restores source and preserves current configuration. Compare the saved files under the job’s `backup-config` folder separately if needed.
- Chrome's **Recent projects** checks for newer revisions before removal and offers JSON export for browser-only projects. Export includes saved snapshots. Keep these files private.
- The Windows dashboard and tray reuse the last successful daily result. **Check now** requests a manual check. The unsigned Windows installer still needs user confirmation. Android distinguishes installer handoff, cancellation and completion.
- The vault uses a two-step renewal. Renewal requires the 2027.01.01.1 or later Worker. No Worker deployment is needed just for the shared interface. Existing devices, account database and TOTP secret remain in place. See [account rollout](docs/ACCOUNTS.md).

### GitHub checks and Activity

- **Sync → Check GitHub now** checks one working copy. **Repositories → Check all** looks across the available copies. Expand **Check by location** to check just the phone, just the server or only the local tracking state. A status check never applies files. Use Fetch when the branch moved and a full comparison is needed.
- The workspace checks GitHub on demand. You can enable hourly checks for individual linked copies in Sync. The advanced server dashboard also offers **Check all on GitHub** and an optional automatic check, off by default. Eligible server results refresh after 30 minutes with a saved connection or 60 minutes without one while the dashboard is active. Local status refreshes can occur independently. Local-only copies skip the remote checks.
- Repeated manual checks reuse recent results for one minute. Server checks share results for matching connections and branches, use conditional requests where possible and pause near quota exhaustion. The server and Android apply GitHub retry windows independently. There is no global quota shared across devices. Git transfers, sign-in and validating an installation are separate actions. A timestamp or last fetch is not a guarantee that GitHub is still current.
- **Updates** checks stable releases separately. The Windows tray and Android app normally check daily when enabled. Idle service release checks share a six-hour cache. A manual request can refresh it after one minute. Installation verifies the release again.
- Tap the **Activity** pulse in the header for current operations, time spent, steps and recent results. Expand a task to hide one run, snooze, mute by type or working copy, or request a completion alert. Under **Muted activities & preferences** reset individual rules. A mute does not stop work or clear an error. Alerts stay in the app. Use **Stop after current step** on a running dashboard scan to skip remaining copies.
- Keep the app open while work runs. You can leave the page during a dashboard scan or approved push. After interruption, check the branch and local state before repeating a write. Activity does not automatically replay transfers. History is capped at 80 entries in the current tab, with a separate interruption marker for the Android workspace. Clear history from Activity. Developer timing exports omit repository names, file contents and request data.

### Review, sync and combine connections

Git starts with the selected changes and commit message. Expand **Review files** to leave edits for later or ignore new files. Open the file options for history, stash and recovery. Leaving a file keeps it on disk. An existing staged change stays staged until you unstage it on the server. Review the staged set before committing.

**Push commits** publishes committed history only. Save pending edits with a commit before relying on GitHub as a backup. **Safe rebase** saves pending work locally before replaying commits. A phone rebase requires linear, supported history and stops on conflicting file changes. On a server, resolve or abort any paused rebase before restoring the retained stash. Check the result before removing backups.

Under **Connections**, expand **Repositories & profile** and **All connection options** to review a merge. Verify older connections once if their numeric GitHub ID is missing. Two matching phone connections can then be combined offline. Server HTTPS profiles require token verification. Choose the token, author name and email independently. Review the new profile and then select the repositories to reassign. Both original profiles remain available. Remove or revoke unused credentials separately when satisfied.


**Account & devices** in Connections or Repositories opens the optional encrypted vault. See [account security and deployment](docs/ACCOUNTS.md) first. Use disposable tokens until the new service has been independently reviewed. Local workflows do not require a cloud account.

Windows keeps a **Previous version** shortcut after a supported upgrade. Stop the current server before launching the previous version. This changes the running build for that session. Start the normal shortcut again after stopping it to return to the installed build. The Windows installer remains unsigned.

- Pick a repository at the left of the page title or use **Make active** under Repositories. The profile menu lists saved GitHub connections. Confirm the repository, target and author before switching.
- **Repositories → Details & actions → Set local only** keeps Git review active and pauses remote overview checks and Sync badges. You can still sync manually. A project without a remote has no pending server Sync action just for being unconnected. Use **Reminders** to snooze or mute Git or Sync alerts and **Show** to restore them.
- **Updates** lists the current environment and compares it with published stable releases. In Windows, check GitHub or supply the path to a downloaded official EXE. Local EXEs still need a network check against the latest stable release digest. Source services accept a verified release or a trusted ZIP or folder on their host. The APK, server and installed Chrome app update separately.
- Windows starts with Dark when there is no saved preference. Use **Colours → Themes** for Classic, Follow system, or your own palette.
- Open [Layaider Desktop](https://layaiderdev.github.io/Layaider/) once online. Wait for offline files to finish caching. Install in Chrome to use local text projects, edits, comparisons and file restoration offline. Choose **Updates** to refresh the installed Chrome dashboard. The existing manifest ID and scope stay unchanged. Browser snapshots belong to this browser profile and site origin. Avoid storing secrets. Git commits, remote operations and Aider still require a service on desktop.


Use the repository name in the header to search or switch working copies while keeping your place. Try **Compare → Restore selected** to bring back a file, or **Recovery** to review local snapshots. Open **Details & actions** for the full repository controls.

See the [workspace and update guide](docs/WORKSPACE_CONTROLS.md) for staging comparisons, backups, Windows tray updates and the optional stopped-service updater for Termux or Debian.

- **Phone** · Choose **Repositories → Account** or the profile icon. Verify older connections once to match GitHub IDs. Choose the working copies to associate. **Commit & review push** shows the outgoing branch and destination before publication.
- **Desktop and server** — Choose an account in Repositories, Connections or Sync before the first commit. For a local repository without a remote, save the account, then validate the GitHub URL in Sync. For an existing remote, validate and connect to apply the new account. A saved preference alone never authorises a push.
- **Clone** — Pick the account in the clone form or start from a saved connection. Phone and server credentials stay in separate stores. Public access is read only.

- **Repositories** shows what needs review or synchronisation. Git and Sync badges count repositories. Hover or press the right arrow on a desktop navigation item to open its list. On touch devices, open Repositories for direct actions.
- **Git** offers one-step staging and commit with a message. Expand for individual choices. The current ignore rules apply to new files. Existing staged selections are preserved. Check the destination in Sync after committing.
- **Windows** offers stable updates under Overview. Review the version and download size, confirm and finish the unsigned installer in Windows.
- **Chrome** uses a dedicated installation identity. See the [platform review and upgrade notes](docs/PLATFORM_REVIEW.md) before replacing a previous shortcut.
- **Settings** adds diagnostic opt-in. The colour editor now includes Midnight, Ember and Meadow alongside the original palettes.

## Automatic stable builds

Before pushing to `main`, select **Settings → Pages → Build and deployment → Source → GitHub Actions**. Keep the existing Android signing secrets and signer fingerprint. Review the full source tree including the hidden `.github` directory. Protect the default branch because an approved change with a new version can publish a release.

1. A push runs **Layaider stable release**. It deploys the desktop site and compares the live homepage and assets with the build for that commit.
2. A new version in `src/update.py` triggers the Android tests and signed APK, then the Windows build and install checks. Publication waits for all of them and checks the branch head again. The stable release includes the unsigned Windows installer, signed APK, matching service ZIP and checksums.
3. Pushing the same published version updates the site and skips the app builds. If Pages was misconfigured, fix the source and choose **Re-run failed jobs** on the latest commit. If the commit changed, follow its new run.

For manual releases only, set the Actions repository variable `LAYAIDER_AUTO_RELEASE` to `off`. Pushes still update Pages. Run **Layaider stable release** on the default branch for a full build or **Layaider desktop website** for a site-only repair.

## Saved GitHub connections

- **Android phone projects** · Use **Connections → Accounts & working copies** for saved GitHub credentials. Choose an author for one commit, follow the verified profile or save an override. Back up a token explicitly to use it through the encrypted vault on another installation.
- **Server projects** — Use **GitHub accounts** to save one HTTPS connection per identity, then choose it when linking or cloning. Leaving the token blank during edits keeps it. Replace it or select **Forget stored token** to clear it. Account lists never reveal saved values.
- **Chrome** — Pair once with Windows. The browser stores its encrypted pairing separately from the GitHub credentials on the server. Clearing site data requires pairing again.
- **Setup & recovery** — Open Tools on the phone or Home on the server for setup commands, version checks, service startup order, encrypted storage diagnostics, Git backups and GitHub workflow status. Back up committed history before a major sync. Restore to a new folder and separately preserve uncommitted work.

Update each service you use. Changing the APK alone leaves a separately installed service unchanged. Previously unsaved phone tokens need one initial entry. Old server stores are migrated on startup. If storage fails, fix the error under **Health & backups** and retry migration. Do not publish a state directory or a token. See [credential storage](docs/SETUP.md#credential-storage) before moving machines or reverting to older software.

## File integrity review

Open **Git → File integrity review** after copying in an update. Check working files, staged versions and outgoing changes separately. Use **View & compare**, **History** and **Choices** to decide what to keep or restore. [Read the guide](docs/FILE_INTEGRITY.md) for the warning levels, saved decisions and recovery steps.

## Desktop

**Windows installer notice** — The Windows x64 installer is unsigned. Windows may show an unknown publisher warning. Download the installer from [Layaider releases](https://github.com/layaiderdev/Layaider/releases/latest). Compare its SHA-256 checksum with the matching entry in `SHA256SUMS.txt` to check the download. The Android APK continues to use its existing signing key.

**Upgrading on Windows** — Finish Git and Aider work and select **Stop server and exit**. If an older installer reports an error writing `py\_bz2.pyd`, select **Abort**, close old setup tabs and run the new installer. It verifies a fresh copy before switching the shortcuts. Keep your settings and repositories in place.

The Windows server runs in the **system tray** beside the clock. Click the Layaider icon to see its controls or right-click for **Stop server and exit**. Closing the controls keeps the server running. You can also use **Home → Desktop server → Show server controls** in the dashboard. **Start with Windows** is optional and initially off.

[Open Layaider for desktop](https://layaiderdev.github.io/Layaider/) to install in Chrome, download the Windows server or connect to an existing dashboard. Windows setup offers a recommended **127.0.0.1:7070** and your choice of IP, port and repository folder. See [Desktop setup and publishing](docs/DESKTOP.md).


## Harbour · 2027.01.02.3

The [signed Android app](android/README.md) opens straight into Harbour.
Use **Repositories**, **Files**, **Git** and **Sync** in one place. Check the
**Phone** or **Server** label before editing, committing or publishing.

| Where you work | Where your changes go |
| --- | --- |
| **Phone** | Edit files in Android storage and commit offline to Git history stored in the app. Clone branches, fetch, pull and push commits with their IDs preserved. |
| **Server** | Work in a separate checkout managed by the optional Python service. Use its Git history, remotes and saved connections. |

Start with **Repositories** and choose Documents for the default
`Documents/Layaider/Repositories` folder. No Debian, Termux or running
service is required for phone projects. GitHub transfers need internet access.
The server and Aider have separate status indicators. Change the app palette
in **Settings → Colours & themes**.

**Keep two backups for phone projects.** Before renaming or moving a project,
clearing app data or uninstalling, use **Export ZIP** for working files and
**Export bundle** for Git history after the first commit. A push publishes the selected branch and its ancestors. Stashes and uncommitted work stay on the device. For an older file-only link, use **Fetch** to check ancestry or **Clone alongside** to preserve the original files.

The [Android workspace guide](docs/ANDROID_WORKSPACE.md) covers setup, copying
files from a laptop, moving from Debian, backups and transferring work between
phone and server.

## Dashboard and optional service

The Android app connects to a compatible service on the same device at
`127.0.0.1` (default port `7070`). Use the matching `2027.01.02.3` service
ZIP for this release. You can run it directly in Termux or keep an existing
Debian setup. Installing the APK leaves the service and its projects in place.

**Home** and **Tools** show the same tabs whether the server is online or
offline. Tap a grey entry to see its requirements. **Connections** shows
what the host can detect, while **Aider** configures models and blueprints.
Use **Live** to start a session or return to one already running. To open the
service separately, choose **Open server in browser** on Home.

The optional service includes the following tools.

- Git status, history, diffs, commits, branches, remote sync and per-repository targets
- A repository manager and file browser
- AI-assisted coding with Aider in a background `tmux` session and a resumable log
- Server and process monitoring, a `.bashrc` editor with backups and developer diagnostics
- A configurable, on-device scanner for personal details and common secret patterns
- A quick switcher for pages and projects with Ctrl+K or Cmd+K

The service uses the Python 3 standard library and a JavaScript and CSS frontend.

## Start the optional service

After [setting up the service in Termux](docs/SETUP.md), start it from its
installation directory. Adjust the path if you chose a different location.

```sh
cd ~/layaider-service
python3 main.py
```

Enable the connection under **Connections** in the APK or open
`http://127.0.0.1:7070` in your device browser.

See [local model endpoints](docs/LOCAL_MODELS.md) for AI configuration.
The [dashboard guide](docs/HARBOUR.md) covers navigation,
notifications and colours in the service interface. For Git remotes and
connections, see [server GitHub setup and sync](docs/GIT_SYNC.md).

## Signed Android releases

The app checks GitHub for stable APK releases. The optional service has a
separate [update procedure](docs/UPDATES.md). Use **Save service ZIP** to
get the service version included with the app.

For a release build, use the full source tree including the hidden `.github`
folder. Push a new version to `main`. See [Android
signing, release and installation](android/README.md).

## Layout

```
layaider/
├── main.py              entry point (config check, first-run init, server)
├── config.example.json  config template (copied to config.json on first run)
├── LICENSE              Apache-2.0
├── android/             Android app, phone Git, release tools and tests
├── src/                 Python service, Git, sessions and storage
├── public/              packaged Android workspace and browser dashboard assets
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

## Service security model

- The service binds to `127.0.0.1`. It checks the Host, Origin and Referer
  headers. Configure any reverse-proxy hosts in `server.allowed_hosts`.
- Repository file access uses path checks to reject traversal, absolute
  paths and symlink escapes. The APK also checks the server session and
  active repository before changing a server checkout.
- Git subprocesses use argument arrays. Remote URLs are checked to exclude
  unsupported transport helpers.
- Keep the entire user profile private. Saved Git tokens, provider keys and managed service environment values are encrypted. Arbitrary files, Git history, log text and command arguments may still contain sensitive data. Review files before committing.

## License

Licensed under the **Apache License 2.0** — see [`LICENSE`](LICENSE). It is
permissive (run, modify, and redistribute freely), with an explicit patent grant
and an explicit statement that it grants no trademark rights.

