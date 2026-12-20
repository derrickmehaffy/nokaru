# Releasing the Android APK from GitHub

Three workflows release the app. They use only the workflow's own `GITHUB_TOKEN`: there is no bot
account, App or personal token. Nobody's machine holds the signing key.

| Workflow | Started by | What it does |
|---|---|---|
| `release-prepare.yml` | the PM: `gh workflow run` | Cuts **`release/vX.Y.Z` from main's head**, commits the version, the derived versionCode and the draft `CHANGELOG.md` section on it, opens the PR `release: vX.Y.Z` (→ main) as the review vehicle, and starts its required checks |
| `release-publish.yml` | the PM, after QA approves: `gh workflow run` | Resolves `release/vX.Y.Z` to its **exact head commit** and checks it, builds it with `release-apk.yml`, then creates the tag `vX.Y.Z` **on that commit**, the GitHub Release, and closes the milestone |
| `release-apk.yml` | `release-publish` (reusable), or a manual rebuild | Builds, signs and verifies the APK of the given commit, after the owner approves the `release` environment |

**A release is cut from a release branch, a snapshot of main at that moment.** Main keeps moving
during the release, but nothing merged there gets in unless it's cherry-picked into the branch.
After publishing, the branch is merged back into main with a merge commit, so the tag is reachable
from main.

The **PM operates releases.** The owner touches only two things: the `release` environment
approval (unless they remove the reviewer) and installing the APK.

The workflows cover [`release-checklist.md`](release-checklist.md) sections 1 to 3. The manifest
review, the smoke test and the hand-off (sections 4, 6 and 7) are still done on the APK the Release
publishes.

## One-time setup

- **The owner:** turn on Settings › Actions › General › Workflow permissions › **"Allow GitHub
  Actions to create and approve pull requests"**. release-prepare needs it to open the release PR.
  It never approves anything; the PM merges after QA.
