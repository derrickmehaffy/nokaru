#!/usr/bin/env bash
# Boots an Android emulator only while fewer than two are running (one machine for every session:
# COMMON §5). Always boot through this script, never `emulator -avd` directly.
#
#   app/scripts/emu-start.sh <avd> [port] [-- extra emulator flags]
#   app/scripts/emu-start.sh --list
#
# - Takes a flock, so two sessions booting at once can't both get past the count.
# - Counts emulators as the union of `adb devices` emulator serials and running qemu processes (an
#   emulator that is still booting has a qemu process but may not be in adb yet).
# - Refuses at 2 or more, refuses an AVD that is already running, and refuses a port in use.
# - Otherwise starts the AVD detached with the usual flags (-no-snapshot-save -no-audio
#   -no-boot-anim) and holds the lock until its qemu process shows up.
# Stop yours when idle: app/scripts/adb-emu.sh emu kill (ADB_EMU_SERIAL=emulator-<port>).
#
# EMULATOR, ADB and PS override the tools for the self-test (emu-start.selftest.sh); the same
# checks apply whatever they point at.
set -euo pipefail

MAX=2
SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Android/Sdk}}"
EMULATOR="${EMULATOR:-$SDK/emulator/emulator}"
if [ -z "${ADB:-}" ]; then ADB="$(command -v adb || echo "$SDK/platform-tools/adb")"; fi
PS="${PS:-ps}"
LOCK="${EMU_LOCK:-/tmp/claude-1000/nokaru-emulator-boot.lock}"
LOCK_WAIT="${EMU_LOCK_WAIT:-120}"
APPEAR_WAIT="${EMU_APPEAR_WAIT:-30}"
LOG_DIR="${EMU_LOG_DIR:-/tmp/claude-1000}"

die() {
  echo "emu-start: $1" >&2
  exit 1
}

# One line per running emulator, "<port> <avd>": the union, by port, of qemu processes and adb's
# emulator serials. A qemu with no -port counts as its own entry ("?"); an emulator only adb knows
# has avd "?". qemu lines come first, so they win the de-duplication.
# ps is the authority (every local emulator has a qemu process), so if ps fails nothing boots;
# adb only adds emulators it knows of, so an adb failure just leaves its part out.
list() {
  local procs devs
  procs="$("$PS" -eo args= 9>&-)" || die "cannot list processes with '$PS': refusing to boot without a count"
  # 9>&-: `adb devices` may start the adb server, a daemon that must not inherit the boot lock
  devs="$("$ADB" devices 2>/dev/null 9>&-)" || devs=''
  {
    grep -E '(^|/)qemu-system-[^ ]* (.* )?-avd ' <<<"$procs" | while IFS= read -r line; do
      avd="$(sed -nE 's/.* -avd ([^ ]+).*/\1/p' <<<"$line")"
      port="$(sed -nE 's/.* -port ([0-9]+).*/\1/p' <<<"$line")"
      echo "${port:-?} ${avd:-?}"
    done || true
    sed -nE 's/^emulator-([0-9]+)[[:space:]].*/\1 ?/p' <<<"$devs"
  } | awk '$1 == "?" || !seen[$1]++'
}

if [ "${1:-}" = "--list" ]; then
  out="$(list)" || exit 1
  n="$(grep -c . <<<"$out" || true)"
  echo "$n emulator(s) running (limit $MAX):"
  [ -n "$out" ] && sed 's/^/  port /' <<<"$out"
  exit 0
fi

AVD="${1:-}"
[ -n "$AVD" ] || die "usage: emu-start.sh <avd> [port] [-- extra emulator flags] | --list"
shift
[[ "$AVD" =~ ^[A-Za-z0-9._-]+$ ]] && [[ "$AVD" != .* ]] || die "'$AVD' is not a valid AVD name"

PORT=''
if [ $# -gt 0 ] && [ "$1" != "--" ]; then
  PORT="$1"
  shift
  [[ "$PORT" =~ ^[0-9]+$ ]] && [ "$PORT" -ge 5554 ] && [ "$PORT" -le 5584 ] && [ $((PORT % 2)) -eq 0 ] ||
    die "port '$PORT' must be an even number from 5554 to 5584"
fi
if [ $# -gt 0 ]; then
  [ "$1" = "--" ] || die "unexpected argument '$1' (extra emulator flags go after --)"
  shift
fi
for a in "$@"; do
  case "$a" in
    -avd | -port | @*) die "set the AVD and port as arguments, not as '$a'" ;;
  esac
done

"$EMULATOR" -list-avds 2>/dev/null | tr -d '\r' | grep -qxF "$AVD" || die "no AVD named '$AVD' (see: $EMULATOR -list-avds)"

mkdir -p "$(dirname "$LOCK")" "$LOG_DIR"
# fd 9 holds the lock. Only this script may hold it: every long-lived child gets 9>&- (below)
exec 9>>"$LOCK"
flock -w "$LOCK_WAIT" 9 || die "another session has been booting an emulator for ${LOCK_WAIT}s; try again shortly"

before="$(list)" || exit 1
count="$(grep -c . <<<"$before" || true)"
if [ "$count" -ge "$MAX" ]; then
  {
    echo "emu-start: refusing to boot '$AVD': $count emulators are already running (limit $MAX, COMMON §5):"
    sed 's/^/  port /' <<<"$before"
    echo "Stop one you own, or ask the PM for a slot (QA has priority)."
  } >&2
  exit 1
fi
if awk -v a="$AVD" '$2 == a { f = 1 } END { exit !f }' <<<"$before"; then
  die "'$AVD' is already running ($(awk -v a="$AVD" '$2 == a { print "port " $1 }' <<<"$before" | head -1))"
fi

used="$(awk '{ print $1 }' <<<"$before")"
if [ -n "$PORT" ]; then
  grep -qxF "$PORT" <<<"$used" && die "port $PORT is already in use"
else
  for p in $(seq 5554 2 5584); do
    if ! grep -qxF "$p" <<<"$used"; then PORT="$p"; break; fi
  done
  [ -n "$PORT" ] || die "no free emulator port from 5554 to 5584"
fi

log="$LOG_DIR/emu-$AVD.log"
# 9>&-: the emulator lives for hours; if it inherited fd 9 it would hold the boot lock all that time
# and refuse every other session even with a slot free (it did: #400)
setsid nohup "$EMULATOR" -avd "$AVD" -port "$PORT" -no-snapshot-save -no-audio -no-boot-anim "$@" >"$log" 2>&1 </dev/null 9>&- &

# Hold the lock until the new qemu process is visible, so the next boot counts it
for _ in $(seq 1 "$APPEAR_WAIT"); do
  if list | awk -v a="$AVD" '$2 == a { f = 1 } END { exit !f }'; then
    echo "emu-start: booting '$AVD' as emulator-$PORT (log: $log)"
    echo "Wait for it: $ADB -s emulator-$PORT wait-for-device; then use app/scripts/adb-emu.sh with ADB_EMU_SERIAL=emulator-$PORT"
    exit 0
  fi
  sleep 1
done
die "'$AVD' did not start within ${APPEAR_WAIT}s; see $log"
