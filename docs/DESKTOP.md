# Layaider Desktop

## Choose how to open Layaider

Open **https://layaiderdev.github.io/Layaider/** after publishing Pages. The Chrome app installs from that page. Its offline workspace can inspect a folder you choose. Windows users can go straight to the x64 installer from the latest stable GitHub release. Python and MinGit are bundled. Neither a checkout of Layaider nor administrator access is needed for the per-user installation.

At the end of installation, leave **Open desktop setup** selected. The setup page opens in your default browser. Choose the listen IP, port and repository folder. **127.0.0.1:7070** and **%USERPROFILE%\Layaider\Repositories** are recommended. Choose another port if it is occupied. You can select a specific local IPv4 or IPv6 interface. The helper reserves the same port on 127.0.0.1 for browser pairing, and accepts requests from this PC only. For an independently administered server use **Open a server by address**.

* **Separate window.** Open the Layaider shortcut or click **Start in a separate window** on the website. The helper starts or reuses the server and opens the full dashboard in your default browser. Choose Chrome as your default to use it for this route.
* **Same Chrome window.** Open **Pair the Chrome app → Get pairing code on this PC**. Enter the port and the eight digits displayed by Layaider and allow Chrome to connect to this PC. Future visits can use **Connect in this window**, or **Start server for this window** if it is stopped. A new pairing replaces the previous browser. The code expires after three minutes. Git and provider credentials stay on the desktop service. The paired view is supported on the official Pages origin.
* **Settings and stop.** Use **Desktop setup** in the Start menu or the website. Save a new endpoint or stop the service there. Close an active Aider session before changing settings. Closing a browser tab leaves the desktop server running.
* **Use source directly.** Extract the source ZIP or use an existing checkout. With Python 3.9+ and Git on PATH, run `python desktop/host.py settings` and then use `python desktop/host.py open` on later visits. The Windows installer registers the website's launch links. Manual source installs can use `python desktop/host.py pair` for the same code.
* **Aider.** Install [Aider for Windows](https://aider.chat/docs/install.html), verify `aider --version` in a new terminal, and restart Layaider so it picks up PATH changes. Select a repository, configure a model and its provider in Aider, save a blueprint, then open Live. Windows runs Aider directly with the blueprint environment and input/output capture. Git and Sync work independently.
* **Encrypted connections.** Existing desktop credentials are migrated on startup. Chrome migrates the old browser pairing on its first updated visit. Verify the saved connection after a restart. See [storage and recovery](SETUP.md#credential-storage).
* **Updates.** Home checks stable releases daily while opening the desktop dashboard. You can disable this or use **Check now**. **Review and install** checks the GitHub asset digest and opens the unsigned installer after confirmation. Accept or cancel in Windows. A checksum does not establish publisher identity. For a manual update, open **Releases** or **Download Windows installer** on the homepage. Run the newer stable installer. It checks the new files before asking the existing server to stop. Repositories, pairing and desktop settings are outside the installation directory. To remove the app use Windows **Installed apps**. The repository folder and profile are retained.

## Recover from an interrupted Windows update

1. If an older installer cannot write `py\_bz2.pyd`, choose **Abort**. Skipping the file can mix two Python runtimes. The path already includes your Windows profile name.
2. Finish any Git or Aider work, close old Desktop setup tabs and choose **Stop server and exit** if available. If the old installation is incomplete and cannot stop, restart Windows, then run the new installer before opening Layaider.
3. Run the new installer under the same Windows account. Keep **Open desktop setup** selected. Check the saved IP, port and repository folder and open the dashboard.

Starting with 2026.12.27.2, even a same-version repair gets a separate `%LOCALAPPDATA%\Programs\Layaider\app-N` folder. Allow room for another copy. Setup checks the extracted files, Python compression and Git. It updates the shortcuts, website launch command and any enabled startup entry. An old copy whose compression module remains locked can stay until a later install or uninstall. Profile data stays under `%LOCALAPPDATA%\Layaider\Desktop`.

## Control a running desktop server

* **Server controls** — The server starts in the system tray, leaving the taskbar for your pinned app. Closing or minimizing the controls hides the panel and keeps Git and Aider work running. To shut down, choose **Stop server and exit** and confirm.
* **System tray** — Click the Layaider icon to restore the controls. Right-click to use the menu. Windows may place the icon under the overflow arrow. **Start with Windows** launches the server at sign-in without opening a browser and is off by default.
* **Dashboard** — Use **Home → Desktop server → Show server controls** to open the Windows panel even when the tray icon is hidden. You can also restart or stop the server directly from Home. Confirm the requested action. If Aider is running the confirmation explains that the session will end. The paired Chrome view reconnects after a restart. After a stop, start Layaider again with the shortcut or the website.
* **Updates** — End active Aider sessions before installing a new version. The Windows installer is unsigned. Windows may show an unknown publisher warning. Compare the installer checksum from `Get-FileHash` with the release checksum file.

## Publish

1. Commit the source tree at the repository root. In GitHub **Settings → Pages → Source**, choose **GitHub Actions**. Run **Layaider desktop website** from the default branch. The workflow publishes only the static app. For a different hosting process, run `python desktop/build.py site <empty-output-folder>` and publish that folder.
2. Configure the existing [Android release signing settings](../android/README.md). Start **Layaider stable release** from the default branch with **Include unsigned Windows x64 installer** checked. No Windows credentials are needed. The workflow installs and tests the Windows package, then adds it and its SHA-256 checksum to the stable release alongside the signed Android APK and service ZIP. Clear the checkbox to publish Android and the service only.
3. For an unpublished local installer use `python desktop/build.py windows <output-folder>` with NSIS 3 available on PATH. The program verifies the pinned upstream Python embeddable ZIP and Git for Windows MinGit ZIP before packaging. This local build is unsigned. One installer contains the full runtimes and their distributed licences.
