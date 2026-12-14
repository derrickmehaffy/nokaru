#!/usr/bin/env bash
# Get a branch ready for QA: bring it up to date with main, then run the checks CI runs on the
# parts it changed, and print a one-line summary. Run it from the repository root (or any
# worktree), on your PR branch, with a clean working tree:
#
#   scripts/ready-for-qa.sh            # merge origin/main, then check what the branch changed
#   scripts/ready-for-qa.sh --full     # run the whole app and server Jest suites, not just related tests
#   scripts/ready-for-qa.sh --no-merge # check only; don't merge origin/main (the summary says so)
#
# Steps, in order (it stops at the first failure):
#   1. git fetch origin main, then merge origin/main into the branch. A conflict aborts the merge
#      and fails: resolve it yourself. Never rebases, never pushes.
#   1b. Shell scripts: `shellcheck -S warning` on the .sh files the branch changed, as the
#      release-tools job does (it isn't required: #405 merged with warnings only it caught). When
#      it isn't installed, this is skipped and the summary says so. SHELLCHECK overrides the command.
#   1c. Migration numbers, when the branch touches app/drizzle/: scripts/migration-numbers.mjs checks
#      the migrations are numbered 0000..N with no duplicates or gaps (journal, migrations.js and
#      snapshots agree) and that the branch's new ones follow origin/main's last; on a clash it
#      fails with "renumber to NNNN".
#   2. App, when the branch touches app/ or server/src/shared/ (the app imports @nokaru/shared):
#      typecheck, lint, and Jest on the related tests (the whole app suite if none are found).
#   3. Server, when it touches server/: typecheck (app, tests and admin, as `npm run typecheck`),
#      lint, and Jest. The server's jest.config has `roots: ['<rootDir>/tests']`, so src/ files are
#      never in Jest's module map and --findRelatedTests can only match test files; the API suites
#      also reach src/ through dist/ over HTTP. So when ANYTHING outside server/tests/ changed, the
#      WHOLE server suite runs; only a tests-only branch runs just its changed test files. Server Jest runs
#      through `npm test --`, so `pretest` builds the plugins (without it every suite fails with
#      "Metadata for plugin::end-users.user not found").
#   A Jest step never reports ok having run no suites; the summary says how many ran.
#   A FULL suite run holds a machine-wide lock (flock), one for the app and one for the server, so
#   only one full app suite and one full server suite run at a time across all sessions (the
#   machine-load rule). It waits, up to 30 min (READY_FOR_QA_LOCK_WAIT seconds), printing who holds
#   it; it never skips. Locks live in READY_FOR_QA_LOCK_DIR (default /tmp/claude-<uid>).
#   4. Repo hygiene: the tracked-files check and its tests (as the repo-hygiene workflow).
#   5. Mergeable: the branch merges cleanly with origin/main, and GitHub's mergeable state for its PR
#      when gh can see one.
#
# Jest runs with the team's resource limits: NODE_OPTIONS=--max-old-space-size=2048, --maxWorkers=4,
# and a wall-clock timeout per Jest run (all its suites together): READY_FOR_QA_TIMEOUT seconds for
# related tests (default 900), READY_FOR_QA_FULL_TIMEOUT for a whole suite (default 1500).
#
# Not covered, so CI still matters: the Strapi generated-types typecheck, test:tz zone runs, the
# owner-time-zone suite, Node 26 and Postgres jobs. Push afterwards with `git push`.
set -euo pipefail

full=0
merge=1
for arg in "$@"; do
  case "$arg" in
    --full) full=1 ;;
    --no-merge) merge=0 ;;
    -h|--help) awk 'NR > 1 && /^#/ { print; next } NR > 1 { exit }' "$0"; exit 0 ;;
    *) echo "ready-for-qa: unknown option $arg (try --help)" >&2; exit 2 ;;
  esac
done

