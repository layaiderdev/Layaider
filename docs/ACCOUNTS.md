# Layaider accounts and encrypted backups

Local Git, local connections and offline work do not need a Layaider account. Start in Connections on the Android workspace or the local dashboard on localhost or 127.0.0.1. The hosted desktop launcher and a LAN server address cannot unlock a local vault directly. Use the same local address, port and browser profile on each visit. Changing any of these can look like a new device.

## First use

1. Request a sign-in email. Open the link within ten minutes in any browser. Match the six-digit request number shown in the initiating app. Ignore requests you did not start.
2. Back in the original app, enrol an authenticator using the QR or manual setup secret. Enter its time-based code. Keep the authenticator safe. There is no support reset.
3. Save an optional vault backup key somewhere separate. A separate single-use destruction code allows anyone holding it and the email address to request deletion. It gives no read access. Keep both codes offline and apart.
4. Test with a disposable GitHub connection first. Choose which connections to add. Confirm the account identity before restoring a connection. Secure every device that you approve.
5. Share linked repository status on each device. Reports show the most recent snapshot, including branch, account label and local or remote counts. Optional periodic reports use local tracking data while the dashboard is visible. Use **Check GitHub & share this device’s status** for a remote check. Refresh the target before a pull. GitHub holds published work. Unpublished changes stay on their source device. Direct device transfers and external provider sign-in are planned.

## Another device

Verify email and an authenticator code. Then approve the matching device fingerprint on a trusted device or enter the optional vault backup key locally. A backup key cannot sign you in. Do not approve unexpected requests. A newly signed-in device has 30 minutes to unlock. Trusted sessions expire after 90 days. Sensitive changes require fresh verification within five minutes.

If every trusted device and backup key is lost, the encrypted content is inaccessible. If you still have both factors, you can request deletion and start again. Losing a sign-in factor blocks new sign-ins. Without the destruction code or sufficient proof, remote deletion is unavailable. You can still remove local data.

## Privacy and limits

The client encrypts selected GitHub tokens, connection details, linked repository reports, labels, shared preferences and vault activity. A single unlocked vault has access to all included tokens. Selective restore limits what gets copied to local connections. Local-only projects, raw files, Git objects, paths, SSH keys, model provider keys and browser or CLI sign-ins stay outside the vault.

Private device keys use non-exportable Web Crypto keys stored in the browser or WebView profile. Clearing site data, removing the app or losing the profile can destroy access. Protect the OS account and browser. An unlocked device, compromised dashboard code or malicious extension could access secrets. Encryption protects stored vault content. It cannot protect against a compromised endpoint. A backup key paired with a copy of the encrypted vault and its key envelope can be used offline.

Cloudflare handles email, authentication, device public keys, session verification, network metadata and timing. The service protects authenticator seeds separately using a Worker secret. Keep the Worker and TOTP_KEY intact. Losing the secret prevents verification. Never paste keys, QR images, links, tokens or service logs into an issue.

## Removing access

Revoking a device changes the vault key and invalidates the previous vault backup key. Create a replacement. Removing a local session leaves existing local Git credentials in place. If offline, check the device list from another device later. Revoke exposed tokens directly at GitHub. Cloud deletion cannot delete a GitHub repository, erase offline copies or revoke third-party credentials.

Deletion and reset pause cloud writes for 72 hours. Confirm both factors on a trusted device to cancel before the deadline. The hourly cleanup removes expired accounts from the active database. Optional inactivity deletion defaults off and uses a two-year inactivity period with a 30-day notice. Provider backups may retain earlier encrypted records. Before restoring a database, isolate it, reconcile removals and invalidate old sessions. Never reconnect a historical database directly to the live Worker.

## Device verification and sign-out

The new client uses the existing trusted device session, confirmed email and a fresh authenticator code. The Worker holds a replacement session pending for five minutes. The device saves both credentials in its encrypted local record before asking the Worker to activate the replacement. A lost reply can be retried on reopening the vault. If a pending replacement expires, verify again using the existing device. Removal invalidates the pending credential. Approval for a new device and the optional backup key are unchanged.

An offline sign-out removes the local key and reports whether cloud removal was confirmed. Check Devices on another trusted device when removal is unconfirmed. Keep the last trusted device or a backup key if you need to unlock existing data. No provider reset is available.

## Operator checklist

Use the complete installer with `-DeployCloud` to update the existing layaider-accounts-v1 Worker after stable publication. It requires the original D1 database and the existing TOTP secret. It will neither initialize a database nor rotate that secret. Use `-CloudStatus` to check the service without publication. Check that the deployed version matches before using the new verification flow. Update older devices too, as their original client logic still uses single-step renewal. Reserve layaider.themaptable.com for this service. Configure Cloudflare Email Sending for that exact subdomain, with signin@layaider.themaptable.com as sender. No Gmail forwarding is required. Check the plan's recipient limits. The health endpoint verifies configuration and database access. Confirm actual delivery using a disposable account.

Before storing real credentials, review the code independently and test on the intended Windows and Android devices. Test enrolling two profiles, rejecting a mismatched request, restoring a disposable token, revoking a device and deleting the test account. Run node scripts/check-accounts.mjs with Node 24 or later for the offline integration suite.
