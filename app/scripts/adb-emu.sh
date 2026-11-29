#!/usr/bin/env bash
# Guarded adb for the Galaxy_Z_Fold_8 emulator. Every device-changing adb
# command in development goes through this wrapper, so it can never reach a
# real phone by accident.
#
#   app/scripts/adb-emu.sh install app.apk
#   app/scripts/adb-emu.sh emu fold
#   app/scripts/adb-emu.sh exec-out screencap -p -d <displayId> > out.png
#
# ADB_EMU_SERIAL overrides the serial for the self-test only; the same checks
# apply to whatever serial is given.
set -euo pipefail

SERIAL="${ADB_EMU_SERIAL:-emulator-5554}"
ADB="${ADB:-adb}"

refuse() {
  echo "adb-emu: refusing to run on '$SERIAL': $1" >&2
  exit 1
}

case "$SERIAL" in
  *_adb-tls-connect*) refuse "serial is a wireless (TLS) device, not the emulator" ;;
esac

state="$("$ADB" -s "$SERIAL" get-state 2>/dev/null || true)"
[ "$state" = "device" ] || refuse "get-state is '${state:-none}', expected 'device'"

qemu="$("$ADB" -s "$SERIAL" shell getprop ro.kernel.qemu 2>/dev/null | tr -d '\r' || true)"
[ "$qemu" = "1" ] || refuse "ro.kernel.qemu is '${qemu:-empty}', expected '1'"

model="$("$ADB" -s "$SERIAL" shell getprop ro.product.model 2>/dev/null | tr -d '\r' || true)"
case "$model" in
  *SM-F*) refuse "ro.product.model '$model' looks like a Samsung Fold phone" ;;
esac

exec "$ADB" -s "$SERIAL" "$@"
