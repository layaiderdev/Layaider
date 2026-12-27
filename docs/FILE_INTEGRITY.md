# File integrity review

Open **Git → File integrity review** after copying an update into a project. A finding is a reason to look at the file. Layaider cannot tell whether a program runs correctly from its size or layout.

## Which files will leave this device?

- **Working files** compares the current files on disk with the last local commit, including new files Git has not ignored. Unchanged libraries do not need repeated approval.
- **Staged for commit** checks the actual Git index on the server. A late fix in the working file does not update an already staged version. Unstage the old version and stage the corrected file.
- **Phone** uses the files selected for a local commit. Ignored files keep their separate override checks.
- **Outgoing to GitHub** checks the final local commit against the freshly fetched destination branch. An empty destination has no prior files to compare. Individual intermediate commits are not compared by this check. Phone push compares the selected working files against GitHub file sizes and versions. It does not delete other GitHub files. The phone requests a previous GitHub file only when you inspect it.

## What should I do?

1. Select **View & compare**. Check the path, previous size, proposed size and contents. **History** shows recent commits affecting the path on a server, or recent project commits on a phone.
2. A compact one-line library such as `vendor/fflate.js` can be completely legitimate. Check its source or run the project. If it is the intended library, choose **Choices → Mark intentionally minified**. A tiny icon module might instead warrant **Accept version**.
3. If a ZIP appears incomplete, go back and check its folder structure before publishing. A move can look like a deletion and a new file. Look at the proposed destination as well.
4. For a mistake, go back and correct the source or use **Restore last commit** in the working file review when available. Confirm the path first. This replaces the current working file and saves existing bytes in the server's state directory or Android private app storage. A deleted file has no working bytes to back up. Check the staged list again. Server Git history also offers an older revision restore, which changes the staged copy as well.
5. If an incorrect file is already committed, correct it and commit the repair before pushing. Inspect the outgoing commits separately, especially if an intermediate version contained private data.

## How Layaider classifies changes

| Level | Why it appeared |
| --- | --- |
| Critical | Emptied file, likely placeholder, unresolved conflict, multiple removals or large project-wide loss. Confirm explicitly to proceed. Git can still refuse an unresolved merge. |
| Warning | Missing file or a reduction greater than 80% of the previous byte count. |
| Check | Very short new or shortened source file. |
| Information | A compact file that might have been minified. |

Multiple removals means at least five files, or at least three and a quarter of the original tracked files. Project loss means at least 40% of the bytes from a baseline of 4 KiB or more. Binary files and files over 2 MiB receive size checks only. Previews show the first 96 KB of readable content. These are heuristics. Protected Git paths remain subject to separate restrictions.

## Which choices are remembered?

**Accept version**, **Dismiss warning** and **Mark intentionally minified** remember the reviewed content for this repository on the host device. A different version is evaluated again. **Trust folder** covers directly contained files. **Trust type** covers that extension throughout the repository. Both apply only to short-file and compact-code notices. Open **Review settings** to remove saved decisions. Critical findings still require confirmation.

These choices leave Git tracking alone. Only use **Ignore** on a new file if you actually intend to add a rule to `.gitignore`. Using **Leave** keeps it out of this commit without adding a rule.
