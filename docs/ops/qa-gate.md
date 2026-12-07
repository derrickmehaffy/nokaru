# The `qa-gate` status and auto-merge

`qa-gate` is a **commit status** that the `qa-gate` workflow (`.github/workflows/qa-gate.yml`) sets on every PR's head commit. It turns green only when QA and security have both signed off on **that exact commit**. Once it's a required check, a PR can be queued with auto-merge and lands by itself when everything is green.

## Comment formats

Every session posts as the owner's GitHub account. **Only comments by that account count**, matched by its numeric user id (`8593673`, `derrickmehaffy`), not by login. The repository is public and anyone can comment, so comments from any other account are ignored, whatever they say.

The rules for both formats:
- **The verdict is the first line** of a new comment, at its very start: no quote mark, no "Re:".
- **Name the full 40-character head sha, right after the verdict words** (`QA: APPROVED <sha>`). Short shas don't count: a 7-character prefix could be matched by a crafted later commit. Take it from `gh pr view N --json headRefOid -q .headRefOid`, never typed by hand. Text may follow after a space.
- **Never edit a verdict** (SEC-047). Post a new comment. An edited latest verdict makes the gate **fail** until a new one is posted.
- **The latest one wins.** The gate looks at the newest QA comment and the newest security comment separately.

### QA

| First line | Gate |
|---|---|
| `QA: APPROVED <sha>` | the QA half passes for that sha |
| `QA: CHANGES REQUESTED <sha>` | **failure** if it names the head; otherwise pending |
| `QA: BLOCKED <sha>` | **failure** if it names the head; otherwise pending |

### Security

| First line | Gate |
|---|---|
| `SECURITY: GO <sha>` | the security half passes for that sha |
| `SECURITY: NO-GO <sha>` (or `BLOCKED`) | **failure** if it names the head; otherwise pending |

Details may follow on the next lines; only the first line is read.

## States

| State | When |
|---|---|
| `pending` | A verdict is missing, or the latest one names an older commit (for example, a push after QA). **Every push starts here**, because the new head has no verdicts yet. |
| `failure` | The PR changes anything under `.github/` **and auto-merge is enabled on it** (the tripwire); or it has more changed files than the files API lists (3,000); or the latest QA verdict is CHANGES REQUESTED or BLOCKED on the head; or the latest security verdict is NO-GO on the head; or a latest verdict was edited. |
| `success` | The latest QA verdict is `QA: APPROVED <head>` **and** the latest security verdict is `SECURITY: GO <head>`. |

**When it's evaluated:**
- on PR opened, synchronize (every push) and reopened, and when auto-merge is turned on or off;
- on every owner-account PR comment created, edited or deleted.

## PRs that change `.github/`

These are **judged like any other PR**: QA and security post their verdicts on the head, and `qa-gate` turns green when both name it. But a PR can add or change workflows, and a workflow running on that PR can post statuses. So a PR touching `.github/` could post its own `qa-gate: success`, and **auto-merge would trust it.**

**The rules:**
- **Never enable auto-merge on them, not even briefly.** The PM's auto-merge helper, [`scripts/pm-automerge.sh`](../../scripts/pm-automerge.sh), refuses any PR that touches `.github/` (tested in `scripts/pm-automerge.test.mjs`). **That rule and the workflow review (check 2 below) are the real controls.**
  - **What the tripwire catches:** while auto-merge is enabled on a PR that touches `.github/` (`pull.auto_merge != null`), the gate is **failure** ("`.github` PRs are merged by hand"), and turning auto-merge on or off re-runs it. So it fails a `.github/` PR whose auto-merge was turned on **before** its verdicts landed.
  - **What it can't catch:** if the gate is **already green**, `gh pr merge --auto` merges at once. Either gh sees a clean PR and merges directly, or GitHub merges as soon as auto-merge is enabled, in both cases before the `auto_merge_enabled` run can post failure.
  - **So the tripwire is a best-effort speed bump, not a lock.**
- **The PM merges them by hand**, after QA and security, with `gh pr merge N --squash`. Before merging, the PM does two checks.

**Check 1: the green `qa-gate` came from this workflow.** Its `target_url` must point at a `qa-gate-evaluate` run of `.github/workflows/qa-gate.yml`:

