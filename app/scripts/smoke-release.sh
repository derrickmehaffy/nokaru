#!/usr/bin/env bash
# Release smoke test on the folded cover screen (the checks QA ran by hand for v1.4.0, #353):
#   1. install the previous version's qa APK, sign in, log a glass of water;
#   2. offline (wifi, data and the adb reverse off), install the new qa APK over it: still signed in,
#      the water still there;
#   3. Recipes: "Fits today", favorite a recipe, "I made this" (today's kcal go up in History);
#   4. Today: the favorite's chip logs it with Undo, and Undo takes it back;
#   5. a walk: start, Pause/Resume, screen off (the ongoing notification, the clock keeps going),
#      hold to finish, one tap on Save;
#   6. Today counts one more workout, and today's History row lists it.
# Screenshots (cover display) and a PASS/FAIL summary go to the output folder.
#
#   SMOKE_EMAIL=… SMOKE_PASSWORD=… ADB_EMU_SERIAL=emulator-5556 \
#     app/scripts/smoke-release.sh --prev qa-previous.apk --apk qa-new.apk [--out DIR]
#
# Both APKs must be qa builds (app.nokaru.qa, scripts/build-qa.sh): they talk to a LOCAL server,
# never Nokaru Cloud. The app's DEV pill is checked for a local host before anything is typed.
# A release APK (app.nokaru) is refused: it would sign a test account in to production.
# The test account must be a local throwaway one, with a profile (so Recipes shows "left today")
# and recipes on that server. Its password may not contain spaces or quotes (adb input text).
# The password is passed to adb on the command line, so other local users can see it in the
# process list while it's typed: use a throwaway account only, never a real password.
#
# Emulator only: every adb call goes through adb-emu.sh. It uninstalls app.nokaru.qa first, so
# that app's data on the emulator is lost. It folds the emulator and leaves it folded.
#
# Environment:
#   ADB_EMU_SERIAL      the emulator (default emulator-5554, as adb-emu.sh)
#   SMOKE_SERVER        the local server as this computer sees it (default http://127.0.0.1:1337)
#   SMOKE_DEVICE_PORT   the port the qa build calls on the emulator's localhost (default 1337);
#                       forwarded to SMOKE_SERVER's port with adb reverse
#   SMOKE_DISPLAY_ID    the cover display for screenshots (default: the one on port 1)
#   ANDROID_HOME        the Android SDK, for aapt2 (default ~/Android/Sdk)
#
# Exit codes: 0 every check passed (SKIP lines name what could not be judged); 1 a check failed
# (see summary.txt); 2 the run couldn't start.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
adb_emu="$here/adb-emu.sh"
PKG=app.nokaru.qa
server="${SMOKE_SERVER:-http://127.0.0.1:1337}"
device_port="${SMOKE_DEVICE_PORT:-1337}"
prev=""
apk=""
out=""

while [ $# -gt 0 ]; do
  case "$1" in
    --prev) shift; prev="${1:-}" ;;
    --apk) shift; apk="${1:-}" ;;
    --out) shift; out="${1:-}" ;;
    -h | --help) sed -n '2,/^# Exit codes/p' "$0"; exit 0 ;;
    *) echo "smoke-release: unknown argument '$1'" >&2; exit 2 ;;
  esac
  shift
done

die() {
  echo "smoke-release: $1" >&2
  exit 2
}

[ -f "$prev" ] || die "--prev needs the previous version's qa APK"
[ -f "$apk" ] || die "--apk needs the new qa APK"
[ -n "${SMOKE_EMAIL:-}" ] && [ -n "${SMOKE_PASSWORD:-}" ] || die "set SMOKE_EMAIL and SMOKE_PASSWORD (a local test account)"
case "$SMOKE_PASSWORD$SMOKE_EMAIL" in
  *" "* | *"'"* | *'"'* | *'\'*) die "the test email and password can't contain spaces, quotes or backslashes" ;;
esac

