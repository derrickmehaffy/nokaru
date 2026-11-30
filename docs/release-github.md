# Releasing the Android APK from GitHub

Three workflows release the app. Nobody's machine holds the signing key.

| Workflow | Started by | What it does |
|---|---|---|
| `release-prepare.yml` | the PM: `gh workflow run` | Picks the next version from the commits since the last release, bumps `app/app.config.ts`, writes `CHANGELOG.md`, and opens the PR `release: vX.Y.Z` |
| `release-publish.yml` | merging that PR (squash) | Checks the release, builds it with `release-apk.yml`, then creates the tag `vX.Y.Z` and the GitHub Release |
| `release-apk.yml` | `release-publish` (reusable), or a manual rebuild | Builds, signs and verifies the APK, after the owner approves the `release` environment |

The **PM operates releases.** The owner touches only two things: the `release` environment
approval (unless they remove the reviewer) and installing the APK.

The workflows cover [`release-checklist.md`](release-checklist.md) sections 1 to 3. The manifest
review, the smoke test and the hand-off (sections 4, 6 and 7) are still done on the APK the Release
publishes.

## Cutting a release (the PM)

1. **When main is ready**, meaning everything that should ship is merged and CI is green:
   ```bash
   gh workflow run release-prepare.yml -f bump=auto
   gh run watch "$(gh run list --workflow release-prepare.yml --limit 1 --json databaseId --jq '.[0].databaseId')"
   ```
   To force a bump, use `-f bump=patch|minor|major`. For an exact version, add `-f version=1.4.0`;
   it must be higher than the current one.
2. **The PR `release: vX.Y.Z` appears,** opened by the release bot.
   - It changes `version`, `android.versionCode` (+1) and `CHANGELOG.md`, and its body has the notes.
   - The required checks run on it as on any PR. QA reviews it, and the notes may be edited in the
     PR before merging.
3. **Merge it with squash, keeping the title `release: vX.Y.Z`.** The squash subject
   (`release: vX.Y.Z (#N)`) is what starts `release-publish`. Merge nothing else in between: the
   release is built from that exact commit.
4. **The owner approves the build:** Actions › the release-publish run › Review deployments ›
   `release`.
5. **The GitHub Release `vX.Y.Z` appears.** It has `nokaru-X.Y.Z.apk`, `nokaru-X.Y.Z.apk.sha256`,
   the CHANGELOG notes, the `versionCode`, the commit and the sha256. Then carry on with the
   checklist from section 4; the owner installs the APK.

**If the build fails or isn't approved,** no tag is created, because the tag is made last. Fix the
cause on main and run `gh workflow run release-publish.yml` (on main). It retries the release in
app.config, provided nothing else was merged since. If something was, prepare a new release
instead.

**To rebuild a published version** (an artifact only, nothing published):
`gh workflow run release-apk.yml --ref vX.Y.Z`. To build main without releasing it:
`gh workflow run release-apk.yml`.

## How the version is picked (`bump=auto`)

The script (`scripts/release/`) reads the squash subjects on main since the last `vX.Y.Z` tag. They
are our PR titles. Before the first tag exists, it starts after the commit that last changed
`version` in `app.config.ts`.

The type is the word before the first colon, optionally with a `(scope)`, case-insensitive. So
`app:`, `Server:` and `fix(app):` all have a type. A colon later in the title doesn't count:
`DELETE /api/me: …` has no type.

| Subject | Bump | Notes group |
|---|---|---|
| `!` before the colon (`app!:`), or `BREAKING` anywhere | major | by type |
| `feat:` / `feat(…):`, `app:` | minor | Features (Server when the scope is `server`) |
| `server:` | minor | Server |
| `fix:` / `fix(…):` | patch | Fixes (Server when the scope is `server`) |
| anything else: `shared:`, `site:`, no prefix… | patch | Other |
| `docs`, `chore`, `ci`, `release` | patch at most | left out of the notes |

The release takes the **largest** bump any commit asks for. When unsure (no commits that count),
it's **patch**. `android.versionCode` always goes up by 1.

Each note is the PR title as merged, with its `(#N)`. Groups appear in the order Features, Fixes,
Server, Other, and empty groups are left out. Each release adds a `## vX.Y.Z (date)` section at
the top of `CHANGELOG.md`.

## What stops a release

**release-prepare refuses when:**
- it isn't run on `main`;
- no bot credential is set up;
- there are no commits since the last tag;
- app.config's version is behind the last tag;
- the override isn't a higher `X.Y.Z`;
- the tag, the `release/vX.Y.Z` branch, or an open `release: v…` PR already exists;
- `app.config.ts` doesn't have exactly one `version: '…'` line and one `versionCode: N` line.

**release-publish refuses when:**
- it isn't run on main;
- the subject's version isn't app.config's version, or the version didn't change in that commit;
- the tag already exists (checked again just before tagging);
- the version or `versionCode` isn't higher than at the latest tag;
- `CHANGELOG.md` has no section for the version;
- the build's version differs from the one checked.