- **The `release` environment** (done by the owner): Settings › Environments › `release`. The owner
  is the required reviewer, and deployments are limited to `main` and `v*` tags. It holds:

  | Name | Kind | Used for |
  |---|---|---|
  | `NOKARU_UPLOAD_KEYSTORE_BASE64` | secret | the upload keystore, base64 (`base64 -w0 nokaru-release.jks`) |
  | `NOKARU_UPLOAD_STORE_PASSWORD` | secret | the keystore password |
  | `NOKARU_UPLOAD_KEY_PASSWORD` | secret | the key password |
  | `NOKARU_UPLOAD_KEY_ALIAS` | variable | the key alias |
  | `NOKARU_SIGNER_SHA256` | variable | the certificate SHA-256 (colons and case don't matter) |

- **Labels:** the release reads the labels defined in `.github/labels.yml`. `pr-labels` sets them
  from each PR's Conventional Commits title, and the PM syncs the definitions
  ([`release-labels.md`](release-labels.md)).

## Cutting a release (the PM)

1. **Cut it when main is ready**, meaning everything that should ship is merged and CI is green:
   ```bash
   gh workflow run release-prepare.yml -f bump=auto
   gh run watch "$(gh run list --workflow release-prepare.yml --limit 1 --json databaseId --jq '.[0].databaseId')"
   ```
   - To force a bump, use `-f bump=patch|minor|major`. For an exact version, add
     `-f version=1.4.0`; it must be a higher `MAJOR.MINOR.PATCH`.
   - If only docs, test, ci, chore, build, refactor or `changelog:skip` PRs came in, it stops with
     "Nothing to release".
   - It creates the branch **`release/vX.Y.Z` from main's head** and commits `version`, the derived
     `android.versionCode` and the draft `CHANGELOG.md` section **on that branch**. Main is
     untouched.
   - It puts every PR merged since the last tag on the milestone `vX.Y.Z`, creating it if needed.
   - It opens the PR **`release: vX.Y.Z`** (`release/vX.Y.Z` → main), opened by
     `github-actions[bot]`, and starts `app-checks` and `server-checks` on the branch.
2. **Don't merge the release PR yet.** It's the review vehicle.
3. **Rewrite the notes** in `CHANGELOG.md` on the release branch, as commits on that branch (see
   "Writing the notes"). That's the only direct change allowed on a release branch.
4. **A fix found during the release lands on main first**, as a normal PR, squash-merged.
   - Then cherry-pick it into the release branch with a PR into `release/vX.Y.Z`:
     ```bash
     git switch -c fix/1.2.0-cherry-pick origin/release/v1.2.0 && git cherry-pick -x <main sha>
     gh pr create --base release/v1.2.0 --title "fix(app): … (cherry-pick #N)"
     ```
   - Put the main PR **and** the cherry-pick PR on milestone `vX.Y.Z`. The next release then knows
     that fix has already shipped, and leaves it out of its notes.
   - Nothing else is committed to a release branch: the `release branches` ruleset
     ([repo-rulesets.md](repo-rulesets.md)) allows only Actions and admins to update it.
5. **QA** reviews the release PR and posts **`QA: APPROVED <sha>`**, with the branch's current
   head as the full 40-character sha right after `QA: APPROVED` on the first line (as qa-gate
   reads verdicts). A short sha doesn't count. Any later push, whether notes or a
   cherry-pick, is a new head and needs a new approval naming it.
   - Only verdicts from the repository owner, members or collaborators count. The repository is
     public, so anyone can comment.
   - **Never edit a verdict:** if the latest verdict was edited, publish refuses until a new
     verdict comment is posted. An earlier verdict never takes its place.
6. **Promote the server first** (once the `production` branch exists; docs/ops/production-branch.md).
   Merging to main no longer deploys the server: production does. So before publishing:
   ```bash
   scripts/promote.sh <cut sha7>     # the release's cut: git merge-base origin/release/vX.Y.Z origin/main
   scripts/promote-merge.sh <PR>     # once the promotion PR's `promotion` status is green
   ```
   When that status came from the PR's own `pull_request_target` run, promote-merge dispatches
   production's `promotion.yml` for the PR itself and waits for that run (at most 5 minutes), because
   a `pull_request_target` run can't show which branch's workflow ran. `DRY_RUN=1` never dispatches,
   so it refuses that case.
   Then wait for **production-verify** (Actions) to go green for production's new head: it waits for
   Cloud's deploy and checks `/api/health`'s `source` fingerprint. If a server fix reached the release
   by cherry-pick, promote the main commit that has it, not just the cut. Promoting a later main
   commit is fine: the gate only needs the cut to be on production.
   **If the promotion changed only `server/package.json` or `server/package-lock.json`,**
   production-verify passes as soon as health answers: the fingerprint leaves both files out
   ([`contracts/health.md`](contracts/health.md)). Before publishing, the owner checks in Strapi
   Cloud → Deployments that the deploy of production's head finished, and tells the PM. No workflow
   reads Cloud's deploy status, and only the owner can see it.
7. **Publish:**
   ```bash
   gh workflow run release-publish.yml -f version=X.Y.Z
   ```
   It resolves `release/vX.Y.Z` to an exact commit and refuses unless all of these hold there:
   - app.config is `X.Y.Z` with the derived versionCode;
   - the versionCode is above the latest tag's;
   - `vX.Y.Z` doesn't exist yet;
   - the CHANGELOG has the section;
   - `app-checks` and `server-checks` from GitHub Actions are green on that commit;
   - the latest QA verdict is `QA: APPROVED` naming that commit;
   - once GitHub has a `production` branch: the cut commit is on production, production-verify
     passed at production's head, and the live server reports that head's fingerprint right now.

   Then it builds **that commit**.
8. **The owner approves the signing:** the unsigned build runs first. Then Actions › the
   release-publish run › Review deployments › `release`. **Before approving, check the sha** in the
   `check` job's last line, "Publishing vX.Y.Z from release/vX.Y.Z at <sha>". It must be the head QA
   approved, the one in its `QA: APPROVED <sha>`.
9. **The GitHub Release `vX.Y.Z` appears**, tagged on the release commit, with `nokaru-X.Y.Z.apk`
   and `nokaru-X.Y.Z.apk.sha256`. Its body is the version's `CHANGELOG.md` section verbatim, plus a
   footer on checking the APK. The milestone `vX.Y.Z` is closed. Carry on with the checklist from
   section 4; the owner installs the APK.
10. **Merge the release PR into main with a merge commit, not a squash.** Release PRs are the one
   exception to squash-only.
   - The merge commit keeps the tagged commit, so the tag is reachable from main and the next
     release counts from it.
   - If main has moved and the merge conflicts (usually `app.config.ts` or `CHANGELOG.md`), resolve
     it in the release PR before publishing, by merging main into the release branch. That's a new
     head, so it needs QA again.
   - The branch is deleted on merge; the tag keeps it.
   - **Once `main` has a merge queue** (squash only), the release PR is merged **outside the queue**
     with the repository-admin bypass: `gh pr merge <N> --merge --admin`. That bypass is for release
     PRs only ([merge-queue.md](ops/merge-queue.md#release-prs)).
   - The next release-prepare refuses until this is done: main's version would be behind the tag.

**If the build fails or isn't approved,** no tag is created, because the tag is made last. Fix the
cause (on main, then cherry-pick), get QA again, and run release-publish again. If the release
branch moves while publish is running, the last job notices that the branch head isn't the built
commit, and stops before tagging.

**To rebuild a published version** (an artifact only, nothing published), once it's merged back:
`gh workflow run release-apk.yml --ref vX.Y.Z`. To build main without releasing it:
`gh workflow run release-apk.yml`.

## Versions (SemVer 2.0.0)

`version` is always `MAJOR.MINOR.PATCH`, and tags are `vMAJOR.MINOR.PATCH`. Both are checked with
the official SemVer regex. **No prereleases or build metadata** (`-rc.1`, `+5`): they are refused
until we decide to add them.

| Bump | When |
|---|---|
| **MAJOR** | a breaking change to user data, sync or the API contract |
| **MINOR** | a new user-visible feature |
| **PATCH** | fixes, performance and security fixes, copy |
| no release | only docs, test, ci, chore, build, refactor (or `changelog:skip`) since the last release |

PR titles are Conventional Commits, `type(scope)!: subject` (CONTRIBUTING.md). `pr-labels` turns
each title into labels ([`release-labels.md`](release-labels.md)), and a label set by hand wins.

**Each merged PR is classified by its labels first, then by its title:**
- **Labels:**
  - `semver:major|minor|patch` sets the bump; with several, the highest wins.
  - `changelog:skip` and `release` (the release PR) leave the PR out of the notes and the bump.
  - `security` puts it under Security.
- **Title, without a semver label.** The same rules as pr-labels; the fallback is for PRs merged
  before the labels existed, or forks. The type is the word before the first colon, with an
  optional `(scope)`, case-insensitive. A colon after a space doesn't count, so `DELETE /api/me: …`
  has no type.
  - `!` before the colon → major. A `BREAKING CHANGE:` footer in the PR body is only seen through
    its `semver:major` label;
  - `feat` → minor, and so are the older `app:` and `server:` subjects already on main;
  - `docs`, `test`, `ci`, `chore`, `build`, `refactor`, `release` → left out;
  - anything else (`fix`, `perf`, `revert`, older prefixes, no prefix) → patch.
- **Section:**
  - anything security, checked first, whatever the bump → Security. That covers the `security`
    label, a `sec` or `security` type or scope, and `SEC-n` or "security" in the title. A breaking
    security change keeps its major bump, but its entry is still only "Security hardening";
  - major → Breaking;
  - `revert` → Removed;
  - minor → Added;
  - `fix` → Fixed;
  - else (`perf`…) → Changed.

The release takes the **highest** bump of the included PRs. The `bump` and `version` inputs can
override it, but never turn "nothing to release" into a release.

**"Since the last release"** means the squash commits on main's first-parent line after the latest
`vX.Y.Z` tag (v1.1.0, the hand-made one, to start with), with two exceptions:
- **merge commits are skipped**: the merge-back of a release branch carries no change of its own;
- **a PR already on a released milestone is skipped**: a fix that landed on main during a release
  and was cherry-picked into it has already shipped, even though its main commit is after the tag.

Before any `v*` tag exists, the range starts after the commit that last changed `version` in
`app.config.ts`.

**`versionCode` is derived, never typed:** `MAJOR*10000 + MINOR*100 + PATCH`, so 1.2.0 is 10200.
- MINOR or PATCH of 100 or more is refused.
- The code must exceed the current one and the latest tag's. Main's hand-set 2 is below 10100, so
  the codes keep rising.

## Writing the notes (Keep a Changelog 1.1.0)

`CHANGELOG.md` has one section per release, newest first: `## [X.Y.Z] - YYYY-MM-DD`. Its
subsections come in this order, and empty ones are left out:
**Breaking**, **Added**, **Changed**, **Fixed**, **Security**, **Removed**. The compare links sit at
the bottom.

release-prepare writes a **draft** from the PR titles: prefix removed, first letter capitalized,
`(#N)` kept. The PM rewrites it in the release PR before QA:
- **One line per change, in plain words a user understands,** ending with `(#N)`. Several PRs about
  one change may become one line with all their numbers.
- **No internal jargon:** no phase, PR or task numbers, no code names, no test or vector names.
- **No session or agent names, and no people's names.** Public text says "the owner".
- **Security:** always just `Security hardening (#N)`. Never the issue, its ID (SEC-n) or any detail.
  The draft already does this.

The GitHub Release body is the version's section **verbatim**, so what's merged is what's
published. The only addition is a short footer on checking the download.

## Checking a release APK

Each release APK has a sha256 file and **SLSA build provenance**. `actions/attest-build-provenance`
signs a statement, with GitHub's Sigstore identity, binding this exact file (its sha256 digest)
to the workflow run that built it: `release-apk.yml`, in this repository. The commit the statement
names is the **workflow's**, which for a release is `main` (where release-publish was started).
The **source** commit of a release is the tag `vX.Y.Z`. The build checked that it was the head of
`release/vX.Y.Z`, and it is the commit Settings › About shows.

```bash
sha256sum -c nokaru-X.Y.Z.apk.sha256
gh attestation verify nokaru-X.Y.Z.apk --repo derrickmehaffy/nokaru
```

A file that wasn't built by the workflow, or was changed after it was built, fails the second
check. The signer check (`apksigner`, against `NOKARU_SIGNER_SHA256`) is separate: it proves which
key signed the file, and the build already runs it.

## What stops a release

**release-prepare refuses when:**
- it isn't run on main;
- there's nothing to release;
- app.config's version isn't strict SemVer, or is behind the last tag (the last release branch
  hasn't been merged back into main yet);
- the override isn't a higher `MAJOR.MINOR.PATCH`;
- MINOR or PATCH reaches 100;
- the derived versionCode doesn't rise;
- the tag, the `release/vX.Y.Z` branch, an open `release: v…` PR, or the CHANGELOG section already
  exists;
- `app.config.ts` doesn't have exactly one `version: '…'` line and one `versionCode: N` line.

**release-publish refuses when:**
- it isn't run from main, or `version` isn't strict SemVer;
- `release/vX.Y.Z` doesn't exist;
- **on the branch's head commit:**
  - app.config isn't `X.Y.Z`, or its versionCode isn't the derived one;
  - the CHANGELOG section is missing or empty;
- the tag already exists (checked again just before tagging);
- the version or versionCode isn't higher than the latest tag's;
- `app-checks` or `server-checks` isn't green on that commit (missing, running or failed; the latest
  run counts; only check runs from the GitHub Actions app count, so a same-named check from another
  app can't stand in);
- there isn't exactly one open release PR, or its latest `QA:` verdict (from the owner, a member or
  a collaborator) isn't `QA: APPROVED`, or doesn't name that commit;
- **just before tagging, all of the above again** (the build waits for the owner's approval, so a
  QA rejection, a new push to the branch or a red check in the meantime stops it), and the branch
  head must still be the commit that was built;
- the build's version differs from the one checked;
- **once GitHub has a `production` branch** (`scripts/release/production.mjs gate`):
  - this run's `origin/production` is missing or isn't GitHub's production (a fetch that missed it
    never switches the gate off; nor does an API error);
  - the release's cut commit (the merge-base of `release/vX.Y.Z` and main) isn't on production;
  - there's no successful production-verify run at production's head;
  - `/api/health`'s `source` isn't that head's fingerprint, or `/api/app-config` doesn't answer 200;
  - just before tagging: production has moved since the check (the tag job runs no production
    code; it compares the live server with the check job's fingerprint).

**release-apk refuses when:**
- **in `build`:**
  - a release build's commit isn't exactly the head of `release/vX.Y.Z`, or a manual rebuild's
    commit isn't on main;
  - there's a `.env*` file or a dev flag;
  - the version isn't strict SemVer, or (in a release) isn't the expected one or doesn't have the
    derived versionCode;
  - the Gradle wrapper isn't a genuine Gradle release;
  - the release guard (`app/plugins/withReleaseGuard.js`) refuses the build: the server URL isn't
    `https://api.nokaru.app`, a dev flag is set, the configuration cache is on, the unsigned mode
    is used outside CI, or a `NOKARU_UPLOAD_*` signing property is present;
- **in `sign`:**
  - the APK isn't aligned (4 bytes, 16 KB pages for native libraries);
  - `apksigner` doesn't show exactly one signer with SHA-256 `NOKARU_SIGNER_SHA256`;
  - the APK's package, `versionCode` or `versionName` is wrong, or the APK is debuggable.

## Security notes

- **Only `GITHUB_TOKEN`,** with no long-lived credential.
  - A PR it opens starts no `pull_request` workflows, so release-prepare starts `android-ci` and
    `server-ci` with `workflow_dispatch`, the event a `GITHUB_TOKEN` may trigger.
  - Their `app-checks` and `server-checks` check runs come from the GitHub Actions app on the
    branch's head commit, which is what branch protection requires.
  - Pushes to the release branch by the PM (with their own login) start the usual `pull_request`
    runs.
- **No PR builds of the release:** no workflow here runs on `pull_request` or `pull_request_target`.
  The signing secrets reach only the `sign` job, which runs from main (or a `v*` tag, for a
  rebuild) inside the `release` environment.
- **The key never shares a job with third-party code (SEC-039).** release-apk has three jobs:
  - **`build`** runs `npm ci` (with install scripts), Expo prebuild and Gradle, on the release
    branch's commit. It builds an **unsigned** APK (`-PNOKARU_UNSIGNED_RELEASE=true`, the "CI signs
    afterwards" mode of `app/plugins/withReleaseSigning.js`) and has no secret and no environment.
    The release guard allows that mode only under CI, and refuses it if any `NOKARU_UPLOAD_*`
    property is present.
  - **`verify-manifest`** (SEC-077) checks the APK's manifest against the allow-list on its own
    runner, so nothing `build` ran shares it. It has no secret, no environment and a read-only
    token. It verifies the artifact's sha256 against `build`'s output, then runs main's
    `manifest-check.mjs` and allow-list (from the workflow's commit). It matches the APK against
    the built commit's own allow-list, checked out as that one file and kept within main's.
    `build` still runs the same check as an early signal.
  - **`sign`** runs only after `build` and `verify-manifest`. It downloads the unsigned APK, then
    runs `zipalign` and `apksigner` from the runner's Android SDK. It has no checkout and runs no
    repository code. It alone gets the keystore and the passwords, then verifies the signer against
    `NOKARU_SIGNER_SHA256` and attests the signed APK.
  - Local release builds are unchanged: signed by Gradle from `~/.gradle/gradle.properties`.
- **What the build trusts:** `build` checks out the release branch's commit, while the `release`
  environment's deployment rule sees `main` (the ref the workflow was started from). The guard on
  that code is the release flow itself:
  - the `release branches` ruleset (only Actions and admins update the branch, with no force-push);
  - green required checks from GitHub Actions on that exact commit;
  - a QA approval naming it;
  - the owner's approval of the environment.

  That code never sees the key, which only `sign` holds.
- **Least privilege per job:** every workflow defaults to `{}` or read.

  | Job | Permissions | Why |
  |---|---|---|
  | release-prepare | `contents: write`, `pull-requests: write`, `issues: write`, `actions: write` | push the branch, read labels and open the PR, the milestone, start the checks |
  | publish `check` | `contents: read` | |
  | release-apk `build` | `contents: read` | no secrets, no environment |
  | release-apk `sign` | `id-token: write`, `attestations: write` | plus the signing secrets, after approval; both permissions only for build provenance |
  | publish `release` | `contents: write`, `issues: write` | the tag, the Release and closing the milestone; it holds no signing secret |

  Only people with write access can start a `workflow_dispatch`.
- **The keystore** is decoded under `umask 077` into `$RUNNER_TEMP` in the `sign` job. It is
  deleted in an `if: always()` step right after `apksigner`, and never goes into an artifact.
- **The passwords** reach only the `apksigner sign` step, which reads them as
  `--ks-pass env:STORE_PASSWORD` and `--key-pass env:KEY_PASSWORD`, never on its command line.
  Nothing echoes them, and no step uses `set -x`.
- **The `EXPO_PUBLIC_SERVER_URL` environment variable is no longer read.** The build job has no
  environment, so it sets `https://api.nokaru.app` directly, the only URL the guard accepts. The
  variable can be deleted.
- **Untrusted text** (PR titles, commit subjects, inputs) reaches scripts only through `env:` or
  files, never inside a `${{ }}` in a `run:` script.
- **Supply chain:**
  - The Gradle wrapper that prebuild writes is validated (`gradle/actions/wrapper-validation`)
    before Gradle runs.
  - The signed APK gets build provenance (`actions/attest-build-provenance`) in `sign`. That job,
    and the publish job that calls release-apk, add `id-token: write` and `attestations: write`
    for this alone.
- **Actions** are pinned by full commit SHA. The release build installs from the lockfile
  (`npm ci`) with no dependency cache. The release scripts have no dependencies.
- **Rotating** the signing key or a password: update the secret, and `NOKARU_SIGNER_SHA256` if the
  certificate changed. A new signing key can't update an installed app.

## Testing the release scripts

```bash
node --test 'scripts/release/*.test.mjs'
actionlint
```

The `release-tools` workflow runs both on PRs that touch `scripts/release/`, `.github/workflows/`
or `app/app.config.ts`. The tests use real titles from main as fixtures, and run the CLI against
scratch git repositories, including labels through `--pr-data`.