# The screenshots show the test account's data: never inside the repo (it's public)
# (or any other git checkout: a worktree's main checkout is the same repo)
if [ -n "$out" ]; then
  mkdir -p "$out"
  if top="$(git -C "$out" rev-parse --show-toplevel 2>/dev/null)"; then
    die "--out is inside the git checkout $top: use a folder outside any repo"
  fi
fi

# 1. Both APKs are qa builds (aapt2 from the SDK)
sdk="${ANDROID_HOME:-$HOME/Android/Sdk}"
aapt2="$(ls -d "$sdk"/build-tools/*/ 2>/dev/null | sort -V | tail -1)aapt2"
[ -x "$aapt2" ] || die "aapt2 not found under $sdk/build-tools (set ANDROID_HOME)"
badge() { "$aapt2" dump badging "$1" | sed -n "s/^package: name='\([^']*\)' versionCode='\([^']*\)' versionName='\([^']*\)'.*/\1 \2 \3/p"; }
read -r prev_pkg prev_code prev_name <<<"$(badge "$prev")"
read -r new_pkg new_code new_name <<<"$(badge "$apk")"
[ "$prev_pkg" = "$PKG" ] || die "$prev is '${prev_pkg:-not an APK}', not $PKG (a qa build)"
[ "$new_pkg" = "$PKG" ] || die "$apk is '${new_pkg:-not an APK}', not $PKG (a qa build)"
[ "$prev_code" -le "$new_code" ] || die "--prev ($prev_code) is newer than --apk ($new_code)"