script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
root=$(git rev-parse --show-toplevel)
cd "$root"
# shellcheck source=SCRIPTDIR/lib/machine.sh
. "$script_dir/lib/machine.sh"
# One heavy job at a time, machine-wide (COMMON §5): wait for <main checkout>/.scratch/heavy.lock,
# the lock `flock … heavy.lock <cmd>` takes, then run again under it. Under that flock already, it
# goes straight on.
main="$(nokaru_main_checkout "$root")" || { echo "ready-for-qa: can't find the main checkout of $root" >&2; exit 1; }
heavy_lock="$(nokaru_heavy_lock_path "$main" ready-for-qa)" || exit 1
nokaru_heavy_lock "$heavy_lock" ready-for-qa "$BASH" "$script_dir/ready-for-qa.sh" "$@"
# SWC's native cache: a private folder in /tmp unless the caller set one (scripts/lib/machine.sh)
nokaru_swc_cache ready-for-qa || exit 1

timeout_s="${READY_FOR_QA_TIMEOUT:-900}"
full_timeout_s="${READY_FOR_QA_FULL_TIMEOUT:-1500}"
lock_dir="${READY_FOR_QA_LOCK_DIR:-/tmp/claude-$(id -u)}"
lock_wait_s="${READY_FOR_QA_LOCK_WAIT:-1800}"
summary=()
note() { summary+=("$1"); }
joined() { local out="" item; for item in "${summary[@]}"; do out+="${out:+ · }$item"; done; printf '%s' "$out"; }

finish() {
  local status=$1 msg=$2
  local sha
  sha=$(git rev-parse --short HEAD 2>/dev/null || echo '?')
  echo
  if [ "$status" = ok ]; then
    echo "ready-for-qa: PASS $(git branch --show-current)@$sha · $(joined)"
    exit 0
  fi
  local done_so_far
  done_so_far=$(joined)
  echo "ready-for-qa: FAIL $(git branch --show-current)@$sha · ${done_so_far:+$done_so_far · }$msg" >&2
  exit 1
}

step() { echo; echo "── $1"; }

branch=$(git branch --show-current)
[ -n "$branch" ] || finish fail "not on a branch (detached HEAD)"
[ "$branch" != main ] || finish fail "on main: run this on your PR branch"
if ! git diff --quiet || ! git diff --cached --quiet; then
  finish fail "uncommitted changes: commit or set them aside first"
fi

# 1. Up to date with main
step "Fetch and merge origin/main"
git fetch --quiet origin main
if [ "$merge" = 1 ]; then
  if git merge-base --is-ancestor origin/main HEAD; then
    note "main: up to date"
  elif git merge --no-edit --quiet origin/main; then
    note "main: merged"
  else
    git merge --abort 2>/dev/null || true
    finish fail "merging origin/main conflicts: resolve it by hand (merge, never rebase)"
  fi
else
  note "main: not merged (--no-merge)"
fi

# -z: names exactly as stored. Without it git quotes unusual names ("caf\303\251.sh"), and every
# step below would miss them. One name per line after this is safe: hygiene (step 4) refuses names
# with control characters, newlines included.
base=$(git merge-base origin/main HEAD) || finish fail "no merge base with origin/main"
changed=$(git diff -z --name-only "$base" HEAD | tr '\0' '\n') || finish fail "git diff against origin/main failed"
app_files=$(printf '%s\n' "$changed" | grep -E '^(app/|server/src/shared/)' || true)
server_files=$(printf '%s\n' "$changed" | grep -E '^server/' || true)

# 1b. Shell scripts, before the slow steps: the .sh files the branch changed (and still has), as
# release-tools checks them
step "Shell scripts"
shellcheck_cmd="${SHELLCHECK:-shellcheck}"
mapfile -t sh_files < <(printf '%s\n' "$changed" | grep -E '\.sh$' | while IFS= read -r f; do [ -f "$f" ] && printf '%s\n' "$f"; done || true)
if [ "${#sh_files[@]}" -eq 0 ]; then
  note "shellcheck: skipped (no .sh files changed)"
elif ! command -v "$shellcheck_cmd" >/dev/null 2>&1; then
  echo "ready-for-qa: shellcheck isn't installed, so ${#sh_files[@]} changed .sh file(s) went unchecked here; release-tools checks them in CI (install: apt install shellcheck)" >&2
  note "shellcheck: NOT RUN, not installed (${#sh_files[@]} .sh file(s) changed)"
else
  "$shellcheck_cmd" -S warning -- "${sh_files[@]}" || finish fail "shellcheck -S warning on ${#sh_files[@]} changed .sh file(s)"
  note "shellcheck: ok (${#sh_files[@]} file(s))"
fi

