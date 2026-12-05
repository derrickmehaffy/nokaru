#!/usr/bin/env bash
# PM helper: merge a promotion, sync or rollback PR into production, only if its `promotion`
# status came from production's own promotion.yml. See scripts/promote-merge.mjs.
#   scripts/promote-merge.sh <PR number>
set -euo pipefail
exec node "$(dirname "$0")/promote-merge.mjs" "$@"
