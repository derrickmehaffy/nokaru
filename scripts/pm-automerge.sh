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
# security stamped can merge.
#
#   scripts/pm-automerge.sh <PR number>
#
# NOKARU_REPO overrides the repository (default derrickmehaffy/nokaru).
# Tested by scripts/pm-automerge.test.mjs (node --test scripts/pm-automerge.test.mjs).
set -euo pipefail
export LC_ALL=C
R="${NOKARU_REPO:-derrickmehaffy/nokaru}"
N="${1:?PR number}"
[[ "$N" =~ ^[0-9]+$ ]] || { echo "usage: pm-automerge.sh <PR number>" >&2; exit 64; }
# The head is read FIRST, so the file and overlap checks below judge this commit; it's read again
# just before merging, and a head that moved meanwhile is refused (exit 4). --match-head-commit
# uses the first read, so GitHub also refuses a different head (security nit on #315).
HEAD=$(gh pr view "$N" --repo "$R" --json headRefOid --jq .headRefOid)
# A PR into production is a deploy: always by hand, with a merge commit (checked before anything else)
BASE=$(gh pr view "$N" --repo "$R" --json baseRefName --jq .baseRefName)
if [ "$BASE" = production ]; then
  echo "REFUSED: #$N is into production, which deploys. Merge it with scripts/promote-merge.sh $N once promotion is green (it checks the status is genuine, then merges with a merge commit pinned to the head)." >&2
  exit 6
fi
# Release PRs merge with a merge commit (docs/release-github.md), never a squash
BRANCH=$(gh pr view "$N" --repo "$R" --json headRefName --jq .headRefName)
TITLE=$(gh pr view "$N" --repo "$R" --json title --jq .title)
if [[ "$BRANCH" == release/* || "$TITLE" == release:* ]]; then
  echo "REFUSED: #$N is a release PR (branch $BRANCH). Merge it with a merge commit once qa-gate is green: gh pr merge $N --repo $R --merge" >&2
  exit 5
fi
# Every changed path, paginated (gh pr view --json files can stop short on a big PR), including a
# rename's old path, so a .github/ file can't hide past the first page or behind a rename
PATHS=$(gh api --paginate "repos/$R/pulls/$N/files?per_page=100" --jq '.[] | .filename, (.previous_filename // empty)')
LISTED=$(gh api --paginate "repos/$R/pulls/$N/files?per_page=100" --jq '.[].filename' | grep -c . || true)
TOTAL=$(gh api "repos/$R/pulls/$N" --jq .changed_files)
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
gh pr merge "$N" --repo "$R" --auto --squash --match-head-commit "$HEAD" --subject "$TITLE (#$N)"
echo "auto-merge on for #$N at $HEAD"
