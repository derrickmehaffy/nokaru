#!/usr/bin/env bash
# Self-test for emu-start.sh: the two-emulator limit holds, the lock serializes concurrent boots,
# and bad input is refused before anything starts. Stub ps, adb and emulator; no real emulator is
# touched or started. Run: bash app/scripts/emu-start.selftest.sh
set -uo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
script="$here/emu-start.sh"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
fail=0
QEMU=/sdk/emulator/qemu/linux-x86_64/qemu-system-x86_64

# The stub lists some unsafe names too, so the name check is tested on its own, not via -list-avds.
# Stubs read and write state files under $STATE: ps (process lines), adb (device lines),
# launched (one line per emulator start, with its args).
cat >"$tmp/ps" <<'EOF'
#!/usr/bin/env bash
[ -z "${FAKE_PS_FAIL:-}" ] || exit 1
cat "$STATE/ps" 2>/dev/null || true
EOF
cat >"$tmp/adb" <<'EOF'
#!/usr/bin/env bash
[ "$1" = devices ] && [ -z "${FAKE_ADB_FAIL:-}" ] || exit 1
# Like `adb devices` starting the adb server: a daemon that outlives this call
if [ -n "${FAKE_ADB_DAEMON:-}" ]; then
  setsid sleep "$FAKE_ADB_DAEMON" >/dev/null 2>&1 </dev/null &
  echo $! >>"$STATE/daemon.pids"
fi
echo "List of devices attached"
cat "$STATE/adb" 2>/dev/null || true
EOF
cat >"$tmp/emulator" <<'EOF'
#!/usr/bin/env bash
if [ "$1" = -list-avds ]; then printf '%s\n' Galaxy_Z_Fold_8 Galaxy_Z_Fold_8_QA Galaxy_Z_Fold_8_QA2 Galaxy_Z_Fold_8_APPB '../etc' 'a;b' .hidden; exit 0; fi
echo "$*" >>"$STATE/launched"
sleep "${FAKE_DELAY:-0}"
[ -n "${FAKE_NO_APPEAR:-}" ] || echo "/sdk/emulator/qemu/linux-x86_64/qemu-system-x86_64 $*" >>"$STATE/ps"
# A real emulator lives for hours: stay alive so the test can see what this process holds
echo $$ >>"$STATE/emulator.pids"
sleep "${FAKE_LIVE:-0}"
EOF
chmod +x "$tmp/ps" "$tmp/adb" "$tmp/emulator"

fresh() { mktemp -d "$tmp/s.XXXXXX"; } # a new, empty state dir
run() { # run <state> [args...]: runs emu-start.sh with the stubs; sets $out and $code
  local st="$1"
  shift
  out="$(env STATE="$st" PS="$tmp/ps" ADB="$tmp/adb" EMULATOR="$tmp/emulator" EMU_LOCK="$st/lock" \
    EMU_LOG_DIR="$st/logs" EMU_APPEAR_WAIT="${APPEAR:-3}" EMU_LOCK_WAIT="${LOCKWAIT:-10}" bash "$script" "$@" 2>&1)"
  code=$?
}
launches() { grep -c . "$1/launched" 2>/dev/null || echo 0; }
ok() { echo "ok   $1"; }
bad() {
  echo "FAIL $1 -> code=$code out=$out"
  fail=1
}
refused() { # refused <label> <state> <pattern>: non-zero, message matches, nothing launched
  if [ "$code" -ne 0 ] && grep -qE "$3" <<<"$out" && [ "$(launches "$2")" = 0 ]; then ok "refuse: $1"; else bad "refuse: $1"; fi
}

# 1. Nothing running: boots on 5554 with the usual flags
s="$(fresh)"
run "$s" Galaxy_Z_Fold_8_QA
if [ "$code" -eq 0 ] && grep -qx -- '-avd Galaxy_Z_Fold_8_QA -port 5554 -no-snapshot-save -no-audio -no-boot-anim' "$s/launched" &&
  grep -q 'emulator-5554' <<<"$out"; then ok "boot: none running -> 5554 with the usual flags"; else bad "boot: none running"; fi

