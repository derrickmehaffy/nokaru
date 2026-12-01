# Health Connect opportunities for Nokaru

A ranked list of the health data that would help **a weight-loss and gym app** most, with what each item takes. It draws on [record-types.md](record-types.md), [sources.md](sources.md), [devices-live.md](devices-live.md) and [best-practices.md](best-practices.md).

These are proposals, not decisions. Each new permission also needs:
- a Play Console health-apps declaration;
- a privacy-page update;
- an in-app rationale.

All three are owner work ([api.md §11](api.md#11-play-policy-and-declarations)).

**Where Nokaru stands (2026-11-30):**
- It reads `READ_STEPS` only (best-practices §11).
- Weigh-ins are typed in, and the weight trend is an exponential moving average.
- Meals, water and gym sessions with sets are logged in-app.
- A Health Connect workout-link proposal is open (#168).

**Effort sizes:**
- **XS:** under a day.
- **S:** one PR.
- **M:** 2–3 PRs.
- **L:** a native module or a new subsystem.

The sizes cover app and server work, not the owner's Play declarations.

## Ranked

| # | Opportunity | Value for weight loss and gym | Health Connect pieces | Effort | Notes |
|---|---|---|---|---|---|
| 1 | **Weigh-ins from smart scales** | **High.** Weight is the core outcome. Automatic weigh-ins remove the most-skipped manual step and feed the trend straight away. | Read `WeightRecord` (`READ_WEIGHT`), latest per day, preferring `recordingMethod` = automatic over manual, from **one chosen origin** (best-practices §6). | **S–M** | Scales reach Health Connect through vendor apps: eufy, Withings (now paid for new accounts) and Samsung Health. Nutrition apps echo weight, so pick one origin (best-practices §2.3). Dedupe against typed-in weigh-ins on the same day. |
| 2 | **Workout links and exercise calories** (#168) | **High.** Matches gym sessions to a watch's recording, and shows active calories labelled and never in the target. | Write `ExerciseSessionRecord` (session level). Read other apps' sessions and `ActiveCaloriesBurned` / `TotalCaloriesBurned` for the window. | **M–L** (as proposed) | Already designed. Add: (a) check the package map now that the Fitbit app is **Google Health**; (b) expect Strava and Peloton re-uploads as extra candidates (largest overlap wins). |
| 3 | **Strength sets as exercise segments** (PM direction) | **Medium-high for the gym.** Nokaru's sets (exercise, reps, weight, RPE) become visible to Samsung Health, Google Health and others. It's also the only way to **import** sets logged in another app. | `ExerciseSegment` per set inside our `ExerciseSessionRecord`, with `segmentType` (e.g. `…_BENCH_PRESS`), `repetitions`, plus **`weight`, `setIndex`, `rateOfPerceivedExertion`** (and session RPE). | **L** | **Blocked on the library.** The newer fields are in `connect-client` **1.2.0-alpha03+** behind `FEATURE_EXERCISE_SESSION_IMPROVEMENTS`, but `react-native-health-connect` 4.1.3 pins **1.1.0** and has no feature-status check. That means a small native module (or an upstream PR) with `getFeatureStatus`, plus an alpha dependency. Mapping Nokaru's exercise library to the 68 segment types will be lossy: about 30 are gym moves (bench, shoulder and leg press, squat, deadlift, lunge, hip thrust, lat pull-down, pull-up, leg curl and extension, rows, curls, raises, triceps extensions), and there are also `REST` and `PAUSE` segments for between sets. Everything else falls back to `EXERCISE_SEGMENT_TYPE_WEIGHTLIFTING`. Segments must sit inside the session, not overlap, and fit the session type (record-types.md "Exercise sessions"). **Do after #2.** |
| 4 | **Sleep duration for the weekly check-in** | **Medium.** Short sleep raises hunger and lowers training quality. A "you averaged 6 h 10 min" line gives context for a stalled week. | `aggregate` `SLEEP_DURATION_TOTAL` per night (deduplicated by priority), assigned to the wake-up date. | **S** | Read-only, one permission. Don't show stages (they vary by device). |
| 5 | **Resting heart rate and HRV for gym readiness** | **Medium.** A raised resting HR or a dropped HRV is a sensible "take it easier today" hint. | Read `RestingHeartRateRecord` (`BPM_AVG` per day) and `HeartRateVariabilityRmssdRecord` (morning values), one origin each. | **S–M** | Coverage varies by device: Samsung, Oura and Garmin write these, and Fitbit/Pixel is sparse (sources.md). Show only with ≥14 days of baseline. Keep it a hint, never a block. |
| 6 | **Hydration two-way** | **Low-medium.** Water is already logged in Nokaru. Writing it lets other apps count it; reading it catches drinks logged elsewhere. | Write `HydrationRecord` per entry (`clientRecordId` = our id). Optionally read other origins. | **S** | Never re-import our own origin. Reading creates echo risk with two-way apps, so **write-only first**. |
| 7 | **Meals as nutrition records** | **Low-medium.** Lets Samsung Health and others show intake. No direct gain inside Nokaru. | Write `NutritionRecord` per meal: energy, protein, carbs, fat, plus `name` and `mealType`. | **S–M** | Per-meal records, not daily totals. Update on edit (version = `updatedAt`) and delete on delete. **Don't read** other apps' nutrition back (echo loops; Nokaru is the logger). |
| 8 | **Body composition from scales** | **Low-medium.** Lean-mass trend shows muscle is kept while losing weight, which ties into the protein and gym copy. | Read `BodyFatRecord` and `LeanBodyMassRecord` alongside weight (#1), same origin, same instant. | **XS–S on top of #1** | Bioimpedance (BIA) numbers are noisy, so show them only as a slow trend. |
| 9 | **Live heart rate during a workout (BLE strap)** | **Medium for training, high effort.** Live HR for rest timing between sets, and an accurate HR curve per session. | BLE Heart Rate `0x180D` (devices-live.md §2). Write `HeartRateRecord` (one record per minute) after the session. | **L** | Needs a BLE library (`react-native-ble-plx` / `-ble-manager`), a `connectedDevice` or `health` foreground service, Bluetooth permissions, and pairing UX. Most users' watches don't broadcast HR, so this suits chest-strap owners. |
| 10 | **Live cardio machines (FTMS)** | **Medium for cardio finishers.** Treadmill speed, incline and distance, or bike power and cadence, recorded automatically. | BLE FTMS `0x1826` data characteristics. Write `SpeedRecord`, `DistanceRecord`, `PowerRecord`, `CyclingPedalingCadenceRecord` and `ElevationGainedRecord` under the session. | **L** (after #9's BLE base) | Gym machines rarely write to Health Connect themselves (sources.md). Support varies by machine. Machine-reported calories should be labelled as the machine's estimate. |
| 11 | **Background reads** | **Low.** It would let reminders and notices react to new steps or weight without opening the app. | `READ_HEALTH_DATA_IN_BACKGROUND` (feature-gated), WorkManager about hourly. | **S–M** | Stricter quota, another consent. The library supports the permission (`BackgroundAccessPermission`) but not the feature check. Not needed while reads happen on foreground. |
| 12 | **History beyond 30 days** | **Low.** A longer first baseline for steps and weight when a user joins with years of data. | `READ_HEALTH_DATA_HISTORY` (feature-gated). | **S** | Only if progress charts want pre-install history. |

## Deliberately not recommended

- **Blood pressure, SpO₂, blood glucose and body temperature:** these are sensitive and medical-leaning, and don't change any decision a weight-loss and gym app makes. They'd also make the Play declaration heavier.
- **Cycle tracking, sexual activity, symptoms, alcohol and medical records (FHIR):** out of scope and highly sensitive. Alcohol and symptoms are also framework-only, on Android 17.
- **Importing watch-only workouts with no sets** as Nokaru sessions: #168 already defers this. They don't fit progression or readiness.
- **Writing steps:** Nokaru isn't a step source, and the phone already counts steps.

## Suggested order

1. **#1 Weigh-ins.** The biggest daily-friction win, and read-only.
2. **#2 Workout links**, as already proposed (#168), waiting on the owner's go.
3. **#4 Sleep** and **#5 resting HR / HRV.** Cheap read-only context for the check-in and readiness.
4. **#3 Strength segments.** Once the native module or library update is in place; pairs with #2.
5. **#6 and #7 writes** (hydration, nutrition): interop, low risk.
6. **#9 and #10 BLE.** A separate subsystem; only if live training data becomes a goal.

Sources for every Health Connect fact above are in the linked files (checked 2026-11-30).