# 2. The local server, and the emulator through the guarded wrapper
# Exactly http://127.0.0.1:<port> or http://localhost:<port>, checked before any request
[[ "$server" =~ ^http://(127\.0\.0\.1|localhost):([0-9]{1,5})/?$ ]] ||
  die "SMOKE_SERVER must be http://127.0.0.1:<port> or http://localhost:<port>, not '$server'"
server_port="${BASH_REMATCH[2]}"
[[ "$device_port" =~ ^[0-9]{1,5}$ ]] || die "SMOKE_DEVICE_PORT must be a port number (1-5 digits), not '$device_port'"
server="${server%/}"
curl -fsS --max-time 5 -o /dev/null "$server/api/health" || die "no server at $server (/api/health)"
A() { "$adb_emu" "$@"; }
A get-state >/dev/null || die "no emulator (adb-emu.sh refused)"

out="${out:-$(mktemp -d -t nokaru-smoke-release.XXXXXX)}"
mkdir -p "$out"
summary="$out/summary.txt"
work="$(mktemp -d -t nokaru-smoke-ui.XXXXXX)"
trap 'rm -rf "${work:?}"' EXIT
: >"$summary"
{
  echo "release smoke $(date -u +%Y-%m-%dT%H:%MZ) on ${ADB_EMU_SERIAL:-emulator-5554}"
  echo "previous: $(basename "$prev") ($prev_name, $prev_code) · new: $(basename "$apk") ($new_name, $new_code)"
  echo "server: $server"
} | tee -a "$summary"

fails=0
step=0
check() { # check <name> <ok:0|1|skip> <detail>
  local verdict=PASS
  if [ "$2" = skip ]; then verdict=SKIP
  elif [ "$2" != 1 ]; then verdict=FAIL; fails=$((fails + 1)); fi
  printf '%-4s %-28s %s\n' "$verdict" "$1" "$3" | tee -a "$summary"
}

# --- UI helpers: uiautomator dumps, matched by testID (resource-id), text or content-desc ---
dump() { # a screen that never settles (a running clock) can't be dumped: ui.xml is then empty
  A shell rm -f /sdcard/smoke-ui.xml >/dev/null 2>&1 || true
  A shell uiautomator dump /sdcard/smoke-ui.xml >/dev/null 2>&1 || true
  A exec-out cat /sdcard/smoke-ui.xml >"$work/ui.xml" 2>/dev/null || : >"$work/ui.xml"
}
# node <how> <value>: prints "x y|text|desc|checked" for the first match on screen.
# how: id, text, desc (exact), label (text or desc, exact), prefix (text or desc starts with)
node() {
  python3 -I - "$1" "$2" "$work/ui.xml" <<'PY'
import re, sys, html
how, want, path = sys.argv[1], sys.argv[2], sys.argv[3]
x = open(path, encoding='utf-8', errors='replace').read()
def attr(n, a):
    m = re.search(r' %s="([^"]*)"' % a, n)
    return html.unescape(m.group(1)) if m else ''
for m in re.finditer(r'<node [^>]*>', x):
    n = m.group(0)
    rid, tx, cd = attr(n, 'resource-id'), attr(n, 'text'), attr(n, 'content-desc')
    ok = {'id': rid == want, 'text': tx == want, 'desc': cd == want,
          'label': want in (tx, cd),
          'prefix': tx.startswith(want) or cd.startswith(want)}[how]
    if not ok:
        continue
    b = re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', n)
    a, t, r, d = map(int, b.groups())
    if r <= a or d <= t:
        continue
    print(f"{(a + r) // 2} {(t + d) // 2}|{tx}|{cd}|{attr(n, 'checked')}")
    break
PY
}
# wait_for <how> <value> [seconds]: waits for a match; prints it (as node)
wait_for() {
  local end=$((SECONDS + ${3:-15})) hit
  while :; do
    dump
    hit="$(node "$1" "$2")"
    [ -n "$hit" ] && { echo "$hit"; return 0; }
    [ "$SECONDS" -ge "$end" ] && return 1
    sleep 1
  done
}
tap_hit() { A shell input tap ${1%%|*}; } # the "x y" part of a wait_for result
tap() { local h; h="$(wait_for "$@")" || return 1; tap_hit "$h"; }
field() { cut -d'|' -f"$2" <<<"$1"; } # field <hit> 2=text 3=desc 4=checked
scroll_to() { # scroll_to <how> <value>: from the top, scrolls down (up to 12 swipes) until it's on screen
  local hit
  # The screen may be left scrolled anywhere (a long meal list on Today): start at the top
  for _ in 1 2 3 4 5; do
    A shell input swipe $((width / 2)) $((height * 3 / 10)) $((width / 2)) $((height * 9 / 10)) 150
  done
  sleep 1
  for _ in 1 2 3 4 5 6 7 8 9 10 11 12; do
    hit="$(wait_for "$1" "$2" 2)" && { echo "$hit"; return 0; }
    A shell input swipe $((width / 2)) $((height * 7 / 10)) $((width / 2)) $((height * 4 / 10)) 400
    sleep 1
  done
  return 1
}
# The live workout screen's clock ticks every second, so uiautomator can't dump it while it runs.
# pills: finds its two buttons (Pause/Resume left, Hold to finish right) in a screenshot instead,
# as the lowest row of two wide shapes that differ from the background. Prints "lx ly rx ry".
pills() {
  A exec-out screencap -p -d "$display" >"$work/live.png" 2>/dev/null || return 1
  python3 -I - "$work/live.png" <<'PY2'
import sys
from PIL import Image
im = Image.open(sys.argv[1]).convert('RGB'); w, h = im.size; px = im.load()
bg = px[4, h // 2]
def far(c): return sum(abs(a - b) for a, b in zip(c, bg)) > 24
def runs(y):
    out, start = [], None
    for x in range(w):
        on = far(px[x, y])
        if on and start is None: start = x
        if not on and start is not None:
            out.append((start, x)); start = None
    if start is not None: out.append((start, w))
    return [r for r in out if r[1] - r[0] > w * 0.25]
rows = [y for y in range(int(h * 0.3), int(h * 0.92), 4) if len(runs(y)) == 2]
if not rows: sys.exit(1)
# the band of consecutive rows that holds the buttons; take its middle
band = [rows[0]]
for y in rows[1:]:
    if y - band[-1] > 8: band = [y]
    else: band.append(y)
y = band[len(band) // 2]
(l0, l1), (r0, r1) = runs(y)
print((l0 + l1) // 2, y, (r0 + r1) // 2, y)
PY2
}
shot() {
  step=$((step + 1))
  A exec-out screencap -p -d "$display" >"$out/$(printf '%02d' "$step")-$1.png" 2>/dev/null || true
}
goto() { # a route by deep link, to the qa app only (a dev client also answers nokaru://)
  A shell am start -a android.intent.action.VIEW -d "nokaru://$1" "$PKG" >/dev/null 2>&1
  sleep 2
}
launch() {
  A shell am force-stop "$PKG"
  A shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1
}
awake() {
  A shell input keyevent KEYCODE_WAKEUP
  A shell wm dismiss-keyguard >/dev/null 2>&1 || true
  sleep 1
}
# Offline for real: the app reaches the local server through `adb reverse`, which svc wifi/data
# don't touch, so the forward is removed too (and put back when online again).
online() {
  A shell svc wifi "$1" >/dev/null 2>&1 || true
  A shell svc data "$1" >/dev/null 2>&1 || true
  if [ "$1" = disable ]; then
    A reverse --remove "tcp:$device_port" >/dev/null 2>&1 || true
  elif [ -n "${server_port:-}" ]; then
    A reverse "tcp:$device_port" "tcp:$server_port" >/dev/null || die "couldn't forward port $device_port to $server_port"
  fi
}
install_apk() { # install_apk <apk> [-r]
  local res
  res="$(A install ${2:-} "$1" 2>&1)" || { echo "$res" | tail -1; return 1; }
  A shell pm grant "$PKG" android.permission.POST_NOTIFICATIONS >/dev/null 2>&1 || true
}
water_line() { local h; h="$(wait_for prefix 'Water today:' 20)" && field "$h" 3; }
recipes_left() { local h; h="$(wait_for id recipes-left 30)" && field "$h" 2; }
profile_day() { # Today's header ("Wednesday, Dec 2", the profile's day) -> "Dec 2"
  goto /
  wait_for id today 15 >/dev/null || return 1
  sed -nE 's/.* text="[A-Z][a-z]+day, ([A-Z][a-z]{2} [0-9]{1,2})".*/\1/p' "$work/ui.xml" | head -1
}
device_day() { A shell "date '+%b %-d'" 2>/dev/null | tr -d '\r' || true; } # "Dec 1" (quoted for the device's shell)
eaten_today() { # History's row for the profile's today: "Wed, Dec 2. 3,050 so far. …" -> 3050; no row yet -> 0
  local day
  day="$(profile_day)" || return 1
  [ -n "$day" ] || return 1
  goto /history
  wait_for id history 15 >/dev/null || return 1
  sleep 2
  dump
  local n
  n="$(grep -oE "content-desc=\"[A-Z][a-z]{2}, $day\. [0-9,]+ so far\." "$work/ui.xml" | head -1 | sed -E 's/.*\. ([0-9,]+) so far\./\1/' | tr -d ,)"
  echo "${n:-0}"
}
workouts_today() { # Today's "Start a workout" row: "Start a workout. Today: 8 workouts · 8 min" -> 8
  local h
  goto /
  wait_for id today 15 >/dev/null || return 1
  h="$(scroll_to prefix "Start a workout")" || return 1
  sed -nE 's/.*Today: ([0-9]+) workouts?.*/\1/p' <<<"$(field "$h" 3)" | grep . || echo 0
}
kcal_left() { case "$1" in "Today's calories are used up"*) echo 0 ;; *) sed -nE 's/^([0-9,]+) kcal.*/\1/p' <<<"$1" | tr -d , ;; esac; }
recipe_rows() { { grep -o 'content-desc="[^"]* a serving[^"]*"' "$work/ui.xml" || true; } | wc -l; }
clock_s() { # "Moving: 1:05" or "Paused: 0:25" -> seconds
  local c="${1##*: }" s=0 p
  IFS=: read -ra p <<<"$c"
  for v in "${p[@]}"; do s=$((s * 60 + 10#$v)); done
  echo "$s"
}
workout_notif() { A shell dumpsys notification --noredact 2>/dev/null | tr -d '\r' | grep -c "pkg=$PKG.*channel=workout\|NotificationRecord.*$PKG.*workout" || true; }

# 3. The cover screen: folded, awake, text at 1.0, online
A emu fold >/dev/null
A shell cmd device_state state reset >/dev/null 2>&1 || true
sleep 2
A shell dumpsys device_state | grep -q "mBaseState=.*CLOSED" || die "the emulator didn't fold (mBaseState isn't CLOSED)"
A shell settings put system font_scale 1.0
online enable
awake
display="${SMOKE_DISPLAY_ID:-$(A shell dumpsys SurfaceFlinger --display-id | tr -d '\r' | sed -nE 's/^Display ([0-9]+) .*port=1 .*/\1/p' | head -1)}"
[ -n "$display" ] || die "couldn't find the cover display (set SMOKE_DISPLAY_ID)"
A exec-out screencap -p -d "$display" >"$work/size.png" 2>/dev/null
read -r width height <<<"$(python3 -I -c 'import sys; from PIL import Image; print(*Image.open(sys.argv[1]).size)' "$work/size.png")"
[ -n "${height:-}" ] || die "couldn't take a screenshot of display $display"
A reverse "tcp:$device_port" "tcp:$server_port" >/dev/null || die "couldn't forward port $device_port to $server_port"

# --- 1. The previous version, signed in, with a glass of water ---
A uninstall "$PKG" >/dev/null 2>&1 || true
if ! r="$(install_apk "$prev")"; then die "couldn't install $prev: $r"; fi
launch
if ! wait_for id login-email 60 >/dev/null; then shot prev-no-sign-in; die "the previous version didn't reach the sign-in screen"; fi
pill="$(node id dev-pill)"
case "$(field "$pill" 2)$(field "$pill" 3)" in
  *localhost* | *127.0.0.1* | *10.0.2.2*) ;;
  *) shot prev-dev-pill; die "the app's DEV pill doesn't name a local server ('$(field "$pill" 2)'): not signing in" ;;
esac
tap id login-email
A shell input text "$SMOKE_EMAIL"
tap id login-password
A shell input text "$SMOKE_PASSWORD"
A shell input keyevent KEYCODE_BACK # the keyboard
sleep 1
dump
signin="$(python3 -I - "$work/ui.xml" <<'PY'
import re, sys
x = open(sys.argv[1], encoding='utf-8', errors='replace').read()
hits = [m for m in re.finditer(r'<node [^>]*(?: text| content-desc)="Sign in"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', x)]
if hits:
    a, t, r, d = map(int, hits[-1].groups())
    print((a + r) // 2, (t + d) // 2)
PY
)"
[ -n "$signin" ] || die "no Sign in button"
A shell input tap $signin
if wait_for id today 60 >/dev/null; then
  check "sign in (previous)" 1 "$prev_name signed in, Today shows"
else
  shot prev-sign-in-failed
  check "sign in (previous)" 0 "Today didn't show 60 s after Sign in"
  echo "$fails check(s) failed; summary in $summary"
  exit 1
fi
tap prefix 'Add ' 20 || true # the first water button ("Add Glass, 8 oz")
sleep 2
water_before="$(water_line || true)"
shot prev-today
check "seed water (previous)" "$([ -n "$water_before" ] && echo 1 || echo 0)" "${water_before:-no water line on Today}"
sleep 5 # let the outbox send it

# --- 2. Offline, the new version over it: signed in, data kept ---
online disable
fwd="$(A reverse --list 2>/dev/null | grep -c "tcp:$device_port" || true)"
check "offline" "$([ "$fwd" = 0 ] && echo 1 || echo 0)" "wifi and data off, no adb reverse for port $device_port ($fwd left)"
A shell am force-stop "$PKG"
A logcat -c -b crash >/dev/null 2>&1 || true
if r="$(install_apk "$apk" -r)"; then
  check "install over previous" 1 "$new_name ($new_code) installed with -r"
else
  check "install over previous" 0 "$r"
fi
launch
if wait_for id today 60 >/dev/null; then
  check "still signed in" 1 "Today shows after the upgrade (offline)"
else
  shot upgrade-not-today
  check "still signed in" 0 "no Today 60 s after the upgrade"
fi
crash="$(A logcat -d -b crash 2>/dev/null | grep -c "Process: $PKG" || true)"
check "no crash" "$([ "$crash" = 0 ] && echo 1 || echo 0)" "$crash crash record(s) for $PKG"
water_after="$(water_line || true)"
shot upgrade-today
check "data kept" "$([ -n "$water_before" ] && [ "$water_after" = "$water_before" ] && echo 1 || echo 0)" "before '${water_before}', after '${water_after}'"
online enable
sleep 5

# --- 3. Recipes: Fits today, favorite, I made this ---
eaten_before="$(eaten_today || true)"
workouts_before="$(workouts_today || true)"
goto /recipes
left_before="$(recipes_left || true)"
if [ -z "$left_before" ]; then
  shot recipes-no-left
  check "recipes" 0 "no 'left today' line (does the account have a profile and recipes?)"
else
  dump; rows_all="$(recipe_rows)"
  tap desc "Fits today" || true
  sleep 2
  h="$(wait_for desc "Fits today" 5 || true)"
  dump; rows_fit="$(recipe_rows)"
  shot recipes-fits-today
  check "fits today" "$([ "$(field "$h" 4)" = true ] && [ "$rows_fit" -le "$rows_all" ] && echo 1 || echo 0)" \
    "$rows_all → $rows_fit recipes on screen with it on (checked=$(field "$h" 4))"
  tap desc "Fits today" || true # off again
  sleep 1
  first="$(dump; python3 -I - "$work/ui.xml" <<'PY'
import re, sys, html
x = open(sys.argv[1], encoding='utf-8', errors='replace').read()
for m in re.finditer(r'<node [^>]*content-desc="([^"]* a serving[^"]*)"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', x):
    a, t, r, d = map(int, m.groups()[1:])
    if d > t:
        print(f"{(a + r) // 2} {(t + d) // 2}|{html.unescape(m.group(1))}")
        break
PY
)"
  if [ -z "$first" ]; then
    check "recipe detail" 0 "no recipe row to open"
  else
    title="$(cut -d'|' -f2 <<<"$first")"
    title="${title%%, *}"
    A shell input tap ${first%%|*}
    if wait_for id recipe-detail 15 >/dev/null; then
      fav="$(wait_for desc Favorite 10 || true)"
      [ "$(field "$fav" 4)" = true ] || { tap_hit "$fav"; sleep 1; fav="$(wait_for desc Favorite 5 || true)"; }
      check "favorite" "$([ "$(field "$fav" 4)" = true ] && echo 1 || echo 0)" "'$title' starred (checked=$(field "$fav" 4))"
      shot recipe-detail
      tap text "I made this" 10 || true
      sleep 3
      goto /recipes
      sleep 2
      left_after="$(recipes_left || true)"
      shot recipes-after-made
      eaten_after="$(eaten_today || true)"
      check "I made this" "$([ -n "$eaten_before" ] && [ -n "$eaten_after" ] && [ "$eaten_after" -gt "$eaten_before" ] && echo 1 || echo 0)" \
        "eaten today ${eaten_before:-?} → ${eaten_after:-?} kcal; Recipes: '$left_after'"
    else
      check "recipe detail" 0 "the recipe didn't open"
    fi

    # --- 4. Today: the favorite's chip, with Undo ---
    goto /
    wait_for id today 15 >/dev/null || true
    if chip="$(scroll_to desc "Favorite recipe, $title. Log one serving")"; then
      tap_hit "$chip"
      if wait_for text "Added $title" 5 >/dev/null; then
        shot today-chip-toast
        tap label Undo 3 || true
        sleep 2
        dump
        gone="$([ -z "$(node text "Added $title")" ] && echo 1 || echo 0)"
        check "favorite chip + Undo" "$gone" "'Added $title' with Undo; after Undo the toast is $([ "$gone" = 1 ] && echo gone || echo 'still there')"
      else
        shot today-chip-no-toast
        check "favorite chip + Undo" 0 "no 'Added $title' toast after the tap"
      fi
    else
      shot today-no-chip
      check "favorite chip + Undo" 0 "no chip for '$title' on Today"
    fi
  fi
fi

# --- 5. A walk: Pause/Resume, screen off, hold to finish, one tap on Save ---
# While it runs the screen can't be dumped (see pills), so the clock is read while paused.
paused_clock() { # pause (the left pill), read "Paused: m:ss", print the seconds
  local el
  A shell input tap "$lx" "$ly"
  sleep 2
  el="$(field "$(wait_for id activity-elapsed 5 || true)" 3)"
  case "$el" in Paused:*) clock_s "$el" ;; *) echo -1 ;; esac
}
goto /activity
if tap desc Walk 15 && sleep 5 && read -r lx ly rx ry <<<"$(pills)" && [ -n "${ry:-}" ]; then
  t1="$(paused_clock)"
  shot walk-paused
  check "walk pause" "$([ "$t1" -ge 3 ] && echo 1 || echo 0)" "Pause shows 'Paused' at ${t1}s"
  tap desc "Resume" 5 || tap text Resume 5 || true
  sleep 1
  A shell input keyevent KEYCODE_SLEEP
  sleep 15
  n_off="$(workout_notif)"
  awake
  goto /activity
  sleep 1
  t2="$(paused_clock)"
  check "screen off" "$([ "$n_off" -ge 1 ] && [ "$t2" -ge $((t1 + 14)) ] && echo 1 || echo 0)" \
    "workout notification while off: $n_off; clock ${t1}s → ${t2}s over 15 s off (resumed)"
  A shell input swipe "$rx" "$ry" "$rx" "$ry" 1800 # hold to finish (HOLD_MS is 1200)
  # The Health Connect permission sheet may show on the first summary: decline it
  for _ in 1 2 3; do
    wait_for id activity-save 6 >/dev/null && break
    A shell input keyevent KEYCODE_BACK
  done
  if wait_for id activity-save 5 >/dev/null; then
    shot walk-summary
    tap id activity-save 5 || true
    sleep 3
    dump
    left="$([ -z "$(node id activity-save)" ] && echo 1 || echo 0)"
    check "hold to finish + Save" "$left" "one tap on Save $([ "$left" = 1 ] && echo 'left the summary' || echo 'left it on screen')"
  else
    shot walk-no-summary
    check "hold to finish + Save" 0 "no summary after the hold"
  fi
