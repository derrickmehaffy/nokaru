# Merge queue for `main`

**Status, 2026-12-02: prepared, not on.** GitHub offers merge queues only for repositories owned by an **organization** (public repos), or by Enterprise Cloud organizations. `derrickmehaffy/nokaru` is owned by a personal account, so the queue can't be turned on there. The owner created the org **`nokaru-app`**, and the repository moves to `nokaru-app/nokaru` after v1.3.0 publishes ([repo-transfer.md](repo-transfer.md)). The queue is turned on after that.

[GitHub: merging a pull request with a merge queue](https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/incorporating-changes-from-a-pull-request/merging-a-pull-request-with-a-merge-queue), checked 2026-12-01.

**This file is for the PM**, who applies the settings. Nothing here changes a setting by itself.

## What's already in the workflows

| Workflow | Required check(s) | In the queue |
|---|---|---|
| `android-ci.yml` | `app-checks`, `app-tests-owner-tz` | Runs on `merge_group`. The non-blocking `app-tests-node26` is skipped there. |
| `server-ci.yml` | `server-checks`, `server-postgres` | Runs on `merge_group`. The non-blocking `server-node26` is skipped there. |
| `repo-hygiene.yml` | `repo-hygiene` | Runs on `merge_group`. |
| `pr-title.yml` | not required today | Triggers on `merge_group` but the job is **skipped**, because a title can't change in the queue. A skipped job counts as passing, so `pr-title` can be made required later without stalling the queue. Its concurrency group falls back to `github.ref`, which is unique per queue entry; otherwise every entry would share `pr-title-` and cancel the one before it. |
| `pr-labels.yml` | not a check | **No `merge_group` trigger.** It edits labels from the PR's title, there's no PR payload in a queue run, and it isn't a check. |
| `qa-gate.yml` | `qa-gate` | Runs on `merge_group` (below): judges the entry's PR at its own head and posts `qa-gate` on the queue commit. |

**Job names are unchanged.** The queue matches required checks by name on its temporary merge commit (`gh-readonly-queue/main/pr-N-<sha>`).

### `qa-gate` in the queue

- **The problem:** required checks must pass **on the queue's merge commit**. `qa-gate` is a commit status on the **PR head**, so without help the queue would wait for it on the merge commit and time out.
- **What the workflow does** on `merge_group: checks_requested`:
  1. It reads the PR number and base branch from `merge_group.head_ref` (`refs/heads/gh-readonly-queue/<base>/pr-<N>-<sha>`). Anything else is **failure**.
  2. It judges that PR **at its own current head**, with exactly the PR rules: both verdicts naming the head, the `.github/` tripwire, the file cap, forks.
  3. It checks that the queue commit **contains** the PR head it judged (`compare/<head>...<queue commit>` is not behind), so a verdict on one commit can't pass a queue commit built from another. If it doesn't, failure.
  4. It posts the result on `merge_group.head_sha`. In the queue, anything short of success is **failure**, so the entry leaves the queue at once instead of waiting out the timeout. A PR whose base isn't the queue's base, or that is closed, is failure too.
  5. Its concurrency group falls back to `github.ref`, which is unique per queue entry; otherwise entries would share a group and cancel each other.
- **Why judging one PR is enough:** with `grouping_strategy: ALLGREEN`, every entry gets its own merge commit and its own run, and must pass on it. Under `HEADGREEN`, only the last entry's PR would be judged. **Keep ALLGREEN** while `qa-gate` is required.
- **Unchanged:** the job still checks out only `main`'s `.github/scripts` and runs no PR code. Only `head_ref` and `head_sha`, set by GitHub, pass in through env, and the script validates both.
- **`.github/` PRs never pass in the queue.** A PR that touches `.github/` (or has more files than the API lists) is **failure** on its queue commit, even with both verdicts. GitHub doesn't document which `qa-gate.yml` a `merge_group` run uses, and if it's the queue commit's, a PR could change the gate that judges it. So `.github/` PRs land **by hand outside the queue**, with the admin bypass, after QA, security and the checks in [qa-gate.md](qa-gate.md): `gh pr merge <N> --squash --admin`. This is the same bypass and process rule as release PRs (below).
- **Tested:** `.github/scripts/qa-gate.test.mjs` runs the script against a fake `gh`: it covers success on the queue commit, stale verdicts, every PR rule, bad refs, base mismatch, closed and fork PRs, and a stray `--pr`.

### Check on the first queue entry (GitHub's docs don't say)

GitHub's docs, checked 2026-12-02, don't settle these. Check each on the first test PR, and turn the queue off (Rollback, below) if one fails:

