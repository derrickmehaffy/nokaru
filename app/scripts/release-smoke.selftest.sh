#!/usr/bin/env bash
# Self-test for release-smoke.sh's exit codes, which the CI launch gate depends on:
#   0 ok, 3 crash or dead process (the verdict), 4 a real install failure (adb "Failure [INSTALL_…]",
#   not retried), anything else (5: no emulator or an adb error) = the check didn't run (retried).
# Touches no device: a stub adb answers through adb-emu.sh's checks.
# Run: bash app/scripts/release-smoke.selftest.sh
set -uo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
smoke="$here/release-smoke.sh"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
fail=0
: >"$tmp/app.apk"
echo x >"$tmp/app.apk"

# Stub adb, driven by env vars. adb-emu.sh calls it as: adb -s SERIAL <args>.
cat >"$tmp/adb" <<'EOF'
#!/usr/bin/env bash
shift 2 # drop -s SERIAL
case "$*" in
  get-state) echo "${STUB_STATE-device}" ;;
  "shell getprop ro.kernel.qemu") echo "1" ;;
  "shell getprop ro.product.model") echo "sdk_gphone64_x86_64" ;;
  uninstall*) echo "Success" ;;
  install*)
    case "${STUB_INSTALL-ok}" in
      ok) echo "Success" ;;
      parse) echo "adb: failed to install x.apk: Failure [INSTALL_PARSE_FAILED_NOT_APK: Failed to parse]"; exit 1 ;;
      signature) echo "Failure [INSTALL_FAILED_UPDATE_INCOMPATIBLE: signatures do not match]"; exit 1 ;;
      offline) echo "adb: device offline"; exit 1 ;;
      gone) echo "adb: device 'emulator-5554' not found"; exit 1 ;;
    esac ;;
  "logcat -c -b all") ;;
  "logcat -d -b crash") [ "${STUB_CRASH-}" = 1 ] && printf 'E AndroidRuntime: FATAL EXCEPTION: main\nE AndroidRuntime: Process: app.nokaru, PID: 1\n' ;;
  "shell am force-stop app.nokaru") ;;
  "shell am start -W -n app.nokaru/.MainActivity") echo "Complete" ;;
  "shell pidof app.nokaru") [ "${STUB_ALIVE-1}" = 1 ] && echo 1234 || exit 1 ;;
  *) echo "unexpected: $*" >&2; exit 9 ;;
esac
EOF
chmod +x "$tmp/adb"

expect() { # expect <code> <label> [env assignments...]
  local want="$1" label="$2"; shift 2
  local code
  env ADB="$tmp/adb" RELEASE_SMOKE_WAIT_S=0 "$@" bash "$smoke" "$tmp/app.apk" >/dev/null 2>&1; code=$?
  if [ "$code" -eq "$want" ]; then echo "ok   exit $code: $label"; else echo "FAIL exit $code (want $want): $label"; fail=1; fi
}

expect 0 "cold-started and still running"
expect 3 "crashed at start-up"                  STUB_CRASH=1
expect 3 "not running after the wait"           STUB_ALIVE=0
expect 4 "real install failure: parse error"    STUB_INSTALL=parse
expect 4 "real install failure: signature"      STUB_INSTALL=signature
expect 5 "no emulator (adb-emu.sh refuses)"     STUB_STATE=unknown
expect 5 "emulator went offline during install" STUB_INSTALL=offline
expect 5 "emulator gone during install"         STUB_INSTALL=gone

exit "$fail"
