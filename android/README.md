# Layaider Android release guide · 2027.01.02.3

### Android server setup

Go to **Home → Server setup → Set up automatically**. You can also open Server setup from Servers or Updates. Review the profile, approve Android command access, then paste the prepared command once in a regular Termux shell. A compatible foreground server can offer a single-use code instead. Come back to check both launchers and the server. Existing service installations keep their version until you review and apply a server update.

External command access in Termux affects all apps granted the command permission. Enable it only if you trust those apps. Phone Git works offline with it disabled. See [setup, repair and how to revoke access](../docs/SETUP.md#android-guided-server-setup).

This folder builds a single signed APK for Android 9 or later. Its package is `dev.layaider.app`. A push to the default branch `main` starts **Layaider stable release**. Complete the signing setup before pushing a release version. The published files use the version in `src/update.py`.

## What runs where

Harbour opens directly in the signed APK. The installed interface shares **Repositories**, **Files**, **Git**, **Sync** and the palette in **Settings → Colours & themes** across phone and server projects. Check the location label before each operation.

- **Phone** works offline for editing, commits, history, branches, simple merges and named stashes. Choose Documents for the default `Documents/Layaider/Repositories` workspace. Use GitHub smart HTTP to fetch branches and publish commits. For unrelated file-based histories use **Clone alongside** and review an optional overlay.
- **Server** uses the optional Python service on the same device at `127.0.0.1` (default port `7070`). Install the matching `2027.01.02.3` service for this release. Use **Tools** or the main menu to open each server feature directly. Tap any grey entry to check requirements. Home offers **Open server in browser**. The server can run directly in Termux or in an existing Debian setup. Server and Aider availability are reported separately.

**Back up phone projects before clearing data, uninstalling, moving or renaming a folder.** Use **Export ZIP** for working files and, after the first commit, **Export bundle** for the Git history stored privately in the app. Store both outside the project. See [Android workspace and migration](../docs/ANDROID_WORKSPACE.md) for recovery commands and transfer limits.

The app reads the public stable releases of the repository that built it. The workflow embeds the GitHub owner and repository name from the checkout. No GitHub account or private token is copied to the APK. If the repository is private, download each APK manually while signed in and install it over the existing app. For automatic discovery, use a public release repository. Keep your code and credentials private unless you intend to publish them.

**Saved connections** — Install over the previous signed version to retain local history. Use Connections → Phone connections to add, replace or remove named tokens. Android Keystore is local to the app. An optional Termux command permission is requested only if you choose Start installed service. The fixed launcher and manual instructions are in Tools → Open setup. Phone Git works without that permission.

## Stage 1 · Put the source in GitHub

1. Use the current Layaider checkout on your laptop. Back up uncommitted changes and compare your current branch with this package. Preserve newer work, local configuration and the checkout's `.git` directory.
2. Extract the source ZIP outside the checkout. Copy the **contents** of its Layaider folder into the repository root. Check that `main.py`, `android/` and `.github/workflows/mobile.yml` appear together. Include the hidden `.github` folder. A server older than 2026.12.23.2 only overlays the service files it recognises and cannot bootstrap the workflow on its own.
3. Choose **Settings → Pages → Source → GitHub Actions** before the push. Review your diff and new files. If another workflow already builds Android, check for duplicate triggers. Commit and push to the default branch using credentials allowed to update Actions workflows. Keep signing files outside the checkout.
4. Open **Actions**. Confirm that **Layaider stable release** is listed. The workflow verifies the live site before building a new release. If the Pages setting was wrong, fix it and re-run failed jobs on the latest commit.

### If the build could not find UpdatePolicy.java

Older copies of the root `.gitignore` had a line containing `DEV`. On a case-insensitive checkout it also hid the entire `android/src/dev/` package. Keep the root-only rule `/DEV` and copy all the Java files from the corrected ZIP. In PowerShell, check which files changed. Stage the reviewed release files and verify the Git index before committing. Narrow the file patterns below if you have unrelated local changes.

```powershell
git status --short
git add -- .gitignore .github/workflows/*.yml android/README.md android/tools/*.py android/tools/*.sh android/AndroidManifest.xml android/tests/*.java android/src/dev/layaider/app/*.java
git add -- README.md docs/ANDROID_WORKSPACE.md public/desk* public/app.js public/colours.js public/harbour.js public/palette.js public/index.html src/update.py src/api.py src/core.py src/git.py src/workcopy.py src/github_ops.py src/localtools.py src/maintenance.py public/setup.* public/attention.js src/attention.py desktop/service.py docs/SETUP.md docs/DESKTOP.md tests/test_security.py
py -3 android/tools/release.py --check-sources
git diff --cached --stat
```

Review the staged files, commit and push to the default branch, then check **Actions** on the new commit. Re-running the old job uses the original checkout. Keep the existing signing key and GitHub secrets.

## Stage 2 · Create the permanent signing identity once

Choose a dedicated Layaider key. Keep Jabbity's signing material separate. Installing a future update over this first signed APK requires the same key. If you already have a production key for this package, preserve it and check its alias, password and fingerprint before proceeding.

On your trusted laptop install Python 3 and a JDK with `keytool` on PATH or in JAVA_HOME. In Windows PowerShell at the repository root run the following commands.

```powershell
py -3 android/tools/signing_key.py
py -3 android/tools/signing_key.py --verify
```

On Linux use `python3` in place of `py -3`. The helper refuses to replace an existing directory. For an existing set of generated files run **only** the verify command. The default private folder is `Layaider-signing` in your home directory. Store an encrypted offline backup of the entire folder, including `layaider.p12`, before your first release. Never put these files into Git, a release, logs or chat.

In GitHub open **Settings → Secrets and variables → Actions** for Layaider. Enter the contents of each file as a single line. Use repository secrets for the first two values and a repository variable for the public fingerprint.

| GitHub location | Name | Local file |
| --- | --- | --- |
| Secrets | `LAYAIDER_KEYSTORE_BASE64` | `LAYAIDER_KEYSTORE_BASE64.txt` |
| Secrets | `LAYAIDER_KEYSTORE_PASSWORD` | `LAYAIDER_KEYSTORE_PASSWORD.txt` |
| Variables | `LAYAIDER_SIGNER_SHA256` | `LAYAIDER_SIGNER_SHA256.txt` |

Protect your default branch. Review changes to the workflow and signing scripts before running them. The signing alias is `layaider` and the PKCS12 store and key use the same password. Secrets are scoped to the signing step. The preflight checks only whether they exist. The publishing job receives no signing material.

## Stage 3 · Publish and install

1. Follow the run for the new version in **Actions → Layaider stable release**. For a manual build choose **Run workflow** on the default branch. The default run includes an unsigned Windows installer alongside the signed Android APK and matching service ZIP. Clear **Include unsigned Windows x64 installer** for Android and service only.
2. Wait for **Test, build and sign one release** and **Publish stable GitHub release** to succeed. Check the run summary for direct download links. The short-lived CI artifact is only a transfer between jobs.
3. In **Releases → Latest**, download `Layaider-Release-vYYYY.MM.DD.N.apk`. The other assets are a matching service ZIP and `SHA256SUMS.txt`. On Windows you can compare `Get-FileHash` for the APK with the published checksum. With Android Build Tools you can also run `apksigner verify --print-certs` against the APK and compare the SHA-256 certificate digest with your private backup's public fingerprint.
4. Open the APK on the phone. Android may ask you to allow installs from the browser or file manager you used. Review its prompts. Keep existing installations and data if Android reports an identity mismatch.
5. With the service stopped, open **Repositories** and choose a phone workspace. Create a test project and save a file. Commit it in **Git**, then reopen the app. Confirm the file appears in Android Files and that the commit appears in the app. Test both export formats outside the project.
6. Change a colour in **Settings → Colours & themes** and check that it survives reopening. Check for stable updates. If you use the service, connect to the matching build, confirm that the selected repository is labelled **Server**, then check that phone projects remain available with the service stopped.

## Stage 4 · Subsequent releases

Change only the application version in `src/update.py` when assigning a release number. Use a valid date in 2000–2099 and a sequence of 1–999 with no leading zero. For example, after `2027.01.02.3` use `2027.01.02.4` on the same date. The release tag starts with `v`. The Android version code is generated from the date and sequence and remains stable across workflow retries.

Commit and push the complete update first. On GitHub, check that the default branch shows your new commit and the intended version in `src/update.py`. Check **Actions → Layaider stable release** for the new run. If the repository variable `LAYAIDER_AUTO_RELEASE` is `off`, use **Run workflow** on the default branch. Re-running an older job uses its original commit.

The summary shows the selected tag and commit. An already published stable release with the same tag, commit and requested downloads finishes successfully without rebuilding or publishing anything. A later push at the same published version updates only the website. A manual run against a different commit with the same version stops for review, as do unfinished releases, missing required downloads, occupied tags or older versions. Leave published tags intact. To add Windows to a previously Android-only release, publish a new version with Windows enabled.

By default the app checks once a day when opened, with a shorter delay after connectivity errors. You can turn off daily checks or check manually. It performs no background polling. Download the release, review it and choose to install the verified update. If Android asks, allow Layaider as an installation source and return to Layaider. Confirm Android's update prompt. The app checks the expected repository, release tag, exact asset, size, GitHub SHA-256, package, newer build number, Android compatibility and matching signing certificate. It rejects drafts, prereleases and debuggable APKs.

## Updating the optional service on the phone

Direct tabs and requirement checks need the matching service. Installing an APK updates the installed workspace. It leaves your separate service installation untouched. If an older service responds but the shared screens cannot connect, choose **Save service ZIP**. Save the archive where your service can read it. Finish Aider and back up local edits.

Choose **Home → Open server in browser** or open the address printed by the running service. In **Settings → Layaider updates**, enter the absolute service-side path to the saved ZIP or its extracted folder. Select **Preview local update**, review the changes and confirm **Install and restart**. Reconnect the APK after the service restarts. If this update screen is missing, follow [manual update and recovery](../docs/UPDATES.md).

For a first installation, extract the service ZIP in Termux or Debian and follow [the setup guide](../docs/SETUP.md). See [update and recovery](../docs/UPDATES.md) for local backups and Git fast-forwards. GitHub source updates follow your selected Git branch, so use the included ZIP to match a particular APK release.

## Build and troubleshooting

- The workflow uses one Ubuntu build with the installed JDK 21 and Android SDK 36. It installs SDK 36 and Build Tools 36.0.0 only if missing. AAPT2, javac, D8, zipalign and apksigner produce one universal APK. No Gradle, npm, Maven, emulator matrix, scheduled run or debug variant is used.
- A second job rechecks the archive hashes and tag, then publishes only the three release files at the build commit. Restrict access to the repository and allow GitHub Actions to publish releases. If publishing alone failed, inspect its log and the status of the tag. An unexpired artifact may allow rerunning just the failed job.
- If the app cannot find a release, check repository visibility and **Releases → Latest**. A branch, Git tag, draft, prerelease or CI artifact alone cannot provide an update. After a repository rename, install a release built in the new repository with the same package and signing key.
- If Android declines the installation, check Android compatibility, storage and installation permissions. Device, organisation and regional verification policies can also affect sideloading. Do not uninstall to bypass a signature warning.
- If Harbour fails to open, update Android System WebView and try again. Native recovery tools provide a basic folder editor and release controls. Avoid clearing app data because that removes phone Git history.
- If the service cannot be reached, verify its port and version in a browser on the phone. The APK connects to loopback only for service traffic. The release client uses HTTPS.

## Reference documentation

- [GitHub runner tools](https://github.com/actions/runner-images/blob/main/images/ubuntu/Ubuntu2404-Readme.md)
- [GitHub Actions concurrency](https://docs.github.com/en/actions/concepts/workflows-and-actions/concurrency)
- [GitHub release API](https://docs.github.com/en/rest/releases/releases)
- [Android app signing](https://developer.android.com/studio/publish/app-signing)
- [Android developer verification](https://developer.android.com/developer-verification)

