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
- **Production gets nothing that isn't on main**, except a rollback (§6). After every promotion,
  production's tree equals the promoted main commit's tree, and the promotion check enforces this
  with condition (d) (§3).
- **When:**
  - **At each app release**, after release-prepare and **before release-publish**, so the server is
    live before the APK. Promote the release's cut commit (the `release/vX.Y.Z` branch point), or
    main's head if the PM wants later server work out too. Either works, because every server
    change stays backward compatible (§5).
  - **On demand, server only:** hotfixes, a server feature the owner wants live now (the water
    tools on the Claude connector, #578), env-var work like OA-005 (§6). These follow the same rules
    and the same check.

### Release order (the owner's requirement)

On a release, the app goes public only after the server it needs is built and verified on Cloud:

1. **Promote** to production (the PM merges the promotion PR).
2. **Strapi Cloud builds and deploys** production's head.
3. **production-verify passes:** `/api/health` reports the expected source fingerprint (§3a), and
   `/api/app-config` answers 200.
4. **Only then can release-publish run.** Its `check` job refuses unless step 3 passed for a
   production head that contains this release. The build then waits for the owner's `release`
   approval, and the tag and the public GitHub release come last, as today.

release-publish refuses rather than waits. A wait inside the job would hold a runner for up to 30
minutes. The PM re-runs it once verify is green, and the refusal names the verify run to watch.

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
  - `site.yml` builds on pushes to both `main` and `production`, and deploys only from the branch
    in the repository variable `PAGES_BRANCH` (`main` when unset). So it can merge before the switch
    without changing anything, and the owner flips the variable in the same sitting as the
    environment. Its path filter (`site/**`) still applies: a promotion that doesn't touch the site
    doesn't redeploy it.
- **The cost:** a What's-new or typo fix waits for a promotion. If it can't wait, promote on demand;
  it's cheap.

## 3. Workflow changes

### 3a. What "verified" checks: a source fingerprint, not the commit

`/api/health` still reports `commit: "unknown"` on Cloud, even with #566/#568, so Cloud builds
without git metadata and without a `git archive`. Verification can't rely on the commit.

**Proposal:** `/api/health` gains a `source` field: a SHA-256 over the server's own source files.
It is computed once in `prebuild`, by the same script that writes `build-info.json`, and stored
there; it is never computed per request. The input is a sorted list of path and content hash for
the files matched by an **include list** of source paths (`src/**`, `config/**`, `database/**`
and the like, kept in the script). `config/env/production/`, `package.json` and
`package-lock.json` are left out, because Strapi Cloud writes or rewrites them during its build
(found with `?parts=1`, #686). Symlinks are skipped. With an
include list rather than a list of exclusions, files the host or the build adds (`.npmrc`, `.env*`,
build output) never feed it. production-verify runs **the same script from production's head** in
CI and polls until health reports that value.

- **It works without git,** and it is the same for a release promotion and a server-only one.
- **It needs no commits outside main.** Every promotion still contains only main's commits.
- **It is exact:** it confirms that the code Cloud is running is the code we promoted, not just a
  label.
- **It reveals nothing:** it is a hash of files in a public repository.
- **If Cloud's copy of the tree differed** (an extra or rewritten file), verify would fail loudly
  and never pass by mistake. The first switch (Timing, step 4) is a promotion with no changes, and
  it proves the fingerprint matches before anything real depends on it.
- **A dependency-only change isn't covered:** with the package files left out, a promotion that
  changes only `package.json`/`package-lock.json` keeps the same value, so verify passes as soon as
  health answers. For those, the owner checks in Strapi Cloud → Deployments that the deploy of
  production's head finished, and tells the PM, before release-publish (a person's step: no
  workflow reads Cloud's deploy status, and only the owner can see it).
- **A promotion that doesn't touch `server/`** leaves the fingerprint the same, so verify passes as
  soon as health answers. That is correct, because the running server is the expected one.

**Considered and dropped: a `server/release.json` version marker.**
- For a release, the version bump lives on `release/vX.Y.Z` and reaches main only when the branch
  merges back after publish, so main (and the promotion) wouldn't have it yet.
- For a server-only promotion, the marker would need a commit that isn't on main. Each such commit
  conflicts with the previous promotion's one (both sides change the file).

The fingerprint avoids both problems. The server change is **Build: Server's**, after approval:
the `source` field in `/api/health`, its contract in `docs/contracts/health.md`, and the shared
script.

| Workflow | Change |
|---|---|
| **Promotion check (new)**, `promotion.yml` | A required status on PRs into `production`, on `pull_request_target`. It uses production's own copy of the workflow, so a PR can't change the check that judges it. It never checks out PR code and only calls the API. It passes only if: (a) the head is the same as main or behind it (`compare main...head` says `identical` or `behind`), so every commit came through main; (b) every first-parent main commit in `production..head` belongs to a merged PR whose head had `qa-gate: success`, which also covers stamps if main's protection is ever bypassed; (c) the head is ahead of production; (d) **the PR's test merge (`merge_commit_sha`) has the same tree as the head**, so merging leaves production exactly equal to that main commit. This catches a merge that would keep part of an earlier rollback (§6). It re-runs on every push (`synchronize`) and whenever production moves. A rollback PR and a sync promotion (§6) each pass their own rule instead. |
| **qa-gate** | No change, and not required on `production`. Promotions carry no new code, so the stamps they need are the ones already on main, and the promotion check verifies those. |
| **pm-automerge.sh** | Refuses any PR whose base is `production` (a new exit code, like release PRs today). Promotions are hand-merged with a merge commit by the PM, and a merge to production is a deploy. pm-automerge always squashes, which would break ancestry anyway. |
| **release-prepare** | No change to the cut. Its summary step prints the promotion command for the cut commit. Opening the PR itself could come later: a PR opened with GITHUB_TOKEN doesn't trigger `pull_request_target`, so it would need the same workaround release-prepare uses for required checks. |
| **release-publish** | New refusals in the `check` job, before the build asks for the owner's `release` approval: (1) the release's cut commit is not an ancestor of `origin/production`, meaning the server for this app isn't promoted; (2) there is no **successful production-verify run for production's current head**, meaning it isn't built and verified yet. It accepts only a run of `.github/workflows/production-verify.yml` (matched by path, not name), on branch `production`, from this repository, at production's current head, with conclusion `success`; (3) a live re-check, where `/api/health`'s `source` must still equal that head's fingerprint and `/api/app-config` must answer 200, so nothing redeployed underneath. All of these read only public data. |
| **Production verify (new)**, `production-verify.yml` | On a push to `production` (and by `workflow_dispatch`, for a redeploy after an env-var change), it computes production head's fingerprint (§3a). It then polls `/api/health` **at most every 30 seconds** until `source` matches and `/api/app-config` answers 200. It times out after about 30 minutes, and a failed run is the alert. A missing `source` fails rather than passing. |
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
   Then run production-verify by hand; it must pass before the first real promotion.
4. **Pages** (if §2 is approved), in one sitting, after the `site.yml` PR has merged and a
   promotion has carried it to production:
   - Settings → Environments → `github-pages` → deployment branches: add `production`, remove `main`.
   - Settings → Secrets and variables → Actions → Variables → New repository variable:
     `PAGES_BRANCH` = `production`.
   - Run `gh workflow run site.yml --ref production` and check https://nokaru.app/.
   Until then main keeps deploying the site as before.
5. The default branch stays **`main`**. PRs, Dependabot and release branches all target it.

## 5. COMMON.md changes

- **"Server never freezes"** stays true, and has a new meaning. Server PRs merge to main at any
  time, but nothing reaches users until a promotion. The compatibility rule still holds: every
  server change must work with every shipped app. A promotion can carry server work from after a
  release cut, and production runs it alongside every older APK.
- **Release flow** (COMMON and release-github.md): prepare → QA on the release PR → **promote
  production** → Cloud build → production-verify green → publish (the owner's `release` approval,
  then the public GitHub release) → merge the release branch back into main. This adds one PM step,
  and release-publish refuses to run until verify has passed.
- **Privacy timing:** "Privacy follows code, exactly" stays. The held-PR rule is replaced by
  "privacy PRs merge to main once QA approves; they go live with the promotion that carries their
  feature". Site's role file loses the held-PR instructions.
- **Deploys:** the line "a merge to main deploys the server and the site" becomes "a promotion
  does". `docs/deploy-strapi-cloud.md` changes the branch to `production`, and its check of whether
  a deploy has landed becomes "production-verify is green" (the `source` fingerprint) instead of
  comparing `commit` with main.

## 6. Edge cases

- **Server-first features** (water #578, voice): the server PR merges to main as now. The app PR
  that needs it can merge to main too, but its APK can't be published until the server is on
  production, because release-publish refuses (§3). Ordering is enforced at the release, not by
  holding PRs. For a feature that is server-only, promote on demand.
- **Env vars** (OA-005 and similar): variables live in Cloud settings, not in git, and "Save &
  deploy" redeploys **production's head**. So:
  1. promote code that works both with and without the variable;
  2. set the variable and redeploy, then run production-verify by hand;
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
    production commit. Merge it, then production-verify confirms the deploy.
  - **Then revert on main, required.** The bad change is reverted on main, with the usual stamps,
    before the next promotion; a fix-forward alone isn't enough. The rollback PR body links that
    revert PR. The promotion check can't see intent, so this is the PM's step.
  - **The next promotion is a sync promotion.** After a rollback, an ordinary promotion's merge
    would keep the parts of the revert main never touched again (git's "revert a faulty merge"
    problem), and condition (d) refuses it. So `scripts/promote.sh` builds the head as a **sync
    commit**: `git commit-tree <main sha>^{tree} -p <main sha> -p origin/production`. Its tree is
    exactly the main commit's tree, and production is its parent, so merging it leaves production
    equal to main. The promotion check accepts a sync head only if all of these hold:
    - its first parent passes (a) and (b);
    - its second parent is production's head;
    - its tree equals its first parent's tree;
    - condition (d) holds.

    No content outside main can ride in. promote.sh builds the sync form only when the ordinary
    test merge fails (d).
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
3. **Implementation PRs 1 to 4 merge to main, and Build: Server's `source` field too.** The server
   field is additive (a new health key), and the rest change no server or site code. The deploys they
   still trigger (main is still the deploy branch) change nothing users see.
4. **Owner steps 1 to 4 (§4):** create `production` at main's head, which is 1.7 plus the tooling
   and the `source` field. Switching Cloud and Pages to it then changes nothing that's live, and
   production-verify run by hand proves the fingerprint matches on Cloud.
5. **1.8's held PRs merge to main.** These are #578 (water tools on the Claude connector, server),
   #583 (its privacy-page lines, site) and #584 (changes by Claude lists water, with undo; app).
   Merging no longer deploys anything, so #583 no longer has to be held.
6. **The first real promotion** carries #578 and #583 together, so the server feature and its
   privacy lines go live in one step. #584 ships in the 1.8 APK. release-publish refuses to run
   until that promotion is on production and production-verify is green for it. If the owner wants the
   connector live sooner, that promotion can happen on demand before 1.8 is cut.
7. **PR 5 (the docs)** merges once that promotion has worked.

## Implementation PRs after approval (PM hand-merges the `.github` ones)

1. `ci: promotion check for PRs into production` (`promotion.yml`, its script and tests). Merge it
   before the owner's step 1.
2. `ci: pm-automerge refuses production` and `scripts/promote.sh` (no `.github` change).
3. `ci: release-publish needs the server promoted and verified`, plus `production-verify.yml`.
   It depends on Build: Server's `feat(server): source fingerprint in /api/health`, which merges
   first.
4. `ci(site): deploy Pages from production` (if §2 is approved). It changes nothing until owner
   step 4 sets `PAGES_BRANCH`, and that step needs a promotion to have carried it to production.
5. `docs: production branch in COMMON, release-github and deploy-strapi-cloud`. Merge it last, when
   the flow is live.
