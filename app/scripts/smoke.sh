#!/usr/bin/env bash
# Release smoke flows (app/e2e/smoke, Maestro) on the emulator, against a local Strapi.
# Not in CI yet: run it by hand before a release (docs/release-checklist.md).
#
#   SMOKE_EMAIL=… SMOKE_PASSWORD=… app/scripts/smoke.sh            # every flow
#   SMOKE_EMAIL=… SMOKE_PASSWORD=… app/scripts/smoke.sh 03 05      # flows whose names start 03, 05
#   app/scripts/smoke.sh --start-strapi …                           # also start the local Strapi
#   app/scripts/smoke.sh --apk app-release.apk …                    # a built APK (no dev client)
#   app/scripts/smoke.sh --apk app-qa.apk …                         # the qa APK (scripts/build-qa.sh)
#
# With --apk the APK is installed (adb-emu.sh install -r); which flows run depends on its package
# (read with aapt2 from the Android SDK):
#   app.nokaru (a release APK): only read-only flows. Flows tagged writes or dev-only are skipped
#     (it talks to the live server, and has no Developer options), and so are signed-in ones
#     unless SMOKE_EMAIL/SMOKE_PASSWORD are set. With no account that leaves flow 09: cold start,
#     sign-in screen, About and every shortcut, signed out.
#   app.nokaru.qa (the qa build, minified like a release but talking to the LOCAL server): every
#     flow but the dev-only ones, writes included, with a local test account.
# Only one of the two may be installed: both answer nokaru:// links. Without --apk, every flow
# runs on the installed dev client (bundle from METRO_URL).
#
# Environment:
#   ADB_EMU_SERIAL    the emulator (default emulator-5554, as adb-emu.sh). Only an emulator passes
#                     adb-emu.sh's checks, so a real phone is never touched.
#   SMOKE_EMAIL, SMOKE_PASSWORD
#                     a test account on that server (never a real one). Required except with --apk.
#   SMOKE_SERVER      the server as this computer sees it (default http://127.0.0.1:1337); the
#                     app reaches it as 10.0.2.2 from the emulator.
#   METRO_URL         for a dev client: Metro as the emulator sees it (default
#                     http://127.0.0.1:8084, forwarded with `adb reverse`). A release build ignores it.
#   EXPO_PUBLIC_SERVER_URL
#                     for a dev client: the server Metro's bundle talks to, exactly as Metro was
#                     started with it (e.g. http://10.0.2.2:1337). It must be a local host, or the
#                     run is refused: a bundle without it talks to Nokaru Cloud. The launch flow
#                     also checks the app's DEV pill names a local host before any sign-in.
#   MAESTRO           the Maestro CLI (default `maestro` on PATH).
#   ANDROID_HOME      the Android SDK, for aapt2 with --apk (default ~/Android/Sdk).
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
apk=""
only=()

while [ $# -gt 0 ]; do
  case "$1" in
    --start-strapi) start_strapi=1 ;;
    --apk) shift; apk="${1:-}"; [ -n "$apk" ] || { echo "smoke: --apk needs a file" >&2; exit 1; } ;;
    -h | --help) sed -n '2,35p' "$0"; exit 0 ;;
    *) only+=("$1") ;;
  esac
  shift
done

fail() {
  echo "smoke: $1" >&2
  exit 1
}

# 1. The emulator, through the guarded wrapper (refuses anything that isn't an emulator).
ADB_EMU_SERIAL="$serial" "$adb_emu" get-state >/dev/null || fail "no emulator at $serial (adb-emu.sh refused)"

# The app: the dev client (app.nokaru), or the APK's own package. A qa APK (app.nokaru.qa) is
# debug-signed and talks to a local server: it never goes in app/dist, where release APKs go.
app_id="app.nokaru"
qa=0
if [ -n "$apk" ]; then
  [ -f "$apk" ] || fail "no APK at $apk"
  sdk="${ANDROID_HOME:-$HOME/Android/Sdk}"
  aapt2="$(ls -d "$sdk"/build-tools/*/ 2>/dev/null | sort -V | tail -1)aapt2"
  [ -x "$aapt2" ] || fail "aapt2 not found under $sdk/build-tools (set ANDROID_HOME)"
  app_id="$("$aapt2" dump badging "$apk" | sed -n "s/^package: name='\([^']*\)'.*/\1/p")"
  case "$app_id" in
    app.nokaru) ;;
    app.nokaru.qa)
      qa=1
      case "$(cd "$(dirname "$apk")" && pwd)/" in
        "$app/dist/"*) fail "a qa APK never goes in app/dist (release APKs only): move it out" ;;
      esac ;;
    *) fail "$apk is '${app_id:-not an APK}', not app.nokaru or app.nokaru.qa" ;;
  esac
