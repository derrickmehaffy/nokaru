# Health Connect record types

This file is the readable index. **[record-types.json](record-types.json)** is the full data: every field (type, unit, required or not, valid range), enum values, aggregate metrics, permission strings, minimum library and Android version, feature flag, status, pitfalls and sources.

Checked **2026-11-30** against the Jetpack `androidx.health.connect.client.records` reference, the framework `android.health.connect.datatypes` reference, the data-types guide, the release notes and Google Play's health-permissions policy. Sources are at the bottom.

## Summary

- **45 record types:**
  - **42 in Jetpack** `connect-client` (stable `1.1.0`, alpha `1.2.0-alpha06`);
  - **3 in the Android 17 framework only** (alcohol, symptoms, menstrual cycle phase), not yet in Jetpack.
- **Medical records (FHIR) are separate.** They're a different API, not records; see [Medical records](#medical-records-fhir).
- **Status values:**
  - **stable:** in Jetpack stable;
  - **feature-gated:** check `HealthConnectFeatures.getFeatureStatus(...)` at runtime first (see [api.md §2](api.md#2-client-setup-and-availability));
  - **framework-only:** Android framework API only, so a React Native or Jetpack app can't reach it yet without native code against API 37.
- **Every type is `verified: true`.** Each has a reference page. Open questions are in [Gaps and conflicts](#gaps-and-conflicts).

## Kinds

| Kind | Shape | Examples | How to read it |
|---|---|---|---|
| **Instantaneous** | One `time` + `zoneOffset` | Weight, blood pressure, SpO₂, resting heart rate, VO₂ max | `readRecords`. Take the latest, or avg/min/max where an aggregate exists. |
| **Interval** | `startTime`/`endTime` + offsets, holding a total for that span | Steps, distance, calories, hydration, nutrition, sessions | **Aggregate** (`*_TOTAL`), never sum raw records: different sources overlap. |
| **Series** | An interval holding timestamped `samples` that fall inside it | Heart rate, speed, power, step cadence, cycling cadence, skin-temperature deltas | Aggregate for avg/min/max, or `readRecords` for the curve. Writers should make one record per minute ([api.md §7](api.md#7-writing-updating-deleting)). |
| **Local date** (new, framework) | A calendar date with no time | Cycle phase; alcohol and symptoms can also be stored this way | Framework API only. |

## Units

Values use unit classes, not raw numbers. Convert with the class's getters (for example `energy.inKilocalories`, `mass.inKilograms`, `length.inMeters`, `velocity.inMetersPerSecond`). The classes are:
- `Energy`, `Mass`, `Length`, `Velocity`, `Power`, `Volume`;
- `Pressure` (mmHg), `Temperature`, `TemperatureDelta`, `BloodGlucose`, `Percentage`.

**Basal metabolic rate** is stored as `Power` (kcal per day). `BASAL_CALORIES_TOTAL` turns it into `Energy` over a time range. Field ranges are listed in the JSON.

## Every record type

The permission prefix `android.permission.health.` is left out below. "—" means none. Field lists are abridged; the JSON has them all.

### Activity

| Record | Kind | Main fields | Aggregates | Read / write permission | Gate |
|---|---|---|---|---|---|
| `ActiveCaloriesBurnedRecord` | interval | `energy` | `ACTIVE_CALORIES_TOTAL` | `READ_ACTIVE_CALORIES_BURNED` / `WRITE_ACTIVE_CALORIES_BURNED` | — |
| `ActivityIntensityRecord` | interval | `activityIntensityType` | `DURATION_TOTAL`, `INTENSITY_MINUTES_TOTAL`, `MODERATE_DURATION_TOTAL`, `VIGOROUS_DURATION_TOTAL` | `READ_ACTIVITY_INTENSITY` / `WRITE_ACTIVITY_INTENSITY` | FEATURE_ACTIVITY_INTENSITY |
| `CyclingPedalingCadenceRecord` | series | samples: `revolutionsPerMinute` | `RPM_AVG`, `RPM_MAX`, `RPM_MIN` | `READ_EXERCISE` / `WRITE_EXERCISE` | — |
| `DistanceRecord` | interval | `distance` | `DISTANCE_TOTAL` | `READ_DISTANCE` / `WRITE_DISTANCE` | — |
| `ElevationGainedRecord` | interval | `elevation` | `ELEVATION_GAINED_TOTAL` | `READ_ELEVATION_GAINED` / `WRITE_ELEVATION_GAINED` | — |
| `FloorsClimbedRecord` | interval | `floors` | `FLOORS_CLIMBED_TOTAL` | `READ_FLOORS_CLIMBED` / `WRITE_FLOORS_CLIMBED` | — |
| `PowerRecord` | series | samples: `power` | `POWER_AVG`, `POWER_MAX`, `POWER_MIN` | `READ_POWER` / `WRITE_POWER` | — |
| `SpeedRecord` | series | samples: `speed` | `SPEED_AVG`, `SPEED_MAX`, `SPEED_MIN` | `READ_SPEED` / `WRITE_SPEED` | — |
| `StepsCadenceRecord` | series | samples: `rate` | `RATE_AVG`, `RATE_MAX`, `RATE_MIN` | `READ_STEPS` / `WRITE_STEPS` | — |
| `StepsRecord` | interval | `count` | `COUNT_TOTAL` | `READ_STEPS` / `WRITE_STEPS` | — |
| `TotalCaloriesBurnedRecord` | interval | `energy` | `ENERGY_TOTAL` | `READ_TOTAL_CALORIES_BURNED` / `WRITE_TOTAL_CALORIES_BURNED` | — |
| `Vo2MaxRecord` | instantaneous | `measurementMethod`; `vo2MillilitersPerMinuteKilogram` | — | `READ_VO2_MAX` / `WRITE_VO2_MAX` | — |
| `WheelchairPushesRecord` | interval | `count` | `COUNT_TOTAL` | `READ_WHEELCHAIR_PUSHES` / `WRITE_WHEELCHAIR_PUSHES` | — |

### Exercise

| Record | Kind | Main fields | Aggregates | Read / write permission | Gate |
|---|---|---|---|---|---|
| `ExerciseSessionRecord` | interval | `exerciseRouteResult`; `exerciseType`; `laps`; `notes`; `plannedExerciseSessionId`; `rateOfPerceivedExertion`; `segments`; `title`; …+3 more | `EXERCISE_DURATION_TOTAL` | `READ_EXERCISE` / `WRITE_EXERCISE` | — |
| `PlannedExerciseSessionRecord` | interval | `blocks`; `completedExerciseSessionId`; `exerciseType`; `hasExplicitTime`; `notes`; `title` | — | `READ_PLANNED_EXERCISE` / `WRITE_PLANNED_EXERCISE` | FEATURE_PLANNED_EXERCISE |

### Body measurement

| Record | Kind | Main fields | Aggregates | Read / write permission | Gate |
|---|---|---|---|---|---|
| `BasalMetabolicRateRecord` | instantaneous | `basalMetabolicRate` | `BASAL_CALORIES_TOTAL` | `READ_BASAL_METABOLIC_RATE` / `WRITE_BASAL_METABOLIC_RATE` | — |
| `BodyFatRecord` | instantaneous | `percentage` | — | `READ_BODY_FAT` / `WRITE_BODY_FAT` | — |
| `BodyWaterMassRecord` | instantaneous | `mass` | — | `READ_BODY_WATER_MASS` / `WRITE_BODY_WATER_MASS` | — |
| `BoneMassRecord` | instantaneous | `mass` | — | `READ_BONE_MASS` / `WRITE_BONE_MASS` | — |
| `HeightRecord` | instantaneous | `height` | `HEIGHT_AVG`, `HEIGHT_MAX`, `HEIGHT_MIN` | `READ_HEIGHT` / `WRITE_HEIGHT` | — |
| `LeanBodyMassRecord` | instantaneous | `mass` | — | `READ_LEAN_BODY_MASS` / `WRITE_LEAN_BODY_MASS` | — |
| `WeightRecord` | instantaneous | `weight` | `WEIGHT_AVG`, `WEIGHT_MAX`, `WEIGHT_MIN` | `READ_WEIGHT` / `WRITE_WEIGHT` | — |

### Nutrition and hydration

| Record | Kind | Main fields | Aggregates | Read / write permission | Gate |
|---|---|---|---|---|---|
| `HydrationRecord` | interval | `volume` | `VOLUME_TOTAL` | `READ_HYDRATION` / `WRITE_HYDRATION` | — |
| `NutritionRecord` | interval | `biotin`; `caffeine`; `calcium`; `chloride`; `cholesterol`; `chromium`; `copper`; `dietaryFiber`; …+36 more | 42 `*_TOTAL` metrics | `READ_NUTRITION` / `WRITE_NUTRITION` | — |
| `AlcoholConsumptionRecord` | interval | `temporalType`; `date`; `beverageType`; `servingVolume` (Volume); `alcoholByVolume` (Percentage); `notes` | — | `READ_ALCOHOL_CONSUMPTION` / `WRITE_ALCOHOL_CONSUMPTION` | framework only, Android 17 (API 37) / U ext 21 |

### Sleep

| Record | Kind | Main fields | Aggregates | Read / write permission | Gate |
|---|---|---|---|---|---|
| `SleepSessionRecord` | interval | `notes`; `stages`; `title`; samples: `startTime`, `endTime`, `stage` | `SLEEP_DURATION_TOTAL` | `READ_SLEEP` / `WRITE_SLEEP` | — |

### Vitals

| Record | Kind | Main fields | Aggregates | Read / write permission | Gate |
|---|---|---|---|---|---|
| `BloodGlucoseRecord` | instantaneous | `level`; `mealType`; `relationToMeal`; `specimenSource` | — | `READ_BLOOD_GLUCOSE` / `WRITE_BLOOD_GLUCOSE` | — |
| `BloodPressureRecord` | instantaneous | `bodyPosition`; `diastolic`; `measurementLocation`; `systolic` | `DIASTOLIC_AVG`, `DIASTOLIC_MAX`, `DIASTOLIC_MIN`, `SYSTOLIC_AVG`, `SYSTOLIC_MAX`, `SYSTOLIC_MIN` | `READ_BLOOD_PRESSURE` / `WRITE_BLOOD_PRESSURE` | — |
| `BodyTemperatureRecord` | instantaneous | `measurementLocation`; `temperature` | — | `READ_BODY_TEMPERATURE` / `WRITE_BODY_TEMPERATURE` | — |
| `HeartRateRecord` | series | samples: `beatsPerMinute` | `BPM_AVG`, `BPM_MAX`, `BPM_MIN`, `MEASUREMENTS_COUNT` | `READ_HEART_RATE` / `WRITE_HEART_RATE` | — |
| `HeartRateVariabilityRmssdRecord` | instantaneous | `heartRateVariabilityMillis` | — | `READ_HEART_RATE_VARIABILITY` / `WRITE_HEART_RATE_VARIABILITY` | — |
| `OxygenSaturationRecord` | instantaneous | `percentage` | — | `READ_OXYGEN_SATURATION` / `WRITE_OXYGEN_SATURATION` | — |
| `RespiratoryRateRecord` | instantaneous | `rate` | — | `READ_RESPIRATORY_RATE` / `WRITE_RESPIRATORY_RATE` | — |
| `RestingHeartRateRecord` | instantaneous | `beatsPerMinute` | `BPM_AVG`, `BPM_MAX`, `BPM_MIN` | `READ_RESTING_HEART_RATE` / `WRITE_RESTING_HEART_RATE` | — |
| `SkinTemperatureRecord` | series | `baseline`; `deltas`; `measurementLocation`; samples: `delta` | `TEMPERATURE_DELTA_AVG`, `TEMPERATURE_DELTA_MAX`, `TEMPERATURE_DELTA_MIN` | `READ_SKIN_TEMPERATURE` / `WRITE_SKIN_TEMPERATURE` | FEATURE_SKIN_TEMPERATURE |

### Cycle tracking

| Record | Kind | Main fields | Aggregates | Read / write permission | Gate |
|---|---|---|---|---|---|
| `BasalBodyTemperatureRecord` | instantaneous | `measurementLocation`; `temperature` | — | `READ_BASAL_BODY_TEMPERATURE` / `WRITE_BASAL_BODY_TEMPERATURE` | — |
| `CervicalMucusRecord` | instantaneous | `appearance`; `sensation` | — | `READ_CERVICAL_MUCUS` / `WRITE_CERVICAL_MUCUS` | — |
| `IntermenstrualBleedingRecord` | instantaneous | — | — | `READ_INTERMENSTRUAL_BLEEDING` / `WRITE_INTERMENSTRUAL_BLEEDING` | — |
| `MenstruationFlowRecord` | instantaneous | `flow` | — | `READ_MENSTRUATION` / `WRITE_MENSTRUATION` | — |
| `MenstruationPeriodRecord` | interval | — | — | `READ_MENSTRUATION` / `WRITE_MENSTRUATION` | — |
| `OvulationTestRecord` | instantaneous | `result` | — | `READ_OVULATION_TEST` / `WRITE_OVULATION_TEST` | — |
| `SexualActivityRecord` | instantaneous | `protectionUsed` | — | `READ_SEXUAL_ACTIVITY` / `WRITE_SEXUAL_ACTIVITY` | — |
| `MenstrualCyclePhaseRecord` | local-date | `date`; `phase`; `dayOfCycle` (day) | — | `READ_MENSTRUAL_CYCLE_PHASE` / `WRITE_MENSTRUAL_CYCLE_PHASE` | framework only, Android 17 (API 37) / U ext 22 |

### Wellness

| Record | Kind | Main fields | Aggregates | Read / write permission | Gate |
|---|---|---|---|---|---|
| `MindfulnessSessionRecord` | interval | `mindfulnessSessionType`; `notes`; `title` | `MINDFULNESS_DURATION_TOTAL` | `READ_MINDFULNESS` / `WRITE_MINDFULNESS` | FEATURE_MINDFULNESS_SESSION |
| `SymptomRecord` | interval | `temporalType`; `date`; `symptomType`; `severity`; `count` (occurrences); `notes` | — | `READ_SYMPTOM_<TYPE>` / `WRITE_SYMPTOM_<TYPE>` | framework only, Android 17 (API 37) / U ext 21 |

## Special permissions (not tied to one type)

| Permission | What it unlocks | Gate or minimum |
|---|---|---|
| `READ_HEALTH_DATA_IN_BACKGROUND` | Reads while the app is in the background | `FEATURE_READ_HEALTH_DATA_IN_BACKGROUND`; framework API 35 / U ext 13 |
| `READ_HEALTH_DATA_HISTORY` | Data older than 30 days before the first grant | `FEATURE_READ_HEALTH_DATA_HISTORY`; API 35 / U ext 13 |
| `WRITE_EXERCISE_ROUTE` (singular) | Writing a GPS route on an exercise session | — |
| `READ_EXERCISE_ROUTES` (plural) | Reading other apps' routes without a prompt for each session | Granted only in Settings or through `ExerciseRouteRequestContract`; background reads of other apps' routes still return `ConsentRequired` |
| `READ_MEDICAL_DATA_*` (12) and `WRITE_MEDICAL_DATA` | Medical records (FHIR) | `FEATURE_PERSONAL_HEALTH_RECORD` |
| `START_ONBOARDING` | Lets Health Connect launch your onboarding activity (Android 14+) | API 36.1 / ext 19 (framework) |
| `WRITE_DEVICE_UDI` | Writing a medical device's UDI-DI on `Device` (a normal, install-time permission) | API 37.1 / U ext 23 |

## Pitfalls by area

### Steps, distance, calories

- **Calories:**
  - `ActiveCaloriesBurned` **excludes** basal metabolic rate, and `TotalCaloriesBurned` **includes** it. **Never add the two together.**
  - For "calories burned today", aggregate `TotalCaloriesBurned.ENERGY_TOTAL`.
  - Whether Health Connect fills total calories from BMR when no app writes them is **unverified** (it's not stated on any page we read).
- **Steps:**
  - `StepsRecord.count` must be 1–1,000,000. **Zero is invalid**, so a step-free span has no record at all.
  - Steps cadence has **no permission of its own**: it uses `READ_STEPS`/`WRITE_STEPS`. Cycling pedalling cadence uses the **exercise** permissions.
  - Since June 2026, steps the phone counts itself have a per-app synthetic `dataOrigin` instead of `android` ([api.md §4](api.md#4-reading)).
- **Interval totals:** steps, distance, floors, elevation, hydration and wheelchair pushes are amounts **for that span**, not running totals. Overlap between apps is why you aggregate. Health Connect deduplicates only the Activity and Sleep categories by the user's app priority; other types are summed across every source ([api.md §5](api.md#5-aggregation)).

### Exercise sessions

- **Contents:** `ExerciseSessionRecord` has a type (61 `EXERCISE_TYPE_*` values; segments have 68 `EXERCISE_SEGMENT_TYPE_*`), title, notes, `segments`, `laps` and an optional route. It may link to a `plannedExerciseSessionId`.
- **Segments and laps:**
  - They must sit **inside** the session and **must not overlap** each other.
  - Each segment type must be **compatible** with the session type; check with `ExerciseSegment.isSegmentTypeCompatibleWithSessionType` (added in 1.2.0-alpha06).
  - No page publishes the full compatibility table.
- **Strength-training detail:**
  - `ExerciseSegment.repetitions` dates from 1.1.0.
  - `weight`, `setIndex` and `rateOfPerceivedExertion` (segment and session RPE, 0–10) are newer: 1.2.0-alpha03, behind **`FEATURE_EXERCISE_SESSION_IMPROVEMENTS`**.
  - This is the closest Health Connect comes to logging sets.
- **Routes:**
  - You write a route by passing `exerciseRoute` to the session constructor (this needs `WRITE_EXERCISE_ROUTE`).
  - You read it back as `exerciseRouteResult`, which is `Data`, `NoData` or `ConsentRequired`.
  - **Updating a session without a route deletes the stored route** if your app holds the write-route permission.
- **Types that come with a session** (heart rate, speed, power, cadence, distance, calories) are **separate records** over the same time span, not fields of the session. Join them by time and `dataOrigin`.
- **Exercise type 0:** the guide lists `EXERCISE_TYPE_UNKNOWN`, but the reference names value 0 `EXERCISE_TYPE_OTHER_WORKOUT`. Some int values are missing because types were removed in 1.0.0-alpha11.
- **Planned sessions:** `PlannedExerciseSessionRecord` (training plans, behind `FEATURE_PLANNED_EXERCISE`) holds blocks → steps, each with completion goals and performance targets. `completedExerciseSessionId` links a plan to the workout that carried it out.

### Sleep

- **Stages:**
  - `SleepSessionRecord.stages` is a nested list.
  - There are **8 stage values:** unknown, awake, sleeping, out of bed, light, deep, REM and awake in bed.
  - Stages lie inside the session, may leave gaps and **must not overlap**.
  - The separate `SleepStageRecord` type was removed in 1.1.0-alpha07.
- **Related data:** heart rate, SpO₂ and respiratory rate during sleep are separate records.
- **Duplicates:** sleep sessions from several apps (a watch, a ring, the phone) are deduplicated **only inside aggregation**, by the user's app priority. Raw reads return every app's session. See best-practices.md for merging.

### Vitals

- **Blood pressure:**
  - Systolic is valid up to 200 mmHg and diastolic up to 180; both rise to **300 on SDK ext 17+**, and Android 14+ validates on the platform.
  - `measurementLocation` is left or right wrist or upper arm. `bodyPosition` is standing, sitting, lying or reclining.
  - Out-of-range values make the constructor throw.
- **Body temperature:** body and basal temperature use an 11-value location enum. Skin temperature has its own 4-value enum, and stores **deltas from a baseline**, not absolute readings.
- **Heart rate and resting heart rate:** `HeartRateRecord` is a series; resting heart rate is a separate, usually once-a-day, instantaneous record.
- **HRV:** `HeartRateVariabilityRmssdRecord` is RMSSD in milliseconds. Other HRV measures aren't stored.
- **SpO₂ and respiratory rate:** both are instantaneous **spot values**. There's no SpO₂ series type, so "live SpO₂ during a workout" means many instantaneous records, or a BLE stream (see devices-live.md).
- **Blood glucose:** fields include specimen source, meal type and relation to meal. The guide calls these enums mandatory, but the constructors default them to UNKNOWN.

### Nutrition and hydration

- **NutritionRecord fields:** about 40 optional nutrients (mass), plus `energy`, `energyFromFat`, `name` and `mealType`. There are **42 `*_TOTAL` aggregates**.
- **Ranges:** micronutrients 0–100 g; macros up to 100,000 g.
- **Water** isn't a nutrition field; write it as `HydrationRecord` (a volume over an interval).
- **Old bug:** early Android 14 builds returned empty nutrient fields as `Double.MIN_VALUE` (fixed in 1.1.0-alpha05). Treat tiny values as absent.

### Body measurement

- **Weight** is the only body type with min, max and avg aggregates besides height. For body fat %, lean mass, bone mass and body-water mass, read the raw records and pick the latest.
- **Duplicates:** a smart scale usually writes weight, body fat and the others at the **same instant**, so match them up by time and `dataOrigin`.

### Newer framework-only types (Android 17)

- **Alcohol:** `AlcoholConsumptionRecord` has 19 beverage types, serving volume, ABV and notes.
- **Symptoms:**
  - `SymptomRecord` has 59 symptom types, plus severity, count and notes.
  - **Each symptom has its own permission** (for example `READ_SYMPTOM_COUGH`), and there's no "all symptoms" permission.
  - A time-range read **silently skips** symptom types you weren't granted.
- **Cycle phase:** `MenstrualCyclePhaseRecord` (follicular or luteal, optional day of cycle) is a local-date record.
- **Availability:** none of these has an aggregate or a developer guide yet. They're listed as new in Google Play's policy.

## Medical records (FHIR)

- **Status:**
  - Experimental (`@ExperimentalPersonalHealthRecordApi`).
  - Gated by `FEATURE_PERSONAL_HEALTH_RECORD`, from library 1.1.0-beta02.
- **Data model:**
  - An app creates a `MedicalDataSource` (FHIR base URI, display name, FHIR version **R4 or R4B**).
  - It upserts `MedicalResource`s that wrap raw FHIR JSON.
  - Health Connect sorts resources into **12 categories**, each with its own read permission: vaccines, allergies, pregnancy, social history, vital signs, lab results, conditions, procedures, medications, personal details, practitioner details, visits.
- **Permissions:** one write permission covers all of them.
- **Limits:**
  - one person per store;
  - there's no changes API yet;
  - Observations outside the mapped categories are dropped.
- **Nokaru:** out of scope; listed for completeness.

## Gaps and conflicts

- **First versions:** the release notes don't give the first Jetpack version of the original types. They predate `1.0.0-alpha03` (2022, old artifact `androidx.health:health-connect-client`). The reference's "Added in" tags restart at 1.1.0, so the JSON follows the release notes.
- **Route permission spelling:** the data-types guide spells it `READ_EXERCISE_ROUTE`; both references say **`READ_EXERCISE_ROUTES`**. Use the plural.
- **Wrong feature flag:** the exercise-routes guide tells you to check `FEATURE_PLANNED_EXERCISE`, which looks like a copy error. Routes have no feature flag.
- **"Mandatory" fields:** the guide lists several enum fields as mandatory, but the constructors default them to UNKNOWN.
- **No compatibility table** of segment type vs session type is published.
- **Framework-only types:** the reference pages show getters only, with no ranges or aggregates.
- **Removed exercise types** from 2022 (ExerciseEvent, ExerciseRepetitions, SwimmingStrokes, HipCircumference, WaistCircumference and others) aren't catalogued.

## Sources (all checked 2026-11-30)

| Key | Source |
|---|---|
| s1 | Jetpack records package and each record class: https://developer.android.com/reference/kotlin/androidx/health/connect/client/records/package-summary |
| s2 | Data types guide: https://developer.android.com/health-and-fitness/health-connect/data-types |
| s3 | `HealthPermission` (Jetpack): https://developer.android.com/reference/kotlin/androidx/health/connect/client/permission/HealthPermission |
| s4 | Jetpack release notes: https://developer.android.com/jetpack/androidx/releases/health-connect |
| s5 | `HealthConnectFeatures`: https://developer.android.com/reference/kotlin/androidx/health/connect/client/HealthConnectFeatures |
| s6 | Feature availability: https://developer.android.com/health-and-fitness/health-connect/features/availability |
| s7 | Framework datatypes package: https://developer.android.com/reference/android/health/connect/datatypes/package-summary |
| s8 | Old `androidx.health` release notes: https://developer.android.com/jetpack/androidx/releases/health |
| s9 | `HealthPermissions` (framework): https://developer.android.com/reference/android/health/connect/HealthPermissions |
| s10 | Framework `SymptomRecord`, `AlcoholConsumptionRecord`, `MenstrualCyclePhaseRecord` pages under s7 |
| s11 | Medical records guides: https://developer.android.com/health-and-fitness/health-connect/medical-records |
| s12 | Exercise routes, read data and sleep sessions guides: https://developer.android.com/health-and-fitness/health-connect/features/exercise-routes |
| s13 | Get started: https://developer.android.com/health-and-fitness/health-connect/get-started |
| s14 | Availability: https://developer.android.com/health-and-fitness/health-connect/availability |
| s15 | Google Play health permissions policy: https://support.google.com/googleplay/android-developer/answer/12991134 |

Each record in the JSON lists the source keys behind it.
