#!/usr/bin/env bash
# Self-test for adb-emu.sh: every unsafe target must be refused without the
# wrapped command running. Touches no real device (a stub adb answers the
# property checks). Run: bash app/scripts/adb-emu.selftest.sh
set -uo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
wrapper="$here/adb-emu.sh"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
fail=0

# Stub adb: answers from env vars and records whether a real command ran.
cat > "$tmp/adb" <<'EOF'
#!/usr/bin/env bash
shift 2 # drop -s SERIAL
case "$*" in
  get-state) echo "${STUB_STATE-device}" ;;
  "shell getprop ro.kernel.qemu") echo "${STUB_QEMU-1}" ;;
  "shell getprop ro.product.model") echo "${STUB_MODEL-sdk_gphone64_x86_64}" ;;
  *) echo "RAN: $*" ;;
esac
EOF
chmod +x "$tmp/adb"

expect() { # expect <refuse|run> <label> [env assignments...]
  local want="$1" label="$2"; shift 2
  local out code
  out="$(env ADB="$tmp/adb" "$@" bash "$wrapper" install x.apk 2>&1)"; code=$?
  if [ "$want" = refuse ]; then
    if [ $code -ne 0 ] && ! grep -q '^RAN:' <<<"$out"; then echo "ok   refuse: $label"; else echo "FAIL refuse: $label -> $out"; fail=1; fi
  else
    if [ $code -eq 0 ] && grep -q '^RAN: install x.apk' <<<"$out"; then echo "ok   run:    $label"; else echo "FAIL run:    $label -> $out"; fail=1; fi
  fi
}

expect refuse "wireless TLS serial"   ADB_EMU_SERIAL='adb-XXXX-yyyy._adb-tls-connect._tcp'
expect refuse "device not attached"   ADB_EMU_SERIAL='emulator-5999' STUB_STATE='unknown'
expect refuse "not a qemu kernel"     ADB_EMU_SERIAL='fake-serial-123' STUB_QEMU=''
expect refuse "Samsung Fold model"    ADB_EMU_SERIAL='emulator-5554' STUB_MODEL='SM-F976U1'
expect run    "emulator passes checks" ADB_EMU_SERIAL='emulator-5554'

# A fake serial against the real adb must be refused too.
out="$(ADB_EMU_SERIAL='fake-serial-does-not-exist' bash "$wrapper" shell true 2>&1)"; code=$?
if [ $code -ne 0 ]; then echo "ok   refuse: fake serial with real adb ($out)"; else echo "FAIL refuse: fake serial with real adb"; fail=1; fi

exit $fail