fi

# 2. The local Strapi. Starting it is opt-in, and only once admin autoOpen is off: a development
#    `strapi start` otherwise opens the admin in the owner's browser. `strapi start` runs the
#    built config, so both the source and dist/ must say so (build first if dist is missing).
# (Not needed for a release APK, which talks only to Nokaru Cloud, nor for a qa APK with no account.)
needs_server=1
[ -n "$apk" ] && [ "$qa" = 0 ] && needs_server=0
[ "$qa" = 1 ] && { [ -z "${SMOKE_EMAIL:-}" ] || [ -z "${SMOKE_PASSWORD:-}" ]; } && needs_server=0
if [ "$needs_server" = 1 ] && ! curl -fsS -o /dev/null "$server/_health"; then
  [ "$start_strapi" = 1 ] || fail "no Strapi at $server (start it, or pass --start-strapi)"
  grep -q "autoOpen: false" "$repo/server/config/admin.ts" ||
    fail "server/config/admin.ts doesn't set autoOpen: false; not starting Strapi"
  [ -f "$repo/server/dist/config/admin.js" ] || fail "server/dist is missing: run npm run build in server/ first"
  grep -q "autoOpen: false" "$repo/server/dist/config/admin.js" ||
    fail "server/dist/config/admin.js doesn't set autoOpen: false (stale build?): run npm run build in server/"
  echo "smoke: starting Strapi (logs in $repo/server/.tmp/smoke-strapi.log)"
  mkdir -p "$repo/server/.tmp"
  # Detached from this script's output too: a caller piping it (smoke.sh | grep) isn't held open
  (cd "$repo/server" && NODE_ENV=development nohup npx strapi start >.tmp/smoke-strapi.log 2>&1 </dev/null &) >/dev/null 2>&1 </dev/null
  for _ in $(seq 1 90); do
    curl -fsS -o /dev/null "$server/_health" && break
    sleep 2
  done
  curl -fsS -o /dev/null "$server/_health" || fail "Strapi didn't come up at $server"
fi

# A dev client's bundle must talk to a local server, never Nokaru Cloud (PM ruling on #188): its
# server is EXPO_PUBLIC_SERVER_URL as Metro was started with it. The flows check the app's DEV pill too.
local_server=false
if [ -z "$apk" ]; then
  case "${EXPO_PUBLIC_SERVER_URL:-}" in
    http://localhost:* | http://127.0.0.1:* | http://10.0.2.2:* | http://localhost | http://127.0.0.1 | http://10.0.2.2) ;;
    *) fail "set EXPO_PUBLIC_SERVER_URL to the local server Metro was started with (e.g. http://10.0.2.2:1337), not '${EXPO_PUBLIC_SERVER_URL:-}'" ;;
  esac
  local_server=true
fi
# The qa APK's server is built in (build-qa.sh refuses anything but a local host): the flows
# check its DEV pill all the same
[ "$qa" = 1 ] && local_server=true

# 3. The test account (not needed for the signed-out release checks) and Maestro.
signed_in=1
if [ -z "${SMOKE_EMAIL:-}" ] || [ -z "${SMOKE_PASSWORD:-}" ]; then
  [ -n "$apk" ] || fail "set SMOKE_EMAIL and SMOKE_PASSWORD (a local test account)"
  signed_in=0
  echo "smoke: no test account: only the signed-out flows run"
fi
command -v "$maestro" >/dev/null || fail "Maestro not found (set MAESTRO, or put maestro on PATH)"

# 4. Awake and unlocked (folding the emulator locks it), and a dev client can reach Metro here.
ADB_EMU_SERIAL="$serial" "$adb_emu" shell input keyevent KEYCODE_WAKEUP >/dev/null
ADB_EMU_SERIAL="$serial" "$adb_emu" shell wm dismiss-keyguard >/dev/null
# Both apps answer nokaru:// links (a chooser would open), so only the one under test may be there
other="app.nokaru.qa"
[ "$app_id" = app.nokaru.qa ] && other="app.nokaru"
if ADB_EMU_SERIAL="$serial" "$adb_emu" shell pm list packages "$other" | tr -d '\r' | grep -qx "package:$other"; then
  fail "$other is installed on $serial too: both answer nokaru:// links. Uninstall it first (adb-emu.sh uninstall $other)"