# jest_exec <app|server> <timeout> <jest args…>: one Jest run with the resource limits. The server
# goes through `npm test`, whose `pretest` builds the plugins first. Its Strapi loads ENV_PATH
# (default server/.env) when the tests import it, before the test env is applied: a device run's
# .env would turn the auth rate limit back on (#769's 429s). ENV_PATH=/dev/null is an empty file,
# as on CI, which has no .env. The .env itself is never read or changed.
jest_exec() {
  local dir=$1 limit=$2; shift 2
  if [ "$dir" = server ]; then
    (cd server && ENV_PATH=/dev/null NODE_OPTIONS=--max-old-space-size=2048 timeout "$limit" npm test --silent -- "$@")
  else
    (cd "$dir" && NODE_OPTIONS=--max-old-space-size=2048 timeout "$limit" npx jest "$@")
  fi
}

# run_jest <app|server> <absolute files…>: related suites, or the whole suite when --full, when no
# code files changed, or when Jest finds no related suite. Sets `jest_note`. Never passes on 0 suites.
jest_note=""
run_jest() {
  local dir=$1; shift
  local base=(--ci --maxWorkers=4) mode=related limit=$timeout_s suites=()
  if [ "$full" = 1 ] || [ "$#" -eq 0 ]; then
    mode=full
  else
    mapfile -t suites < <(cd "$dir" && NODE_OPTIONS=--max-old-space-size=2048 npx jest --listTests --findRelatedTests "$@" 2>/dev/null | grep -E '\S' || true)
    [ "${#suites[@]}" -gt 0 ] || mode=fallback
  fi
  if [ "$mode" != related ]; then
    limit=$full_timeout_s
    mapfile -t suites < <(cd "$dir" && NODE_OPTIONS=--max-old-space-size=2048 npx jest --listTests 2>/dev/null | grep -E '\S' || true)
    [ "${#suites[@]}" -gt 0 ] || finish fail "$dir Jest: no test suites found at all"
  fi
  local args=("${base[@]}")
  [ "$mode" = related ] && args+=(--findRelatedTests "$@")
  if [ "$mode" = related ]; then
    jest_exec "$dir" "$limit" "${args[@]}" || return 1
  else
    with_suite_lock "$dir" jest_exec "$dir" "$limit" "${args[@]}" || return 1
  fi
  case "$mode" in
    related) jest_note="${#suites[@]} related suites" ;;
    fallback) jest_note="no related suites found, so the full suite: ${#suites[@]} suites" ;;
    full) jest_note="full suite: ${#suites[@]} suites" ;;
  esac
}

# with_suite_lock <app|server> <command…>: runs the command holding the machine-wide lock for a full
# <app|server> suite. Waits for another holder (up to lock_wait_s) and says who holds it; the lock
# file records the holder (branch, worktree, pid, time). The lock is released when the command ends.
with_suite_lock() {
  local kind=$1; shift
  if ! command -v flock >/dev/null 2>&1; then
    echo "ready-for-qa: flock not found, running the full $kind suite without the machine lock" >&2
    "$@"; return
  fi
  # The lock directory is in /tmp: create it private (700), and refuse one that another user (or a
  # symlink) put there first, so the lock file can't be redirected or truncated (security nit, #307)
  [ -L "$lock_dir" ] && finish fail "lock directory $lock_dir is a symlink: remove it, or set READY_FOR_QA_LOCK_DIR"
  mkdir -p "$(dirname "$lock_dir")"
  [ -d "$lock_dir" ] || mkdir -m 700 "$lock_dir"
  if [ "$(stat -c %u "$lock_dir")" != "$(id -u)" ]; then
    finish fail "lock directory $lock_dir isn't owned by you: set READY_FOR_QA_LOCK_DIR to a directory you own"
  fi
  local lock="$lock_dir/nokaru-full-$kind-suite.lock" fd rc=0
  [ -L "$lock" ] && finish fail "lock file $lock is a symlink: remove it"
  exec {fd}>>"$lock"
  if ! flock -n "$fd"; then
    echo "Waiting for another session's full $kind suite (held by: $(head -c 300 "$lock" 2>/dev/null || echo unknown))…"
    if ! flock -w "$lock_wait_s" "$fd"; then
      exec {fd}>&-
      finish fail "waited ${lock_wait_s}s for the full $kind suite lock ($lock); try again later"
    fi
  fi
  printf '%s in %s, pid %s, since %s\n' "$branch" "$root" "$$" "$(date '+%H:%M:%S')" > "$lock"
  "$@" || rc=$?
  : > "$lock"
  flock -u "$fd"; exec {fd}>&-
  return "$rc"
}

