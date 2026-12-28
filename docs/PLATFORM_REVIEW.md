# Platform review · 2026.12.28.3

## Start with the copy you want to change

On Windows and the service dashboard, **Repositories** checks local status on opening and about once a minute while the dashboard is visible. Automatic GitHub checks read branch heads when needed. They reuse a result for five minutes with a saved connection or thirty minutes for anonymous access. Disable the automatic GitHub checks on this browser under Repositories or use **Check GitHub now**. Checks do not switch projects, pull working files or push anything.

Git counts projects with local changes. Sync counts projects with incoming, outgoing, divergent or incomplete connections. A project can count in both. On a desktop hover over either item to open the list. On the service dashboard you can also focus the item and press Right Arrow. Clicking the item itself keeps the current project. Changing the active service project affects other windows using that service.

The source label matters. **Last fetch** is a local comparison. **GitHub** means the service obtained a branch tip, subject to the cache above. A changed tip may be absent from the local Git database. Use **Fetch** for exact counts and ancestry, then preview the transfer. A failed check, missing permission or expired token leaves the incoming state uncertain. Check the saved account and branch.

## Commit and synchronise

1. Choose a project with changes. Enter a message and select **Stage & commit**. Alternatively stage the eligible batch first or expand the review to choose individual files.
2. Quick staging includes tracked modifications and deletions and Git-visible new files. Git evaluates the working copy of .gitignore even before it is staged. A pending ignore rule does not untrack a previously committed file. Review tracked sensitive files separately. Credential filename protection is a safety check and cannot detect every secret.
3. Existing staging wins. The shortcut will not expand a partial index into a blanket commit. Conflicts, protected files, integrity warnings and stale reviews need attention. A cancelled review or failed commit can leave files staged for inspection.
4. Sync opens after a successful commit. Verify the displayed remote, branch, author and saved account. Preview the push or pull. A divergent history needs review before continuing. No background process publishes work.
5. On Android, **Repositories → Check all projects** compares phone file contents against the selected GitHub branch using saved phone connections. Local checks can run separately. Phone commits remain in local history. They are independent of the GitHub commits created when publishing files. Review differences in both directions before applying. The phone keeps ignored files outside the selection and requires the existing extra confirmation to include them.

## Windows updates

Open **Overview → Windows updates** in the desktop server dashboard, including the paired Chrome dashboard. The daily check operates while the dashboard is open. **Check now** works independently. Review the stable version and download size and finish any active Aider session. Confirm before the download. The updater rechecks the release and compares its exact size and SHA-256 digest to GitHub's metadata. If the asset changed, check again. The Windows installer is unsigned. A matching checksum cannot authenticate the publisher.

Complete the Windows prompts, leaving **Open Layaider** selected to restart using saved settings. Keep your workspace and existing settings. If cancelled, use **Check now** again. Keep a backup of uncommitted work and local configuration before upgrading. An older dashboard without an update button can use the Windows installer from [stable releases](https://github.com/layaiderdev/Layaider/releases/latest).

## Chrome identity and migration

| Item | Layaider |
| --- | --- |
| Published origin | https://layaiderdev.github.io |
| Manifest ID | /Layaider/ |
| Start URL and scope | https://layaiderdev.github.io/Layaider/ |
| Worker | /Layaider/sw.js |
| Windows registration | LayaiderDesktop under the current user |
| Android application ID | dev.layaider.app |

A registry is optional. For each sibling project record the origin, explicit absolute-path ID, launch URL, scope and worker path. Give each app its own folder and keep those identifiers stable across versions. Different origins already have different identities. A manifest ID distinguishes installations, while scripts under the same origin can still share browser storage. Use separate origins when apps need a security boundary.

Earlier Layaider builds used an ID of `./`, which resolves to the origin root. In desktop Chrome, open `chrome://web-app-internals` and search for Layaider. Compare `manifest_id` and `start_url`. Keep other apps intact. Open the published Layaider URL, refresh and install the dedicated entry if Chrome offers it. Check launching and pairing before removing a confirmed old Layaider shortcut. Avoid clearing shared site data. If Chrome does not offer installation, check the browser's installed apps list and install menu first. Do not remove an unknown app to force a new install.

## Diagnostics and scan controls

**Settings → Developer** on the service host enables the existing inspectors plus build, viewport, tool availability, request timing, repository counts and a clipping highlighter. This is a service-wide setting. Use a trusted device. Turn it off when finished. Copy support report exports selected counts and display details. Review the information before sharing. The separate phone workspace preference shows build and connection details even when the server is offline. It cannot grant service permissions.

**Security → Allow scan all repositories → Scan all repositories now** runs a local scan of managed repositories. This consent works independently of individual checkboxes. Bashrc is shown only on supported hosts with Bash and a startup file.

## Recommended follow-up

| Priority | Platform | Next verification or enhancement |
| --- | --- | --- |
| Before distribution | Windows | Upgrade a running previous installation, cancel once, retry, check taskbar, tray, saved address, credentials and workspace. Keep signing deferred until a publisher identity is available. |
| Before distribution | Chrome | Test a profile with the old origin-root identity and another installed app. Verify independent launch, offline behaviour, pairing and updates. |
| Before distribution | Android | Install the GitHub-signed APK over the previous version. Check folder grants, two saved accounts, pending ignore rules and selective push on the phone. |
| Before distribution | Git | Exercise two machines against a disposable remote including offline edits, a remote-only commit, divergence and a revoked account. |
| Next | Windows | Retain a verified previous build for one-click rollback and record the outcome of a cancelled or failed installer. |
| Next | Large workspaces | Add per-project refresh intervals, a cancellation button and a visible GitHub rate-limit budget. |
| Later | All platforms | Keep a searchable local operation history by project and add automated responsive browser tests to release checks. |

These follow-up items are recommendations. The web-only folder browser still needs a paired server for full Git operations.