- [ ] **The branch name.** The queue branch looks like `gh-readonly-queue/main/pr-<N>-<40-hex sha>`. If it doesn't, every entry fails with "Unrecognised merge queue branch" (it can't pass by mistake); fix `parseQueueRef` and retry.
- [ ] **A commit status counts.** The `qa-gate` **status** on the queue commit satisfies the required check (GitHub names "check runs or commit statuses" for `merge_group`). Look at the queue entry's checks.
- [ ] **Which YAML runs.** Note whether the `merge_group` run used `main`'s `qa-gate.yml` or the queue commit's (the run's workflow file and sha). Either way, `.github/` PRs fail in the queue and land by hand (above). The remaining risk is the same one [qa-gate.md](qa-gate.md) names for PRs: a workflow added by an approved PR could post statuses. The PR-level gate, review, and the `.github/` rule stay the controls.
- [ ] **`gh pr merge` with a queue.** [`scripts/pm-automerge.sh`](../../scripts/pm-automerge.sh) passes `--auto --squash --match-head-commit <sha>`. gh's manual says no merge method is needed with a queue, but not whether `--squash` is ignored or refused, or when `--match-head-commit` is checked. Run it on the test PR. If gh refuses `--squash`, drop it for the queue (the ruleset's `merge_method` decides).
- [ ] **The queue commit contains the PR head.** With `merge_method: SQUASH`, check that the queue commit has the PR head as an ancestor. If GitHub squashes inside the queue commit, every entry fails with "does not contain the approved PR head" (closed, not open). Then switch the check to comparing trees, and get security's view first.
- [ ] **The `qa-gate` pin.** The status satisfies the required check pinned to 15368 (above), on the PR head and on the queue commit.
- [ ] **Concurrency.** Two PRs queued together each get their own `qa-gate-evaluate` run; neither is cancelled.

## Two paths

### Path A: organization plus merge queue (chosen; after the move)

- **How it works:**
  - Authors run `gh pr merge <N> --auto --squash` once their PR is ready. With a queue, `--auto` **adds the PR to the queue** when its PR-level requirements pass.
  - The queue builds the PR on top of the latest `main` (plus anything ahead of it), runs the required checks there, and squash-merges when they're green.
- **Approvals stay valid.** The queue never changes the PR's head, so `QA: APPROVED <sha>` and `SECURITY: GO <sha>` stay valid while `main` moves.
- **Cost:** a CI run per queue entry (about one app and one server run).

### Path B: no queue: strict "up to date" plus auto-merge

- **How it works:** turn on "require branches to be up to date before merging" (`strict_required_status_checks_policy: true`) and `allow_auto_merge`.
- **The trade-off:** every time `main` moves, every open PR must merge `main` again before it can merge. That's a **new head**. The `qa-gate` exact-sha rule (deliberately strict, for SEC-047) then **invalidates the QA and security approvals**, so each main update costs a re-stamp from both reviewers, for every open PR.
- **When it suits:** with ~10 PRs a day that's a lot of re-review churn. Path B fits only a quiet repo, or a looser gate (for example, approvals that carry across main-only merges), which security hasn't agreed to.

**Today, until the move,** neither is on: PRs are merged by hand after QA, as now.

## Release PRs

Release PRs (`release/vX.Y.Z` → `main`) must merge with a **merge commit**, so the tag stays reachable from `main` ([release-github.md](../release-github.md)). A merge queue has **one** merge method, and ours is squash.

| Option | How | Risk |
|---|---|---|
| **1. Admin bypass, release PRs only** (recommended) | Repository-admin role in `bypass_actors` with `bypass_mode: "pull_request"`. The PM merges the release PR outside the queue: `gh pr merge <N> --merge --admin`. | The bypass can merge **any** PR without checks. Every session posts as the owner account (an admin), so it's a process rule: `--admin` only for `release/vX.Y.Z` PRs, after `release-publish` succeeded. `pull_request` mode still forbids direct pushes. |
| 2. `release-publish` merges the release PR itself | Give GitHub Actions (integration 15368) a bypass on `main`, and let release-publish call the merge API with `merge_method: merge`. | That bypass applies to **every** workflow's token that can write contents, which is a much wider hole. Not recommended. |

