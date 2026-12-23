# Update Layaider on Android

The steps below update the Termux/Debian service. To install the Android launcher or get a new signed APK, see [Android releases](../android/README.md). Use **Save service ZIP** in the launcher for the matching service build.

If your build has **Settings → Layaider updates**, use the steps below.
First finish Aider and save a separate backup of your installation and any
uncommitted work. A local update can replace edited source files.

If that section is missing, stop the service first. Copy the contents of the
release's Layaider folder into the existing installation. Keep `config.json`,
`.git` and the device state. Start the service as usual.

## Install from a ZIP or folder

Open **Settings → Layaider updates**. Enter the phone's absolute path as seen
from the Debian shell, for example `/root/Downloads/Layaider.zip` or
`/root/Downloads/Layaider`. A Windows drive letter is a path on the laptop.
The folder can be the source tree or its immediate parent if there is exactly
one Layaider tree inside it.

Choose **Preview local update** and review the file list. Layaider snapshots
the candidate and checks its source layout, application files, Python syntax,
and JavaScript syntax when Node is installed. These checks identify a compatible
source layout and catch common breakage. Use ZIPs and folders from a source you trust.

Confirm **Install and restart**. The local update overlays shipped source files.
Existing files absent from the local package stay in place. The local Git history,
`config.json`, and device state stay on the phone. To publish from a Git checkout,
review and stage the resulting source diff, commit it and use **Preview push**.

## Update from GitHub

Select the Layaider installation checkout in **Repositories**, ensure changes
are committed or stashed, then choose **Settings → Layaider updates → Preview
GitHub update**. The update uses the checkout's selected Git target and verified
commit. It requires a clean fast-forward and checks the incoming source before
requesting confirmation. Diverging histories are handled in **Sync** before an
installation update. GitHub updates apply the reviewed commit, including
deletions that are part of that commit's public source changes.

## Restart and recovery

Finish the active Aider session before installing. A worker stored outside the
installation backs up affected files, stops the old instance and starts the new
one. It checks the new process at the dashboard's local address. If startup
fails, it attempts to restore and restart the previous files. Check the update
result in Settings or the notification centre when the dashboard returns.

Logs and the last update job are under `updates/` in Layaider's configured state
directory. Read `updates/status.json` for the job ID and result. If automatic
recovery is interrupted, stop Layaider and run its saved worker from Debian:

```bash
python3 /path/to/state/updates/JOB_ID/worker.py recover
```

Then start Layaider normally. Save any edits made after the update before
manual recovery. Recovery operates on the phone's installation and local Git
checkout. GitHub publishing remains an explicit action in Sync.
