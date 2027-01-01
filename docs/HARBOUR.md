# Harbour · 2027.01.01.2

### GitHub checks and Activity

- **Sync → Check GitHub now** checks one working copy. **Repositories → Check all** looks across the available copies. Expand **Check by location** to check just the phone, just the server or only the local tracking state. A status check never applies files. Use Fetch when the branch moved and a full comparison is needed.
- The workspace checks GitHub on demand. You can enable hourly checks for individual linked copies in Sync. The advanced server dashboard also offers **Check all on GitHub** and an optional automatic check, off by default. Eligible server results refresh after 30 minutes with a saved connection or 60 minutes without one while the dashboard is active. Local status refreshes can occur independently. Local-only copies skip the remote checks.
- Repeated manual checks reuse recent results for one minute. Server checks share results for matching connections and branches, use conditional requests where possible and pause near quota exhaustion. The server and Android apply GitHub retry windows independently. There is no global quota shared across devices. Git transfers, sign-in and validating an installation are separate actions. A timestamp or last fetch is not a guarantee that GitHub is still current.
- **Updates** checks stable releases separately. The Windows tray and Android app normally check daily when enabled. Idle service release checks share a six-hour cache. A manual request can refresh it after one minute. Installation verifies the release again.
- Tap the **Activity** pulse in the header for current operations, time spent, steps and recent results. Expand a task to hide one run, snooze, mute by type or working copy, or request a completion alert. Under **Muted activities & preferences** reset individual rules. A mute does not stop work or clear an error. Alerts stay in the app. Use **Stop after current step** on a running dashboard scan to skip remaining copies.
- Keep the app open while work runs. You can leave the page during a dashboard scan or approved push. After interruption, check the branch and local state before repeating a write. Activity does not automatically replay transfers. History is capped at 80 entries in the current tab, with a separate interruption marker for the Android workspace. Clear history from Activity. Developer timing exports omit repository names, file contents and request data.


## Start with Home

Use the repository picker to switch working copies. A copy on this PC, a phone folder and a server checkout can use different branches and credentials. **Repositories → Add** creates, registers, initialises or clones a repository. The phone can also import a folder or a ZIP. Select a destination before applying a change. You can clone an empty GitHub repository and create the first commit afterwards.

**Home** shows current work and recent repositories. Adjust its sections, display density, detail level and tab order in **Settings**. Select the page title or press Ctrl K to find a page, mark a favourite or open repository tools. Use the header profile to verify credentials, switch an account or assign a profile to several copies. The author name and email can be managed separately.

### Review a commit

1. Open **Git → Changes**. When the service already has a staged selection, it will commit that index. Unstage a file to change it. Otherwise checked working files are the proposed commit.
2. Open **Review** to compare files. Uncheck to leave work for later. Choose Ignore for new files, or Stop tracking for a tracked path that must remain on disk. Review the pending ignore rule. Ignored files require a separate override. Protected paths stay blocked.
3. To stage a subset of a tracked text file on a service, open **All file options → Stage sections**. Select change groups, stage them and review the staged version. Use whole-file staging for binary, mode or large changes.
4. Choose **Review commit**, verify the branch and selected files, then enter a message. The draft survives closing the dialog during this session. The current branch and file review are checked again before committing. If staging succeeds and the commit stops, review the staged files before retrying.
5. Open **Sync** to check the destination. Commit and review push stops for a separate publication review. A push includes existing commits only.

### History and recovery

- History searches the displayed revisions. Compare or restore files with the workbench. Service history actions accept a single-parent commit, require a clean copy and reject conflicting patches. Revert changes stages the inverse patch. Applying another commit stages its patch for a new commit with your own author and message.
- Undo moves the branch back one commit and leaves edits staged. Amend rewrites the last commit with staged changes. Both create recovery branches on the service. Reserve these actions for unpublished commits.
- Recovery snapshots omit Git metadata and protected files. Make a separate backup of important data before replacement. Distinct project copies never exchange commits automatically.
- A repository without a destination can be local only. For a linked copy, pause checks, use the default manual checks or opt into hourly checks while the app is open. Disconnect removes the remote association after confirmation. Multiple service destinations must be managed individually in Advanced Sync.
- Windows uses the local service controls on Home. Android uses the installed APK and optional service. The unpaired browser provides an offline file and snapshot workspace. Pair a service for full Git tools.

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
