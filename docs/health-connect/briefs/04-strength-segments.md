# Brief 4: Strength sets as exercise segments

**Status:** proposal, 2026-11-30. **Size:** L (a native-layer decision, app M–L, server S).

**Depends on the #168 workout write.** Segments live **inside** Nokaru's `ExerciseSessionRecord`, so the session write has to exist first.

## 1. User value

**Today**, #168 as proposed writes a gym session to Health Connect as one block: type, start, end, title and notes. Any app that reads it (Samsung Health, Google Health and others) sees "Strength training, 52 min" and nothing more.

**With segments**, each set Nokaru logged becomes visible as:
- exercise type;
- reps;
- weight;
- set number;
- the time it was done.

**Why it matters:**
- The user's whole history lives in their health hub, not only in Nokaru.
- Nokaru becomes a good Health Connect citizen for strength data, which is rare. Hevy and StrongLifts write summaries only ([sources.md](../sources.md#hevy)).
- **Later:** reading segments from other apps (a watch that counts reps) becomes possible with the same plumbing.

**Benefit inside Nokaru:** small. This is about interoperability and data ownership.

## 2. Records, fields and permissions

The fields Health Connect offers on `ExerciseSegment` [S1]:

| Field | Type | Since |
|---|---|---|
| `startTime`, `endTime` | `Instant`. **Must lie within the session and must not overlap other segments** | 1.1.0 |
| `segmentType` | Int, one of 68 `EXERCISE_SEGMENT_TYPE_*`. Must be **compatible with the session's `exerciseType`** (`isSegmentTypeCompatibleWithSessionType`) | 1.1.0 (helper in 1.2.0-alpha06) |
| `repetitions` | Int ≥ 0 | 1.1.0 |
| `weight` | `Mass?`, ≥ 0 | 1.2.0-alpha* |
| `setIndex` | Int? ≥ 0: the set's position. Restarts at 0 for the next exercise, the **same meaning as Nokaru's `WorkoutSet.setIndex`** | 1.2.0-alpha* |
| `rateOfPerceivedExertion` | Float? 0–10 | 1.2.0-alpha* |

There's also session-level `rateOfPerceivedExertion` on `ExerciseSessionRecord` (1.2.0-alpha*).

**Version note:** the release notes add weight, setIndex and RPE in **1.2.0-alpha03**, while the reference tags them **1.2.0-alpha06** ([record-types.md](../record-types.md#gaps-and-conflicts)). **Target `connect-client:1.2.0-alpha06`**, the latest, to cover both.

**The feature check:** the new fields work only where Health Connect reports `FEATURE_EXERCISE_SESSION_IMPROVEMENTS` as available. Without it, write segments **without** weight, setIndex and RPE (type and reps only).

**Permissions:** `WRITE_EXERCISE` (already in #168). Reading other apps' segments later needs `READ_EXERCISE` (also in #168).

## 3. The library gap

`react-native-health-connect` **4.1.3** has four problems for this:
- It pins `connect-client:1.1.0`, so the new fields don't exist in it.
- It has **no `getFeatureStatus`**.
- **It silently drops `segments` and `laps` on insert.** Its Kotlin parser reads them from a non-existent `samples` key, and `insertRecords` still resolves successfully: library issue **#277**, open since 2026-09-18 [S2].
- Upstream has no linked fix. The repo's last push was 2026-08-26, and it is MIT-licensed [S2][S3].

So even today's 1.1.0 fields (type, reps) **cannot** be written through the library.

### Options

| Option | What | Pros | Cons | Effort |
|---|---|---|---|---|
| **A. Local Expo module** (recommended) | A new `app/modules/nokaru-hc-segments` (Kotlin), alongside the existing `nokaru-rest-countdown` and `nokaru-flag-secure` modules. It exposes `featureStatus(name)` plus `upsertStrengthSession(session, segments)` and `deleteSession(clientRecordId)`. It depends on `connect-client:1.2.0-alpha06` and builds `ExerciseSessionRecord` and its segments natively. | Under our control. Small API (3 calls). No fork to maintain. Also fixes the feature-check gap. The library keeps doing everything else. | **One classpath:** Gradle resolves a single `connect-client` version, so the library's 1.1.0 code would **run against 1.2.0-alpha06**. Alpha API changes could break the library's steps code. Needs a smoke test of steps, permissions and changes on every bump. The workout write moves out of JS into the module. | **M** |
| **B. Library bump upstream** | PR to `matinzd/react-native-health-connect`: fix #277, bump to 1.2.0-alpha06, map the new segment fields, add `getFeatureStatus`. | Best for everyone, and no local native code. | Timing is out of our hands, and the maintainer may refuse an alpha dependency. Until it ships we're blocked. | **M** (our PR) + unknown wait |
| **C. Fork** (`@nokaru/react-native-health-connect`, or a git dependency) | Fork 4.1.3, apply B's changes, depend on the fork. | Everything in one library, and fast. | We own a fork of a large native library: upstream merges, security fixes, and Expo/RN upgrades. Hard to leave later. | **M**, plus ongoing upkeep |
| *D. `patch-package`* | Patch the installed library. | Quick for #277. | Nokaru doesn't use `patch-package` today. Patching Kotlin plus a version bump is fragile. | Not recommended |

**Recommendation: A now, and B in parallel.** Send the #277 fix (and later the 1.2 mapping) upstream. If upstream ships it, retire the module's write path and keep only `featureStatus`, or drop the module.

**Mitigate A's shared-classpath risk:**
- pin the exact alpha;
- run the existing steps tests and an instrumented smoke test on Android 13 (the APK) and 14+ (the framework);
- keep the bump in its own PR so it can be reverted.

## 4. Write strategy

1. **The session record:**
   - Use #168's rules: `clientRecordId` = the workout's `clientId`; `clientRecordVersion` = `updatedAt` in epoch ms; `EXERCISE_TYPE_STRENGTH_TRAINING`; start and end; title and notes; `Metadata.activelyRecorded(Device.TYPE_PHONE)`.
   - Segments are **part of the session record**, so editing a set rewrites the whole session with a higher version (an upsert).
2. **One segment per `WorkoutSet` that is `done` and has `reps`:**
   - **Skip** undone sets.
   - **Warm-ups:** `ExerciseSegment` has no warm-up flag, so either write warm-ups like any set or skip them (an owner question, §8).
3. **`segmentType`:** a fixed map from Nokaru exercise ids to segment types, for example:

   | Nokaru exercise | Segment type |
   |---|---|
   | `leg-press` | `LEG_PRESS` |
   | `lat-pulldown` | `LAT_PULL_DOWN` |
   | `goblet-squat` | `SQUAT` |
   | `db-row` | `DUMBBELL_ROW` |
   | `seated-leg-curl` | `LEG_CURL` |

   - Anything unmapped becomes **`EXERCISE_SEGMENT_TYPE_WEIGHTLIFTING`**.
   - About 30 of the 68 types are gym moves ([nokaru-opportunities.md](../nokaru-opportunities.md)).
   - The map is checked by `isSegmentTypeCompatibleWithSessionType` against strength training in a unit test, so we never write an invalid pair.
   - **The swap rule:** a set done as a swap (`swapId`) maps the **swap's** exercise.
4. **`weight`:** `Mass.kilograms(set.unit == 'lb' ? weight × 0.45359237 : weight)`. Bodyweight sets (0) are written with `weight = null`, not 0 kg.
5. **`setIndex`:** Nokaru's `setIndex` as is (0-based within an exercise). This matches the reference's definition.
6. **`rateOfPerceivedExertion`:** Nokaru has no RPE today, so leave it null. Session RPE could come from a future end-of-workout question (an owner question).
7. **Times: the hard part.** Segments need start and end times that sit inside the session and don't overlap, but **`WorkoutSet` has no timestamps today** ([gym.md](../../contracts/gym.md)). Two options:
   - **(a) Recommended: add an optional `doneAt` to `WorkoutSet`** (ISO, set when the user ticks the set). A segment is then `[doneAt − estimated set duration, doneAt]`, with the estimate being reps × 3 s, clamped to 20–90 s, then clipped so it doesn't overlap the previous segment and stays inside the session. Older sets without `doneAt` fall back to (b).
   - **(b) Without `doneAt`:** spread sets evenly in logged order across the session, back to back, each with the estimated duration. It's valid for Health Connect but **invented**, so the times shouldn't be trusted by readers. If (b) is chosen, write the session **without** segments when no `doneAt` exists. **Recommendation:** honest over complete.
8. **Rest:** don't write `REST` segments. The gaps between segments already mean rest, and gaps are allowed.
9. **Cardio blocks** (`warmup`, `finisher`, `incline_walk`): write them as their own segments, for example `RUNNING_TREADMILL` or `WALKING` for an incline walk, `BIKING_STATIONARY` and `ELLIPTICAL`, with times from the block's minutes. Compatibility with strength training must be checked by the helper; if a type isn't compatible, leave the block out.

## 5. Edge cases

- **Feature missing** (an older Health Connect, or Android 13 with the APK): write type and reps only. If even that fails validation, write the session without segments. Never fail the whole workout write.
- **More than 60 sets:** the contract already caps sets at 60, so a session holds at most 60 segments plus 4 cardio blocks.
- **An edit after the write:** upsert with a higher version.
- **Workout deleted:** delete by `clientRecordId` (as #168).
- **Linked to a watch session** (#168's overlap rule): when a watch session already covers the workout, #168 **doesn't write ours**, so the segments would be lost. **Owner question:** write ours anyway when we have segments and the watch session has none? Health Connect would then hold two sessions, and the user's priority decides which one counts.
- **Unit mix within a session** (some sets in lb, some in kg): convert each set on its own. Health Connect stores kg internally anyway.
- **Time zones:** use the session's `startedAt` offset for every segment.

## 6. App and server changes

### App (M–L)

1. `app/modules/nokaru-hc-segments`, as option A:
   - Kotlin: `featureStatus`, `upsertStrengthSession` and `deleteSession`;
   - `connect-client:1.2.0-alpha06`;
   - instrumented tests.
2. A JS wrapper, `features/health/segments.ts`: map `WorkoutSession` to the session and segments (pure, unit-tested), the exercise→segment map, and unit conversion.
3. **Gym logger:** set `doneAt` when a set is ticked (if (a) is chosen).
4. **Settings:** the existing "Write workouts to Health Connect" toggle (#168) gains "Include sets", on by default.
5. **Regression checks:** the steps reader and the permission flows on Android 13 and 14+ after the classpath bump.

### Server (S)

- `WorkoutSet.doneAt`: optional ISO datetime, or null.
- Rules:
  - validated as a datetime;
  - **not** checked against `startedAt`/`endedAt`, the same tolerance as `endedAt`;
  - left out of the response when absent;
  - in `server/src/shared/schemas.ts` (`WorkoutSet`).
- Older apps and fixtures are unaffected.

### Contract fields (in `docs/contracts/gym.md`)

| Field | Type | Rules |
|---|---|---|
| `WorkoutSet.doneAt` | ISO datetime with offset, or null/absent | When the set was ticked done. The app sets it, and the server only checks the format. Used to time Health Connect segments. Optional, so older sessions have none |

There are no new Health Connect-related server fields, because segment ids aren't stored. The session's `clientRecordId` is enough.

## 7. Size

**L overall, as 3–4 PRs after #168:**
1. The native module, feature check and classpath bump, with smoke tests (M).
2. `doneAt`: the server field, shared schema and logger (S).
3. The mapping, the segment write and settings (M).
4. Optional: the upstream library PR for #277 (S–M).

## 8. Risks and open questions for the owner

1. **Native approach:** a local module (A, recommended), waiting for upstream (B), or a fork (C)?
2. **An alpha dependency in a release build:** `connect-client:1.2.0-alpha06` replaces 1.1.0 for the whole app. Acceptable with the smoke tests, or wait for a 1.2 stable?
3. **Timestamps:** add `doneAt` (recommended), or allow invented, evenly spread times?
4. **Warm-up sets:** write them or skip them?
5. **Session RPE:** add a one-tap "How hard was that? 1–10" at the end of a workout, to fill `rateOfPerceivedExertion`?
6. **Overlap with a watch:** write a segmented session even when #168 would otherwise defer to the watch's session?
7. **Exercise map upkeep:** every new library exercise needs a segment type, or the fallback. Enforce it with a lint-style test.

## Sources (checked 2026-11-30)

| Key | Source |
|---|---|
| S1 | `ExerciseSegment` reference: https://developer.android.com/reference/kotlin/androidx/health/connect/client/records/ExerciseSegment |
| S2 | Library issue #277, "insertRecords silently drops ExerciseSession segments and laps": https://github.com/matinzd/react-native-health-connect/issues/277 |
| S3 | Library repository (MIT; releases): https://github.com/matinzd/react-native-health-connect |
| S4 | `HealthConnectFeatures` (`FEATURE_EXERCISE_SESSION_IMPROVEMENTS`): https://developer.android.com/reference/kotlin/androidx/health/connect/client/HealthConnectFeatures |
| S5 | Jetpack release notes: https://developer.android.com/jetpack/androidx/releases/health-connect |

See also [record-types.md](../record-types.md), [api.md](../api.md) and [best-practices.md](../best-practices.md).