fi
if [ -n "$apk" ]; then
  # Over the debug-signed dev client, a release-signed APK fails with
  # INSTALL_FAILED_UPDATE_INCOMPATIBLE: uninstall it first (an emulator; its data can go)
  if ! result="$(ADB_EMU_SERIAL="$serial" "$adb_emu" install -r "$apk" 2>&1)"; then
    case "$result" in
      *INSTALL_FAILED_UPDATE_INCOMPATIBLE*)
        echo "smoke: the installed $app_id has another signature (the dev client?): uninstalling it from $serial"
        ADB_EMU_SERIAL="$serial" "$adb_emu" uninstall "$app_id" >/dev/null || fail "couldn't uninstall $app_id"
        ADB_EMU_SERIAL="$serial" "$adb_emu" install "$apk" >/dev/null || fail "couldn't install $apk" ;;
      *) fail "couldn't install $apk: $(echo "$result" | tail -1)" ;;
    esac
  fi
  if [ "$qa" = 1 ]; then
    # The qa APK reaches the local server over loopback (build-qa.sh's default): forward
    # SMOKE_SERVER's port. From Android 17 it can't reach 10.0.2.2 (no ACCESS_LOCAL_NETWORK).
    server_port="$(echo "$server" | sed -nE 's#^[a-z]+://[^:/]+:([0-9]+).*#\1#p')"
    ADB_EMU_SERIAL="$serial" "$adb_emu" reverse "tcp:${server_port:-80}" "tcp:${server_port:-80}" >/dev/null ||
      fail "couldn't forward the server's port to $serial"
  fi
else
  # A dev client on this computer's Metro: forward METRO_URL's port (only for a local Metro)
  metro_host="$(echo "$metro" | sed -E 's#^[a-z]+://([^:/]+).*#\1#')"
  metro_port="$(echo "$metro" | sed -nE 's#^[a-z]+://[^:/]+:([0-9]+).*#\1#p')"
  case "$metro_host" in
    127.0.0.1 | localhost)
      ADB_EMU_SERIAL="$serial" "$adb_emu" reverse "tcp:${metro_port:-8081}" "tcp:${metro_port:-8081}" >/dev/null 2>&1 || true ;;
  esac
fi

# 5. The flows, on that serial only. Everything runs in config.yaml's order; with names given, or
#    with --apk (skipping dev-only flows, writes on a release APK, and signed-in ones without an account), the
#    chosen flow files are passed in file order instead (Maestro's flowsOrder can't skip flows).
skip=""
if [ -n "$apk" ]; then
  # A release APK writes nothing (the live server); the qa APK's server is local
  skip="dev-only writes"
  [ "$qa" = 1 ] && skip="dev-only"
  [ "$signed_in" = 1 ] || skip="$skip signed-in"
fi
has_skipped_tag() { # the flow's header (before ---) lists one of the skipped tags
  local header; header="$(sed '/^---/q' "$1")"
  for tag in $skip; do grep -qE "^  - $tag\$" <<<"$header" && return 0; done
  return 1
}
flows=("$app/e2e/smoke")
if [ "${#only[@]}" -gt 0 ] || [ -n "$skip" ]; then
  flows=()
  prefixes=("${only[@]+"${only[@]}"}")
  [ "${#prefixes[@]}" -gt 0 ] || prefixes=("")
  for prefix in "${prefixes[@]}"; do
    for f in "$app"/e2e/smoke/"$prefix"[0-9][0-9]-*.yaml "$app"/e2e/smoke/"$prefix"*.yaml; do
      [ -e "$f" ] || continue
      case "$(basename "$f")" in [0-9][0-9]-*.yaml) ;; *) continue ;; esac
      has_skipped_tag "$f" && continue
      case " ${flows[*]-} " in *" $f "*) continue ;; esac
      flows+=("$f")
    done
  done
  [ "${#flows[@]}" -gt 0 ] || fail "no flow to run (${only[*]-all} after skipping: ${skip:-nothing})"
  echo "smoke: flows: $(for f in "${flows[@]}"; do basename "$f" .yaml; done | tr '\n' ' ')"
fi

# Maestro's debug output records the -e values, the test password included: keep it out of the
# repo (a temp dir, or SMOKE_OUTPUT) and never attach it anywhere public.
out="${SMOKE_OUTPUT:-$(mktemp -d -t nokaru-smoke.XXXXXX)}"
mkdir -p "$out"
if [ "$signed_in" = 1 ]; then
  echo "smoke: Maestro output in $out (it contains the test password; delete it when done)"
else
  echo "smoke: Maestro output in $out"
fi
export MAESTRO_CLI_NO_ANALYTICS=1
"$maestro" --device "$serial" test \
  -e APP_ID="$app_id" -e SMOKE_EMAIL="${SMOKE_EMAIL:-}" -e SMOKE_PASSWORD="${SMOKE_PASSWORD:-}" -e METRO_URL="$metro" \
  -e LOCAL_SERVER="$local_server" \
  --format junit --output "$out/report.xml" --debug-output "$out" \
  "${flows[@]}"
