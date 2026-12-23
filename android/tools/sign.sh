#!/usr/bin/env bash
# No signing key is ever produced on a runner. Only this step sees the two secrets.
set -eu -o pipefail
: "${LAYAIDER_KEYSTORE_BASE64:?Missing LAYAIDER_KEYSTORE_BASE64}"
: "${LAYAIDER_KEYSTORE_PASSWORD:?Missing LAYAIDER_KEYSTORE_PASSWORD}"
: "${LAYAIDER_SIGNER_SHA256:?Missing public LAYAIDER_SIGNER_SHA256 variable}"
: "${TAG:?Missing release tag}"
[[ "$TAG" =~ ^v20[0-9]{2}\.[0-9]{2}\.[0-9]{2}\.[1-9][0-9]{0,2}$ ]]
[[ "$LAYAIDER_SIGNER_SHA256" =~ ^[a-f0-9]{64}$ ]]
umask 077
tools="$ANDROID_HOME/build-tools/36.0.0"
cd "$RUNNER_TEMP/layaider-output"
work="$(mktemp -d "$RUNNER_TEMP/layaider-key.XXXXXXXX")"
trap 'rm -rf "$work"' EXIT
printf %s "$LAYAIDER_KEYSTORE_BASE64" | base64 --decode > "$work/key.p12"
unset LAYAIDER_KEYSTORE_BASE64
apk="Layaider-Release-$TAG.apk"
"$tools/apksigner" sign --ks "$work/key.p12" --ks-type PKCS12 --ks-key-alias layaider \
  --ks-pass env:LAYAIDER_KEYSTORE_PASSWORD --key-pass env:LAYAIDER_KEYSTORE_PASSWORD \
  --v4-signing-enabled false --out "$apk" aligned.apk
unset LAYAIDER_KEYSTORE_PASSWORD
rm -f "$work/key.p12"
"$tools/apksigner" verify --verbose --print-certs "$apk" > "$work/verification"
grep -F "Signer #1 certificate SHA-256 digest: $LAYAIDER_SIGNER_SHA256" "$work/verification" >/dev/null ||
    { echo '::error::Certificate fingerprint mismatch. Check your Layaider signing key.'; exit 1; }
"$tools/zipalign" -c -P 16 4 "$apk"
rm -f aligned.apk
sha256sum "$apk" "Layaider-Service-$TAG.zip" > SHA256SUMS.txt
echo "Verified the release signature, certificate fingerprint and alignment."
