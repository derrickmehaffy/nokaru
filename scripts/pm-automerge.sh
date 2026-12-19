#!/usr/bin/env bash
# PM helper: turn on auto-merge for a PR, refusing:
#   - any PR that touches .github/, counting renames' old paths, or whose file list is cut short
#     (exit 2). Security condition on #304: commit statuses are
#     last-write-wins, so a PR adding its own workflow could post qa-gate: success, and the
#     qa-gate tripwire can't stop auto-merge on an already-green PR (docs/ops/qa-gate.md). Such
#     PRs are merged by hand after QA and security;
#   - a PR whose files overlap files changed on main since its merge base (exit 3): the author
#     merges main and gets a QA re-stamp first. FORCE_OVERLAP=1 overrides;
#   - a PR whose head moved while it was being checked (exit 4);
#   - a release PR: head branch release/* or title "release:..." (exit 5). Release PRs need a
#     merge commit, so the tag stays reachable from main, and this helper always squashes;
#   - any PR into production (exit 6): promotions, syncs and rollbacks are deploys, merged by hand
#     with a merge commit once `promotion` is green (docs/ops/production-branch.md). A squash would
#     break the promotion check's ancestry, and auto-merge would deploy without anyone choosing to.
# Otherwise: gh pr merge --auto --squash --match-head-commit <head>, so only the head QA and
# security stamped can merge. The merge goes through scripts/gh-safe.sh --lane release, the shared
# rate-limited write path.
#
#   scripts/pm-automerge.sh <PR number>
#   scripts/pm-automerge.sh --wait <PR number>   # then waits until it's merged (exit 0), polling
#                                               # once every PM_AUTOMERGE_POLL_S (default and
#                                               # minimum 120) with one `gh pr view`, for up to
#                                               # PM_AUTOMERGE_WAIT_MIN minutes (default 60).
#                                               # Closed unmerged: exit 7; timed out: exit 8.
#
# Reads are kept few: one `gh pr view` for the head, base, branch, title and file count, one
# paginated file list, and the head again just before merging.
#
# NOKARU_REPO overrides the repository (default derrickmehaffy/nokaru).
# Tested by scripts/pm-automerge.test.mjs (node --test scripts/pm-automerge.test.mjs).
set -euo pipefail
export LC_ALL=C
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
R="${NOKARU_REPO:-derrickmehaffy/nokaru}"
usage() { echo "usage: pm-automerge.sh [--wait] <PR number>" >&2; exit 64; }
WAIT=0
if [ "${1:-}" = --wait ]; then WAIT=1; shift; fi
N="${1:-}"
[[ "$N" =~ ^[0-9]+$ ]] || usage
POLL_S="${PM_AUTOMERGE_POLL_S:-120}"
WAIT_MIN="${PM_AUTOMERGE_WAIT_MIN:-60}"
# Polling shares one token with every session: never faster than every 2 minutes
if ! [[ "$POLL_S" =~ ^[0-9]+$ ]] || [ "$POLL_S" -lt 120 ]; then
  echo "pm-automerge: PM_AUTOMERGE_POLL_S must be a whole number of seconds, at least 120." >&2
  exit 64
fi
[[ "$WAIT_MIN" =~ ^[0-9]+$ ]] && [ "$WAIT_MIN" -gt 0 ] || { echo "pm-automerge: PM_AUTOMERGE_WAIT_MIN must be a positive whole number." >&2; exit 64; }
# The head is read FIRST, so the file and overlap checks below judge this commit; it's read again
# just before merging, and a head that moved meanwhile is refused (exit 4). --match-head-commit
# uses the first read, so GitHub also refuses a different head (security nit on #315). One call
# answers the head, base, branch, title and file count, one per line (a title is one line).
mapfile -t PR < <(gh pr view "$N" --repo "$R" --json headRefOid,baseRefName,headRefName,title,changedFiles --jq '.headRefOid, .baseRefName, .headRefName, .title, .changedFiles')
if [ "${#PR[@]}" -ne 5 ] || ! [[ "${PR[0]}" =~ ^[0-9a-f]{40}$ ]]; then
  echo "REFUSED: #$N: couldn't read the PR. Merge it by hand." >&2
  exit 2
fi
HEAD="${PR[0]}" BASE="${PR[1]}" BRANCH="${PR[2]}" TITLE="${PR[3]}" TOTAL="${PR[4]}"
# A PR into production is a deploy: always by hand, with a merge commit (checked before anything else)
if [ "$BASE" = production ]; then
  echo "REFUSED: #$N is into production, which deploys. Merge it with scripts/promote-merge.sh $N once promotion is green (it checks the status is genuine, then merges with a merge commit pinned to the head)." >&2
  exit 6
