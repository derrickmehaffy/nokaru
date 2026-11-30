# Repository rulesets (proposal)

These are the rules for `main`, release branches and release tags. **Nothing here is applied yet.** The owner (or
the PM, with the owner's go-ahead) runs the commands below once, after `pr-title` has run on at
least one PR, so GitHub knows the check exists.

They use [repository rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets),
not the older branch protection rules. Rulesets can be read by anyone with read access, can stack,
and can be turned off without being deleted (`"enforcement": "disabled"`).

## What they do

**`main`** (ruleset `main`):

| Rule | Why |
|---|---|
| Changes go through a pull request, merged with **squash**, except release PRs | The PR title becomes the one commit on `main`, which the release notes read |
| **Release PRs (`release/vX.Y.Z` → main) are merged with a merge commit**, the one exception | The tag sits on the release branch's head; a merge commit keeps that commit, so the tag is reachable from `main` ([release-github.md](release-github.md)). A squash would leave the tag on a commit `main` never contains |
| Required checks: `app-checks`, `server-checks`, `pr-title` | Tests, typecheck and lint for the app and server, and a valid title. None of them has path filters, so they report on every PR |
| No force-push, no deletion | `main` is never rewritten |

- **No linear-history rule:** it would refuse the release merge commits. A ruleset can't allow
  merge commits for some PRs only, so the merge method is a convention: **squash** for every PR,
  **merge commit** only for `release/vX.Y.Z` → main. The release notes skip merge commits either
  way (`scripts/release`).

- No approving review is required (`required_approving_review_count: 0`): QA reviews in
  comments, and the PM merges. Raise it to 1 if a second human reviewer joins.
- Required checks are pinned to the **GitHub Actions** app (`integration_id: 15368`), so a status
  posted by anything else with the same name doesn't count.
- No one bypasses it. If the owner wants an escape hatch for emergencies, add
  `{ "actor_id": 5, "actor_type": "RepositoryRole", "bypass_mode": "pull_request" }` (5 is the
  Admin role) to `bypass_actors`: admins could then merge a PR without its checks, but still not
  push to `main` directly.

**Release branches `release/v*`** (ruleset `release branches`): only GitHub Actions
(`release-prepare` creates the branch with `GITHUB_TOKEN`) and repository admins (the PM merging a
cherry-pick PR or a notes edit, as the owner's account) can create, update or delete them, and
force-pushes are refused. So a release branch only changes through the release flow, and
release-publish builds exactly what QA approved.

- After the merge back into main, GitHub's "delete branch on merge" removes the branch, as an admin.
  The tag keeps the commit.

**Tags `v*`** (ruleset `release tags`): only GitHub Actions (the `release-publish` workflow, which
creates the tag with `GITHUB_TOKEN`) and repository admins can create, move or delete a `v*` tag.
Anyone else's `git push origin v1.2.3` is refused.

## 1. Merge settings (repository settings, not a ruleset)

Squash for every PR, and merge commits allowed for the release PRs. Both take the PR title, so
what `pr-title` checked is what lands, and a release merge commit reads `release: vX.Y.Z (#N)`:

```bash
gh api -X PATCH repos/derrickmehaffy/nokaru \
  -F allow_squash_merge=true -F allow_merge_commit=true -F allow_rebase_merge=false \
  -f squash_merge_commit_title=PR_TITLE -f squash_merge_commit_message=PR_BODY \
  -f merge_commit_title=PR_TITLE -f merge_commit_message=PR_BODY \
  -F delete_branch_on_merge=true
```

## 2. The `main` ruleset

```bash
gh api -X POST repos/derrickmehaffy/nokaru/rulesets --input - <<'EOF'
{
  "name": "main",
  "target": "branch",
  "enforcement": "active",
  "conditions": { "ref_name": { "include": ["~DEFAULT_BRANCH"], "exclude": [] } },
  "bypass_actors": [],
  "rules": [
    { "type": "deletion" },
    { "type": "non_fast_forward" },
    {
      "type": "pull_request",
      "parameters": {
        "allowed_merge_methods": ["squash", "merge"],
        "required_approving_review_count": 0,
        "dismiss_stale_reviews_on_push": false,
        "require_code_owner_review": false,
        "require_last_push_approval": false,
        "required_review_thread_resolution": false
      }
    },
    {
      "type": "required_status_checks",
      "parameters": {
        "strict_required_status_checks_policy": false,
        "required_status_checks": [
          { "context": "app-checks", "integration_id": 15368 },
          { "context": "server-checks", "integration_id": 15368 },
          { "context": "pr-title", "integration_id": 15368 }
        ]
      }
    }
  ]
}
EOF
```

- `strict_required_status_checks_policy: false`: a PR doesn't have to be rebased on the latest
  `main` before merging. Squash merges of unrelated PRs rarely clash, and this saves a CI run per
  PR. Set it to `true` if two PRs ever pass separately and break `main` together.

## 3. The `release branches` ruleset

```bash
gh api -X POST repos/derrickmehaffy/nokaru/rulesets --input - <<'EOF'
{
  "name": "release branches",
  "target": "branch",
  "enforcement": "active",
  "conditions": { "ref_name": { "include": ["refs/heads/release/v*"], "exclude": [] } },
  "bypass_actors": [
    { "actor_id": 15368, "actor_type": "Integration", "bypass_mode": "always" },
    { "actor_id": 5, "actor_type": "RepositoryRole", "bypass_mode": "always" }
  ],
  "rules": [
    { "type": "creation" },
    { "type": "update" },
    { "type": "deletion" },
    { "type": "non_fast_forward" }
  ]
}
EOF
```

- `non_fast_forward` stays on, so a release branch QA has approved isn't rewritten. Bypass actors
  can still force-push past rules, so the convention holds too: no force-push.

## 4. The `release tags` ruleset

```bash
gh api -X POST repos/derrickmehaffy/nokaru/rulesets --input - <<'EOF'
{
  "name": "release tags",
  "target": "tag",
  "enforcement": "active",
  "conditions": { "ref_name": { "include": ["refs/tags/v*"], "exclude": [] } },
  "bypass_actors": [
    { "actor_id": 15368, "actor_type": "Integration", "bypass_mode": "always" },
    { "actor_id": 5, "actor_type": "RepositoryRole", "bypass_mode": "always" }
  ],
  "rules": [
    { "type": "creation" },
    { "type": "update" },
    { "type": "deletion" }
  ]
}
EOF
```

## Check them

```bash
gh api repos/derrickmehaffy/nokaru/rulesets --jq '.[] | {id, name, target, enforcement}'
gh api repos/derrickmehaffy/nokaru/rules/branches/main --jq '.[].type'
```

- Open a test PR with the title `Test` (no type): `pr-title` fails, and the merge button is
  blocked. Rename it to `test: ruleset check` and it passes.
- `git push origin HEAD:main` from a local checkout is refused.
- `git tag v0.0.0-test && git push origin v0.0.0-test` is refused for a non-admin (an admin can
  push it, so delete it again: `git push origin :v0.0.0-test`).

**To change a ruleset later,** get its ID from the first command, then `gh api -X PUT
repos/derrickmehaffy/nokaru/rulesets/<id> --input file.json` with the full new JSON. To pause one
without losing it, set `"enforcement": "disabled"`.
