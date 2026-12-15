# Nokaru Android release checklist

Use this for every APK that goes to a real phone, including prototypes. The PM decides when an APK is built; the owner installs it.

## 1. Source
- [ ] Every PR that should ship is QA-approved and merged into `main`, and CI (`app-checks`) is green on `main`.
- [ ] The build is made from a **clean checkout of `origin/main`**, never from a feature branch or a local merge. Record the commit SHA.
- [ ] The server it talks to is live and has this release's server code: the release's cut commit is promoted to `production`, and production-verify is green for production's head (`/api/health`'s `source` matches). release-publish refuses otherwise once `production` exists ([release-github.md](release-github.md), step 6).
- [ ] The server has every server change the app relies on. Phase 2 gyms need `6b46e82` (#34 workout-session.gymId, which includes #33 gyms) or newer: the server rejects unknown `fields[]`, so an older server fails every session save. Promoting the cut (or a later main commit) carries them; production-verify confirms the deploy, since `commit` is often `unknown` on Cloud.

## 2. Build
- [ ] **Or release it on GitHub** (the usual way): the PM runs `release-prepare`, the release PR is merged, and the owner approves the build. That does sections 2 and 3 and publishes the APK as a GitHub Release ([`release-github.md`](release-github.md)). Then carry on at section 4 with that APK.
- [ ] Build from a **clean checkout**: `app/.env.local` (or any `app/.env*.local`) must not exist, because Expo's bundler reads it directly. The release build now enforces this and the server URL and dev-flag checks below: it fails before bundling, with a message per problem (`app/plugins/withReleaseGuard.js`).
- [ ] In the **same shell** that runs both prebuild and Gradle, `export EXPO_PUBLIC_SERVER_URL=https://api.nokaru.app` and `export EXPO_PUBLIC_GIT_SHA=<short sha>`. The JS bundle is built inside `assembleRelease`, so a variable set only for prebuild, or in another terminal, silently goes missing.
- [ ] **No dev flags:** `NOKARU_ALLOW_DEV_HTTP`, `EXPO_PUBLIC_ALLOW_DEV_HTTP`, `NOKARU_DEV_CLIENT`, `NOKARU_HC_DEV_WRITE` and `NOKARU_QA` (the local qa build, `app/plugins/withQaBuildType.js`) are all unset.
- [ ] **The Gradle configuration cache stays off** for release builds: no `--configuration-cache`, and no `org.gradle.configuration-cache=true`. The guard only runs when the task graph is built, so the release build enforces this too and refuses to start with the cache on.
- [ ] `npx expo prebuild -p android --clean`, then `./gradlew assembleRelease`, in that shell.
- [ ] Signing comes from the owner's `~/.gradle/gradle.properties` (`NOKARU_UPLOAD_*`). Nobody else reads or copies that file, and release builds never fall back to the debug key.

- [ ] **Migrations are frozen once shipped.** A migration that has been in any APK installed on a real phone is never edited (not its SQL, snapshot or journal entry); any change goes in a new migration. Note in the hand-off which migrations this APK ships, so later PRs know which are frozen.

## 3. Signer
- [ ] Run `apksigner verify --print-certs <apk>`. The certificate SHA-256 must equal the owner's key:
  `80:09:DD:05:B7:D6:6B:24:AE:ED:27:38:04:A0:C2:85:D1:44:62:0E:A5:F7:43:55:94:56:9B:30:09:42:D3:5B`
- [ ] Record the APK's sha256, size, `versionName` and `versionCode`.

## 4. Security manifest review
Run `aapt2 dump xmltree --file AndroidManifest.xml <apk>` and check:
- [ ] `android:debuggable` is absent or false.
- [ ] `usesCleartextTraffic="false"`, and there is no network security config that allows cleartext.
- [ ] `allowBackup="false"`.
- [ ] The https App Link intent filter has `autoVerify="true"` for `api.nokaru.app`, with path prefixes `/api/auth/verify-email` and `/api/auth/reset-password/`. There is no `exp+nokaru` scheme.
- [ ] No dev launcher or dev menu activities.
- [ ] **Permissions** are only the expected set. Anything new needs a reason in the PR that added it:
  - `INTERNET`
  - `ACCESS_NETWORK_STATE`
  - `ACCESS_WIFI_STATE`
  - `POST_NOTIFICATIONS`
  - `VIBRATE`
  - `WAKE_LOCK`
  - `RECEIVE_BOOT_COMPLETED`
  - `SCHEDULE_EXACT_ALARM` (on-time rest alerts; user-granted)
  - the app's own `DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`
  - from 1.6, GPS distance: `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, `FOREGROUND_SERVICE` and
    `FOREGROUND_SERVICE_LOCATION` (while in use only)
  - the Health Connect reads (see section 5): `health.READ_STEPS`, and from 1.4.0 `health.READ_EXERCISE`,
    `health.READ_HEART_RATE`, `health.READ_ACTIVE_CALORIES_BURNED`, `health.READ_DISTANCE` and
    `health.READ_HEALTH_DATA_HISTORY`, and from the scale weigh-ins (P3) `health.READ_WEIGHT`. These are exactly `HEALTH_READS` in
    `app/plugins/withHealthPrivacyRationale.js`, and the privacy page names each. No health write permission.

  Never `USE_EXACT_ALARM`, `SYSTEM_ALERT_WINDOW`, storage, biometrics, FCM or launcher-badge permissions.
  Never `ACCESS_BACKGROUND_LOCATION`, and no `FOREGROUND_SERVICE_*` type but `LOCATION`.
- [ ] **Foreground services** (from 1.6): the only `<service>` with an `android:foregroundServiceType` is
  `app.nokaru.restcountdown.WorkoutLocationService`, with type `location` and `exported="false"`, and no
  intent filter. If WorkManager's `androidx.work.impl.foreground.SystemForegroundService` is merged, it
  has no `foregroundServiceType` and is not exported.
- [ ] Run `pm get-app-links app.nokaru` on a test device after install. `api.nokaru.app` should show `verified`.

## 5. Health Connect gate (hard gate)
- [ ] **No APK that declares a Health Connect permission ships until `https://nokaru.app/privacy/#health-connect` loads.** Health Connect lists the app and links to that page even before any in-app screen uses it, and Google requires the link to work.

## 6. Smoke test (emulator, guarded wrapper only)
- [ ] **Hard gate, before publishing:** `app/scripts/release-smoke.sh <the signed release APK>` on `emulator-5554` must print `release-smoke: OK`. It installs, force-stops, **cold-starts** and checks the crash buffer. Only the release APK counts: it is minified by R8 and debug builds aren't (v1.2.0 crashed at start-up from an R8-stripped constructor that no debug build could show). CI enforces the same gate: `release-apk.yml`'s `build` job cold-starts a throwaway-signed copy of the unsigned APK on an emulator (`app/scripts/ci-launch-gate.sh`) before it can be uploaded, so `sign` never sees a crashing APK; `release-launch-gate.yml` runs it on PRs that change the app's native config. Run the script yourself on the signed APK if anything was rebuilt outside CI.
- [ ] Settings › About shows the expected short commit SHA (not `dev`) and the server host `api.nokaru.app`. Either one wrong means an `EXPO_PUBLIC_*` variable didn't reach the bundle: rebuild.
- [ ] Developer options › Test connection reaches `api.nokaru.app`, and the http presets are disabled.
- [ ] At most one `@example.test` sign-up reaches "Check your email". Never create real-looking accounts on the live server.

## 6a. Release smoke flows (Maestro, emulator, local server)
Nine scripted flows in `app/e2e/smoke/`, run by `app/scripts/smoke.sh`. Not in CI yet: run them by hand before each release, on the **release commit**. They take about 6 minutes.

| Flow | Checks | Tags |
|---|---|---|
| 01 | Cold start from a cleared app, sign in, Today | signed-in |
| 02 | Log a meal and give it numbers by hand | writes, signed-in |
| 03 | Log a weigh-in on Progress | writes, signed-in |
| 04 | Mark today as a day off, then unmark it | writes, signed-in |
| 05 | A gym day: swap the first lift, Do later on the next, Finish (answers the readiness check on a new account) | writes, signed-in |
| 06 | The weekly check-in on the dev seed's sample weeks (then removes the seed) | dev-only, writes, signed-in |
| 07 | Settings › Claude access, empty state | signed-in |
| 08 | Each launcher shortcut's deep link (#118), signed in | signed-in |
| 09 | **Release launch, signed out:** cold start, the sign-in screen, About, and every shortcut link with the app running and from a stopped app | read-only |

**Setup**
- **Emulator:** the Fold emulator, through `app/scripts/adb-emu.sh`. The script refuses anything that isn't an emulator, so a real phone is never touched.
- **App:** either of these.
  - **A development build** from the release commit, with Metro (`METRO_URL`, default `http://127.0.0.1:8084`, forwarded with `adb reverse` when it's on this computer). All 9 flows run. Each launch closes the dev client's menu and turns off its floating Tools button, which can cover the app's own controls.
    - **Start Metro against the local server:** `EXPO_PUBLIC_SERVER_URL=http://10.0.2.2:<port> EXPO_PUBLIC_ALLOW_DEV_HTTP=1 npx expo start --dev-client --port 8084`. Without `EXPO_PUBLIC_SERVER_URL` the bundle talks to Nokaru Cloud, and a sign-in or a write would reach production.
    - Run `smoke.sh` with the **same** `EXPO_PUBLIC_SERVER_URL`: it refuses anything but localhost, 127.0.0.1 or 10.0.2.2. Before any sign-in, the launch flow also checks the app's **DEV · <host>** pill names a local host.
  - **The release APK itself** (`--apk <file>`): minified, installed with `adb-emu.sh install -r`, no dev client, no Metro. Over a dev client (another signature), `smoke.sh` uninstalls `app.nokaru` from the emulator first, with its data. This catches minification (R8) and launch crashes; v1.2.0 shipped one. A release APK talks only to `https://api.nokaru.app`, so **only read-only flows run** (PM ruling: no test writes on production):
    - flows tagged `writes` or `dev-only` are skipped;
    - flows tagged `signed-in` are skipped too unless an account is given;
    - with no account (today: there's no production test account), that leaves **flow 09**, which needs no account and no local server.
  - **The qa APK** (`--apk app-qa.apk`, from `app/scripts/build-qa.sh`): the release build (R8, Hermes, the bundle inside, no dev client) as `app.nokaru.qa`, debug-signed, talking to the **local** Strapi. Every flow but the dev-only one runs, writes included, with the local test account. This is how the signed-in flows run minified.
    - Build it with `QA_SERVER_URL=http://127.0.0.1:<port> app/scripts/build-qa.sh` (it builds x86_64 for the emulator; `QA_ARCHS=all` builds every ABI for a phone); `smoke.sh` forwards that port with `adb reverse`. Not 10.0.2.2: from Android 17 an app needs `ACCESS_LOCAL_NETWORK` to reach it, and the qa build, like the release, doesn't ask for it (its requests just hang). It uses its own Gradle user home (`~/.gradle-nokaru-qa`): the build refuses to run where the upload key's `NOKARU_UPLOAD_*` properties are. It refuses a production or non-dev server URL, dev-client flags and CI, then checks the APK itself (`app/plugins/withQaBuildType.js`) and deletes one that fails.
    - It prebuilds `app/android` for qa: prebuild again before building the dev client or a release.
    - **Never a release:** never in `app/dist`, never sent to a phone, never attached to a PR, issue or Release. `smoke.sh` refuses a qa APK in `app/dist`.
    - Only one of `app.nokaru` and `app.nokaru.qa` may be on the emulator (both answer `nokaru://` links): uninstall the other first, with `adb-emu.sh uninstall`.
- **Server:**
  - a local Strapi built from the same commit (`npm run build`, then `strapi start`);
  - `PUBLIC_URL` must be `http://localhost:<port>` or https, or the connector plugin won't start;
  - `smoke.sh --start-strapi` starts it for you. It first checks `autoOpen: false` in both `server/config/admin.ts` and the built `server/dist/config/admin.js`, which is what `strapi start` runs; with no `dist/`, build first.
- **Account:** a local test account with **pounds** as its unit (flow 03 types a weight in lb). Never a real account. The server needs no AI key: flow 02 expects the estimate to fail, so it can add numbers by hand.
- **Maestro:** Maestro CLI, from the official `mobile-dev-inc/maestro` GitHub release. Check `maestro.zip` against the release's `checksums_sha256.txt`.

**Run**
```bash
SMOKE_EMAIL=… SMOKE_PASSWORD=… ADB_EMU_SERIAL=emulator-5554 SMOKE_SERVER=http://127.0.0.1:1337 EXPO_PUBLIC_SERVER_URL=http://10.0.2.2:1337 app/scripts/smoke.sh
```
- Add flow numbers to run just those, for example `app/scripts/smoke.sh 02 05`.
- The release APK: `ADB_EMU_SERIAL=emulator-5554 app/scripts/smoke.sh --apk path/to/app-release.apk`. No account, no Strapi; flow 09 only.
- The qa APK: `SMOKE_EMAIL=… SMOKE_PASSWORD=… SMOKE_SERVER=http://127.0.0.1:<port> app/scripts/smoke.sh --apk app/android/app/build/outputs/apk/qa/app-qa.apk`. Every flow but 06.
- [ ] Flow 09 passes on the release APK itself, before hand-off.
- Maestro's output goes to a temp dir outside the repo (or `SMOKE_OUTPUT`). **It records the test password**: delete it after the run, and never attach it to a PR or issue.
- [ ] All 9 flows pass on the release commit. Send the PM the pass list. A failure blocks the release until it's understood.

## 6b. Upgrade and cover smoke (adb only, emulator, local server)
`app/scripts/smoke-release.sh` runs the release QA's cover-screen pass without Maestro, in about 4 minutes. It needs two qa APKs: one built from the previous release's tag and one from the release commit, both from `build-qa.sh` with the same debug key. The previous tag's build runs that tag's own `build-qa.sh`, which may predate the machine limits (the heavy-job lock, the 8 GB scope, the worker caps): run it under `flock <main checkout>/.scratch/heavy.lock`, and only when the machine is clear (COMMON §5).
- It folds the emulator, installs the previous APK, and signs in only after the **DEV** pill names a local host. Then it logs water, goes offline and installs the new APK over it with `-r`. It checks the app is still signed in, didn't crash, and still shows the same water.
- Then, on the cover screen:
  - Recipes: **Fits today**, star a recipe, then **I made this** (today's kcal in History go up).
  - Today: the favorite's chip with **Undo**.
  - A walk: Pause, then 15 s with the screen off (the ongoing notification shows and the clock keeps counting), then hold to finish and one tap on Save. Today then counts one more workout, and today's History row lists it.
- The test account needs a profile and recipes on the local server. Every run adds a glass of water, a recipe meal and a walk to it.
```bash
SMOKE_EMAIL=… SMOKE_PASSWORD=… ADB_EMU_SERIAL=emulator-5556 SMOKE_SERVER=http://127.0.0.1:<port> \
  app/scripts/smoke-release.sh --prev qa-previous.apk --apk qa-release.apk --out <a folder outside the repo>
```
- It writes numbered cover screenshots and `summary.txt` (one PASS/FAIL line per check) to `--out`. They show the test account's data, so keep them out of the repo, PRs and issues.
- [ ] `RESULT: PASS` on the release commit. Send the PM the summary. What it doesn't cover: a release-key upgrade over the published build, Health Connect data, and 200% text.

## 7. Hand-off
- [ ] Put the APK at `app/dist/nokaru-<version>.apk` (git-ignored). Send the PM the path, sha256, signer check, manifest results and smoke-test results.
- [ ] **The owner installs it** on their own phone. Nobody else installs anything on the real device.