else
  shot walk-no-start
  check "walk" 0 "couldn't start a walk or find its buttons"
fi

# --- 6. Today counts it, and History lists it ---
workouts_after="$(workouts_today || true)"
pday="$(profile_day || true)"
dday="$(device_day || true)"
if [ -n "$pday" ] && [ "$pday" != "$dday" ]; then
  # Today's count is by the device's date (#354) and the walk is filed on the profile's: can't compare
  check "workout counted" skip "the device's date ($dday) isn't the profile's ($pday); Today counts by the device's"
else
  check "workout counted" "$([ -n "$workouts_before" ] && [ "${workouts_after:-0}" -eq $((workouts_before + 1)) ] && echo 1 || echo 0)" \
    "Today: ${workouts_before:-?} → ${workouts_after:-?} workouts"
fi
goto /history
if wait_for id history 15 >/dev/null; then
  sleep 2
  dump
  wk="$(grep -oE 'content-desc="[^"]*"' "$work/ui.xml" | grep -m1 ' so far\.' | grep -c 'workout' || true)"
  shot history
  check "history" "$([ "$wk" -ge 1 ] && echo 1 || echo 0)" "'workout' $([ "$wk" -ge 1 ] && echo 'listed' || echo 'not found') in today's History row"
else
  shot history-missing
  check "history" 0 "History didn't open"
fi

A shell input keyevent KEYCODE_HOME
echo "screenshots and summary: $out" | tee -a "$summary"
if [ "$fails" -gt 0 ]; then
  echo "RESULT: FAIL ($fails check(s))" | tee -a "$summary"
  exit 1
fi
echo "RESULT: PASS" | tee -a "$summary"