```bash
sha=$(gh pr view N --json headRefOid -q .headRefOid)
url=$(gh api "repos/derrickmehaffy/nokaru/commits/$sha/statuses" \
  --jq '[.[] | select(.context == "qa-gate")][0] | .target_url')
run=${url##*/runs/}; run=${run%%/*}
gh api "repos/derrickmehaffy/nokaru/actions/runs/$run" --jq '{path, name, event, conclusion}'
# expect path ".github/workflows/qa-gate.yml" (on main), name "qa-gate-evaluate",
# event pull_request_target or issue_comment
```

A `qa-gate` status with no `target_url`, or one pointing anywhere else, didn't come from the gate. **Don't merge.**

**Limits of check 1:**
- `target_url` is just a field, and any workflow that can post a status can copy a real run's URL into it. So also confirm the run's log names **this PR and head** with `success`:
  ```bash
  gh run view "$run" --log | grep "PR #N at ${sha:0:7}: qa-gate = success"
  ```
- Even then, check 1 only shows that a real gate run reached success. It can't prove a later forged status didn't replace it. **Check 2 is the real control.**

**Check 2: review any new or changed workflow** in the PR (`gh pr diff N -- .github/workflows`). Look for anything that:
- posts statuses or checks;
- asks for write permissions;
- uses `pull_request_target`;
- checks out PR code;
- reads secrets.

QA and security review these too, but the merger looks again at the exact head.

Each run reads **all** the PR's comments again, so the order of events doesn't matter.

## Why it's safe on a public repository

- **Only the status is called `qa-gate`.** The workflow's job is `qa-gate-evaluate`. A check run named `qa-gate` would go green whenever the job ran, even when it set the status to pending, and could satisfy the required check by itself.
- **Big PRs fail closed:** the files API lists at most 3,000 files, so a PR with more changed files than the gate could read is failure (merge by hand).
- **Every status links to its run:** `target_url` is the `qa-gate-evaluate` run that set it, so a hand merge can tell the gate's status from one posted by some other workflow.
- **The judge comes from `main`:** the triggers are `pull_request_target` and `issue_comment`, so the workflow YAML always comes from the base branch, and a PR can't edit the gate that judges it.
- **Allowed by an Actions policy:** GitHub blocks `pull_request_target` in public repositories by default (enforced since 2026-12-02). The owner's policy allows it for `qa-gate.yml` and `promotion.yml` only, and repo-hygiene fails if any other workflow uses it ([actions-policy.md](actions-policy.md)).
- **No PR code:** the job checks out only `.github/scripts` from the **default branch** (`main`), on every trigger and never builds or runs anything from the PR. That keeps `pull_request_target` safe here.
- **No comment text in shell or statuses:**
  - the script fetches comments as JSON through the API and calls `gh` with an argument array;
  - only the PR number (digits) passes through the environment;
  - status descriptions are fixed strings.
- **Minimal permissions:** `contents: read`, `pull-requests: read`, `statuses: write`.
- **Forks and strangers:** fork PRs are skipped, and comments from other accounts don't even start the job.
- **Remaining risk:** a same-repo PR that adds a new `pull_request` workflow with `statuses: write` could post `qa-gate: success` on itself after this gate posted failure. Only the owner account can push branches here, so this needs a compromised session. Read-only default workflow permissions **don't** stop it: an explicit `permissions:` block in the PR's workflow overrides the default. **The controls:**
  - the process rule that `.github/` PRs are never auto-merged ([`scripts/pm-automerge.sh`](../../scripts/pm-automerge.sh) refuses them);
  - a hand merge only after the workflow review (check 2) and the `target_url` check (above).

  The tripwire is a best-effort speed bump: it can't stop an auto-merge enabled on an already-green PR.
