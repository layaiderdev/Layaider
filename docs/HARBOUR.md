# Harbour · 2026.12.30.3

### GitHub checks and Activity

- **Sync → Check GitHub now** checks one working copy. **Repositories → Check all** looks across the available copies. Expand **Check by location** to check just the phone, just the server or only the local tracking state. A status check never applies files. Use Fetch when the branch moved and a full comparison is needed.
- The unified dashboard checks remote repositories manually. The advanced server dashboard also offers **Check all on GitHub** and an optional automatic check, off by default. Eligible server results refresh after 30 minutes with a saved connection or 60 minutes without one while the dashboard is active. Local status refreshes can occur independently. Local-only copies skip the remote checks.
- Repeated manual checks reuse recent results for one minute. Server checks share results for matching connections and branches, use conditional requests where possible and pause near quota exhaustion. The server and Android apply GitHub retry windows independently. There is no global quota shared across devices. Git transfers, sign-in and validating an installation are separate actions. A timestamp or last fetch is not a guarantee that GitHub is still current.
- **Updates** checks stable releases separately. The Windows tray and Android app normally check daily when enabled. Idle service release checks share a six-hour cache. A manual request can refresh it after one minute. Installation verifies the release again.
- Tap the **Activity** pulse in the header for current operations, time spent, steps and recent results. Expand a task to hide one run, snooze, mute by type or working copy, or request a completion alert. Under **Muted activities & preferences** reset individual rules. A mute does not stop work or clear an error. Alerts stay in the app. Use **Stop after current step** on a running dashboard scan to skip remaining copies.
- Keep the app open while work runs. You can leave the page during a dashboard scan or approved push. After interruption, check the branch and local state before repeating a write. Activity does not automatically replay transfers. History is capped at 80 entries in the current tab, with a separate interruption marker for the Android workspace. Clear history from Activity. Developer timing exports omit repository names, file contents and request data.


## Start with Overview

Choose the repository name to switch projects. If you have none, choose **Clone from GitHub** or **Local repo**. In **Repositories** you can also create a GitHub repository after reviewing the account, owner and visibility. Creating an empty remote leaves the next step for you to confirm.

Overview shows local changes and the last fetched comparison. **Fetch** checks for commits from another device. Open a changed file to see its diff. Open **History** to inspect prior commits. **Preview pull** and **Preview push** check Git before asking for confirmation. Verify the local path, direction, account, branch and commit counts. The connection controls access. The author recorded in an existing commit stays with that commit.

The active repository is shared by browsers using the same Layaider server. Switching closes pending file and Git dialogs and clears staging choices and unsent commit text in the interface. Git's actual index stays with each checkout. An operation already accepted by the server can finish against its original repository.

On a phone, choose **More** for the other pages. On wider displays, use the side navigation. Press **Ctrl+K** or **Cmd+K** to search for a page or repository. Use the bell or **Inbox** for notifications.

## Check notification controls

1. On Overview, press **Test**. Close the popup with × and find the entry in the inbox.
2. Tap the message to expand it. Choose **Archive** and then **Undo**. Up to 25 recent changes can be undone during this browser session. The archived view also offers **Restore** when the notification log is enabled.
3. Use the bell and open **Notification settings**. Turn off **Allow notification swipes** for buttons only, or assign separate actions to left and right on popups and inbox rows. Existing choices remain in effect.
4. On fresh settings, swiping a popup closes it. Swiping an inbox row archives it. Permanent deletion asks for confirmation. If several popups arrive together, a narrow screen shows one at a time. Open the inbox to review the log.

## Make your own colours

Open the palette button or **Settings → Colours & themes → Edit colours**. **Pick element** lets you tap the part of the app you want to change. Choose the matching colour role, then change its value or opacity. Roles can be shared by several elements. Editing a linked role independently gives it an override. Reset that role to follow its parent again.

- **Themes** offers Harbour, Dark and Paper. Save a named theme on this server, or export a JSON file to move it to another installation. Choosing a preset replaces the active edits. Save your work first.
- **Contrast** checks common text and background pairs. Check the screen yourself for translucent backgrounds and artwork.
- Use **Undo**, **Redo** or **Reset all** if you lose readability. **Alt+Shift+C** opens the editor. Recovery controls use system colours so an accidental palette change cannot hide the way back.
- Your active colours and notification preferences are browser-local. Previous custom colours may remain active after the update. To see the new default, save those colours and choose Harbour.

## When updating Layaider itself

Use **Settings → Layaider updates** for a ZIP, an extracted folder or a reviewed GitHub fast-forward of the running installation. Keep the source outside the installation. Back up local edits before installation. Once it restarts, check the build and test notifications. Publishing your source to GitHub remains a separate, reviewed action.

See [GitHub setup](GIT_SYNC.md) and [updates and recovery](UPDATES.md).
