# Releasing the Android APK from GitHub

The workflow `.github/workflows/release-apk.yml` builds, signs and checks the release APK on a
GitHub runner, so no build machine holds the upload key. It follows
[`release-checklist.md`](release-checklist.md) sections 1 to 3. The manifest review, the smoke test
and the hand-off (sections 4, 6 and 7) are still done by hand on the APK it produces.

## Cutting a release

1. **Bump the version in a PR.** In `app/app.config.ts`, raise `version` (`X.Y.Z`) and
   `android.versionCode`, an integer that must be higher than the last release's, or Android
   refuses the APK as an update. The PR goes through QA and merges into `main` like any other.
2. **Tag the merge commit on main:**
   ```bash
   git fetch origin && git tag vX.Y.Z origin/main && git push origin vX.Y.Z
   ```
   The tag must be exactly `v` + the `version` in `app.config.ts`, or the build fails.
3. **Approve the run.** The `release-apk` run waits on the `release` environment. The owner (its
   required reviewer) approves it under Actions › the run › Review deployments.
4. **Check the result.** The run publishes a GitHub Release `vX.Y.Z` with `nokaru-X.Y.Z.apk` and
   `nokaru-X.Y.Z.apk.sha256`. Its notes record `versionCode`, the commit and the sha256. Then carry
   on with the checklist's manifest review, smoke test and hand-off; the owner installs it.

**A test build without a release:** Actions › release-apk › Run workflow, on `main`. It needs the
same approval. The APK and its sha256 are kept as the run's `nokaru-apk` artifact (30 days), and
no Release is created.

## What the workflow checks

It fails the run, and publishes nothing, when:
- the commit is not on `main`;
- `app/` has a `.env`, `.env*.local`, `.env.production*` or `.env.development*` file, or a dev flag
  is set (`NOKARU_ALLOW_DEV_HTTP`, `EXPO_PUBLIC_ALLOW_DEV_HTTP`, `NOKARU_DEV_CLIENT`,
  `NOKARU_HC_DEV_WRITE`);
- `version` is not `X.Y.Z`, or the tag isn't `v` + `version`;
- on a tag, `versionCode` isn't higher than the one in the latest Release's notes (on a manual run
  this is a warning only);
- the release guard (`app/plugins/withReleaseGuard.js`) refuses the build: the server URL isn't
  `https://api.nokaru.app`, a dev flag is set, a `.env` file exists, or the configuration cache is
  on (the build passes `--no-configuration-cache`);
- the signing properties are missing (`app/plugins/withReleaseSigning.js`; never the debug key);
- `apksigner verify --print-certs` doesn't show exactly one signer whose SHA-256 is
  `NOKARU_SIGNER_SHA256`;
- the APK's package, `versionCode` or `versionName` don't match `app.nokaru` and `app.config.ts`, or
  the APK is debuggable.

## Secrets and the `release` environment

The owner set these up under Settings › Environments › `release`. The environment has the owner as
required reviewer, and deploys only from `main` and `v*` tags.

| Name | Kind | Used for |
|---|---|---|
| `NOKARU_UPLOAD_KEYSTORE_BASE64` | secret | the upload keystore, base64 (`base64 -w0 nokaru-release.jks`) |
| `NOKARU_UPLOAD_STORE_PASSWORD` | secret | the keystore password |
| `NOKARU_UPLOAD_KEY_PASSWORD` | secret | the key password |
| `NOKARU_UPLOAD_KEY_ALIAS` | variable | the key alias |
| `EXPO_PUBLIC_SERVER_URL` | variable | must be `https://api.nokaru.app` (the guard enforces it) |
| `NOKARU_SIGNER_SHA256` | variable | the expected certificate SHA-256 (colons and case don't matter) |

How the workflow handles them:
- **Only the build job sees them,** and only after approval. The workflow never runs on
  `pull_request` or `pull_request_target`, so no PR build gets a secret.
- **The keystore** is decoded with `umask 077` into `$RUNNER_TEMP`, and deleted in an `if: always()`
  step right after Gradle, whether the build passed or not. It never goes into an artifact.
- **The passwords** reach Gradle as `ORG_GRADLE_PROJECT_NOKARU_UPLOAD_*` environment variables
  (Gradle reads those as the `NOKARU_UPLOAD_*` project properties the signing plugin uses). Only
  the `assembleRelease` step has them. Nothing echoes them, and no step uses `set -x`.
- **Permissions:** the build job has `contents: read`. Only the publish job has `contents: write`,
  and it holds no secrets: it uploads the APK the build job made.
- **Actions** are pinned by full commit SHA. There is no dependency cache: a release installs from
  the lockfile with `npm ci`.
- **Rotating the key or a password:** update the secret, and the variable `NOKARU_SIGNER_SHA256`
  if the certificate changed. Note that a new signing key can't update an installed app.