# 2. One running (in adb and qemu): boots on the next free port
s="$(fresh)"
echo "$QEMU -avd Galaxy_Z_Fold_8 -port 5554 -no-audio" >"$s/ps"
printf 'emulator-5554\tdevice\n' >"$s/adb"
run "$s" Galaxy_Z_Fold_8_QA
if [ "$code" -eq 0 ] && grep -q -- '-avd Galaxy_Z_Fold_8_QA -port 5556 ' "$s/launched"; then ok "boot: one running -> 5556"; else bad "boot: one running"; fi

# 3. Two in adb, no qemu visible: refused
s="$(fresh)"
printf 'emulator-5554\tdevice\nemulator-5556\toffline\n' >"$s/adb"
run "$s" Galaxy_Z_Fold_8_QA
refused "two in adb" "$s" 'refusing to boot .* 2 emulators are already running'

# 4. Two booting (qemu only, not in adb yet): refused
s="$(fresh)"
printf '%s\n' "$QEMU -avd Galaxy_Z_Fold_8 -port 5554" "$QEMU -avd Galaxy_Z_Fold_8_APPB -port 5556" >"$s/ps"
run "$s" Galaxy_Z_Fold_8_QA
refused "two qemu processes, none in adb" "$s" '2 emulators are already running'

# 5. One in adb and a different one in qemu: the union is 2, refused
s="$(fresh)"
echo "$QEMU -avd Galaxy_Z_Fold_8_APPB -port 5556" >"$s/ps"
printf 'emulator-5554\tdevice\n' >"$s/adb"
run "$s" Galaxy_Z_Fold_8_QA
refused "adb 5554 + qemu 5556 (union)" "$s" '2 emulators are already running'

# 6. The same emulator in adb and qemu counts once
s="$(fresh)"
echo "$QEMU -avd Galaxy_Z_Fold_8 -port 5554" >"$s/ps"
printf 'emulator-5554\tdevice\n' >"$s/adb"
run "$s" --list
if [ "$code" -eq 0 ] && grep -q '^1 emulator(s) running' <<<"$out" && grep -q 'port 5554 Galaxy_Z_Fold_8' <<<"$out"; then ok "list: adb + qemu for one emulator counts once"; else bad "list: counts once"; fi

# 7. A qemu with no -port still counts
s="$(fresh)"
printf '%s\n' "$QEMU -avd Galaxy_Z_Fold_8" "$QEMU -avd Galaxy_Z_Fold_8_APPB" >"$s/ps"
run "$s" Galaxy_Z_Fold_8_QA
refused "two qemu processes without -port" "$s" '2 emulators are already running'

# 8. The same AVD already running: refused
s="$(fresh)"
echo "$QEMU -avd Galaxy_Z_Fold_8_QA -port 5554" >"$s/ps"
run "$s" Galaxy_Z_Fold_8_QA
refused "same AVD already running" "$s" "'Galaxy_Z_Fold_8_QA' is already running \(port 5554\)"

# 9. A requested port that's in use: refused; a free one is used
s="$(fresh)"
printf 'emulator-5556\tdevice\n' >"$s/adb"
run "$s" Galaxy_Z_Fold_8_QA 5556
refused "port in use" "$s" 'port 5556 is already in use'
run "$s" Galaxy_Z_Fold_8_QA 5560
if [ "$code" -eq 0 ] && grep -q -- '-port 5560 ' "$s/launched"; then ok "boot: requested free port 5560"; else bad "boot: requested port"; fi

# 10. Bad input is refused before anything runs
for args in "" "../etc" "a;b" ".hidden" "Not_An_Avd" "Galaxy_Z_Fold_8_QA 5555" "Galaxy_Z_Fold_8_QA 9999" \
  "Galaxy_Z_Fold_8_QA abc" "Galaxy_Z_Fold_8_QA 5560 extra" "Galaxy_Z_Fold_8_QA -- -port 5570" \
  "Galaxy_Z_Fold_8_QA -- -avd Other" "Galaxy_Z_Fold_8_QA -- @Other"; do
  s="$(fresh)"
  # shellcheck disable=SC2086 # split on purpose: each string is an argument list
  run "$s" $args
  refused "bad input: '$args'" "$s" 'emu-start: '
done

