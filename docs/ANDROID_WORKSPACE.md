# Layaider on Android · 2026.12.28.2

## Choose a login before publishing

Use **Repositories → Account** beside a phone folder, or **Connections → Phone connections** and choose a folder. Tap **Use for** on the desired login. This works offline with a previously saved account, even before GitHub has a repository. Only the connection ID is stored against the folder. **Clear selection** keeps the target. **Forget** removes the login from the phone and leaves affected folders needing a new selection.

In **Sync → Review push**, check the login, enter `owner/repo` and leave the branch blank for the GitHub default. Compare, select files, enter a commit message and confirm. The phone publishes working files as a separate GitHub commit. A GitHub token needs access to that repository and Contents write permission. The commit author on the phone is a separate setting.

For a new copy use **Clone with this account** in Phone connections or **Get from GitHub** in Repositories. Confirm the login on the review before creating the folder. A public clone can be assigned a login later in Git or Sync. Server working copies use the server’s own connections.

The signed APK opens directly into Harbour. Use **Repositories** to choose a project, **Files** to edit it, **Git** to record changes and **Sync** to exchange them. The location label tells you which copy you are using.

| Label | Working files | Git history | GitHub |
| --- | --- | --- | --- |
| **Phone** | A folder you select in Android Files | Stored privately in the app | Exchange selected working files with GitHub |
| **Server** | A checkout managed by the optional local service | The checkout's own Git repository | Fetch, pull and push using its Git remote and connection |

You can work on phone projects with the server and Aider both off. GitHub transfers need internet access. Installing the APK leaves existing Termux and Debian installations alone.

## Start on the phone

1. Open **Repositories** (**Repos** on a small screen). For the standard layout, choose **Documents** and allow access to **Internal storage → Documents** in Android Files. Layaider creates `Layaider/Repositories` under the folder you grant.
2. To grant narrower access, create `Documents/Layaider/Repositories` yourself and use the existing-folder option to select that exact directory. Each immediate subfolder is a project.
3. Create a project, import a ZIP or folder, or copy working files from your laptop to a new folder such as `Documents/Layaider/Repositories/Jabbity`. Wait for the transfer to finish, then refresh. Avoid concurrent edits from a laptop or sync provider.
4. Open the phone project. In **Files**, create or edit a UTF-8 text file, save it and check it in **Git**. Refresh after external edits.

Use a local storage provider that can read, create, replace and delete files. Some providers hide files or change names. If a write fails, inspect the destination before retrying. If permission expires, reconnect using the same folder and selection method.

### Bring over an existing project

Back up the original checkout including `.git`. Check for local commits, unpushed branches, stashes and untracked work. Phone projects skip any existing `.git` directory and start an independent history. To keep working with an existing Git history, use a server checkout or desktop Git.

- **GitHub is current.** Download the branch's working files into a new project. Make a first phone commit to record that starting point.
- **Your laptop or Debian copy is ahead.** Import its working files into a new project. Compare them with GitHub before publishing. Keep credentials, signing keys and personal configuration outside the project.
- **You have an updated ZIP or folder.** Open the existing project, back it up and import the changes. For an archive with one outer folder, check whether to remove that wrapper. Review additions and replacements. Missing paths stay on disk.

## Record work offline

Phone Git starts on `main`. Select changed files, check the author name and email, enter a message and commit. Unselected changes stay pending. You can inspect recent history, create a branch from the current commit, switch branches and merge.

- Commit or stash pending changes before switching, merging or restoring a stash. Review the full file list. These actions can replace or remove working files.
- A named stash saves the eligible working files and returns them to the committed state. Restoring a stash applies its whole snapshot. Check the current branch first, especially if you have made more commits since saving it.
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

**Phone sync compares working files.** A push creates new commits on GitHub from the files you select, including uncommitted edits. A pull writes selected files to your phone. Neither action transfers phone commits, branches or stashes. Switching phone branches does not switch the linked GitHub target.

1. Enter `owner/repository` or a GitHub.com HTTPS URL. Leave the branch blank for the default or choose an existing branch. Public downloads can be anonymous. For private access or a push, select the saved account or add a token. Verify the login, repository and branch in the review. The phone commit author and GitHub account are independent.
2. For an empty GitHub repository, use its default branch and add files locally. You can also confirm creation of an empty private repository under your personal account. Creation sends no files. A first push of multiple files creates two commits. If interrupted, inspect GitHub before retrying.
3. If another device changed the project, back up your work and review a pull first. A difference can represent edits on either side. Choose only the files to add or replace. Commit the resulting phone changes if you want a local checkpoint.
4. Review a push and check every selected path and the commit message before confirming. This flow does not delete files, merge conflicting edits or force-push. If the branch changed or a review expired, compare again.

Use GitHub **Contents** read access for private downloads and write access to publish. Workflow changes and creating repositories require additional permissions. Branch rules still apply. Phone Git and GitHub push read root and nested `.gitignore` files in the working folder. Open **Ignored files** to see the matching rule or Layaider’s private-file exclusion. **Select all** skips these files. To include one, select it individually, confirm the listed overrides, then confirm the commit or push. An override lasts for that operation. Published credentials can remain in Git history.

Gitignore patterns apply to untracked files. The phone commit checks the current phone branch, and a push checks the destination GitHub branch. Layaider’s private-file exclusions still require explicit review for subsequent changes. Local repository limits apply when reading the working folder, including ignored files. Laptop-wide Git exclusions and files inside `.git` are outside the phone workspace.

## Connect the optional server

Use the matching **2026.12.28.2** service for this APK. Follow [setup](SETUP.md) to start it directly in Termux or continue with Debian. Open **Connections** and enable the server connection on the same device at `127.0.0.1` using its configured port, normally `7070`. Start Python manually or use the optional Termux launcher under Tools → Open setup → Startup. Aider can remain off while the server runs.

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

In **Connections → Phone connections**, save a name and token for each login. Separate names can use different scopes for the same login. After a successful review, link or apply to remember the connection. Selecting public read sends no credential. Editing the target keeps the account selected. Check the displayed login before applying. Replacing a saved token must preserve its verified GitHub login. Forget removes it across local projects. Server connections stay separate.

Open **Tools → Open setup** to configure and export settings, copy installation commands, launch an installed Termux service or check dependencies. The Android launch option needs Termux and permission to run its fixed launcher. You can always run the command manually. See [the setup guide](SETUP.md#startup-and-recovery).

## Colours, updates and limits

Use **Settings → Colours & themes** or the palette button. Start with Harbour, Dark or Paper. Use **Pick element** to find a colour role and check **Contrast** after edits. A shared role changes all elements that use it. Save a named theme on the phone before changing presets, or export it as JSON to use elsewhere.

The APK applies your palette to both project locations and its recovery tools. Android controls system pickers and installation prompts. A separately opened browser dashboard keeps its own preferences.

Open **Updates** to check for a new release. The [Android release guide](../android/README.md) covers stable APK updates and recovery tools. Install signed updates over the existing app to retain app data.

Phone snapshots allow up to 2,000 files, 8 MiB each, 24 MiB total and 32 path components. ZIP limits apply to expanded content. The phone editor accepts UTF-8 text up to 256 KiB. Avoid case-only filename differences. Phone history records regular files without executable bits. Use desktop Git for large checkouts, symlinks, submodules or Git LFS.
