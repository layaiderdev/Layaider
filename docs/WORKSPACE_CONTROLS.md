# Workspace controls and updates

## Switching projects

Select the project name in the header. Search by name, path or branch. An exact name wins over partial matches. Check the location if two working copies have the same name. Pick the row to keep the current page or use Files, Git or Sync to jump directly. Offline entries remain visible. Pin projects from Repositories. Filters and view choices belong to the local app or browser profile.

Repositories opens as a list. Compact cards, Cards and Table change the layout. Expand **Details & actions** for each repository. The optional recommended-task preference opens the suggested review or sync step when selecting a project. Check all refreshes project status without pushing or pulling. A cached result can be older than GitHub.

1. Choose the working copy and check the active branch. Use Account or Connections to choose the saved GitHub login. Phone and server credentials are separate. Check the commit author independently.
2. In Git, review the proposed staging set and commit message. Expand it to change individual choices or examine warnings. An edited .gitignore can already affect untracked files. Tracked files remain tracked. In server Compare, use HEAD against Staging area to examine the proposed commit and Staging area against Working files for unstaged edits.
3. In Sync, confirm the account, destination and branch. Check GitHub before pushing from another device. If both ends have changed, compare them and preserve both histories before reconciling. A fresh folder or ZIP alone cannot establish which version is newer.

Use **Set local only** under the repository's details to keep managing Git without remote reminders. Re-enable Sync reminders there. Server mode saves this preference on the service. Phone mode remembers it for that phone folder. The preference preserves credentials and remote configuration. **Reminders** controls Git and Sync menu counts separately on this client. **Show** re-enables a muted flag. Updates can also be skipped for one version.

## Chrome without a service

Start with **New offline project** or **Open local folder** in desktop Chrome. Recent projects stores the browser project or directory handle in IndexedDB. Read or write access to linked folders can expire. Open them again to re-authorise access. Text editing supports UTF-8 files up to 1 MiB and skips hidden, private, binary and large entries. The browser reads working files independently of Git ignore rules. Project scans stop at 1,000 text files, 5,000 entries or 8 million characters. Named snapshots and automatic pre-save copies each retain five versions. Compare against a saved state and restore individual files. A browser snapshot is local to the site and separate from a Git commit. Download important browser files before clearing data or forgetting a project. Use a trusted browser profile and keep private files out of scanned folders.

## Files, history and recovery

Open the repository tools from the relevant page. The file list supports path filtering, text search, sorting, select shown, invert shown and clear. Filter changes retain existing selections. Check the count before a bulk action. For a single copy or move, enter the new relative path. For multiple files, enter a destination folder. The original relative paths are kept under it. Workbench changes leave staging and committing to you.

Use Edit on eligible text files for find, replace, go to line and wrapping. Save explicitly. The editor and older individual file commands use their own safeguards. Take a snapshot before editing if you want a recovery copy.

- **Compare** offers working files, saved snapshots and available local Git revisions. Server copies also expose the staging area, tags and locally known remote branches. Fetch first to refresh remote references. The two sides display content, excluding modes and submodule state. Text previews show up to 96,000 bytes. Changed lines shows the changed span between matching ends. File comparison uses the complete eligible contents.
- **History** includes up to 100 recent commits. Use Branch at a revision to preserve that point without switching the working copy. A server repository can also create a local lightweight tag. Publishing is separate.
- **Restore selected** copies the chosen left-side files into the working copy. Use Delete separately for files absent on the left. A restore does not reset a branch or automatically remove newly created files. Reopen Compare if the working copy has changed.
- **Recovery** offers snapshots, available stashes and Git health checks. A phone health check verifies branch tips and stashes. Server health checks Git object connectivity. For a full Git recovery keep a separate repository backup including private history. Stash comparisons show the saved tree, which can omit untracked files held separately by Git.
- Copy, move, delete and restore in the repository tools first save a verified local snapshot when eligible working files exist. Compare the backup against working files to restore selected originals. Remove additional files separately. Snapshots contain file contents and may be sensitive. They live in the app's private storage or the service state directory. They are ordinary ZIPs. Delete old snapshots from Recovery when no longer needed.

Repository tools exclude protected and unsupported paths. Server inventories exclude ignored untracked files. The server comparison limit is 2,000 files, 24 MiB total and 8 MiB per file. Use ordinary Files and Git tools for larger projects. A phone checkout and a separate service checkout have independent local histories.

## Updating Windows

Use Windows updates in the dashboard or right-click the system tray icon and select Windows updates. The tray can independently **Check daily while server runs**. It starts off. Enabling it checks stable release metadata after about a minute and daily while running, with retries after an hour on failure. It never starts the installer automatically.

Read the release notes. Finish Aider and save edits before confirming the download. Layaider checks the advertised version, size and SHA-256 against GitHub metadata before starting Setup. The Windows installer is unsigned. Only continue if you trust the release. Leave Open Layaider checked to reopen the service. The workflow still builds an installer for each release. You can update without manually obtaining an EXE.

## Updating an existing stopped Termux or Debian service

This is optional. A standalone APK works without either environment. The updater targets one configured service installation, separate from your managed repositories.

1. Back up the service and its configuration. In the setup guide choose the correct environment, installation folder relative to that environment's home and configured port. The service needs Python 3 and a working Git installation for a Git checkout. Keep the installation and working repositories in separate folders.
2. After a stable release containing these tools is published, open **Startup → Stopped service updater**. Review and run its commands once in regular Termux. They install a separate launcher and obtain the Python maintenance tools from the stable release, checking the archive against GitHub's published size and digest. Repeat when refreshing the tools or changing paths or port. For an existing installation outside the supported setup profile, use a separate trusted extracted release and run its src/offline.py with Python 3, the absolute installation path and port in the target environment.
3. Finish Aider, stop the target service and suspend any automatic restart. Other services can remain running on different ports. Run `bash ~/.local/bin/layaider-maintain` in regular Termux. The Android **Open updater in Termux** shortcut requires Termux command permission. Use the manual command if Android blocks foreground launch.
4. Press Enter for latest stable or T for a particular stable release. Git installations require a clean tree and a fast-forward to the exact release tag matching the downloaded archive. Divergence or a mismatch stops the update. No force reset is used to install.
5. Alternatively use L for a trusted ZIP or folder. Enter its absolute path as seen from inside Termux or Debian. Copy it from the file server first or use a readable mount. This overlays supported files, leaving other files in place. It can leave uncommitted changes in a Git checkout. Source validation checks identity, structure and syntax. It cannot establish trust in arbitrary local code.
6. Check the version and every listed write or removal. Type INSTALL to approve. The updater backs up changed files and configuration, restarts the service and checks the new process. On failed startup it attempts to restore and restart the previous version. Check server.log in the displayed maintenance directory and reconnect from the dashboard.
7. For manual recovery stop the service again, run the same launcher, choose R and review before typing RESTORE. This restores saved configuration too. Preserve settings changed since the update separately. If the environment prevents a background restart, start the restored service from its own directory with `python3 main.py`.

Maintenance backups under `~/.local/state/layaider-maintenance` are private to the target environment. Keep them out of Git. The helper neither updates the Android APK nor transfers projects between installations.
