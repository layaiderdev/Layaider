# Layaider on Android · 2027.01.02.2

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


## Accounts and working copies

Open the profile icon or **Connections → Accounts & working copies**. Review a connection without switching the active repository. Verify older HTTPS accounts once to match them by GitHub numeric ID. Two credentials for the same login can have different permissions. When exactly one credential matches in the other location you can assign both locations in one review. Only checked copies change. Review each result, especially if a server was offline or access was denied.

To publish a first commit, choose **Assign copies**, select the repository and review the proposed author. The saved account authenticates GitHub operations. The author name and email go into commits. Existing author overrides remain until you change them. Use **Commit identity → Follow account** on the phone to return to the verified profile. A connection can be assigned before a remote exists.

The signed APK opens directly into Harbour. Use **Repositories** to choose a project, **Files** to edit it, **Git** to record changes and **Sync** to exchange them. The location label tells you which copy you are using.

| Label | Working files | Git history | GitHub |
| --- | --- | --- | --- |
| **Phone** | A folder you select in Android Files | Stored privately in the app | Git clone, fetch, pull, merge and push |
| **Server** | A checkout managed by the optional local service | The checkout's own Git repository | Fetch, pull and push using its Git remote and connection |

You can work on phone projects with the server and Aider both off. GitHub transfers need internet access. Installing the APK leaves existing Termux and Debian installations alone.

## Start on the phone

1. Open **Repositories** (**Repos** on a small screen). For the standard layout, choose **Documents** and allow access to **Internal storage → Documents** in Android Files. Layaider creates `Layaider/Repositories` under the folder you grant.
2. To grant narrower access, create `Documents/Layaider/Repositories` yourself and use the existing-folder option to select that exact directory. Each immediate subfolder is a project.
3. Create a project, import a ZIP or folder, or copy working files from your laptop to a new folder such as `Documents/Layaider/Repositories/Jabbity`. Wait for the transfer to finish, then refresh. Avoid concurrent edits from a laptop or sync provider.
4. Open the phone project. In **Files**, create or edit a UTF-8 text file, save it and check it in **Git**. Refresh after external edits.

Use a local storage provider that can read, create, replace and delete files. Some providers hide files or change names. If a write fails, inspect the destination before retrying. If permission expires, reconnect using the same folder and selection method.

### Bring over an existing project

Back up the original checkout including its Git metadata. Export both a ZIP and a bundle from existing phone projects. Keep the original folder in place.

- If GitHub is current, choose **Get from GitHub**, check the login, remote, branch and new folder, then confirm. An empty GitHub repository starts with its default branch and no commits.
- If a phone project already has history, use **Fetch** to compare it with GitHub. Use **Pull** on clean, behind copies or **Push commits** on ahead copies. A new empty remote can accept the existing phone history.
- If the histories are unrelated or a separate checkout already has a .git directory, use **Clone alongside**. Optionally overlay eligible source files as uncommitted edits. Check for missing files separately, because the overlay never infers deletions. Review, commit and push from the new copy. This preserves the old history in the source folder and its exported bundle.

## Record work offline

Phone Git starts on `main`. Select changed files, check the author name and email, enter a message and commit. Unselected changes stay pending. You can inspect recent history, create a branch from the current commit, switch branches and merge.

- Commit or stash pending changes before switching, merging or restoring a stash. Review the full file list. These actions can replace or remove working files.
- A named stash saves the eligible working files and returns them to the committed state. Restoring a stash replays the edits against the current commit. Overlapping changes stop the restore before checkout.
- Merges support fast-forwards and simple three-way merges by file. Different edits to the same file stop the merge, even on separate lines. Resolve conflicts with desktop Git if needed.

## Save both backups

**Before moving or renaming a folder, clearing app data or uninstalling, save both exports outside the project and copy them off the phone.** Phone history is associated with the selected workspace and project name. A move, rename or different folder grant can make existing history appear missing. Clearing data or uninstalling removes app-private history.

| Export | Includes | How to recover |
| --- | --- | --- |
| **Export ZIP** | Current working files, including uncommitted edits and potentially sensitive files. Excludes `.git`. | Import the ZIP into a new phone project or extract it on a computer. |
| **Export bundle** | Phone commits, branches and named stashes. Requires a first commit. Uncommitted edits outside a stash stay out of the bundle. | Use desktop Git. The APK has no bundle importer in this release. |

On a computer with Git, replace `Project.bundle` with the saved filename. Choose a new directory for the restored checkout.

```sh
git bundle list-heads Project.bundle
git clone Project.bundle restored
git -C restored fsck --full
```

A normal clone checks out the active branch and keeps the others as remote-tracking branches. If the list shows `refs/layaider/stashes/`, recover those extra references from the same bundle as well. These are named snapshots outside the standard Git stash list.

```sh
git -C restored fetch origin "refs/layaider/stashes/*:refs/layaider/stashes/*"
git -C restored for-each-ref refs/layaider/stashes/
```

Check the files and history before retiring the old copy. Compare your working ZIP separately to recover edits made since the last commit.

## Sync a phone project with GitHub

