#!/usr/bin/env bash
# SDK-only, single universal release APK. No network calls or dependency resolver.
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${ANDROID_HOME:?Android SDK is required}"
: "${GITHUB_REPOSITORY:?Set owner/repository for the public release feed}"
: "${RUNNER_TEMP:?Set RUNNER_TEMP to a private build directory}"
version="$(python3 android/tools/release.py)"
code="$(python3 android/tools/release.py --code)"
tools="$ANDROID_HOME/build-tools/36.0.0"
platform="$ANDROID_HOME/platforms/android-36/android.jar"
work="$(mktemp -d "$RUNNER_TEMP/layaider-build.XXXXXXXX")"
trap 'rm -rf "$work"' EXIT
mkdir -p "$work"/{classes,dex,policy} "$RUNNER_TEMP/layaider-output"
out="$RUNNER_TEMP/layaider-output"
javac --release 8 -encoding UTF-8 -d "$work/policy" \
    android/src/dev/layaider/app/TermuxProperties.java android/tests/TermuxPropertiesTest.java \
    android/src/dev/layaider/app/UpdatePolicy.java android/tests/UpdatePolicyTest.java \
    android/src/dev/layaider/app/WorkspaceFiles.java android/tests/WorkspaceFilesTest.java \
    android/src/dev/layaider/app/PhoneGit.java android/tests/PhoneGitTest.java \
    android/src/dev/layaider/app/GitWire.java android/tests/GitWireTest.java
java -cp "$work/policy" dev.layaider.app.TermuxPropertiesTest
java -cp "$work/policy" dev.layaider.app.WorkspaceFilesTest
java -cp "$work/policy" dev.layaider.app.PhoneGitTest
java -cp "$work/policy" dev.layaider.app.GitWireTest
java -cp "$work/policy" dev.layaider.app.UpdatePolicyTest "$version" "$code"
python3 android/tools/release.py --stage "$work/assets"
cp "$work/assets/service.zip" "$out/Layaider-Service-v$version.zip"
"$tools/aapt2" compile --dir android/res -o "$work/resources.zip"
"$tools/aapt2" link -o "$work/base.apk" -I "$platform" --manifest android/AndroidManifest.xml \
    --version-code "$code" --version-name "$version" --min-sdk-version 28 --target-sdk-version 36 \
    -A "$work/assets" "$work/resources.zip"
mapfile -d '' sources < <(find android/src -name '*.java' -print0)
javac --release 8 -encoding UTF-8 -classpath "$platform" -d "$work/classes" "${sources[@]}"
jar cf "$work/program.jar" -C "$work/classes" .
"$tools/d8" --release --lib "$platform" --min-api 28 --output "$work/dex" "$work/program.jar"
test -s "$work/dex/classes.dex"
(cd "$work/dex" && zip -q -0 "$work/base.apk" classes*.dex)
"$tools/zipalign" -P 16 -f 4 "$work/base.apk" "$out/aligned.apk"
"$tools/aapt2" dump badging "$out/aligned.apk" > "$work/badging"
grep -F "package: name='dev.layaider.app' versionCode='$code' versionName='$version'" "$work/badging"
grep -F "launchable-activity: name='dev.layaider.app.MainActivity'" "$work/badging"
if grep -q 'application-debuggable' "$work/badging"; then
    echo "::error::Release unexpectedly debuggable"; exit 1
fi
unzip -p "$out/aligned.apk" assets/service.zip | cmp - "$out/Layaider-Service-v$version.zip"
unzip -p "$out/aligned.apk" assets/repository.txt | grep -Fx "$GITHUB_REPOSITORY"
python3 android/tools/release.py --verify-apk "$out/aligned.apk"
