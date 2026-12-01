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
| `failure` | The PR changes anything under `.github/`; or the latest QA verdict is CHANGES REQUESTED or BLOCKED on the head; or the latest security verdict is NO-GO on the head; or a latest verdict was edited. |
| `success` | The latest QA verdict is `QA: APPROVED <head>` **and** the latest security verdict is `SECURITY: GO <head>`. |

**When it's evaluated:**
- on PR opened, synchronize (every push) and reopened;
- on every owner-account PR comment created, edited or deleted.

## PRs that change `.github/`

These always get **failure**, whatever the verdicts say. A PR can add or change workflows, and a workflow running on that PR can post statuses, so a PR touching `.github/` could approve itself. The rule:
- **Merge them by hand**, after QA and security, with `gh pr merge N --squash` from the owner account. This works while `qa-gate` is required only if the merger bypasses required checks.
- **Never use auto-merge on them.**

This one is no exception: it changes `.github/`.

Each run reads **all** the PR's comments again, so the order of events doesn't matter.

## Why it's safe on a public repository

- **Only the status is called `qa-gate`.** The workflow's job is `qa-gate-evaluate`. A check run named `qa-gate` would go green whenever the job ran, even when it set the status to pending, and could satisfy the required check by itself.
- **Big PRs fail closed:** the files API lists at most 3,000 files, so a PR with more changed files than the gate could read is failure (merge by hand).
- **The judge comes from `main`:** the triggers are `pull_request_target` and `issue_comment`, so the workflow YAML always comes from the base branch, and a PR can't edit the gate that judges it.
- **No PR code:** the job checks out only `.github/scripts` from the **base** commit (or the default branch, for comments) and never builds or runs anything from the PR. That keeps `pull_request_target` safe here.
- **No comment text in shell or statuses:**
  - the script fetches comments as JSON through the API and calls `gh` with an argument array;
  - only the PR number (digits) passes through the environment;
  - status descriptions are fixed strings.
- **Minimal permissions:** `contents: read`, `pull-requests: read`, `statuses: write`.
- **Forks and strangers:** fork PRs are skipped, and comments from other accounts don't even start the job.
- **Remaining risk:** a same-repo PR that adds a new `pull_request` workflow with `statuses: write` could post `qa-gate: success` on itself after this gate posted failure. Only the owner account can push branches here, so this needs a compromised session. Read-only default workflow permissions **don't** stop it: an explicit `permissions:` block in the PR's workflow overrides the default. **The control is process: auto-merge is never enabled on a PR whose file list includes `.github/`.** Check `gh pr view N --json files -q '.files[].path'` first. Those PRs are merged by hand after QA and security.
- **Tested:** the rules are covered by `.github/scripts/qa-gate.test.mjs`. The cases include spoofed authors (another id, the owner's login on another id, a bot), short and stale shas, CHANGES REQUESTED after APPROVED, a missing security comment, edited verdicts, quoted verdicts, `.github/` changes and injection text. The tests run in `pr-title` (all script tests) and again inside the job before it sets the status.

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

   GitHub merges it when every required check is green, including `qa-gate`. A later push resets `qa-gate` to pending, so a commit QA hasn't seen can't merge. **`.github/` PRs never auto-merge** (above). **Release PRs are the other exception:** they merge with a merge commit by hand (`gh pr merge <N> --merge`) per [release-github.md](../release-github.md), never `--auto --squash`.

**Before step 2:** an open PR's head only gets a `qa-gate` status on its next push or comment. Post a comment, or push, on any PR that was already approved, or it will wait.