fi
# Release PRs merge with a merge commit (docs/release-github.md), never a squash
if [[ "$BRANCH" == release/* || "$TITLE" == release:* ]]; then
  echo "REFUSED: #$N is a release PR (branch $BRANCH). Merge it with a merge commit once qa-gate is green: gh pr merge $N --repo $R --merge" >&2
  exit 5
fi
# Every changed path, paginated (gh pr view --json files can stop short on a big PR), including a
# rename's old path, so a .github/ file can't hide past the first page or behind a rename. One
# listing: "F <name>" per file and "P <old name>" per rename, so the count comes from the same read.
LIST=$(gh api --paginate "repos/$R/pulls/$N/files?per_page=100" --jq '.[] | ("F " + .filename), (.previous_filename // empty | "P " + .)')
PATHS=$(printf '%s\n' "$LIST" | sed -n 's/^[FP] //p')
LISTED=$(printf '%s\n' "$LIST" | grep -c '^F ' || true)
# Fail closed on anything that isn't a plain count
if ! [[ "$TOTAL" =~ ^[0-9]+$ && "$LISTED" =~ ^[0-9]+$ ]]; then
  echo "REFUSED: #$N: couldn't read its changed-file count. Merge it by hand." >&2
  exit 2
fi
if [ "$LISTED" -lt "$TOTAL" ]; then
  echo "REFUSED: #$N has $TOTAL changed files but only $LISTED could be listed. Merge it by hand." >&2
  exit 2
fi
if printf '%s\n' "$PATHS" | grep -q '^\.github/'; then
  echo "REFUSED: #$N touches .github/. Merge it by hand after QA and security." >&2
  exit 2
fi
# The overlap check diffs the exact head read above, not whatever the branch points at now
git fetch -q origin main "$HEAD"
MB=$(git merge-base origin/main "$HEAD")
OV=$(comm -12 <(git diff --name-only "$MB" "$HEAD"|sort) <(git diff --name-only "$MB" origin/main|sort))
if [ -n "$OV" ] && [ "${FORCE_OVERLAP:-}" != 1 ]; then
  echo "REFUSED: #$N overlaps files changed on main since its base. Ask the author to merge main, then get a QA re-stamp:" >&2
  echo "$OV" >&2
  exit 3
fi
NOW=$(gh pr view "$N" --repo "$R" --json headRefOid --jq .headRefOid)
if [ "$NOW" != "$HEAD" ]; then
  echo "REFUSED: #$N moved from $HEAD to $NOW while it was being checked. Run it again (and get the new head stamped)." >&2
  exit 4
fi
"$here/gh-safe.sh" --lane release -- pr merge "$N" --repo "$R" --auto --squash --match-head-commit "$HEAD" --subject "$TITLE (#$N)"
echo "auto-merge on for #$N at $HEAD"
[ "$WAIT" = 1 ] || exit 0

# Wait for the merge: one call a tick, every POLL_S seconds
deadline=$(( $(date +%s) + WAIT_MIN * 60 ))
last=""
while :; do
  sleep "$POLL_S"
  mapfile -t ST < <(gh pr view "$N" --repo "$R" --json state,headRefOid,mergeStateStatus,statusCheckRollup --jq '.state, .headRefOid, .mergeStateStatus, ([.statusCheckRollup[]? | select((.conclusion // .state) as $c | $c == "FAILURE" or $c == "ERROR" or $c == "TIMED_OUT" or $c == "CANCELLED") | (.name // .context)] | join(","))' || true)
  case "${ST[0]:-}" in
    MERGED) echo "#$N MERGED"; exit 0 ;;
    CLOSED) echo "#$N was closed without merging." >&2; exit 7 ;;
  esac
  if [ -n "${ST[1]:-}" ] && [ "${ST[1]}" != "$HEAD" ]; then
    echo "#$N moved from $HEAD to ${ST[1]}: auto-merge won't merge the new head. Get it stamped and run this again." >&2
    exit 4
  fi
  now="${ST[2]:-unknown}${ST[3]:+, failing: ${ST[3]}}"
  [ "$now" = "$last" ] || echo "#$N: ${now}"
  last="$now"
  if [ "$(date +%s)" -ge "$deadline" ]; then
    echo "#$N not merged after $WAIT_MIN min (last: $now)." >&2
    exit 8
  fi
done
