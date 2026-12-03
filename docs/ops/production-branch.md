# Proposal: a `production` branch

Status: **proposal**, for the owner's approval. The `.github` and `scripts` changes come afterwards,
as separate PRs the PM merges by hand (list at the end). Nothing here is in effect yet.
**Start point:** 1.7 ships the current way. The switch happens after 1.7 publishes and after the
planned pause and restart (see "Timing and the first promotion").

**Goal:** Strapi Cloud deploys only from `production`, and `main` becomes the development branch.
Merging to main no longer deploys, so there are fewer Cloud deploys, and production changes only
when we promote it.

## 1. How production moves

- **A promotion is a PR into `production`, merged with a merge commit.** Never squash, rebase or
  force-push it. Production's first-parent history is then the list of promotions.
- **The PR's head is a fixed branch, not `main` itself.** The PR is opened from
  `promote/<sha7>`, cut at the main commit we chose. A PR from `main` would move whenever anything
  merged, so what the PM checked would not be what merges. A new helper, `scripts/promote.sh
  [<main sha>]`, cuts the branch (main's head by default) and opens the PR titled
  `chore(release): promote <sha7> to production` (a valid title today, kept out of the release
  notes). The body lists the PRs since the last promotion, with server and site changes first.
- **Production gets nothing that isn't on main**, except a rollback (§6). Its tree therefore
  always equals the tree of a main commit.
- **When:**
  - **At each app release**, after release-prepare and **before release-publish**, so the server is
    live before the APK. Promote the release's cut commit (the `release/vX.Y.Z` branch point), or
    main's head if the PM wants later server work out too. Either works, because every server
    change stays backward compatible (§5).
  - **On demand, server only:** hotfixes, a server feature the owner wants live now (the water
    tools on the Claude connector, #578), env-var work like OA-005 (§6). These follow the same rules
    and the same check.

## 2. The website deploys from production as well (recommended)

The site should follow the PM's lean. `site.yml` deploys GitHub Pages on a push to `production`
instead of `main`, and PRs keep running its build job as they do today.

- **What this replaces:** today a privacy-page PR is held open until its feature ships, because a
  merge to main is live on nokaru.app straight away. With this change, privacy PRs merge to main as
  soon as QA approves them. They go live at the promotion, which comes before release-publish. That
  satisfies "privacy merges with or before the release" (COMMON §3), and Health Connect's rule that
  its privacy link must load before the APK ships (release-checklist), with no PR held open.
- **A server-only feature's privacy line** goes live in the same promotion as the feature.
- **What Pages needs:**
  - The Pages source stays "GitHub Actions", so it needs no change.
  - The `github-pages` environment has deployment-branch rules (by default, the default branch). The
    owner adds `production` there and removes `main` (§4). If `main` stays, a manual dispatch from
    main could still deploy.
  - `site.yml`'s `push.branches` becomes `[production]`. Its path filter (`site/**`) still applies:
    a promotion that doesn't touch the site doesn't redeploy it.
- **The cost:** a What's-new or typo fix waits for a promotion. If it can't wait, promote on demand;
  it's cheap.

## 3. Workflow changes

| Workflow | Change |
|---|---|
| **Promotion check (new)**, `promotion.yml` | A required status on PRs into `production`, on `pull_request_target`. It uses production's own copy of the workflow, so a PR can't change the check that judges it. It never checks out PR code and only calls the API. It passes only if: (a) the head is the same as main or behind it (`compare main...head` says `identical` or `behind`), so every commit came through main; (b) every first-parent main commit in `production..head` belongs to a merged PR whose head had `qa-gate: success`, which also covers stamps if main's protection is ever bypassed; (c) the head is ahead of production. It re-runs on every push (`synchronize`). A rollback PR (§6) passes a separate rule instead. |
| **qa-gate** | No change, and not required on `production`. Promotions carry no new code, so the stamps they need are the ones already on main, and the promotion check verifies those. |
| **pm-automerge.sh** | Refuses any PR whose base is `production` (a new exit code, like release PRs today). Promotions are hand-merged with a merge commit by the PM, and a merge to production is a deploy. pm-automerge always squashes, which would break ancestry anyway. |
| **release-prepare** | No change to the cut. Its summary step prints the promotion command for the cut commit. Opening the PR itself could come later: a PR opened with GITHUB_TOKEN doesn't trigger `pull_request_target`, so it would need the same workaround release-prepare uses for required checks. |
| **release-publish** | Two new refusals in the `check` job: (1) the release's cut commit is not an ancestor of `origin/production`, meaning the server for this app isn't promoted; (2) `https://api.nokaru.app/api/health` reports a `commit` other than production's head, meaning the promotion hasn't deployed. Both read only public data. |
| **Production verify (new)**, `production-verify.yml` | On a push to `production`, it polls `/api/health` until `commit` equals the new head's short SHA. It times out after about 30 minutes, and a failed run is the alert. It fails on `"unknown"` rather than passing. The commit is production's merge commit, which is what Cloud builds (`build-info.json`, #566/#568). |
| **manifest-check** | No change. It checks the APK, which is still built from `release/vX.Y.Z`. `--within` still compares against main's allow-list, because main is where allow-list changes are reviewed. |
| **pr-title, site PR builds, app and server CI** | No change. `chore(release)` is already a valid title. CI runs on PRs into any base. |

## 4. Owner steps (repository and Cloud settings; sessions don't change these)

1. **Create `production`** from main, once the promotion-check PR has merged. Because
   `pull_request_target` reads the base branch's workflows, the check has to exist on production
   from the start.
2. **Add a ruleset on `production`:**
   - require a PR;
   - required status: `promotion`;
   - allowed merge method: **merge commit only**;
   - block force pushes and deletion;
   - no bypass list, or the owner only.
   Leave "require linear history" off, because it forbids merge commits.
3. **Switch Strapi Cloud's deploy branch:** Strapi Cloud → project → Settings → branch:
   `production`. Production equals main at that moment, so the deploy this triggers changes nothing.
   Then check that `/api/health` reports production's head.
4. **Pages** (if §2 is approved): Settings → Environments → `github-pages` → deployment branches:
   add `production`, remove `main`. Do this in the same sitting as the `site.yml` PR merging, so no
   site push gets refused in between.
5. The default branch stays **`main`**. PRs, Dependabot and release branches all target it.

## 5. COMMON.md changes

- **"Server never freezes"** stays true, and has a new meaning. Server PRs merge to main at any
  time, but nothing reaches users until a promotion. The compatibility rule still holds: every
  server change must work with every shipped app. A promotion can carry server work from after a
  release cut, and production runs it alongside every older APK.
- **Release flow** (COMMON and release-github.md): prepare → QA on the release PR → **promote
  production** → (production verify green) → publish → merge the release branch back into main.
  This adds one PM step, and release-publish refuses to run without it.
- **Privacy timing:** "Privacy follows code, exactly" stays. The held-PR rule is replaced by
  "privacy PRs merge to main once QA approves; they go live with the promotion that carries their
  feature". Site's role file loses the held-PR instructions.
- **Deploys:** the line "a merge to main deploys the server and the site" becomes "a promotion
  does". `docs/deploy-strapi-cloud.md` changes the branch to `production`, and "compare `commit`
  with main" becomes "with production".

## 6. Edge cases

- **Server-first features** (water #578, voice): the server PR merges to main as now. The app PR
  that needs it can merge to main too, but its APK can't be published until the server is on
  production, because release-publish refuses (§3). Ordering is enforced at the release, not by
  holding PRs. For a feature that is server-only, promote on demand.
- **Env vars** (OA-005 and similar): variables live in Cloud settings, not in git, and "Save &
  deploy" redeploys **production's head**. So:
  1. promote code that works both with and without the variable;
  2. set the variable and redeploy;
  3. if needed, promote the code that relies on it.
  Setting a variable never promotes main. Note it in the promotion PR body, so whoever reads
  production's history sees it.
- **Hotfix:** fix it on main first, with the usual stamps, then promote main's head. If main holds
  server work that can't go out yet, which the compatibility rule should make rare, promote an
  earlier main commit plus the fix. That needs the fix to merge before the unready work, or a
  revert on main first. We never commit to production directly.
- **Rollback:**
  - **Fast path:** a PR from `rollback/<sha7>` whose single commit restores production's tree from an
    earlier promotion (`git revert -m 1 <promotion merge>`). The promotion check accepts exactly
    this: one commit on top of production's head whose tree equals an earlier first-parent
    production commit. Merge it, then production verify confirms the deploy.
  - **Then fix main:** revert or fix the change there, or the next promotion ships it again. The
    promotion check can't tell, because main is the source of truth, so the rollback PR body must
    link the main revert PR.
  - **Data:** server migrations are additive by rule, so older code runs against the newer schema. A
    rollback undoes code, not data. A change that needs a data rollback needs its own plan before
    it is promoted.
- **Release branch cherry-picks** are app-only (`release/vX.Y.Z` → main). They never touch
  production.
- **A promotion PR goes stale:** if main moves, the PR stays at its own head. Open a new
  `promote/<sha7>` and close the old one; never push main into it.

## Timing and the first promotion

1. **1.7 ships the current way:** prepare, QA, publish, merge back. Cloud and Pages still deploy
   from main.
2. **The planned pause and restart.**
3. **Implementation PRs 1 to 4 merge to main.** They change no server or site code, so the deploys
   they still trigger (main is still the deploy branch) change nothing users see.
4. **Owner steps 1 to 4 (§4):** create `production` at main's head, which is 1.7 plus the tooling.
   Switching Cloud and Pages to it then changes nothing that's live.
5. **1.8's held PRs merge to main.** These are #578 (water tools on the Claude connector, server),
   #583 (its privacy-page lines, site) and #584 (changes by Claude lists water, with undo; app).
   Merging no longer deploys anything, so #583 no longer has to be held.
6. **The first real promotion** carries #578 and #583 together, so the server feature and its
   privacy lines go live in one step. #584 ships in the 1.8 APK. release-publish refuses to run
   until that promotion is on production and production verify is green. If the owner wants the
   connector live sooner, that promotion can happen on demand before 1.8 is cut.
7. **PR 5 (the docs)** merges once that promotion has worked.

## Implementation PRs after approval (PM hand-merges the `.github` ones)

1. `ci: promotion check for PRs into production` (`promotion.yml`, its script and tests). Merge it
   before the owner's step 1.
2. `ci: pm-automerge refuses production` and `scripts/promote.sh` (no `.github` change).
3. `ci: release-publish needs the server promoted`, plus `production-verify.yml`.
4. `ci(site): deploy Pages from production` (if §2 is approved). Its merge is followed by owner
   step 4, and it needs a promotion to take effect.
5. `docs: production branch in COMMON, release-github and deploy-strapi-cloud`. Merge it last, when
   the flow is live.
