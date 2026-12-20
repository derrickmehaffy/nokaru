#!/usr/bin/env bash
# gh-safe: run a GitHub write through the shared, rate-limited path every Nokaru session uses.
#
#   scripts/gh-safe.sh [--lane release|normal|bulk] -- <gh args…>   # default lane: normal
#   scripts/gh-safe.sh budget                                       # prints rest=<n> graphql=<n>
#
# Lanes: release (merges, promotions, release steps, QA and Security verdicts), normal (filing and
# triage), bulk (migrations; needs GH_SAFE_RUN=<run name>). The rules are in scripts/lib/gh-safe.mjs.
# Exit: gh's own code; 75 when it gave up (rate-limited for 15 min, or a bulk run's 100 writes are
# used); 2 for a usage error. Reads don't need it: call gh directly, and poll no faster than 120 s.
#
# One lock for every worktree: <main checkout>/.scratch/gh-write.lock (from git's common dir), with
# the write log beside it. GH_SAFE_DIR overrides the directory (tests). A release write marks itself
# waiting while it queues for the lock, so a bulk run lets it go first. A wait longer than a gap is
# slept with the lock released (the node part exits 76), so it never holds anyone up.
#
# Tested by scripts/lib/gh-safe.test.mjs.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [ -z "${GH_SAFE_DIR:-}" ]; then
  common="$(git -C "$here" rev-parse --path-format=absolute --git-common-dir)"
  GH_SAFE_DIR="$(dirname "$common")/.scratch"
fi
export GH_SAFE_DIR
mkdir -p "$GH_SAFE_DIR"
if [ -L "$GH_SAFE_DIR" ] || [ "$(stat -c %u "$GH_SAFE_DIR")" != "$(id -u)" ]; then
  echo "gh-safe: $GH_SAFE_DIR is a symlink or isn't yours; refusing." >&2
  exit 2
fi

if [ "${1:-}" = budget ]; then
  exec node "$here/lib/gh-safe.mjs" budget
fi

lane=normal
while [ $# -gt 0 ] && [ "$1" != -- ]; do
  case "$1" in
    --lane) lane="${2:?--lane needs a value}"; shift 2 ;;
    *) echo "usage: gh-safe.sh [--lane release|normal|bulk] -- <gh args…> | budget" >&2; exit 2 ;;
  esac
done
[ "${1:-}" = -- ] || { echo "usage: gh-safe.sh [--lane release|normal|bulk] -- <gh args…> | budget" >&2; exit 2; }
shift
case "$lane" in release|normal|bulk) ;; *) echo "gh-safe: --lane must be release, normal or bulk" >&2; exit 2 ;; esac

command -v flock >/dev/null 2>&1 || { echo "gh-safe: flock not found" >&2; exit 2; }
lock="$GH_SAFE_DIR/gh-write.lock"
[ -L "$lock" ] && { echo "gh-safe: $lock is a symlink; refusing." >&2; exit 2; }
waiting="$GH_SAFE_DIR/gh-release-waiting.$$"
export GH_SAFE_YIELD_FILE="$GH_SAFE_DIR/gh-yield.$$"
trap 'rm -f "$waiting" "$GH_SAFE_YIELD_FILE"' EXIT

while :; do
  [ "$lane" = release ] && : > "$waiting"
  rc=0
  exec {fd}>>"$lock"
  flock "$fd"
  rm -f "$waiting" "$GH_SAFE_YIELD_FILE"
  node "$here/lib/gh-safe.mjs" run --lane "$lane" -- "$@" {fd}>&- || rc=$?
  exec {fd}>&-
  [ "$rc" = 76 ] || exit "$rc"
  # Wait with the lock released, at most a minute at a time, then plan again
  ms="$(cat "$GH_SAFE_YIELD_FILE" 2>/dev/null || echo 5000)"
  [[ "$ms" =~ ^[0-9]+$ ]] || ms=5000
  s=$(( (ms + 999) / 1000 ))
  [ "$s" -gt 60 ] && s=60
  [ "$s" -lt 1 ] && s=1
  sleep "$s"
done