need_deps() { [ -d "$1/node_modules" ] || finish fail "$1/node_modules missing: run npm ci in $1 first"; }

# 1c. Migration numbers (app/drizzle), before the slow steps: a clash with main fails here
step "Migration numbers"
if printf '%s\n' "$changed" | grep -q '^app/drizzle/'; then
  if ! mig_out=$(node "$script_dir/migration-numbers.mjs" --base origin/main 2>&1); then
    printf '%s\n' "$mig_out" >&2
    renumber=$(grep -o 'renumber to [0-9]\{4\}' <<<"$mig_out" | head -1 || true)
    finish fail "migration numbers: ${renumber:-see above}"
  fi
  printf '%s\n' "$mig_out"
  note "migrations: ${mig_out#migration-numbers: }"
else
  note "migrations: skipped (unchanged)"
fi

# 2. App
if [ -n "$app_files" ]; then
  need_deps app
  step "App: typecheck"; (cd app && npm run --silent typecheck) || finish fail "app typecheck"
  step "App: lint"; (cd app && npm run --silent lint) || finish fail "app lint"
  step "App: Jest"
  mapfile -t rel < <(printf '%s\n' "$app_files" | grep -E '\.(ts|tsx|js|jsx)$' | while IFS= read -r f; do printf '%s/%s\n' "$root" "$f"; done || true)
  if [ "$full" = 1 ] || [ "${#rel[@]}" -gt 0 ]; then
    run_jest app "${rel[@]}" || finish fail "app Jest"
    note "app: ok ($jest_note)"
  else
    note "app: ok (typecheck and lint; no code files changed, so no Jest)"
  fi
else
  note "app: skipped (unchanged)"
fi

# 3. Server
if [ -n "$server_files" ]; then
  need_deps server
  step "Server: typecheck"; (cd server && npm run --silent typecheck) || finish fail "server typecheck"
  step "Server: lint"; (cd server && npm run --silent lint) || finish fail "server lint"
  step "Server: Jest"
  mapfile -t rel < <(printf '%s\n' "$server_files" | grep -E '\.(ts|tsx|js|mjs)$' | while IFS= read -r f; do printf '%s/%s\n' "$root" "$f"; done || true)
  # Anything outside server/tests/ (src, config, schemas, scripts): the whole suite, because Jest
  # can't map src/ to tests (roots is tests/ only). A tests-only branch: just those test files.
  if printf '%s\n' "$server_files" | grep -qvE '^server/tests/'; then
    rel=()
  fi
  run_jest server "${rel[@]}" || finish fail "server Jest"
  note "server: ok ($jest_note)"
else
  note "server: skipped (unchanged)"
fi

# 4. Repo hygiene (the repo-hygiene workflow's two steps)
step "Repo hygiene"
node --test .github/scripts/tracked-files.test.mjs >/dev/null || finish fail "tracked-files tests"
node .github/scripts/tracked-files.mjs || finish fail "repo hygiene (tracked symlinks or node_modules)"
note "hygiene: ok"

# 5. Mergeable with main
step "Mergeable with main"
if git merge-tree --write-tree --quiet HEAD origin/main >/dev/null 2>&1; then
  mergeable=clean
else
  finish fail "the branch doesn't merge cleanly with origin/main"
fi
if command -v gh >/dev/null 2>&1; then
  state=$(gh pr view "$branch" --json mergeable -q .mergeable 2>/dev/null || true)
  [ -n "$state" ] && mergeable="$mergeable, GitHub: $state (as of the last push)"
fi
note "mergeable: $mergeable"

if git rev-parse --verify --quiet "refs/remotes/origin/$branch" >/dev/null; then
  ahead=$(git rev-list --count "origin/$branch..HEAD")
  if [ "$ahead" = 0 ]; then note "pushed"; else note "push: $ahead commit(s) not pushed yet"; fi
else
  note "push: branch not on origin yet"
fi
finish ok ""
