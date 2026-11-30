#!/usr/bin/env bash
# Release launch gate (docs/release-checklist.md §6): cold-launch a release APK on the emulator
# and fail on any crash. v1.2.0 shipped crashing at process start (R8 stripped WorkManager's
# database constructor) because only debug builds, which aren't minified, were ever launched.
#
#   app/scripts/release-smoke.sh <signed-release.apk>
#
# Emulator only: every adb call goes through adb-emu.sh, so it can never reach a phone. The APK must
# already be signed (the CI-signed release, or for a pre-release check an unsigned CI artifact
# signed locally with a throwaway or debug key, never the upload key). It uninstalls app.nokaru
# first (a different signature can't install over it), so the emulator's local app data is lost.
#
# Exit codes: 0 the app cold-started and is running; 3 it crashed or died at start-up (the
# verdict); 4 the APK didn't install (its own failure, e.g. a bad signature or parse error);
# anything else the check itself couldn't run (no emulator, …).
set -euo pipefail

APK="${1:?usage: release-smoke.sh <signed-release.apk>}"
PKG=app.nokaru
WAIT_S="${RELEASE_SMOKE_WAIT_S:-12}"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
adb_emu="$here/adb-emu.sh"

[ -s "$APK" ] || { echo "release-smoke: no APK at $APK" >&2; exit 2; }

"$adb_emu" uninstall "$PKG" >/dev/null 2>&1 || true
if ! out="$("$adb_emu" install "$APK" 2>&1)"; then
  echo "release-smoke: FAIL, the APK didn't install:" >&2
  tail -5 <<<"$out" >&2
  exit 4
fi
"$adb_emu" logcat -c -b all
"$adb_emu" shell am force-stop "$PKG"
"$adb_emu" shell am start -W -n "$PKG/.MainActivity" >/dev/null
sleep "$WAIT_S"

crash="$("$adb_emu" logcat -d -b crash || true)"
if grep -q "Process: $PKG" <<<"$crash"; then
  echo "release-smoke: FAIL, $PKG crashed on a cold start:" >&2
  grep -E "FATAL|Exception|Caused by" <<<"$crash" | head -20 >&2
  exit 3
fi
if ! "$adb_emu" shell pidof "$PKG" >/dev/null; then
  echo "release-smoke: FAIL, $PKG is not running ${WAIT_S}s after a cold start." >&2
  exit 3
fi
echo "release-smoke: OK, $PKG cold-started and is still running after ${WAIT_S}s with no crash."
