#!/usr/bin/env bash
# Release smoke flows (app/e2e/smoke, Maestro) on the emulator, against a local Strapi.
# Not in CI yet: run it by hand before a release (docs/release-checklist.md).
#
#   SMOKE_EMAIL=… SMOKE_PASSWORD=… app/scripts/smoke.sh            # every flow
#   SMOKE_EMAIL=… SMOKE_PASSWORD=… app/scripts/smoke.sh 03 05      # flows whose names start 03, 05
#   app/scripts/smoke.sh --start-strapi …                           # also start the local Strapi
#
# Environment:
#   ADB_EMU_SERIAL    the emulator (default emulator-5554, as adb-emu.sh). Only an emulator passes
#                     adb-emu.sh's checks, so a real phone is never touched.
#   SMOKE_EMAIL, SMOKE_PASSWORD
#                     a local test account on that server (never a real one).
#   SMOKE_SERVER      the server as this computer sees it (default http://127.0.0.1:1337); the
#                     app reaches it as 10.0.2.2 from the emulator.
#   METRO_URL         for a dev client: Metro as the emulator sees it (default
#                     http://127.0.0.1:8084, forwarded with `adb reverse`). A release build ignores it.
#   MAESTRO           the Maestro CLI (default `maestro` on PATH).
#   SMOKE_OUTPUT      where Maestro writes its report and debug output (default a new temp dir,
#                     outside the repo: it records SMOKE_PASSWORD).
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
app="$(cd "$here/.." && pwd)"
repo="$(cd "$app/.." && pwd)"
adb_emu="$here/adb-emu.sh"
serial="${ADB_EMU_SERIAL:-emulator-5554}"
server="${SMOKE_SERVER:-http://127.0.0.1:1337}"
metro="${METRO_URL:-http://127.0.0.1:8084}"
maestro="${MAESTRO:-maestro}"
start_strapi=0
only=()

for arg in "$@"; do
  case "$arg" in
    --start-strapi) start_strapi=1 ;;
    -h | --help) sed -n '2,20p' "$0"; exit 0 ;;
    *) only+=("$arg") ;;
  esac
done

fail() {
  echo "smoke: $1" >&2
  exit 1
}

# 1. The emulator, through the guarded wrapper (refuses anything that isn't an emulator).
ADB_EMU_SERIAL="$serial" "$adb_emu" get-state >/dev/null || fail "no emulator at $serial (adb-emu.sh refused)"

# 2. The local Strapi. Starting it is opt-in, and only once admin autoOpen is off: a development
#    `strapi start` otherwise opens the admin in the owner's browser.
if ! curl -fsS -o /dev/null "$server/_health"; then
  [ "$start_strapi" = 1 ] || fail "no Strapi at $server (start it, or pass --start-strapi)"
  grep -q "autoOpen: false" "$repo/server/config/admin.ts" ||
    fail "server/config/admin.ts doesn't set autoOpen: false; not starting Strapi"
  echo "smoke: starting Strapi (logs in $repo/server/.tmp/smoke-strapi.log)"
  mkdir -p "$repo/server/.tmp"
  (cd "$repo/server" && NODE_ENV=development nohup npx strapi start >.tmp/smoke-strapi.log 2>&1 &)
  for _ in $(seq 1 90); do
    curl -fsS -o /dev/null "$server/_health" && break
    sleep 2
  done
  curl -fsS -o /dev/null "$server/_health" || fail "Strapi didn't come up at $server"
fi

# 3. The test account and Maestro.
[ -n "${SMOKE_EMAIL:-}" ] && [ -n "${SMOKE_PASSWORD:-}" ] || fail "set SMOKE_EMAIL and SMOKE_PASSWORD (a local test account)"
command -v "$maestro" >/dev/null || fail "Maestro not found (set MAESTRO, or put maestro on PATH)"

# 4. Awake and unlocked (folding the emulator locks it), and a dev client can reach Metro here.
ADB_EMU_SERIAL="$serial" "$adb_emu" shell input keyevent KEYCODE_WAKEUP >/dev/null
ADB_EMU_SERIAL="$serial" "$adb_emu" shell wm dismiss-keyguard >/dev/null
ADB_EMU_SERIAL="$serial" "$adb_emu" reverse tcp:8084 tcp:8084 >/dev/null 2>&1 || true

# 5. The flows, on that serial only. With names given, just the flows that start with them.
flows=("$app/e2e/smoke")
if [ "${#only[@]}" -gt 0 ]; then
  flows=()
  for prefix in "${only[@]}"; do
    for f in "$app"/e2e/smoke/"$prefix"*.yaml; do
      [ -e "$f" ] && flows+=("$f")
    done
  done
  [ "${#flows[@]}" -gt 0 ] || fail "no flow matches: ${only[*]}"
fi

# Maestro's debug output records the -e values, the test password included: keep it out of the
# repo (a temp dir, or SMOKE_OUTPUT) and never attach it anywhere public.
out="${SMOKE_OUTPUT:-$(mktemp -d -t nokaru-smoke.XXXXXX)}"
mkdir -p "$out"
echo "smoke: Maestro output in $out (it contains the test password; delete it when done)"
export MAESTRO_CLI_NO_ANALYTICS=1
"$maestro" --device "$serial" test \
  -e SMOKE_EMAIL="$SMOKE_EMAIL" -e SMOKE_PASSWORD="$SMOKE_PASSWORD" -e METRO_URL="$metro" \
  --format junit --output "$out/report.xml" --debug-output "$out" \
  "${flows[@]}"
