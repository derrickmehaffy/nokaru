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
    -h|--help) sed -n '2,25p' "$0"; exit 0 ;;
    *) echo "ready-for-qa: unknown option $arg (try --help)" >&2; exit 2 ;;
  esac
done

root=$(git rev-parse --show-toplevel)
cd "$root"
timeout_s="${READY_FOR_QA_TIMEOUT:-900}"
full_timeout_s="${READY_FOR_QA_FULL_TIMEOUT:-1500}"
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

changed=$(git diff --name-only "$(git merge-base origin/main HEAD)" HEAD)
app_files=$(printf '%s\n' "$changed" | grep -E '^(app/|server/src/shared/)' || true)
server_files=$(printf '%s\n' "$changed" | grep -E '^server/' || true)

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
  if [ "$dir" = server ]; then
    # npm test runs `pretest` (build:plugins) first
    (cd server && NODE_OPTIONS=--max-old-space-size=2048 timeout "$limit" npm test --silent -- "${args[@]}") || return 1
  else
    (cd "$dir" && NODE_OPTIONS=--max-old-space-size=2048 timeout "$limit" npx jest "${args[@]}") || return 1
  fi
  case "$mode" in
    related) jest_note="${#suites[@]} related suites" ;;
    fallback) jest_note="no related suites found, so the full suite: ${#suites[@]} suites" ;;
    full) jest_note="full suite: ${#suites[@]} suites" ;;
  esac
}

need_deps() { [ -d "$1/node_modules" ] || finish fail "$1/node_modules missing: run npm ci in $1 first"; }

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
