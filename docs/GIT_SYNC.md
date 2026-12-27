# GitHub setup and sync

## Choose a GitHub account

In **Connections**, create one connection per GitHub account on each device. Give each connection a distinct label, enter the account's GitHub username, and choose HTTPS or SSH.

- **HTTPS.** Use a GitHub personal access token with access to the intended repository. A fine-grained token needs Contents read access to fetch and Contents write access to push. Repository creation additionally requires the appropriate Administration permission for fine-grained tokens and may be restricted by an organisation. A token limited to an existing repository may need to be updated separately to cover a newly created repo.
- **SSH.** Add the public key to the intended GitHub account. Enter its matching private key's file path in the connection. Use a separate key per account and load passphrase-protected keys into your SSH agent. With a GitHub username set, Layaider checks the account GitHub reports before connecting.
- **Public access.** Use this for cloning or fetching a public repository without an account. Select a writable connection before you publish.

The selected GitHub connection controls access. The commit name and email control attribution. You can apply the connection’s identity to the local repository or keep its existing Git identity. Layaider uses a clean remote URL. For a target saved by an older build, reconnect with the intended profile to remove credentials embedded in the old remote URL.

## Apply an existing account

Choose **Repositories → Choose GitHub account** on the active repository, or open **Sync → GitHub setup**. For a local Git without a remote, choose a saved login and click **Use account for this repository**. You can leave the URL blank until you have a GitHub destination. Alternatively choose **Connections → use on active repo**. The selection belongs to this local path and stays on this server.

Enter or check the URL and branch and choose **Validate and connect**. This step is also how to switch a linked repository from public access to a saved login. Check the connection's commit identity settings before linking. Review and confirm the push separately. Use **Connections → Clone with this account** to start a new working copy with a specified login.

## Start a repository

You can clone before adding any local repository. Enter a new folder name in an existing parent directory. Git creates the folder and its hidden Git metadata. An empty remote has no files to pull. Add files in the clone and make the first commit under **Git changes**. If you cloned with public access, choose a writable account in **GitHub setup** and validate it before publishing.

**Repositories → Local folder** also lets you add an existing checkout or initialise a local folder. New local repositories use the Git setting `init.defaultBranch` when configured and otherwise start on `main`.

| Starting point | In Layaider | What to do next |
| --- | --- | --- |
| A local Git repo and an existing GitHub repo | Select the local folder. Open **Sync → GitHub setup → Connect this local repo**. Choose the account and paste the repo URL. | Fetch and inspect the comparison. Preview Pull if you’re behind, or Preview Push if you’re ahead. |
| GitHub is the starting point | Choose **Clone from GitHub** on Overview or in Repositories. Pick the account and a new folder. | Layaider checks out the chosen branch, sets tracking, and selects the clone. |
| An initialised local repo with zero commits | Connect it to GitHub, then select **Preview first pull** and confirm the preview. | Use a folder with no local work in it. Git also protects ignored files that would be overwritten. |
| Local work needs a new GitHub repo | Open **GitHub setup → Create an empty repository on GitHub**. Pick a token account, owner, name, and visibility. Review the account and destination, then confirm creation. | Connect the local repo to the created URL. Review and commit local files, then Preview Push to publish the first branch. |

The remote name defaults to `origin`. Leave **Remote branch** blank to use GitHub’s advertised default, whether it is `main`, `master`, or another branch. An empty remote starts with `main` unless you enter a branch explicitly. Git can track `origin/main` from a local branch named `master`. If `origin` is already a different repository, choose another remote name or update the existing remote in Git intentionally.

## Update from more than one device

Before starting work, select the intended local repo and **Preview Pull**. The preview fetches and shows where the change would come from. An ordinary pull fast-forwards a clean branch. If each device has committed independently, choose **rebase** and review the incoming and outgoing counts. Resolve any conflicts before proceeding or use **Abort** on the Sync page.

Before leaving a device, review and commit your changes in **Git changes**, then use **Preview Push**. Verify the GitHub URL, branch, account, and outgoing count. GitHub can still reject the final push because of a branch rule or a server-side check. Use your normal project checks before publishing. For Layaider, run `bash scripts/validate.sh` and `bash scripts/public_check.sh`. The Sync screen revalidates your preview when you confirm it. If another device advances the branch in the meantime, fetch again and review a new preview.

## Publish changes from a downloaded ZIP

1. Keep the ZIP and its extracted folder as a source copy. Clone the current GitHub repository to a new folder with the intended account.
2. Use a new branch in that clone if the ZIP might predate some GitHub changes or if you want to review a pull request. Use **Git changes** to inspect differences after copying over the intended source files. Confirm deletions individually and preserve remote-side changes where both copies changed.
3. Keep the clone's `.git` directory and your device’s own runtime configuration. For the public Layaider repository, use the public file set in `scripts/release.manifest`. Local config, the DEV sentinel, private development files, test logs and caches belong outside the public upload.
4. Run the project checks, commit the reviewed changes on top of the cloned history, and preview the push. If you used a new branch, select it locally and connect it to the same GitHub URL. Enter the new branch name and check **Allow publishing a new remote branch** before previewing the push.

If your original development checkout already has Git history, fetch on that checkout first. Shared history lets you pull or rebase it directly and then apply the ZIP’s changes there. For a ZIP with no common history, copying intended changes onto a fresh clone preserves GitHub’s commits and gives you a normal diff to review.
