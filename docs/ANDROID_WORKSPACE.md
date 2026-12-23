# Layaider on Android

## Start without a service

Install the signed APK over the previous release. Open **Repositories → Open repositories**. The APK can read and edit projects, import and export working files and exchange changes with GitHub without starting Debian, Termux or a server. The separate **Open dashboard** button still connects to the optional Python service.

1. Tap **Choose Documents**. In Android Files, open **Internal storage → Documents**. Select **Use this folder** and allow access. If you select a different parent, Layaider will create the same layout under that parent.
2. Layaider creates **Layaider/Repositories** there. Each immediate subfolder is a project. For example, a laptop connected to the phone would see `Internal storage/Documents/Layaider/Repositories/Jabbity`.
3. To grant access to a narrower folder, create `Documents/Layaider/Repositories` yourself. Tap **Use an existing folder** and select that exact folder. This also works with any existing collection of projects.
4. Copy a project from your laptop, then tap **Refresh folders**. Open it and use **Refresh from disk** after a laptop edit. Finish each transfer before using the app to edit or sync.
5. **Change folder** changes the active location without moving projects. If permission expires, use **Use an existing folder** to reconnect. Keep a separate backup. Android can remove saved permissions and connections if you clear app data or uninstall.

Use a local storage provider that supports reading, creating, replacing and deleting files. Some providers change filenames or restrict hidden files. The app checks the names and contents it writes and attempts to restore earlier contents if a write fails. Inspect the destination if a provider interrupts a transfer or reports that it could not restore a file.

## Move from Debian or Windows

Keep the old repository and back up the complete checkout, including hidden Git metadata, before moving. Check for unpushed branches, stashes, local commits, untracked work and configuration. A working-file ZIP does not preserve local Git history or executable bits.

- **Already current on GitHub** — use **Get from GitHub**, inspect the account and branch and download into a new project folder. Empty repositories work too. The APK offers to create a linked local folder for the first files.
- **Local work is newer** — copy just the working files into a new project folder or use **Import ZIP or folder**. For a wrapped archive, select **Use contents** when the wrapper is the intended project root. Connect to the existing GitHub repository and review your changes before pushing.
- **Downloaded a new version of an existing project** — open the project, then **Import ZIP or folder changes**. New files start selected. Deliberately select each existing file to replace. Files missing from the incoming archive stay on disk. Export a backup before any large replacement.
- **Need full Git** — keep a separate checkout with its original `.git` for local commits, history, remotes, branch switching, merges and stashes. See [Termux instructions](SETUP.md) for the optional dashboard. The default direct-Termux workspace `~/Layaider/Repositories` is private to Termux and physically separate from the Android Documents folder. Avoid maintaining two unsynchronised copies.

Do not move the entire old app installation or signing folder into a project. Keep `.env`, access tokens, `~/.layaider`, private keys and device configuration separate. Do not remove the old installation until you have confirmed your work is present elsewhere.

## Edit and sync

Open a project to see working files, filter paths, edit UTF-8 text or create a nested path such as `src/main.py`. Use **Export ZIP** to save a copy of the loaded files outside the project. Exports include private files if they are present, with the exception of Git metadata. Refresh first to include PC edits.

Enter `owner/repository` or a GitHub HTTPS URL. Leave the branch blank for the default or enter an existing branch. Public downloads work anonymously. Private access and pushes require a GitHub token for the selected account. Enter it only in the token field. Layaider verifies the login and shows it in the review. The token is kept in memory for that review. Start a fresh connection to change identities.

- Use repository **Contents** read access to fetch private files and write access to publish. Modifying workflow files also needs permission for workflows. Repository rules still apply.
- Use **Create private GitHub repository** for a new empty repository under your personal account. This needs permission to create repositories. Review the name before confirming. Creating it sends no project files. You can also create a repository on GitHub first and then connect.
- **Review pull** downloads and verifies the selected revision. Only selected files are applied. **Review push** displays additions and replacements. Select files explicitly and inspect the destination, account, branch, commit message and final list. The APK excludes common credential filenames and build outputs, but does not interpret `.gitignore` or detect every secret. Check every file before publishing.
- The two directions compare file contents. A difference can mean a local edit, a remote edit or both. Check GitHub first when another computer has made changes. There is no automatic merge, deletion or force push. A replacement can overwrite your current version of that file. A first push with multiple files to an empty repository uses two commits. If interrupted, check GitHub before retrying.

## Limits

This mode manages working files with GitHub history online. It skips `.git` and does not run project code. Use the optional service or desktop Git for local Git operations, submodules, links, Git LFS, large projects and shell tools. The editor accepts UTF-8 text up to 256 KiB. Working snapshots support up to 2,000 files, 8 MiB each, 24 MiB total and 32 path components. ZIP limits apply to expanded content. Avoid case-only name differences.

APK updates use the same stable release channel. The service ZIP is optional. An APK upgrade does not move files from another app or change your old Debian installation.
