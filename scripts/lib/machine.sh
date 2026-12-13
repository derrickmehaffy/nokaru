# shellcheck shell=bash
# Shared by scripts/ready-for-qa.sh and app/scripts/build-qa.sh: the one-machine rules (COMMON §5).
# Source it; it defines functions only.
#
#   nokaru_main_checkout <dir>      the main checkout that <dir>'s git worktree belongs to
#   nokaru_in_ram <path>            true when <path> is in memory: /tmp, /dev/shm, or any tmpfs/ramfs
#   nokaru_heavy_lock <lock> <who> <command…>
#                                   one heavy job at a time, machine-wide (see below)
#   nokaru_swc_cache <who> [base]   a private default for SWC_NATIVE_BINDING_CACHE

nokaru_main_checkout() {
  local common
  common="$(git -C "$1" rev-parse --path-format=absolute --git-common-dir 2>/dev/null)" || return 1
  dirname "$common"
}

# By path and by filesystem: a tmpfs mounted anywhere (/run/user/<uid>, say) is memory too. A path
# that doesn't exist yet is judged by its nearest existing parent.
nokaru_in_ram() {
  local p
  p="$(realpath -m "$1")"
  case "$p/" in /tmp/* | /dev/shm/*) return 0 ;; esac
  while [ ! -e "$p" ]; do p="$(dirname "$p")"; done
  case "$(stat -f -c %T "$p" 2>/dev/null)" in tmpfs | ramfs) return 0 ;; esac
  return 1
}

# The pids that hold a flock on <file> (from /proc/locks, matched by inode).
nokaru_lock_holders() {
  local ino
  ino="$(stat -L -c %i "$1")" || return 0
  awk -v ino="$ino" '$2 == "FLOCK" { n = split($6, f, ":"); if (f[n] == ino) print $5 }' /proc/locks 2>/dev/null
}

# True when <pid> is this shell or one of its ancestors.
nokaru_is_ancestor() {
  local p=$$ stat
  while [ -n "$p" ] && [ "$p" -gt 1 ]; do
    [ "$p" = "$1" ] && return 0
    stat="$(cat "/proc/$p/stat" 2>/dev/null)" || return 1
    stat="${stat##*) }" # after the command name, which may hold spaces or ')'
    p="$(echo "$stat" | cut -d' ' -f2)"
  done
  return 1
}

# nokaru_heavy_lock <lock> <who> <command…>: one heavy job (a Gradle build, a full or gate Jest run,
# ready-for-qa, a mutation run, npm ci) at a time, machine-wide, on the same lock file as
# `flock <lock> <cmd>`.
# - When this process or an ancestor already holds <lock> (a caller ran `flock <lock> <this
#   script>`, or this is the re-run below), it returns and the caller goes on.
# - Otherwise it says whether it has to wait, then re-runs <command…> (the calling script, with its
#   arguments) under `flock -o <lock>` and exits with its status: it never returns. `-o` keeps the
#   lock's descriptor out of the command, so a process that outlives the script (a server, a
#   daemon) can't keep holding the lock.
# NOKARU_HEAVY_LOCK_WAIT: give up after that many seconds (exit 75); unset waits as long as it takes.
nokaru_heavy_lock() {
  local lock=$1 who=$2 h held=() rc=0
  shift 2
  if ! command -v flock >/dev/null 2>&1; then
    echo "$who: flock not found: running without the heavy-job lock" >&2
    return 0
  fi
  mkdir -p "$(dirname "$lock")"
  [ -e "$lock" ] || : >>"$lock"
  for h in $(nokaru_lock_holders "$lock"); do
    nokaru_is_ancestor "$h" && return 0
    held+=("$h: $(ps -o args= -p "$h" 2>/dev/null | cut -c1-120)")
  done
  if [ "${#held[@]}" -gt 0 ] || ! flock -n "$lock" true; then
    echo "$who: another heavy job holds $lock: waiting for it (one at a time, COMMON §5)" >&2
    for h in "${held[@]+"${held[@]}"}"; do echo "$who:   held by pid $h" >&2; done
  fi
  local wait=()
  [ -z "${NOKARU_HEAVY_LOCK_WAIT:-}" ] || wait=(-w "$NOKARU_HEAVY_LOCK_WAIT")
  flock -o -E 75 "${wait[@]+"${wait[@]}"}" "$lock" "$@" || rc=$?
  [ "$rc" -ne 75 ] || echo "$who: gave up after ${NOKARU_HEAVY_LOCK_WAIT:-?}s waiting for $lock" >&2
  exit "$rc"
}

# @swc/core refuses a group-writable native-binding cache, and a TMPDIR on disk (.scratch/) is
# group-writable: unless the caller set one, its small cache (~11 MB) goes in a private folder in
# /tmp. /tmp is shared, so use the folders only if they're real directories of ours with nothing of
# anyone else's inside (SWC loads native code from there).
# <base> (default /tmp/claude-<uid>) is for the tests.
nokaru_swc_cache() {
  local who=$1 base=${2:-/tmp/claude-$(id -u)} d foreign
  [ -z "${SWC_NATIVE_BINDING_CACHE:-}" ] || return 0
  SWC_NATIVE_BINDING_CACHE="$base/swc-native"
  export SWC_NATIVE_BINDING_CACHE
  (umask 077 && mkdir -p "$SWC_NATIVE_BINDING_CACHE")
  for d in "${SWC_NATIVE_BINDING_CACHE%/*}" "$SWC_NATIVE_BINDING_CACHE"; do
    if [ -L "$d" ] || [ ! -d "$d" ] || [ "$(stat -c %u "$d")" != "$(id -u)" ]; then
      echo "$who: $d isn't a directory of yours: set SWC_NATIVE_BINDING_CACHE to a private folder" >&2
      return 1
    fi
    chmod 700 "$d"
  done
  foreign="$(find "$SWC_NATIVE_BINDING_CACHE" ! -user "$(id -u)" -print -quit 2>/dev/null)"
  if [ -n "$foreign" ]; then
    echo "$who: $foreign in the SWC cache isn't yours: remove $SWC_NATIVE_BINDING_CACHE, or set SWC_NATIVE_BINDING_CACHE" >&2
    return 1
  fi
}
