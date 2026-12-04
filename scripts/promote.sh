#!/usr/bin/env bash
# PM helper: open a promotion PR into `production` (docs/ops/production-branch.md §1, §6).
#
#   scripts/promote.sh [<main commit>]     # default: main's head
#   DRY_RUN=1 scripts/promote.sh ...       # print what it would push and open, change nothing
#
# It refuses (exit 2) a commit that isn't on main, one production already has, a missing
# production branch, or a branch name that already exists. Otherwise it pushes a fixed head branch
# and opens `chore(release): promote <sha7> to production`, listing main's PRs since the last
# promotion, server and site first:
#   - ordinary: the head is the main commit itself (`promote/<sha7>`), when git's merge of it into
#     production gives exactly its tree;
#   - sync: after a rollback that merge would keep part of the revert, so the head is a commit with
#     the main commit's tree and parents <main commit> and production's head (`promote/<sha7>-sync`).
#     The promotion check accepts exactly that shape.
#   A conflict with production (a rollback, then a change to the same lines on main) also gets the
#   sync form: its merge into production is trivial, so nothing is ever resolved by hand.
# The PM merges it with scripts/promote-merge.sh <PR> once `promotion` is green: that checks the
# status came from production's promotion.yml, then merges with a merge commit pinned to the head.
#
# NOKARU_REPO overrides the repository (default derrickmehaffy/nokaru).
# Tested by scripts/promote.test.mjs (node --test scripts/promote.test.mjs).
set -euo pipefail
R="${NOKARU_REPO:-derrickmehaffy/nokaru}"
WANT="${1:-origin/main}"

git fetch -q origin main
if ! git fetch -q origin production 2>/dev/null; then
  echo "REFUSED: there is no production branch yet (the owner creates it; docs/ops/production-branch.md §4)." >&2
  exit 2
fi
if ! SHA=$(git rev-parse --verify --quiet --end-of-options "$WANT^{commit}"); then
  echo "REFUSED: '$WANT' is not a commit." >&2
  exit 2
fi
PROD=$(git rev-parse --verify origin/production)
SHORT=${SHA:0:7}
if ! git merge-base --is-ancestor "$SHA" origin/main; then
  echo "REFUSED: $SHORT is not on main. Promotions carry main commits only." >&2
  exit 2
fi
TREE=$(git rev-parse "$SHA^{tree}")
if git merge-base --is-ancestor "$SHA" "$PROD" || [ "$TREE" = "$(git rev-parse "$PROD^{tree}")" ]; then
  echo "REFUSED: production already has $SHORT. Nothing to promote." >&2
  exit 2
fi

# What git's merge into production would give (the promotion check's condition (d)); a conflict
# leaves MERGED empty
MERGED=$(git merge-tree --write-tree "$PROD" "$SHA" 2>/dev/null) && MERGED=${MERGED%%$'\n'*} || MERGED=
if [ "$MERGED" = "$TREE" ]; then
  KIND=ordinary
  HEAD_SHA=$SHA
  BRANCH="promote/$SHORT"
else
  KIND=sync
  HEAD_SHA=$(git commit-tree "$TREE" -p "$SHA" -p "$PROD" -m "promote: sync $SHORT after a rollback")
  BRANCH="promote/$SHORT-sync"
  CHECK=$(git merge-tree --write-tree "$PROD" "$HEAD_SHA" 2>/dev/null) && CHECK=${CHECK%%$'\n'*} || CHECK=
  if [ "$CHECK" != "$TREE" ]; then
    echo "REFUSED: the sync commit for $SHORT doesn't merge to its tree. Ask CI." >&2
    exit 3
  fi
fi
if git ls-remote --exit-code --heads origin "$BRANCH" >/dev/null 2>&1; then
  echo "REFUSED: $BRANCH already exists. Close its PR and delete the branch, or promote another commit." >&2
  exit 2
fi

# Main's first-parent commits since the last promotion, server and site first
LIST=$(git log --first-parent --format='%H %s' "$SHA" "^$PROD" | while read -r c subject; do
  areas=$(git diff-tree --no-commit-id --name-only -r -m --first-parent "$c" | cut -d/ -f1 | sort -u | tr '\n' ' ')
  case " $areas " in
    *" server "*|*" site "*) rank=0 ;;
    *) rank=1 ;;
  esac
  printf '%s\t- %s (%s)\n' "$rank" "$subject" "${areas% }"
done | sort -s -t $'\t' -k1,1 | cut -f2-)

TITLE="chore(release): promote $SHORT to production"
BODY=$(mktemp)
trap 'rm -f "$BODY"' EXIT
{
  echo "Promotes main at \`$SHA\` to \`production\` ($KIND promotion; docs/ops/production-branch.md)."
  [ "$KIND" = sync ] && echo "
Production had a rollback, so an ordinary merge would keep part of the revert. The head is a sync commit: main's tree, with parents \`$SHA\` and production's head \`$PROD\`."
  echo "
Merge with \`scripts/promote-merge.sh <this PR>\` once \`promotion\` is green (a merge commit pinned to this head, only if the status came from production's promotion.yml). Then watch production-verify.

Since the last promotion (server and site first):

$LIST"
} > "$BODY"

if [ "${DRY_RUN:-}" = 1 ]; then
  echo "would push $HEAD_SHA to $BRANCH and open: $TITLE"
  cat "$BODY"
  exit 0
fi
git push -q origin "$HEAD_SHA:refs/heads/$BRANCH"
gh pr create --repo "$R" --base production --head "$BRANCH" --title "$TITLE" --body-file "$BODY"