# 11. Extra flags after -- are passed through
s="$(fresh)"
run "$s" Galaxy_Z_Fold_8_QA -- -gpu swiftshader_indirect
if [ "$code" -eq 0 ] && grep -q -- '-no-boot-anim -gpu swiftshader_indirect$' "$s/launched"; then ok "boot: extra flags after -- pass through"; else bad "boot: extra flags"; fi

# 12. The emulator never appears: non-zero, pointing at the log
s="$(fresh)"
FAKE_NO_APPEAR=1 APPEAR=2 run "$s" Galaxy_Z_Fold_8_QA
if [ "$code" -ne 0 ] && grep -q 'did not start within 2s; see .*emu-Galaxy_Z_Fold_8_QA.log' <<<"$out"; then ok "boot: never appears -> failure with log path"; else bad "boot: never appears"; fi

# 13. The lock is held by someone else: wait, then give up without launching
s="$(fresh)"
(flock 9 && sleep 4) 9>"$s/lock" &
holder=$!
sleep 0.3
LOCKWAIT=1 run "$s" Galaxy_Z_Fold_8_QA
refused "lock held by another boot" "$s" 'another session has been booting'
wait "$holder"

# 13b. ps fails: refuse (no count, no boot), for --list too
s="$(fresh)"
FAKE_PS_FAIL=1 run "$s" Galaxy_Z_Fold_8_QA
refused "ps fails -> no boot" "$s" 'cannot list processes'
FAKE_PS_FAIL=1 run "$s" --list
if [ "$code" -ne 0 ] && grep -q 'cannot list processes' <<<"$out"; then ok "list: ps fails -> non-zero"; else bad "list: ps fails"; fi

# 13c. adb fails: qemu processes still count
s="$(fresh)"
printf '%s\n' "$QEMU -avd Galaxy_Z_Fold_8 -port 5554" "$QEMU -avd Galaxy_Z_Fold_8_APPB -port 5556" >"$s/ps"
FAKE_ADB_FAIL=1 run "$s" Galaxy_Z_Fold_8_QA
refused "adb fails, two qemu -> still refused" "$s" '2 emulators are already running'

# 14. Two boots at once with one running: the lock lets exactly one through
s="$(fresh)"
echo "$QEMU -avd Galaxy_Z_Fold_8 -port 5554" >"$s/ps"
export FAKE_DELAY=1
(run "$s" Galaxy_Z_Fold_8_QA && echo "$code" >"$s/rc1") &
(run "$s" Galaxy_Z_Fold_8_QA2 && echo "$code" >"$s/rc2") &
wait
unset FAKE_DELAY
sleep 1.2 # let the detached stubs finish writing
codes="$(cat "$s/rc1" 2>/dev/null)$(cat "$s/rc2" 2>/dev/null)"
code="$codes"
out="launched=$(launches "$s")"
if [ "$(launches "$s")" = 1 ] && [ "$(grep -o 1 <<<"$codes" | grep -c .)" = 1 ]; then ok "lock: two concurrent boots, one running -> exactly one boots"; else bad "lock: concurrent boots"; fi

# 15. The boot lock is not inherited: a long-lived emulator and an adb server it started don't hold
#     it, so the next boot can count once this one is done (#400 leaked fd 9 to the emulator)
s="$(fresh)"
FAKE_LIVE=6 FAKE_ADB_DAEMON=6 run "$s" Galaxy_Z_Fold_8_QA
alive=0
for pid in $(cat "$s/emulator.pids" "$s/daemon.pids" 2>/dev/null); do kill -0 "$pid" 2>/dev/null && alive=$((alive + 1)); done
if [ "$code" -eq 0 ] && [ "$alive" -ge 2 ] && flock -n "$s/lock" true; then
  ok "lock: free after boot while the emulator and an adb daemon still run"
else
  out="$out (children alive: $alive)"
  bad "lock: inherited by a child"
fi
# A second boot right away is counted, not refused by a stale lock
LOCKWAIT=1 run "$s" Galaxy_Z_Fold_8_QA2
if [ "$code" -eq 0 ] && grep -q -- '-port 5556 ' "$s/launched"; then ok "lock: a second boot goes through while the first emulator runs"; else bad "lock: second boot"; fi
for pid in $(cat "$s/emulator.pids" "$s/daemon.pids" 2>/dev/null); do kill "$pid" 2>/dev/null; done

exit $fail