**The caveat that matters most** (security review of #308):
- **Every session acts as the owner account, which is an admin.** So any session can `--admin` merge **any** PR, past `qa-gate` and the queue.
- **Until that changes,** the bypass, and the gate itself, are only as strong as the process rule.
- **Recommended with the org move:**
  - give the sessions a **separate member account, or a fine-grained token, with Write rather than Admin**;
  - keep the bypass and the `release` environment's required reviewer on the owner's own human account.

  That makes both a real human check.

**Recommendation: option 1.** It's already written into release-prepare's PR body (step 5) and [release-github.md](../release-github.md) step 9. Check it on the first release after the queue is on: the release PR should show "Merge without waiting for requirements (bypass rules)" for the admin.

## Settings to apply (PM, after the move to `nokaru-app/nokaru`)

### 1. Repository merge settings

```bash
gh api -X PATCH repos/nokaru-app/nokaru \
  -F allow_squash_merge=true -F allow_merge_commit=true -F allow_rebase_merge=false \
  -F allow_auto_merge=true -F delete_branch_on_merge=true \
  -f squash_merge_commit_title=PR_TITLE -f squash_merge_commit_message=PR_BODY \
  -f merge_commit_title=PR_TITLE -f merge_commit_message=PR_BODY
```

### 2. The `main` ruleset, with the merge queue

This replaces the classic branch protection on `main`. Delete that protection **after** the ruleset is active, in step 3.

```bash
gh api -X POST repos/nokaru-app/nokaru/rulesets --input - <<'EOF'
{
  "name": "main",
  "target": "branch",
  "enforcement": "active",
  "conditions": { "ref_name": { "include": ["~DEFAULT_BRANCH"], "exclude": [] } },
  "bypass_actors": [
    { "actor_id": 5, "actor_type": "RepositoryRole", "bypass_mode": "pull_request" }
  ],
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
          { "context": "app-tests-owner-tz", "integration_id": 15368 },
          { "context": "server-checks", "integration_id": 15368 },
          { "context": "server-postgres", "integration_id": 15368 },
          { "context": "repo-hygiene", "integration_id": 15368 },
          { "context": "qa-gate", "integration_id": 15368 }
        ]
      }
    },
    {
      "type": "merge_queue",
      "parameters": {
        "merge_method": "SQUASH",
        "grouping_strategy": "ALLGREEN",
        "max_entries_to_build": 5,
        "max_entries_to_merge": 5,
        "min_entries_to_merge": 1,
        "min_entries_to_merge_wait_minutes": 0,
        "check_response_timeout_minutes": 60
      }
    }
  ]
}
EOF
```

| Setting | Value | Why |
|---|---|---|
| `merge_method` | `SQUASH` | Matches the squash-only rule. The PR title becomes the one commit, which the release notes read. |
| `grouping_strategy` | `ALLGREEN` | Every entry in a group must pass on its own merge commit, so a broken PR is ejected alone and can't ride in on a later green one. (`HEADGREEN` would merge a group when only its last entry passes.) |
| `max_entries_to_build` | 5 | At most 5 queue builds at once (each is an app and a server CI run). |
| `max_entries_to_merge` / `min_entries_to_merge` | 5 / 1 | Merge as soon as one entry is ready, up to 5 at a time. |
| `min_entries_to_merge_wait_minutes` | 0 | Don't wait to batch. |
| `check_response_timeout_minutes` | 60 | `server-checks` takes up to about 30 min (its timeout), so allow double. |
| `strict_required_status_checks_policy` | false | The queue already tests against the latest `main`. |
| `bypass_actors` | admin role, `pull_request` mode | Release PRs only (above). |

**Later additions to `required_status_checks`:**
- **`qa-gate`** is pinned to GitHub Actions (15368), because the workflow posts it with `GITHUB_TOKEN`. That stops a status posted by any other app or a personal token from counting. If the first queue entry shows `qa-gate` as "expected" despite a green status from the gate, the pin didn't match: drop `integration_id` for `qa-gate` only.
- **`pr-title`:** add `{ "context": "pr-title", "integration_id": 15368 }` whenever wanted. It's already safe in the queue.

### 3. Remove the classic protection, after step 2 is active

```bash
gh api repos/nokaru-app/nokaru/rulesets --jq '.[] | {id, name, enforcement}'   # check "main" is active
gh api -X DELETE repos/nokaru-app/nokaru/branches/main/protection
```

### 4. Check

- **A test PR through the queue:** open a trivial docs PR, then `gh pr merge <N> --auto --squash`. It should enter the queue, and `app-checks`, `app-tests-owner-tz`, `server-checks`, `server-postgres`, `repo-hygiene` and the `qa-gate` status should report on `gh-readonly-queue/main/...`, then it merges. Then work through "Check on the first queue entry" above.
- **`gh api repos/nokaru-app/nokaru/rules/branches/main`** lists `merge_queue`, `required_status_checks`, `pull_request`, `deletion` and `non_fast_forward`.

**Rollback:** set the ruleset to `"enforcement": "disabled"` (`gh api -X PUT repos/nokaru-app/nokaru/rulesets/<id> -f enforcement=disabled`), then re-add classic protection with the six checks if needed.