- **Tested:** the rules are covered by `.github/scripts/qa-gate.test.mjs`. The cases include spoofed authors (another id, the owner's login on another id, a bot), short and stale shas, CHANGES REQUESTED after APPROVED, a missing security comment, edited verdicts, quoted verdicts, `.github/` changes with and without auto-merge (the tripwire), the file-count cap, and injection text. The tests run in `pr-title` (all script tests) and again inside the job before it sets the status.

## Release PRs (opened by `GITHUB_TOKEN`)

`release-prepare` opens the release PR (`release/vX.Y.Z` → `main`) and pushes its branch with the workflow's `GITHUB_TOKEN`. GitHub doesn't start new workflow runs for events caused by `GITHUB_TOKEN`, with two exceptions ([GITHUB_TOKEN docs](https://docs.github.com/en/actions/concepts/security/github_token), checked 2026-12-01):
- `workflow_dispatch` and `repository_dispatch` always run;
- `pull_request` events (opened, synchronize, reopened) caused by `GITHUB_TOKEN` create runs **waiting for approval**, shown in a banner on the PR.

Whether that second exception also covers `pull_request_target`, which `qa-gate` uses, isn't stated (**unverified**). Either way the gate doesn't depend on it:

| Event | Fires `qa-gate`? | Effect |
|---|---|---|
| The PR is opened, and the branch is pushed by `release-prepare` | **No**, or a run waiting for approval | The release head starts with **no** `qa-gate` status. GitHub shows the required check as "Expected — waiting for status", which blocks merging just like pending. Approving a waiting run only sets pending, so there's no need to. |
| QA posts `QA: APPROVED <sha>`, and security posts `SECURITY: GO <sha>`, from the owner account | **Yes** (`issue_comment`, owner id) | Each comment re-evaluates the gate on the release PR's current head, so it turns **success** once both name that head. |
| A cherry-pick PR into `release/vX.Y.Z` is merged by the owner account | **Yes** (`pull_request_target` synchronize on the release PR, caused by a user) | The new head starts **pending** and needs fresh verdicts naming it. |
| A later push to the branch by a workflow (`GITHUB_TOKEN`) | **No** | The new head has no status until the next owner comment. |

**So release PRs get their status from the comments.** The usual verdicts are enough: QA's `QA: APPROVED <head>` (which `release-publish` already requires) plus security's `SECURITY: GO <head>`.

- **If the gate looks stuck** on a release PR, post any comment from the owner account (for example `qa-gate: re-check`). That re-evaluates it.
- **The CI checks:** `release-prepare` starts `app-checks`, `server-checks` and `repo-hygiene` on the branch through `workflow_dispatch`, which does run (see `release-prepare.yml`).

**Merging:**
- Classic protection on `main` has **`enforce_admins: true`** (read 2026-12-01), so `qa-gate` and the other checks are required **for admins too**, and `gh pr merge --admin` doesn't skip them.
- A release PR merges with `gh pr merge <N> --merge` once `qa-gate` is green. It never uses `--auto --squash`. Never run `scripts/pm-automerge.sh` on a release PR either: it always squashes.
- After the move to `nokaru-app`, the ruleset's admin bypass changes this; see [merge-queue.md](merge-queue.md#release-prs).

## Turning on auto-merge (PM, after this merges)

Repository settings, applied by the PM. Read [repo-rulesets.md](../repo-rulesets.md) first.

1. **Allow auto-merge:**

   ```bash
   gh api -X PATCH repos/derrickmehaffy/nokaru -F allow_auto_merge=true
   ```

2. **Make `qa-gate` required on `main`**, next to the four existing checks. With today's classic branch protection:

   ```bash
   gh api -X POST repos/derrickmehaffy/nokaru/branches/main/protection/required_status_checks/contexts \
     --input - <<'EOF'
   { "contexts": ["qa-gate"] }
   EOF
   ```

   If `main` moves to a ruleset, add `{ "context": "qa-gate", "integration_id": 15368 }` to its `required_status_checks` instead (15368 is GitHub Actions, the app the `GITHUB_TOKEN` posts as).

3. **Authors queue their PR once CI is running:**

   ```bash
   gh pr merge <N> --auto --squash
   ```

   GitHub merges it when every required check is green, including `qa-gate`. A later push resets `qa-gate` to pending, so a commit QA hasn't seen can't merge. **Never use `--auto` on a `.github/` PR**, by process rule. The tripwire only catches auto-merge enabled before the verdicts land, not on an already-green PR (above). **Release PRs are the other exception:** they merge with a merge commit by hand (`gh pr merge <N> --merge`) per [release-github.md](../release-github.md), never `--auto --squash`.

**Before step 2:** an open PR's head only gets a `qa-gate` status on its next push or comment. Post a comment, or push, on any PR that was already approved, or it will wait.