**release-apk (the build) refuses when:**
- the commit isn't on main;
- there's a `.env*` file or a dev flag;
- app.config's version isn't the expected one;
- the release guard (`app/plugins/withReleaseGuard.js`) refuses the build: the server URL isn't
  `https://api.nokaru.app`, a dev flag is set, or the configuration cache is on;
- the signing properties are missing;
- `apksigner` doesn't show exactly one signer with SHA-256 `NOKARU_SIGNER_SHA256`;
- the APK's package, `versionCode` or `versionName` is wrong, or the APK is debuggable.

## One-time setup (the owner)

### 1. The `release` environment (done)

Settings › Environments › `release`. The owner is the required reviewer, and deployments are
limited to `main` and `v*` tags.

| Name | Kind | Used for |
|---|---|---|
| `NOKARU_UPLOAD_KEYSTORE_BASE64` | secret | the upload keystore, base64 (`base64 -w0 nokaru-release.jks`) |
| `NOKARU_UPLOAD_STORE_PASSWORD` | secret | the keystore password |
| `NOKARU_UPLOAD_KEY_PASSWORD` | secret | the key password |
| `NOKARU_UPLOAD_KEY_ALIAS` | variable | the key alias |
| `EXPO_PUBLIC_SERVER_URL` | variable | must be `https://api.nokaru.app` (the guard enforces it) |
| `NOKARU_SIGNER_SHA256` | variable | the certificate SHA-256 (colons and case don't matter) |

### 2. The release bot, in a `release-bot` environment

A PR opened with the workflow's own `GITHUB_TOKEN` never starts other workflows. The release PR
would have no required checks and could never merge. So release-prepare pushes and opens the PR
with a bot credential.

The credential lives in its own environment, so only that one job can read it:
- Settings › Environments › **New environment** `release-bot`;
- Deployment branches: **Selected branches**, `main` only;
- no required reviewer, since the PM runs it unattended.

Then set up one of these two:

**A. A GitHub App (preferred).** Its token lasts an hour, is scoped to this repository, and its PRs
show as the bot's, so the owner can still review and approve them.
1. Settings (the owner's account) › Developer settings › GitHub Apps › **New GitHub App**:
   - name `nokaru-release` (any free name);
   - homepage: the repository URL;
   - **Webhook: off**;
   - Repository permissions: **Contents: Read and write**, **Pull requests: Read and write**
     (Metadata: read is automatic), nothing else;
   - "Only on this account".
2. Create it, note its **App ID**, then **Generate a private key**, which downloads a `.pem`.
3. **Install App** › only the `nokaru` repository.
4. In the `release-bot` environment:
   - variable `RELEASE_APP_ID` = the App ID;
   - secret `RELEASE_APP_PRIVATE_KEY` = the whole `.pem` file.

   Then delete the local `.pem`.

**B. A fine-grained personal access token.**
1. Settings › Developer settings › Fine-grained tokens › **Generate new token**:
   - resource owner: the owner;
   - **Only select repositories: `nokaru`**;
   - Repository permissions: **Contents: Read and write**, **Pull requests: Read and write**;
   - an expiry date. Renew it before it expires.
2. In the `release-bot` environment: secret `RELEASE_BOT_TOKEN` = the token.

With B, the release PRs are opened as the owner. If branch protection requires an approving review,
the owner can't approve their own PR, which is one more reason to prefer A.

When `RELEASE_APP_ID` is set, the App is used and `RELEASE_BOT_TOKEN` is ignored.

## Security notes

- **No PR builds:** no workflow here runs on `pull_request` or `pull_request_target`. Secrets only
  reach jobs started from main (or a `v*` tag, for a rebuild), and those jobs run in an environment.
- **Least privilege per job:** every workflow defaults to no permissions (`{}`) or read.
  - release-prepare: `contents: read`, plus the bot credential.
  - publish check job: `contents: read`.
  - build: `contents: read`, plus the signing secrets.
  - publish release job: `contents: write`, holding no signing secret.
- **The keystore** is decoded under `umask 077` into `$RUNNER_TEMP`. It is deleted in an
  `if: always()` step right after Gradle, and never goes into an artifact.
- **The passwords** reach only the Gradle step, as `ORG_GRADLE_PROJECT_NOKARU_UPLOAD_*` environment
  variables, which Gradle reads as the signing plugin's `NOKARU_UPLOAD_*` project properties. Nothing
  echoes them, and no step uses `set -x`.
- **Untrusted text** (commit subjects, inputs) reaches scripts only through `env:`, never inside a
  `${{ }}` in a `run:` script.
- **Actions** are pinned by full commit SHA. The release build installs from the lockfile
  (`npm ci`) with no dependency cache. The release scripts have no dependencies.
- **Rotating** the signing key or a password: update the secret, and `NOKARU_SIGNER_SHA256` if the
  certificate changed. A new signing key can't update an installed app. Rotating the bot: generate
  a new App key (or token), replace the secret, and revoke the old one.

## Testing the release scripts

```bash
node --test 'scripts/release/*.test.mjs'
actionlint
```

The `release-tools` workflow runs both on PRs that touch `scripts/release/`, `.github/workflows/`
or `app/app.config.ts`. The tests use real subjects from main as fixtures, and run the CLI against
scratch git repositories.
