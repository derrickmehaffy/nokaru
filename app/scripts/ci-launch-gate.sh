#!/usr/bin/env bash
# CI launch gate (release-apk.yml `build`, release-launch-gate.yml on PRs): sign a THROWAWAY copy of
# the unsigned release APK with a keystore made here and now, then cold-start it on the runner's
# emulator with release-smoke.sh. A crash at start-up fails the job, so a crashing APK never
# reaches `sign` (which needs `build`) or publishing. v1.2.0 shipped an R8 start-up crash that only
# a minified release APK could show.
#
#   app/scripts/ci-launch-gate.sh <app-release-unsigned.apk> [result-file]
#
# With a result file, writes `ok`, `crash` or `install` to it once the launch check itself has
# run, so the workflow can tell "the app crashed" or "the APK didn't install" (never retried) from
# "the emulator or setup failed" (no file: retried once, then the job fails closed).
#
# The throwaway keystore and the signed copy live in a temp dir and are deleted on exit; the
# unsigned APK given is never modified (it is what `sign` signs with the real key). No secret is
# used or needed.
set -euo pipefail

UNSIGNED="${1:?usage: ci-launch-gate.sh <app-release-unsigned.apk> [result-file]}"
RESULT="${2:-}"
[ -s "$UNSIGNED" ] || { echo "ci-launch-gate: no APK at $UNSIGNED" >&2; exit 2; }
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

: "${ANDROID_HOME:?ANDROID_HOME must be set}"
bt="$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
pass="$(head -c 24 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 20)"

keytool -genkeypair -noprompt -keystore "$work/throwaway.jks" -storepass "$pass" -keypass "$pass" \
  -alias gate -keyalg RSA -keysize 2048 -validity 1 -dname "CN=Nokaru CI launch gate (throwaway)" >/dev/null 2>&1
"$bt/zipalign" -P 16 -f 4 "$UNSIGNED" "$work/aligned.apk"
"$bt/apksigner" sign --ks "$work/throwaway.jks" --ks-pass "pass:$pass" --ks-key-alias gate \
  --out "$work/gate.apk" "$work/aligned.apk"

rc=0
"$here/release-smoke.sh" "$work/gate.apk" || rc=$?
if [ -n "$RESULT" ]; then
  # 3: a crash or a dead process at start-up (release-smoke.sh). Anything else non-zero means the
  # check couldn't run (the emulator or setup): no result, so the workflow retries.
  case "$rc" in
    0) echo ok >"$RESULT" ;;
    3) echo crash >"$RESULT" ;;
    4) echo install >"$RESULT" ;;
  esac
fi
exit "$rc"
