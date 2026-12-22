# shellcheck shell=bash
# Shared by scripts/ready-for-qa.sh and app/scripts/build-qa.sh: the one-machine rules (COMMON §5).
# Source it; it defines functions only.
#
#   nokaru_main_checkout <dir>      the main checkout that <dir>'s git worktree belongs to
#   nokaru_in_ram <path>            true when <path> is in memory: /tmp, /dev/shm, or any tmpfs/ramfs
#   nokaru_heavy_lock_path <main checkout> <who>
#                                   the heavy-job lock: NOKARU_HEAVY_LOCK, or <main>/.scratch/heavy.lock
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

# The pids /proc/locks names for a flock on a file with <file>'s inode number. Only candidates: the
# same number can belong to a file on another filesystem, and /proc/locks's device can differ from
# stat's (btrfs subvolumes), so callers confirm with nokaru_holds_file.
nokaru_lock_holders() {
  local ino
  ino="$(stat -L -c %i "$1")" || return 0
  # NOKARU_PROC_LOCKS: tests only, a stand-in for /proc/locks (an empty one is a pid namespace's view, #1131)
  awk -v ino="$ino" '$2 == "FLOCK" { n = split($6, f, ":"); if (f[n] == ino) print $5 }' "${NOKARU_PROC_LOCKS:-/proc/locks}" 2>/dev/null
}

# True when process <pid> has <file> open (same device and inode, by the same stat).
nokaru_holds_file() {
  local want fd
  want="$(stat -L -c %d:%i "$2" 2>/dev/null)" || return 1
  for fd in "/proc/$1/fd/"*; do
    [ "$(stat -L -c %d:%i "$fd" 2>/dev/null)" = "$want" ] && return 0
  done
  return 1
}

# The pids of this user's processes with <file> open (but this one), from /proc/*/fd. A fallback for
# naming a holder when /proc/locks can't (#1131): in a pid namespace (WSL 2's distros, containers)
# the kernel leaves out of /proc/locks a flock whose owner has exited, though a descriptor left open
# still holds it. An open descriptor isn't proof of a lock, so it's only ever a hint.
nokaru_fd_holders() {
  local path pattern
  path="$(readlink -f "$1")" || return 0
  # One find over every process's descriptors (a stat per descriptor is far too slow on a busy
  # machine); -lname is a pattern, so the path's own pattern characters are escaped
  pattern="$(printf '%s' "$path" | sed 's/[][*?\\]/\\&/g')"
  find /proc/[0-9]*/fd -mindepth 1 -maxdepth 1 -user "$(id -u)" -lname "$pattern" -printf '%h\n' 2>/dev/null |
    cut -d/ -f3 | sort -un | while read -r pid; do [ "$pid" = "$$" ] || echo "$pid"; done
  return 0
}

# nokaru_heavy_lock_path <main checkout> <who>: prints the lock to use, NOKARU_HEAVY_LOCK or
# <main>/.scratch/heavy.lock. Refuses an override in memory (/tmp, /dev/shm, a tmpfs): there another
# user could create or hold it and hold up every build. The default lives in the checkout, wherever
# that is (a test repo in /tmp on CI, say): it's as private as the checkout itself.
nokaru_heavy_lock_path() {
  local lock="${NOKARU_HEAVY_LOCK:-$1/.scratch/heavy.lock}"
  if [ -n "${NOKARU_HEAVY_LOCK:-}" ] && nokaru_in_ram "$lock"; then
    echo "$2: the heavy-job lock $lock is in memory (/tmp, /dev/shm or a tmpfs), where anyone can hold it: unset NOKARU_HEAVY_LOCK, or point it at a folder on disk" >&2
    return 1
  fi
  printf '%s\n' "$lock"
}