1. Open **Sync** and select the connection and branch. Leave the branch blank for the GitHub default. Confirm **Fetch** to save the target and comparison. **Create private repository** requires a separate confirmation. GitHub permissions and branch rules still apply.
2. **Pull** applies a clean fast-forward. Save or stash uncommitted edits first. A pre-pull branch protects existing commits. **Merge** supports divergent related histories with non-conflicting file changes. Use desktop Git for conflicts or complex histories.
3. Use **Git** to commit selected changes. Untracked files follow the working .gitignore. **Commit & push** makes the commit immediately and opens a separate publication review. Cancelling publication leaves the commit on the phone.
4. **Push commits** sends the reviewed branch history, including earlier versions and deletions. Check the account, destination and outgoing commits. Protected paths in outgoing history require extra confirmation. Never publish secrets. There is no force push. If confirmation times out, fetch before retrying.
5. Use **File exchange · legacy** only for a selective file transfer. It can create a separate GitHub commit and requires another fetch.

Git objects live in app storage. The GitHub transport fetches one branch with its history. The phone supports ordinary files and executable modes, portable branch names, up to 2,000 files, 8 MiB per file, 24 MiB per checkout and 32 MiB per pack. Use the server for larger histories, symlinks, submodules and complex merges. Only enable a server you trust. The matching service scopes normal Git, file and sync operations to the selected client copy. Advanced tools can still require a shared selection and ask before changing it.

## Connect the optional server

Use the matching **2027.01.02.2** service for this APK. Follow [setup](SETUP.md) to start it directly in Termux or continue with Debian. Open **Connections** and enable the server connection on the same device at `127.0.0.1` using its configured port, normally `7070`. Start Python manually or use the optional Termux launcher under Tools → Open setup → Startup. Aider can remain off while the server runs.

**Server off** means the APK connection is disabled. **Server offline** means the app could not reach the configured service. **Server older** indicates a server that predates shared workspaces. **Server partial** means the server replied but the app could not confirm its checks. Start or update the service and check the port if necessary. Selecting a phone project lets you continue locally.

- In **Repositories**, check the **Server** label and the active checkout. Other dashboard sessions share this server selection. If the service restarts or the active repository changes, reconnect and review again.
- Termux normally stores projects in `~/Layaider/Repositories`. This is separate from Android Documents even if project names match. To copy work between them, review the source, destination and selected files. Transfers add or replace working files, leaving both Git histories and files missing from the source alone. Commit at the destination separately.
- If a tab says **Update server**, use **Updates → Save service ZIP**. Choose **Home → Open server in browser**, then **Settings → Layaider updates** to [update the service](UPDATES.md). When a previous server responds, **Requirements → Existing server controls** provides another way to reach its settings. APK and service updates are separate.

## One dashboard

**Home** contains frequently used tools and a summary of the connected host. On a phone tap **Tools** in the bottom bar for every tool. The menu and desktop sidebar also list the sections. Grey entries remain interactive. Tap one for the missing requirements, then recheck after making changes. Inside a service tab, use **Requirements** to inspect its checks or return through the same menu and bottom tabs. The separate browser option is on Home.

| Tool | What it needs |
| --- | --- |
| Files, Git, Sync | A working copy. Phone folders work with the service off. Network operations still need their destination. |
| Aider | A connected service for editing models, keys and blueprints. A running session can lock writes. |
| Live | An existing managed session, or a selected server Git checkout, shell, tmux, Aider and a ready blueprint. Check the target before confirming a launch. |
| Chat history | A selected server checkout. Aider may be stopped. |
| GitHub accounts | A connected service. Phone GitHub tokens remain separate. |
| Servers, System, Security, Bashrc, Server settings | A connected service. Some operations have further checks such as Bash for syntax checking or authorisation for a scan. |
| Developer | A service with developer mode enabled. |

**Connections** shows the latest checks. Host detection describes the service environment and cannot enumerate apps installed on the phone. The session shell may see different executables from the server process. A configured key or blueprint does not establish provider connectivity or validate credentials. See [server GitHub setup](GIT_SYNC.md) for the server account workflow.

### Setup and saved phone connections

Use **Accounts & working copies** to add a named Android connection or manage server profiles. Public read access sends no token. Restoring a credential from **Account & devices** requires explicit selection. Revoke access in GitHub to disable a token everywhere.

Open **Tools → Open setup** to configure and export settings, copy installation commands, launch an installed Termux service or check dependencies. The Android launch option needs Termux and permission to run its fixed launcher. You can always run the command manually. See [the setup guide](SETUP.md#startup-and-recovery).

## Colours, updates and limits

Use **Settings → Colours & themes** or the palette button. Start with Harbour, Dark or Paper. Use **Pick element** to find a colour role and check **Contrast** after edits. A shared role changes all elements that use it. Save a named theme on the phone before changing presets, or export it as JSON to use elsewhere.

The APK applies your palette to both project locations and its recovery tools. Android controls system pickers and installation prompts. A separately opened browser dashboard keeps its own preferences.

Open **Updates** to check for a new release. The [Android release guide](../android/README.md) covers stable APK updates and recovery tools. Install signed updates over the existing app to retain app data.

Phone snapshots allow up to 2,000 files, 8 MiB each, 24 MiB total and 32 path components. ZIP limits apply to expanded content. The phone editor accepts UTF-8 text up to 256 KiB. Avoid case-only filename differences. Phone history records regular files without executable bits. Use desktop Git for large checkouts, symlinks, submodules or Git LFS.
