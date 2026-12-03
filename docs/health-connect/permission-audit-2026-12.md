# Health Connect permission audit (1.6 and 1.7)

**What this is:** every Health Connect permission Nokaru declares or plans to declare after 1.6 and 1.7, with:
- the feature that uses it, and when it's asked for;
- whether the privacy page covers it;
- the justification line for Google Play's Health apps declaration.

The owner can then update the Play Console in one pass. If Nokaru stays off Play (the site distributes the APK from GitHub), the declaration part waits until a Play listing exists; the privacy-page part applies either way.

Checked on `main` and the open PRs, 2026-12-02. The source of truth is `app/plugins/withHealthPrivacyRationale.js` (`HEALTH_READS`) and its test. The Play steps are in [api.md §11](api.md#11-play-policy-and-declarations).

## 1. Release permissions

| Permission | Where it is | Feature (asked when) | Privacy page | Play declaration: justification |
|---|---|---|---|---|
| `READ_STEPS` | main (since 1.x) | Daily steps on Today, Progress and the check-in (connecting Health Connect) | ✓ covered | "Shows the user's daily step count and weekly trend." |
| `READ_EXERCISE` | main (1.4) | Import workouts other apps recorded; fill in a timed workout (first use) | ✓ covered | "Imports workouts recorded by the user's watch or band so all activity appears in one place." |
| `READ_HEART_RATE` | main (1.4, 1.5) | Average and max HR for workouts and gym sessions; per-set HR and recovery (first use) | ✓ covered | "Shows heart rate for the user's workouts and gym sets, only for those time windows." |
| `READ_ACTIVE_CALORIES_BURNED` | main (1.4) | A workout's active calories (first use) | ✓ covered | "Shows active calories for the user's workouts." |
| `READ_DISTANCE` | main (1.4) | A workout's distance (first use) | ✓ covered | "Shows distance for the user's walks, runs and rides." |
| `READ_HEALTH_DATA_HISTORY` | main (1.4) | Import workouts older than 30 days (only if chosen) | ✓ covered | "Lets the user import their older workouts when they choose to." |
| `READ_WEIGHT` | **main (P3, 1.6)** | Weigh-ins from a smart scale ("Weight from your scale" toggle) | ✗ **not yet**: Site #447 (open) | "Imports weigh-ins from the user's smart scale into their weight trend." |
| `READ_SLEEP` | **main (P7, 1.6)** | Sleep in the check-in and on Today ("Sleep from your watch" toggle) | ✗ **not yet**: Site #454 (open) | "Shows the user's nightly sleep time in their weekly summary." |
| `READ_RESTING_HEART_RATE` | **#493 (P11, open)** | The recovery hint on gym days (turning the hint on). Kept on the device only | ✗ **not yet**: Site #494 (held) | "Compares the user's overnight resting heart rate with their own usual, to offer a lighter session." |
| `READ_HEART_RATE_VARIABILITY` | **#493 (P11, open)** | The recovery hint (optional second signal), on the device only | ✗ **not yet**: Site #494 (held) | "Compares the user's overnight HRV with their own usual, for the same hint." |
| `READ_TOTAL_CALORIES_BURNED` | **#551 (1.7, open)**, session-window reads only | A workout's total calories, **only when it has no active calories** (§4.1), read over that session's own window, never a whole day; labelled "total, includes resting" (asked with the other workout reads; once alone for earlier users) | ✗ **not yet**: Site #513 (held) | "Shows total calories for the user's workouts when their watch records no active figure, only for those time windows." |

**Play feature categories** (api.md §11): "Activity and fitness" and "Nutrition and weight management". Sleep (P7) and resting heart rate or HRV (P11) **may need an extra category**, such as sleep or vitals; check the Console's current list when submitting (not verified here).

## 2. Planned, not in any PR yet

| Permission | Feature | Needs before it ships |
|---|---|---|
| `WRITE_EXERCISE` | P4: write finished gym sessions to Health Connect (#168; exercise-write.md, #492) | its own privacy line ("Nokaru can write your gym sessions to Health Connect, where other apps you allow can read them"); a declaration update (the first **write** type); the in-app setting copy |

## 3. Deliberately not requested

| Permission | Why not | Where it's pinned |
|---|---|---|
| `READ_HEALTH_DATA_IN_BACKGROUND` | All reads happen on foreground or "Sync now" (briefs 02 and 03) | #493's test: `HEALTH_READS` must not contain it |
| `WRITE_STEPS`, `WRITE_WEIGHT`, `WRITE_SLEEP`, `WRITE_RESTING_HEART_RATE` (#493) | Dev-only sample writers: the debug manifest only, under `NOKARU_HC_DEV_WRITE=1`. There's **no** HRV dev writer; #493's test asserts `WRITE_HEART_RATE_VARIABILITY` is absent | `withHealthPrivacyRationale` test: never a `health.WRITE_` permission in the main manifest |
| `READ_BODY_FAT` | Not used. P10 measurements don't use Health Connect | not declared |

## 4. Findings

1. **Samsung Health users get blank workout calories.**
   - The spec (§11, corrected 2026-11-29) says Samsung Health writes exercise calories as `TotalCaloriesBurnedRecord`, not Active, and planned to read `READ_TOTAL_CALORIES_BURNED` within each session's window.
   - `main` declares only `READ_ACTIVE_CALORIES_BURNED`. So **Samsung-recorded workouts show no calories** (inference from the spec plus the manifest).
   - #168 also falls back to Total for linked sessions.
   - **Decided (PM, 2026-12-02):** add `READ_TOTAL_CALORIES_BURNED` in **1.7**, with #168's work (App 2), as a **fallback only when no active calories exist**, labelled "total, includes resting". The spec line stays. It needs a privacy-page line and a declaration update, like any new type.
   - **Now in #551 (1.7, open; updated 2026-12-02):** session-window reads only, never a whole day, and only a total some app wrote. Its privacy line is Site #513 (held); #551 merges only after #513 is live. The row is in §1.
2. **Three privacy PRs** (#447 weight, #454 sleep, #414 GPS location) are open for features **already on main**. COMMON §3 and the health-copy checklist (#491) say a privacy line must be **live before** the build that collects the data ships. **Planned (PM):** the 1.6 privacy set (#414, #447, #454, #459, #470, #476) merges one at a time at the 1.6 cut.
3. **The privacy page's "No access to your … location" line** (the Permissions section) becomes wrong with 1.6's GPS distance. #414 should update it; worth checking in its review.
4. **#493 is clean:** release reads only, background and writes pinned out by tests. Its privacy PR (#494) is held and must merge with or before the release that ships the hint.

## 5. The owner's Play Console checklist (when a Play listing exists)

- [ ] **Privacy URL:** confirm the listing's privacy policy URL is `https://nokaru.app/privacy/#health-connect`, the same as the rationale screen (`PRIVACY_POLICY_URL`).
- [ ] **Health apps declaration:**
  - features: Activity and fitness; Nutrition and weight management; plus sleep or vitals if the Console lists them separately;
  - justify each type in §1, using its line;
  - remove nothing (all are in use).
- [ ] **For 1.6:** add `READ_WEIGHT` and `READ_SLEEP`, after #447 and #454 are live.
- [ ] **For 1.7:** add `READ_RESTING_HEART_RATE` and `READ_HEART_RATE_VARIABILITY` (P11), after #494 is live. Add `READ_TOTAL_CALORIES_BURNED` (#551, the fallback in §4.1), using its §1 line, after #513 is live. Add `WRITE_EXERCISE` only when P4 ships.
- [ ] **Data safety form:**
  - health and fitness info is collected (synced to Nokaru's server), not shared, and not used for ads;
  - resting HR and HRV stay on the device, so they aren't "collected";
  - location (1.6) is used **on the device only**, to measure distance; only the total is stored, never a route, so precise location isn't "collected";
  - **Anthropic is a service provider:** meal text, and meal, label and receipt photos, are sent to Anthropic to estimate nutrition (the privacy page's AI section). Declare it as processing on Nokaru's behalf, not as sharing for its own use;
  - **the Claude connector is a user-initiated transfer:** data leaves only when the user connects Claude and allows an area, so it's not "shared" by the app on its own.
- [ ] **Each release:** if a data type was added or dropped, resubmit the declaration (api.md §11).

## Sources

- **Internal (main, 2026-12-02):**
  - `app/plugins/withHealthPrivacyRationale.js` (`HEALTH_READS`, `DEV_WRITES`, `PRIVACY_POLICY_URL`) and its test;
  - `app/app.config.ts` (`ANDROID_PERMISSIONS`);
  - `site/src/pages/privacy.astro` (the Health Connect and Permissions sections);
  - the design spec §11.
- **Open PRs:** #493 (P11 reads), #551 (total calories), #494, #447, #454, #414 and #513 (Site privacy), #168 (the HC workout-write contract).
- **Docs:** [api.md §11](api.md#11-play-policy-and-declarations) (Play publishing and declaration rules, with its own sources).