# True when <pid> is a child (or later descendant) of this shell: a process it started, such as the
# find below, inherits its descriptors and so holds the lock file open too.
nokaru_is_descendant() {
  local p=$1 stat
  while [ -n "$p" ] && [ "$p" -gt 1 ]; do
    stat="$(cat "/proc/$p/stat" 2>/dev/null)" || return 1
    stat="${stat##*) }"
    p="$(echo "$stat" | cut -d' ' -f2)"
    [ "$p" = "$$" ] && return 0
  done
  return 1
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
  local lock=$1 who=$2 h held=() gone=() rc=0
  shift 2
  if ! command -v flock >/dev/null 2>&1; then
    echo "$who: flock not found: running without the heavy-job lock" >&2
    return 0
  fi
  mkdir -p "$(dirname "$lock")"
  [ -e "$lock" ] || : >>"$lock"
  if [ "$(stat -L -c %u "$lock")" != "$(id -u)" ]; then
    echo "$who: the heavy-job lock $lock isn't yours: remove it, or set NOKARU_HEAVY_LOCK" >&2
    exit 1
  fi
  for h in $(nokaru_lock_holders "$lock"); do
    if [ ! -d "/proc/$h" ]; then
      gone+=("$h")
    elif nokaru_holds_file "$h" "$lock"; then
      nokaru_is_ancestor "$h" && return 0
      # A holder can exit between the listing and here: ps then fails, which must not end the
      # script under set -e and pipefail (it waits like any other)
      held+=("$h: $(ps -o args= -p "$h" 2>/dev/null | cut -c1-120 || true)")
    fi
  done
  if ! flock -n "$lock" true; then
    echo "$who: another heavy job holds $lock: waiting for it (one at a time, COMMON §5)" >&2
    for h in "${held[@]+"${held[@]}"}"; do echo "$who:   held by pid $h" >&2; done
    if [ "${#held[@]}" -eq 0 ]; then
      for h in "${gone[@]+"${gone[@]}"}"; do
        echo "$who:   held through pid $h, which has exited: a descriptor it left open holds the lock, maybe in your own shell (exec N>lock; flock N), and then this waits on its own caller" >&2
      done
      # #1131: /proc/locks named no holder (a pid namespace hides one that has exited): name the
      # processes with the lock open instead, the caller's own shell first among them
      if [ "${#gone[@]}" -eq 0 ]; then
        # This script inherited the descriptor itself (a shell's last command is exec'd in its place)
        if nokaru_holds_file "$$" "$lock"; then
          echo "$who:   held through a descriptor this script (pid $$) inherited from its caller: whoever took the lock has exited and left it open, maybe in your own shell (exec N>lock; flock N), and then this waits on itself" >&2
        fi
        for h in $(nokaru_fd_holders "$lock"); do
          # This script's own children (the find above, a subshell) inherit the descriptor: not holders.
          # Most have exited by now (gone, they hold nothing); one still running is skipped by parentage
          [ -d "/proc/$h" ] || continue
          nokaru_is_descendant "$h" && continue
          if nokaru_is_ancestor "$h"; then
            echo "$who:   held through a descriptor open in pid $h, which ran this: whoever took the lock has exited and left it open, maybe in your own shell (exec N>lock; flock N), and then this waits on its own caller" >&2
          else
            echo "$who:   maybe held through a descriptor open in pid $h: $(ps -o args= -p "$h" 2>/dev/null | cut -c1-120 || true)" >&2
          fi
        done
      fi
    fi
  fi
  local wait=()
  [ -z "${NOKARU_HEAVY_LOCK_WAIT:-}" ] || wait=(-w "$NOKARU_HEAVY_LOCK_WAIT")
  flock -o -E 75 "${wait[@]+"${wait[@]}"}" "$lock" "$@" || rc=$?
  if [ "$rc" -eq 75 ] && [ -n "${NOKARU_HEAVY_LOCK_WAIT:-}" ]; then
    echo "$who: gave up after ${NOKARU_HEAVY_LOCK_WAIT}s waiting for $lock (or the command itself exited 75)" >&2
  fi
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
