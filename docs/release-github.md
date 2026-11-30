# Releasing the Android APK from GitHub

Three workflows release the app. They use only the workflow's own `GITHUB_TOKEN`: there is no bot
account, App or personal token. Nobody's machine holds the signing key.

| Workflow | Started by | What it does |
|---|---|---|
| `release-prepare.yml` | the PM: `gh workflow run` | Picks the next version from the PRs merged since the last release, sets `app/app.config.ts`, drafts the `CHANGELOG.md` section, opens the PR `release: vX.Y.Z` and starts its required checks |
| `release-publish.yml` | merging that PR (squash) | Checks the release, builds it with `release-apk.yml`, then creates the tag `vX.Y.Z` and the GitHub Release |
| `release-apk.yml` | `release-publish` (reusable), or a manual rebuild | Builds, signs and verifies the APK, after the owner approves the `release` environment |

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

1. **When main is ready**, meaning everything that should ship is merged and CI is green:
   ```bash
   gh workflow run release-prepare.yml -f bump=auto
   gh run watch "$(gh run list --workflow release-prepare.yml --limit 1 --json databaseId --jq '.[0].databaseId')"
   ```
   To force a bump, use `-f bump=patch|minor|major`. For an exact version, add `-f version=1.4.0`;
   it must be a higher `MAJOR.MINOR.PATCH`. If only docs, ci, chore or `changelog:skip` PRs came in,
   the run stops with "Nothing to release".
   The run also puts every PR merged since the last tag, and the release PR, on the milestone
   `vX.Y.Z`, creating it if needed.
2. **The PR `release: vX.Y.Z` appears,** opened by `github-actions[bot]`.
   - It sets `version` and the derived `android.versionCode`, and adds the draft `CHANGELOG.md`
     section.
   - release-prepare starts `app-checks` and `server-checks` on it. Any later push runs them again
     as usual.
3. **Rewrite the notes** in `CHANGELOG.md` on that branch, as described in "Writing the notes"
   below, then hand the PR to QA.
4. **Merge it with squash, keeping the title `release: vX.Y.Z`.** The squash subject
   (`release: vX.Y.Z (#N)`) is what starts `release-publish`. Merge nothing else in between: the
   release is built from that exact commit.
5. **The owner approves the signing:** the unsigned build runs first. Then Actions › the
   release-publish run › Review deployments ›
   `release`.
6. **The GitHub Release `vX.Y.Z` appears** with `nokaru-X.Y.Z.apk` and `nokaru-X.Y.Z.apk.sha256`.
   Its body is the version's `CHANGELOG.md` section, verbatim, plus a footer on checking the APK
   (below). The milestone `vX.Y.Z` is closed. Then carry on with the checklist from
   section 4; the owner installs the APK.

**If the build fails or isn't approved,** no tag is created, because the tag is made last. Fix the
cause on main and run `gh workflow run release-publish.yml` (on main). It retries the release in
app.config, provided nothing else was merged since. If something was, prepare a new release.

**To rebuild a published version** (an artifact only, nothing published):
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

Before the first `v*` tag exists, "since the last release" means since the commit that last changed
`version` in `app.config.ts`.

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
signs a statement, with GitHub's Sigstore identity, that this exact file was built by
`release-apk.yml` from this repository at this commit.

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
- app.config's version isn't strict SemVer, or is behind the last tag;
- the override isn't a higher `MAJOR.MINOR.PATCH`;
- MINOR or PATCH reaches 100;
- the derived versionCode doesn't rise;
- the tag, the `release/vX.Y.Z` branch, an open `release: v…` PR, or the CHANGELOG section already
  exists;
- `app.config.ts` doesn't have exactly one `version: '…'` line and one `versionCode: N` line.

**release-publish refuses when:**
- it isn't run on main;
- the subject's version isn't app.config's version, or the version didn't change in that commit;
- the version isn't strict SemVer;
- the versionCode isn't the derived one;
- the tag already exists (checked again just before tagging);
- the version or versionCode isn't higher than the latest tag's;
- the CHANGELOG section is missing or empty;
- the build's version differs from the one checked.

**release-apk refuses when:**
- **in `build`:**
  - the commit isn't on main;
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
- **The key never shares a job with third-party code (SEC-039).** release-apk has two jobs:
  - **`build`** runs `npm ci` (with install scripts), Expo prebuild and Gradle. It builds an
    **unsigned** APK (`-PNOKARU_UNSIGNED_RELEASE=true`, the "CI signs afterwards" mode of
    `app/plugins/withReleaseSigning.js`) and has no secret and no environment. The release guard
    allows that mode only under CI, and refuses it if any `NOKARU_UPLOAD_*` property is present.
  - **`sign`** downloads the unsigned APK, then runs `zipalign` and `apksigner` from the runner's
    Android SDK. It has no checkout and runs no repository code. It alone gets the keystore and the
    passwords, then verifies the signer against `NOKARU_SIGNER_SHA256` and attests the signed APK.
  - Local release builds are unchanged: signed by Gradle from `~/.gradle/gradle.properties`.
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
