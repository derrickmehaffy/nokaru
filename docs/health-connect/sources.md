# Who writes what to Health Connect

This file covers which apps and devices write which Health Connect record types, at what granularity and delay, and the quirks that bite readers. The data is **[sources.json](sources.json)**: one entry per source, with the record types written and read, granularity, latency, quirks and dated references.

Checked **2026-11-30**. Vendors change their integrations often, so re-check before relying on a row.

## How much to trust each row

| Confidence | Meaning | Count |
|---|---|---|
| **vendor-doc** | The vendor's own help or developer page says it | 13 |
| **google-doc** | Google's documentation or help centre says it | 5 |
| **community** | Only forums, press or third-party integrators say it | 6 |
| **unverified** | No statement found; the entry records what's known and what's missing | 13 |

- **Mixed entries:** a row can be vendor-doc overall but still carry community quirks; each quirk says where it came from.
- **Class names:** where a vendor lists categories ("heart rate", "sleep") instead of record classes, the Health Connect class names are **our mapping**. Samsung is the only vendor that names the classes itself.
- **Blocked pages:** some vendor pages refused automated reading (Garmin, Withings, WHOOP, MyFitnessPal, Cronometer support). For those, the entry relies on press quotes, search excerpts or the vendor's blog, and says so.

## At a glance

✓ means the source is documented or reported to write that kind of data (✓? reported by third parties only; ? named in press, unconfirmed), not that it's complete or frequent; read the entry. Blank means not documented, which isn't the same as "doesn't".

| Source | Confidence | Steps | HR | Sleep | Workouts | Calories | Weight/body | BP | SpO₂ | Nutrition | Glucose |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [Samsung Health](#samsung-health) | vendor-doc | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| [Google Fit](#google-fit) | google-doc |  |  |  |  |  |  |  |  |  |  |
| [Google Health app (formerly Fitbit app)](#google-health-app-formerly-fitbit-app) | google-doc | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |  |  | ✓ | ✓ |
| [Health Connect on-device step counting](#health-connect-on-device-step-counting) | google-doc | ✓ |  |  |  |  |  |  |  |  |  |
| [Health Connect platform (merge and priority)](#health-connect-platform-merge-and-priority) | google-doc |  |  |  |  |  |  |  |  |  |  |
| [Oura](#oura) | vendor-doc | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |  |  |  |  |
| [Garmin Connect](#garmin-connect) | community | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |  |  |  |  |
| [WHOOP](#whoop) | community |  |  |  |  |  |  |  |  |  |  |
| [Polar Flow](#polar-flow) | vendor-doc | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |  | ✓ |  |  |
| [Withings](#withings) | unverified |  |  |  |  |  |  |  |  |  |  |
| [Strava](#strava) | vendor-doc |  |  |  | ✓ | ✓ |  |  |  |  |  |
| [Peloton](#peloton) | google-doc |  |  |  | ✓ |  |  |  |  |  |  |
| [Zwift](#zwift) | unverified |  |  |  |  |  |  |  |  |  |  |
| [Apple Health to Android bridges](#apple-health-to-android-bridges) | unverified |  |  |  |  |  |  |  |  |  |  |
| [Health Sync (Android)](#health-sync-android) | community |  |  |  |  |  |  |  |  |  |  |
| [MyFitnessPal](#myfitnesspal) | vendor-doc |  |  |  | ✓ |  |  |  |  | ✓ |  |
| [Cronometer](#cronometer) | vendor-doc |  | ✓ |  |  |  | ✓ | ✓ | ✓ | ✓ | ✓ |
| [MacroFactor](#macrofactor) | vendor-doc |  |  |  |  |  | ✓ |  |  | ✓ |  |
| [Mi Fitness](#mi-fitness) | community |  |  |  |  |  |  |  |  |  |  |
| [Huawei Health](#huawei-health) | unverified |  |  |  |  |  |  |  |  |  |  |
| [Zepp (Amazfit)](#zepp-amazfit) | community | ✓ | ✓ | ✓ | ✓? | ✓ | ✓ | ? |  |  |  |
| [COROS](#coros) | unverified |  |  |  |  |  |  |  |  |  |  |
| [Suunto](#suunto) | unverified |  |  |  |  |  |  |  |  |  |  |
| [Wahoo](#wahoo) | unverified |  |  |  |  |  |  |  |  |  |  |
| [Kinomap](#kinomap) | unverified |  |  |  |  |  |  |  |  |  |  |
| [iFit (NordicTrack, ProForm)](#ifit-nordictrack-proform) | vendor-doc |  |  |  |  |  |  |  |  |  |  |
| [Concept2 ErgData](#concept2-ergdata) | unverified |  |  |  |  |  |  |  |  |  |  |
| [Hevy](#hevy) | community |  |  |  | ✓ | ✓ |  |  |  |  |  |
| [Strong](#strong) | unverified |  |  |  |  |  |  |  |  |  |  |
| [StrongLifts](#stronglifts) | vendor-doc |  |  |  | ✓ | ✓ | ✓ |  |  |  |  |
| [OMRON connect](#omron-connect) | unverified |  |  |  |  |  |  |  |  |  |  |
| [Renpho Health](#renpho-health) | unverified |  |  |  |  |  |  |  |  |  |  |
| [eufyLife](#eufylife) | vendor-doc |  |  |  |  |  | ✓ |  |  |  |  |
| [Dexcom](#dexcom) | vendor-doc |  |  |  |  |  |  |  |  |  | ✓ |
| [FreeStyle Libre (LibreLink / Libre app)](#freestyle-libre-librelink--libre-app) | unverified |  |  |  |  |  |  |  |  |  |  |
| [Gadgetbridge](#gadgetbridge) | vendor-doc | ✓ | ✓ |  |  | ✓ |  |  | ✓ |  | ✓ |
| [FitnessSyncer](#fitnesssyncer) | vendor-doc |  |  |  |  |  |  |  |  |  |  |

## Patterns

### Who writes a real heart-rate series

| Pattern | Sources |
|---|---|
| **All-day series** | Samsung Health (watch HR is delayed to save battery), Oura (about 1-minute HR) and Gadgetbridge (whatever the band records). |
| **Workouts only** | Polar. Garmin writes HR for activities and in its wellness data, but doesn't document the resolution. |
| **Sparse** | Google Health (formerly the Fitbit app) can write HR, but users report Pixel Watch HR arriving as **a few samples an hour** (community). Don't assume a Fitbit or Pixel user has a usable all-day HR curve in Health Connect. |
| **Summaries, no HR** | Strava (time, distance and calories, **GPS activities only**), Peloton, Hevy and StrongLifts. Expect an `ExerciseSessionRecord` plus calories and distance. Sets, reps and loads stay inside the gym apps. |

### Totals and odd shapes

- **Samsung steps in one record:** community reports say Samsung Health writes steps as **one 00:00–23:59 record per day**. That removes hourly detail and defeats Health Connect's per-interval priority dedupe.
- **Polar:** describes "daily steps".
- **Profile values posing as measurements:** Polar re-writes height, weight, resting HR and VO₂ max **from the profile**.

### Directions of flow

| Direction | Sources |
|---|---|
| **Write-only** | Garmin (refuses inbound data), Dexcom, Zepp (reported) |
| **Two-way** | Samsung Health, Oura, Google Health, Cronometer, MacroFactor, MyFitnessPal and WHOOP; Strava reads weight. |
| **Hubs** | Samsung Health and Google Health re-publish their own devices' data and also read other apps'. |
| **Bridges** | Health Sync and FitnessSyncer re-write closed ecosystems (Huawei, WHOOP, Withings) under **their own package name**, which hides the original source. |

### No native Health Connect link found

- **Missing:** iFit, NordicTrack and ProForm (Google Fit and Strava only); Huawei Health (bridges only); OMRON (Google Fit only); FreeStyle Libre (LibreView cloud only); Concept2 ErgData (iOS Apple Health only).
- **Fallback:** for gym machines from these brands, the realistic Android route is either Strava (summary only) or reading the machine live over FTMS ([devices-live.md](devices-live.md)).

### Changes in 2026

- **Google Health:** the Fitbit app became the **Google Health** app (announced 7 May 2026; Fitbit stays as the hardware brand).
- **Google Fit:** its APIs are deprecated in 2026, with Fit users promised a move to Google Health later in 2026. No shutdown date has been announced.
- **Withings:** accounts created from **13 Oct 2026** need a paid Withings+ plan for third-party sync, Health Connect included (press and a Withings forum notice; the support page couldn't be read).
- **Phone steps:** phone-counted steps changed `dataOrigin` in **June 2026** ([api.md §4](api.md#4-reading)).

## Biggest duplication risks

1. **Steps.** Possible writers:
   - the phone itself (Android 14+, which switches on when **any** app is granted `READ_STEPS`, including yours);
   - Samsung Health and Google Health;
   - Garmin, Oura, Polar and Mi Fitness;
   - bridges.

   Only `aggregate()` applies the user's priority. Summing raw records double-counts, and Samsung's whole-day record can defeat the merge even for `aggregate()`.
2. **Sleep.** A ring plus a watch (for example Oura with a Galaxy Watch, or a Galaxy Ring with a watch) gives **two overlapping sessions with different stages**. Aggregation dedupes sleep *duration* by priority. Raw sessions need your own merge (best-practices.md).
3. **Workouts.** One ride can arrive three or four times: from the device app (Garmin or Polar), from Strava's re-upload, from Peloton, and from the watch worn during the class.
4. **Calories.** Definitions differ by writer. Oura writes **active only**, others write **total**, and Samsung writes calories **only for exercise sessions**. Never mix `Active` and `Total` across sources.
5. **Echo loops.** Two-way apps (Cronometer, Oura, MacroFactor, Samsung Health) can read a reading and write it back under their own origin. Two of them, or one plus a bridge, can multiply weight, heart-rate, glucose or nutrition entries. Samsung Health can also re-write Dexcom glucose.
6. **Bridges on top of a native link.** If a bridge (Health Sync) is enabled for a vendor that already writes natively, everything is doubled.

How to deal with each of these is in best-practices.md.

## What's in it for Nokaru

| Need | Best sources |
|---|---|
| **Steps** | Plentiful. Use `aggregate`, and keep the read unfiltered so the phone's own steps are included. |
| **Weight** | Weight comes from scales through vendor apps (eufy and Withings, the latter now paid for new accounts), from Samsung Health, or from nutrition apps that echo it. |
| **Gym workouts** | Arrive as **summaries without sets** (Hevy, StrongLifts) or not at all. Set-level data in Health Connect is new and gated ([record-types.md](record-types.md)). |
| **Live cardio-machine data** | Machine brands rarely write to Health Connect, so FTMS over BLE is the dependable route. |

## Checking a source on a phone

Use this on a device to confirm what an app actually writes, because vendors rarely publish it. The menu names are those of the Android 14+ Health Connect settings and can differ slightly by phone.

1. **Open Health Connect:** Settings › Security & privacy › Privacy › **Health Connect** (or search "Health Connect" in Settings).
2. **See what the app may write:** **App permissions** › the app (for example *Zepp*). The **Allowed to write** list is the app's actual Health Connect scope. Note which of these are on: Exercise, Heart rate, Steps, Distance, Active calories burned, Total calories burned, Sleep.
3. **Make some data:** in the vendor app, record a short workout by hand (for example 10 minutes of indoor cycling or strength), then open the vendor app and sync. For Zepp, pull down on the home screen.
4. **Find the session:** Health Connect › **Data and access** (or *Browse data*) › **Activity** › **Exercise**. Open the newest entry. Check:
   - **the source app** shown on the entry;
   - **the exercise type** it was saved as (for example "Biking, stationary", "Strength training", "Other workout");
   - **its start and end times** against the workout.
5. **Heart rate:** Data and access › **Vitals** › **Heart rate**, for the same window. Note the source, and roughly how many readings there are per minute during the workout (dense) versus outside it (sparse).
6. **Calories and distance:** Activity › **Active calories burned**, **Total calories burned** and **Distance**. See which ones the app wrote for that window, if any.
7. **Sleep:** after a night, **Sleep**. Check the source, the session times, and whether stages (light, deep, REM, awake) are present.
8. **Timing:** note how long after the workout ended the entries appeared, and whether opening the vendor app made them appear.
9. **Duplicates:** if two apps show the same workout or steps (for example Samsung Health and Zepp), check **Data sources and priority** (Manage data › Data sources and priority) and set the app you want first for Activity and Sleep.

**Heart rate during a gym session** (for [strength-hr.md](strength-hr.md)):

10. **Two sessions to compare:**
    - **(a)** a gym session **with** a workout started in the vendor app (for Zepp, "Strength training" from the Zepp app's workout screen);
    - **(b)** a stretch of lifting or walking **without** a started workout.

    Wear the band on the **upper arm** for lifting, if it supports it, and note the time of each set.
11. **Count samples per minute:** after syncing, open **Vitals › Heart rate** for each window. Note:
    - the source app;
    - roughly how many readings fall in one minute: about one every second, every 5–10 seconds, or once a minute;
    - whether the readings during (a) are denser than during (b).
12. **Check the peaks and drops:** see whether set peaks and the drops during rests are visible (several readings inside a 30–60 s set). If there's only about one reading a minute, per-set heart rate from Health Connect isn't feasible: note it.
13. **Recovery types:** look for **Resting heart rate** and **Heart rate variability** under Vitals, and note whether Zepp writes them.

Record the results in that source's entry below, with the date and the app versions, and change "unverified" to "device-checked".

## Every source

### Samsung Health

**Vendor:** Samsung · **Devices:** Galaxy Watch, Galaxy Ring, Galaxy phone (pedometer), Samsung Health manual entries · **Confidence:** vendor-doc

- **Writes:** StepsRecord; BloodGlucoseRecord; OxygenSaturationRecord; BloodPressureRecord; ExerciseSessionRecord; TotalCaloriesBurnedRecord; DistanceRecord; HeartRateRecord; PowerRecord; SpeedRecord; Vo2MaxRecord; NutritionRecord; SleepSessionRecord (with stages); WeightRecord; BodyFatRecord; BasalMetabolicRateRecord; HeightRecord
- **Reads:** Samsung says other apps can insert data into Samsung Health through Health Connect (activity, heart rate, sleep given as examples); the full read list is not published
- **Granularity:** Mixed. Heart rate is written as a series (continuous watch HR plus exercise HR). Calories, distance, power, speed and VO2max come only from exercise sessions, not all-day activity. Community reports say daily steps arrive as one record spanning the whole day.
- **Latency:** Samsung says it writes to Health Connect as soon as data is created or changed in the phone app. Galaxy Watch data reaches the phone on Samsung's battery-driven schedule: on reconnect, or when the user opens or pulls down the Samsung Health home screen. Continuous watch HR is delayed on purpose; manual HR readings sync at once.
- **Quirks:**
  - vendor-doc: the 'activity tracker' data (all-day active time and calories) is not synced to Health Connect; only exercise-linked calories and distance are
  - vendor-doc: Samsung Cloud sync must be on, and the synced scope 'can be changed depending on the Samsung Health version'
  - vendor-doc: watch data reaches Health Connect only through the phone app; Health Connect does not run on the watch
  - community: steps written as a single 00:00-23:59 interval per day, which defeats Health Connect's per-interval priority de-duplication and removes hourly detail
  - community: frequent reports that steps stop being written, or Samsung Health stops reading from Health Connect, until the sync toggle is turned off and on
  - community (Health Sync developer): since 2020 Samsung does not let partner apps write steps into Samsung Health, so steps from other sources never reach it
  - Samsung Health is the de-facto hub on Galaxy phones: it re-publishes data from Galaxy Watch, Galaxy Ring and anything it imported, so it is often a second writer of the same steps, sleep and heart rate
  - vendor-doc (2026-12-01): a Galaxy Watch's automatic workout detection needs **10 minutes** of sustained activity, and covers walking, running, cycling and a few others. **Cycling isn't auto-detected on Galaxy Watch4 and Watch5.** A stationary-bike session usually comes from a workout **started by hand** in Samsung Health (indoor cycling or exercise bike), on the watch or the phone; an indoor bike in "Outdoor cycling" mode pauses for lack of GPS movement (community)
  - not every bike session is an exercise session: Health Connect's own phone step counting (Android 14+) writes steps, distance and active calories, **never** an `ExerciseSessionRecord`. A pedalling session with no started workout shows up at most as minutes of steps or calories
- **Notes:** The mapping table is from Samsung's developer blog, dated Feb 2025. Sync has existed since Samsung Health 6.22.5 (Oct 2022). The record names are Samsung's own, not inferred. No vendor statement on regional limits.
- **Sources (checked 2026-11-30):** [vendor-doc](https://developer.samsung.com/health/blog/en/accessing-samsung-health-data-through-health-connect); [vendor-doc](https://developer.samsung.com/health/health-connect-faq.html); [community](https://community.samsung.com/us/conversations/Galaxy-Ring/Samsung-Health-Steps-Timestamp-in-Health-Connect/us_3154581); [community](https://forum.developer.samsung.com/t/samsung-health-not-writing-steps-to-health-connect/23284)

### Google Fit

**Vendor:** Google · **Devices:** Android phone sensors, Wear OS watches (legacy), apps that wrote to the Fit APIs · **Confidence:** google-doc

- **Writes:** Not specified by Google: the help page says only that Fit can read and edit Health Connect data once allowed
- **Reads:** Not specified: Fit shows Health Connect data on its dashboards
- **Granularity:** Not documented.
- **Latency:** Not documented. The user turns sync on with 'Sync Fit with Health Connect' in Fit settings.
- **Quirks:**
  - google-doc: the Google Fit APIs, including the REST API, are deprecated in 2026, and new developer sign-ups closed on 1 May 2024; the REST API has no direct replacement
  - community/news: in May 2026 Google said Fit users will be invited later in 2026 to move their history into the Google Health app; no app shutdown date had been announced as of these reports
  - google-doc: deleting Fit data removes the past data Fit wrote to Health Connect, but apps that already copied it keep their copies
  - many vendors (iFit, Eufy, Wahoo, Omron) still describe 'Google Fit' as their Android route; check each one for a real Health Connect path
- **Notes:** Treat Fit as a legacy source that is being retired. It may still write old-style phone step and activity data on devices where it is installed and syncing.
- **Sources (checked 2026-11-30):** [google-doc](https://developer.android.com/health-and-fitness/guides/health-connect/migrate/migration-faq); [google-doc](https://support.google.com/fit/answer/12830119?hl=en); [community](https://9to5google.com/2026/05/07/google-fit-shut-down-health-replacement-migration-tool-coming/)

### Google Health app (formerly Fitbit app)

**Vendor:** Google · **Devices:** Fitbit trackers and watches, Pixel Watch, Fitbit Ace LTE · **Confidence:** google-doc

- **Writes:** StepsRecord; SpeedRecord; StepsCadenceRecord; Vo2MaxRecord; FloorsClimbedRecord; DistanceRecord; ElevationGainedRecord; ExerciseSessionRecord (with ExerciseRoute); TotalCaloriesBurnedRecord; BodyTemperatureRecord; SleepSessionRecord (with stages); SkinTemperatureRecord; BloodGlucoseRecord; HeartRateRecord; HeartRateVariabilityRmssdRecord; RespiratoryRateRecord; RestingHeartRateRecord; WeightRecord; BodyFatRecord; HydrationRecord; NutritionRecord; MenstruationPeriodRecord; MenstruationFlowRecord; IntermenstrualBleedingRecord; Medical records (FHIR, 12 categories)
- **Reads:** StepsRecord; Vo2MaxRecord; FloorsClimbedRecord; ActiveCaloriesBurnedRecord; DistanceRecord; ExerciseSessionRecord; TotalCaloriesBurnedRecord; BodyTemperatureRecord; SleepSessionRecord; SkinTemperatureRecord; BloodGlucoseRecord; HeartRateRecord; HeartRateVariabilityRmssdRecord; OxygenSaturationRecord; RespiratoryRateRecord; RestingHeartRateRecord; WeightRecord; BodyFatRecord; HydrationRecord; NutritionRecord; MindfulnessSessionRecord; MenstruationPeriodRecord; MenstruationFlowRecord; IntermenstrualBleedingRecord; CervicalMucusRecord; OvulationTestRecord; SexualActivityRecord; Medical records (FHIR)
- **Granularity:** Not stated by Google. Community reports say heart rate reaches Health Connect as sparse samples, one or two an hour or fewer, not the watch's full series.
- **Latency:** Starts with the most recent data and shows a 'Synced N min ago' status, with a manual Sync button. Background and historical access are separate permissions.
- **Quirks:**
  - google-doc: Fitbit app renamed Google Health from 19 May 2026; Fitbit stays as the hardware brand
  - google-doc: requires Android 9+ and an adult Google Account (Fitbit accounts had to migrate)
  - google-doc: oxygen saturation is readable but not on the write list
  - community: heart rate written to Health Connect at much lower resolution than recorded (Pixel Watch 3 user: about 26 samples in a day)
  - community: Pixel 10 Pro report of exercise and resting HR not syncing to Health Connect while steps, distance and calories did
  - the Today tab can show Health Connect data for steps, calories, distance, floors and exercise, so it is both a reader and a writer of steps
- **Notes:** Google's help page gives category names such as 'Heart rate variability' and 'Periods'. Their mapping to Health Connect record class names here is mine. The old Fitbit help URL now redirects to the Google Health page.
- **Sources (checked 2026-11-30):** [google-doc](https://support.google.com/googlehealth/answer/14506680); [google-doc](https://support.google.com/googlehealth/answer/17068213); [google-doc](https://blog.google/products-and-platforms/products/google-health/google-health-app/); [community](https://community.fitbit.com/t5/Third-Party-Integrations/Fitbit-Heart-Rate-not-transferred-to-Health-Connect-at-full-resolution/td-p/5661084); [community](https://community.fitbit.com/t5/Android-App/Sync-Failure-to-Health-Connect-Pixel-10-Pro/td-p/5780092)

### Health Connect on-device step counting

**Vendor:** Google (Android platform) · **Devices:** Any Android 14+ phone with SDK extension 20+ · **Confidence:** google-doc

- **Writes:** StepsRecord
- **Granularity:** Raw series from TYPE_STEP_COUNTER, batched and written no more often than once a minute.
- **Latency:** Near-real-time, in batches of at least one minute. Turns on automatically once any app holds READ_STEPS.
- **Quirks:**
  - google-doc: from the June 2026 Health Connect update, phone steps are attributed to a per-app, device-specific synthetic package name (for example com.android.healthconnect.phone.<hash>); older data keeps DataOrigin 'android'. Never hard-code either; use getCurrentDeviceDataSource() (SDK ext 22+)
  - google-doc: phone steps are included in aggregates at the lowest priority by default; users can reorder them or turn off Devices > phone > Steps
  - phone-steps double counting: an app that sums raw StepsRecords instead of calling aggregate() will add phone steps to watch or ring steps for the same minutes
  - activates silently when your own app requests READ_STEPS, so the act of reading can create a new writer
- **Notes:** Google recommends the Recording API on mobile as a fallback for Android 13 and lower.
- **Sources (checked 2026-11-30):** [google-doc](https://developer.android.com/health-and-fitness/health-connect/features/steps); [google-doc](https://support.google.com/android/answer/16786157)

### Health Connect platform (merge and priority)

**Vendor:** Google (Android platform) · **Confidence:** google-doc

- **Granularity:** n/a
- **Latency:** n/a
- **Quirks:**
  - google-doc: 'When multiple apps write the same type of data, that data is merged'. For overlapping step intervals, the app with the higher user-set priority supplies the count
  - google-doc: some apps use the merged aggregate and others read every record and merge it themselves; only the aggregate path honours priority
  - google-doc: a connected app gets the last 30 days plus new data on first grant, and needs a separate permission for older history (medical records excepted)
  - google-doc: deleting data in Health Connect does not delete the copy the writing app keeps
- **Notes:** This is not a writer. It is included because its priority rules decide which writer 'wins'. Google's help page gives only a steps example and doesn't say which other types are priority-merged.
- **Sources (checked 2026-11-30):** [google-doc](https://support.google.com/android/answer/13770384); [google-doc](https://support.google.com/android/answer/13770320)

### Oura

**Vendor:** Oura · **Devices:** Oura Ring Gen3, Oura Ring 4, Oura Ring Gen2 (per localised article) · **Confidence:** vendor-doc

- **Writes:** ActiveCaloriesBurnedRecord; DistanceRecord; ExerciseSessionRecord; StepsRecord; HeightRecord; WeightRecord; SleepSessionRecord; HeartRateRecord; HeartRateVariabilityRmssdRecord
- **Reads:** ActiveCaloriesBurnedRecord; DistanceRecord; ExerciseSessionRecord; PowerRecord; StepsRecord; TotalCaloriesBurnedRecord; Vo2MaxRecord; WeightRecord; BloodPressureRecord; HeartRateRecord
- **Granularity:** Not stated in the help article. Oura's blog describes 1-minute heart rate and sleep with stages.
- **Latency:** No interval stated. Oura says imports can fail unless both Oura and the source app are opened at least once a day before midnight, so the sync is effectively driven by app opens.
- **Quirks:**
  - vendor-doc: needs Gen3 or later with an active membership (Gen2 also listed); Android only; the old Google Fit link is gone
  - vendor-doc: Oura records only active calories, not BMR, so totals differ from other writers
  - vendor-doc: imports may fail with background refresh disabled or battery saver on; check 'Date Added' matches the activity day
  - Oura both reads and writes steps and heart rate, which can create loops with hub apps
- **Notes:** Oura's list uses category names such as 'heart rate variability'; the Health Connect class names here are my mapping.
- **Sources (checked 2026-11-30):** [vendor-doc](https://support.ouraring.com/hc/en-us/articles/10786105824531); [vendor-doc](https://ouraring.com/blog/data-sharing-partner-integrations/)

### Garmin Connect

**Vendor:** Garmin · **Devices:** Garmin watches (Forerunner, fenix, Venu, vivoactive and others), Index scales via Garmin Connect · **Confidence:** community

- **Writes:** ActiveCaloriesBurnedRecord; TotalCaloriesBurnedRecord; CyclingPedalingCadenceRecord; DistanceRecord; ElevationGainedRecord; HeartRateRecord; SpeedRecord; StepsRecord; ExerciseSessionRecord (swim strokes noted); BodyFatRecord; FloorsClimbedRecord; SleepSessionRecord; WeightRecord
- **Granularity:** Activity data is written after a workout. All-day wellness data (steps, heart rate, sleep, floors) is also sent. Series versus summary isn't documented.
- **Latency:** Push-based after Garmin Connect syncs with the watch. Activity data is sent after the workout is saved.
- **Quirks:**
  - one-way only: Garmin will not take any data from Health Connect
  - not shared: running power, running cadence, sweat loss, Body Battery, training load and effect, intensity minutes, endurance score, HRV status; press reports VO2 max is not shared either
  - community: users report intermittent missing step intervals with no later reconciliation
  - opt-in; Garmin was a late adopter (mid-2025)
- **Notes:** The Garmin FAQ URL returned HTTP 403 to automated fetch. The list comes from press coverage that quotes that FAQ (Android Central, 30 Jun 2025). Upgrade to vendor-doc after someone reads the FAQ directly.
- **Sources (checked 2026-11-30):** [vendor-doc](https://support.garmin.com/en-US/?faq=JToBEy0jfe6pIygark2Ui5); [community](https://www.androidcentral.com/wearables/garmin/heres-everything-garmin-will-and-wont-share-with-google-health-connect); [community](https://forums.garmin.com/apps-software/mobile-apps-web/f/garmin-connect-mobile-andriod/442637/android-health-connect---missing-steps-intermittently-during-sync-no-reconciliation/2066799)

### WHOOP

**Vendor:** WHOOP · **Devices:** WHOOP 4.0, WHOOP 5.0 / MG · **Confidence:** community

- **Writes:** Not confirmed. Third-party integrators describe workouts, active energy, heart rate and sleep.
- **Reads:** ExerciseSessionRecord; DistanceRecord; TotalCaloriesBurnedRecord / ActiveCaloriesBurnedRecord; WeightRecord; HeightRecord; BodyFatRecord; LeanBodyMassRecord
- **Granularity:** Unknown.
- **Latency:** Unknown. On activation, WHOOP reportedly imports the previous 30 days of activities.
- **Quirks:**
  - community: a WHOOP support agent reportedly said WHOOP does not write steps to Health Connect
  - community: Recovery and Strain scores are not exported
  - community: deleting an activity in Health Connect does not delete it in WHOOP
  - community: imported fields are not all mapped for every activity type (rowing distance, for example)
  - community: reinstalling the WHOOP app requires re-enabling the integration
- **Notes:** WHOOP's support article is a client-rendered page that would not load for fetching. The import list comes from a community post quoting it (Oct 2025). The export list is unverified.
- **Sources (checked 2026-11-30):** [vendor-doc](https://support.whoop.com/s/article/Google-Health-Integration-For-Android?language=en_US); [community](https://www.community.whoop.com/t/health-connect-fields-on-android-google/14287); [community](https://www.community.whoop.com/t/steps-sync-issue-with-android-health-connect/3702)

### Polar Flow

**Vendor:** Polar · **Devices:** Polar watches and sensors synced through Polar Flow · **Confidence:** vendor-doc

- **Writes:** ActiveCaloriesBurnedRecord; TotalCaloriesBurnedRecord; DistanceRecord; SpeedRecord; ExerciseSessionRecord (with laps); ExerciseRoute; HeartRateRecord (during workouts); OxygenSaturationRecord; SleepSessionRecord (with stages); StepsRecord (daily); HeightRecord; WeightRecord; RestingHeartRateRecord; Vo2MaxRecord
- **Reads:** Not stated
- **Granularity:** Heart rate only during workouts; Polar does not document an all-day HR series. Steps are described as 'daily steps', which is likely a daily total. Height, weight, RHR and VO2max come from the user's physical settings, not measurements.
- **Latency:** Not stated, other than 'provided that you keep the connection active'.
- **Quirks:**
  - vendor-doc (JA page): a September 2025 sync stall was fixed in Flow 6.31.1
  - vendor-doc: weight, height, RHR and VO2max are profile settings, so they may be stale values re-written
  - community (Health Sync developer): Polar does not allow historical data to be pulled
- **Notes:** The list is Polar's, and the Health Connect class names are my mapping of it.
- **Sources (checked 2026-11-30):** [vendor-doc](https://support.polar.com/en/flow-app-health-connect); [vendor-doc](https://support.polar.com/ja/flow-app-health-connect)

### Withings

**Vendor:** Withings · **Devices:** Body / Body+ / Body Comp / Body Scan scales, BPM Connect / BPM Core cuffs, ScanWatch, Sleep Analyzer, Thermo · **Confidence:** unverified

- **Reads:** Withings says other apps' data can sync into the Withings app via Health Connect; types not listed
- **Granularity:** Unknown.
- **Latency:** Unknown.
- **Quirks:**
  - vendor-doc (forum notice) and press: accounts created on or after 13 Oct 2026 need a Withings+ subscription (about $99/yr) for automatic sync to Health Connect and Apple Health; older accounts keep free sync; sources disagree by a day on the cutoff
  - vendor (Android Developers blog, 2023): Withings uses Health Connect both ways and listed activity, weight, ECG and sleep as app data, but gave no record list
  - community: blood pressure to Health Connect is unconfirmed; one guide notes Withings does not publish a category list
- **Notes:** Withings' Health Connect export article exists, but it returned HTTP 403 to fetching, so the record list is unverified. The likely set (weight, body composition, BP, steps, sleep, HR) is not listed here because no source confirms it.
- **Sources (checked 2026-11-30):** [vendor-doc](https://support.withings.com/hc/en-us/articles/27322856325905-Partner-Apps-Health-Connect-Exporting-Withings-data-into-Health-Connect); [vendor-doc](https://support.withings.com/hc/en-us/articles/23104637348241-Partner-Apps-What-is-Health-Connect); [google-doc](https://android-developers.googleblog.com/2023/03/withings-reduces-data-sync-code-with--health-and-fitness-api-health-connect.html); [community](https://www.androidheadlines.com/2026/10/withings-decides-data-syncing-should-be-a-paid-feature.html)

### Strava

**Vendor:** Strava · **Devices:** Strava phone recording, activities uploaded to Strava from other devices · **Confidence:** vendor-doc

- **Writes:** ExerciseSessionRecord; DistanceRecord; TotalCaloriesBurnedRecord / ActiveCaloriesBurnedRecord (calories; which one is not stated)
- **Reads:** WeightRecord
- **Granularity:** Per-activity summary: time, distance and calories only. No heart-rate series or route is documented.
- **Latency:** Not stated. Strava suggests reopening the app or refreshing the feed if an activity is missing, which implies it syncs on app activity.
- **Quirks:**
  - vendor-doc: only GPS-based activities are sent, so indoor and manual activities appear to be excluded
  - Android app only
  - duplication: a Garmin or Polar workout that also uploads to Strava gets written twice (once by the device app, once by Strava)
- **Sources (checked 2026-11-30):** [vendor-doc](https://support.strava.com/hc/en-us/articles/43440435267597-Health-Connect-and-Strava)

### Peloton

**Vendor:** Peloton · **Devices:** Peloton Bike / Tread / Row (via Peloton app), Peloton app classes, Peloton Wear OS watch app (HR) · **Confidence:** google-doc

- **Writes:** ExerciseSessionRecord (workouts); other fields not documented
- **Reads:** Not documented; at launch it reportedly did not import
- **Granularity:** Per-workout. Whether HR series or calories are included is not documented.
- **Latency:** Unknown; presumably after a class ends.
- **Quirks:**
  - google-doc: Google's 2023 case study confirms Peloton shares workouts through Health Connect but gives no record list
  - duplication: a Peloton class recorded on a watch too (Galaxy Watch, Pixel Watch, Garmin) produces two overlapping exercise sessions
- **Notes:** No Peloton help-centre article on Health Connect was found.
- **Sources (checked 2026-11-30):** [google-doc](https://android-developers.googleblog.com/2023/08/health-connect-brings-together-peloton-oura-lifesum-for-deeper-health-and-fitness-insights.html); [community](https://www.pelobuddy.com/?p=15180)

### Zwift

**Vendor:** Zwift · **Devices:** Zwift (Android), Zwift Companion · **Confidence:** unverified

- **Granularity:** Unknown.
- **Latency:** Unknown.
- **Quirks:**
  - Only a third-party SDK vendor (Sahha) claims Zwift supports Health Connect; Zwift's own forums cover only Apple Health
- **Notes:** No Zwift statement found.
- **Sources (checked 2026-11-30):** [community](https://sahha.ai/integrations/in/zwift)

### Apple Health to Android bridges

**Vendor:** various · **Devices:** iPhone / Apple Watch data · **Confidence:** unverified

- **Granularity:** n/a
- **Latency:** n/a
- **Quirks:**
  - No first-party bridge exists: Apple Health is iOS-only and Health Connect is Android-only
  - Health Sync (appyhapps) has an iOS app that syncs Apple Health with cloud services (Garmin, Strava, Oura, Google Health/Fitbit). Its listing does not say it reaches Health Connect, so any path would be indirect: Apple Health -> a cloud service -> that service's Android app -> Health Connect
  - Any such chain re-writes data under the last app's package name, which hides the original source and invites duplicates
- **Notes:** The chain is an inference from the listing. No vendor documents an Apple Health -> Health Connect bridge.
- **Sources (checked 2026-11-30):** [vendor-doc](https://apps.apple.com/app/id6480174471)

### Health Sync (Android)

**Vendor:** appyhapps.nl B.V. · **Devices:** bridges Samsung Health, Huawei Health, Garmin Connect, Polar, Suunto, Fitbit/Google Health, Oura, Strava, Withings and others · **Confidence:** community

- **Writes:** User-selected: steps, sleep (with stages), heart rate, HRV, SpO2, weight, body fat, VO2max, activities with routes, blood glucose, temperature, nutrition (per the iOS listing; Android list not confirmed)
- **Reads:** Same categories, from Health Connect as a source
- **Granularity:** Depends on the source; it copies whatever the source exposes.
- **Latency:** Periodic background sync. History before install is a paid feature.
- **Quirks:**
  - community (listing text): Samsung blocks partner apps from writing steps into Samsung Health
  - community (listing text): Garmin Connect cannot receive data
  - community (listing text): Huawei restricted GPS data for connections made after 31 Jul 2023 (said not enforced yet)
  - the main known route to get Huawei Health data into Health Connect
  - a bridge app re-writes another vendor's data under its own package, so enabling it alongside that vendor's native Health Connect link double-writes steps, sleep and HR
- **Notes:** healthsync.app's own help pages were not reached. The facts come from the developer's store text as mirrored by APKMirror and the iOS listing.
- **Sources (checked 2026-11-30):** [community](https://www.apkmirror.com/apk/appyhapps-nl/health-sync/); [vendor-doc](https://apps.apple.com/app/id6480174471)

### MyFitnessPal

**Vendor:** MyFitnessPal · **Confidence:** vendor-doc

- **Writes:** NutritionRecord (calories eaten; macros per third-party integrator); HydrationRecord; ExerciseSessionRecord (cardio logged in MFP)
- **Reads:** ExerciseSessionRecord; StepsRecord (if Health Connect chosen as steps source); SleepSessionRecord (mobile only); BloodGlucoseRecord (e.g. from Dexcom)
- **Granularity:** Not stated for nutrition (per-meal versus daily total unknown).
- **Latency:** Not stated.
- **Quirks:**
  - vendor-doc: exercise logged in MFP via third-party apps (Garmin, Polar) is not re-sent to Health Connect
  - vendor-doc: calorie burn for workouts read back from Health Connect won't match exactly
  - community: users report weight and steps not syncing while workouts do
- **Notes:** Partial. The support article returned HTTP 403 to fetching, so only the search-engine excerpt of its 'What Syncs' section was seen. Weight direction is unconfirmed.
- **Sources (checked 2026-11-30):** [vendor-doc](https://support.myfitnesspal.com/hc/en-us/articles/10553948248973); [community](https://sahha.ai/integrations/in/myfitnesspal); [community](https://community.myfitnesspal.com/en/discussion/10915914/pull-all-relevant-record-types-from-google-health-connect)

### Cronometer

**Vendor:** Cronometer · **Confidence:** vendor-doc

- **Writes:** HydrationRecord; WeightRecord; HeightRecord; HeartRateRecord; HeartRateVariabilityRmssdRecord; RestingHeartRateRecord; BodyFatRecord; BodyTemperatureRecord; BloodPressureRecord; BloodGlucoseRecord; NutritionRecord; OxygenSaturationRecord; BodyWaterMassRecord
- **Reads:** ExerciseSessionRecord; SleepSessionRecord (stages, duration); HeightRecord; HeartRateVariabilityRmssdRecord; RestingHeartRateRecord; HeartRateRecord; OxygenSaturationRecord; WeightRecord; BodyWaterMassRecord; BodyTemperatureRecord; BodyFatRecord; BloodPressureRecord; BloodGlucoseRecord; RespiratoryRateRecord
- **Granularity:** Not stated.
- **Latency:** Not stated.
- **Quirks:**
  - vendor-doc: only one Android health app connection at a time
  - Cronometer writes back biometrics it also reads (weight, HR, BP, glucose), so with read and write both on it can echo another app's readings as new Cronometer records
  - community: another nutrition app's migration guide advises enabling only Cronometer's write permission to avoid sync loops
  - community: reports of weight unit mix-ups (lb shown as kg) and sync breaking after updates
- **Notes:** The lists come from Cronometer's Feb 2024 blog. The support article returned HTTP 403 to fetching, and its partial excerpt differs slightly from the blog.
- **Sources (checked 2026-11-30):** [vendor-doc](https://cronometer.com/blog/health-connect); [vendor-doc](https://support.cronometer.com/hc/en-us/articles/22731903751316-Health-Connect); [community](https://forums.cronometer.com/discussion/7113/cronometer-crashes-when-connected-to-health-connect)

### MacroFactor

**Vendor:** Stronger By Science Technologies · **Confidence:** vendor-doc

- **Writes:** NutritionRecord; WeightRecord
- **Reads:** NutritionRecord (daily calories, macros, micros); WeightRecord; StepsRecord
- **Granularity:** Reads nutrition as daily totals. Write granularity is not stated.
- **Latency:** Pulls up to 30 days back on first connect, then syncs from the current day. A sync can be forced by over-scrolling the food log or dashboard.
- **Quirks:**
  - vendor-doc: source priority favours manual entry over Health Connect for weight and nutrition
  - reading and writing nutrition at once can re-import its own entries if another nutrition app echoes them
- **Notes:** Steps as a source is shown on the source-priority page. Whether nutrition export to Health Connect is per-food or daily isn't documented.
- **Sources (checked 2026-11-30):** [vendor-doc](https://macrofactor.com/version-2-9-3/); [vendor-doc](https://help.macrofactorapp.com/en/articles/65-connect-health-connect-apple-health-or-fitbit); [vendor-doc](https://help.macrofactorapp.com/en/articles/56-weight-or-nutrition-source-priority)

### Mi Fitness

**Vendor:** Xiaomi · **Devices:** Xiaomi Smart Band 8/9/10, Xiaomi / Redmi watches · **Confidence:** community

- **Writes:** Steps and activity reported by integrators; full list unverified
- **Granularity:** Unknown.
- **Latency:** community: writes only when the band syncs to the phone over Bluetooth, not in real time.
- **Quirks:**
  - vendor-doc: Xiaomi FAQs confirm third-party sync and require Mi Fitness cloud sync, but do not name Health Connect or list types
  - community: stress data is not exposed
  - community: missing data is often a broken band-to-app sync rather than a Health Connect issue
- **Notes:** Zepp Life (old Mi Fit) is separate and being folded into Mi Fitness.
- **Sources (checked 2026-11-30):** [vendor-doc](https://www.mi.com/global/support/faq/details/KA-517372/); [community](https://beyondifttt.blogspot.com/2025/10/trying-to-link-mi-fitness-app-with.html)

### Huawei Health

**Vendor:** Huawei · **Devices:** Huawei Watch GT / Watch / Band · **Confidence:** unverified

- **Granularity:** n/a
- **Latency:** n/a
- **Quirks:**
  - community: no native Health Connect integration reported as of 2026 (Huawei uses its own HMS Health Kit)
  - data reaches Health Connect only through bridges such as Health Sync, and only for the subset Huawei exposes (FitnessSyncer notes no BP, glucose, SpO2 or temperature outside China)
- **Notes:** No Huawei statement either way. The 'no native support' claim comes from a competing sync vendor.
- **Sources (checked 2026-11-30):** [community](https://www.fitmesh.fit/en/blog/huawei-health-health-connect-sync); [community](https://fitnesssyncer.com/support/huawei-health)

### Zepp (Amazfit)

**Vendor:** Zepp Health · **Devices:** Amazfit watches and bands (including the Helio Strap and Helio Ring), all through the Zepp app · **Confidence:** community, with every record type **unverified** (no vendor list)

- **What's known (checked 2026-12-01):**
  - Since a **January 2025** Zepp app update, Zepp writes up to **26 data types** to Health Connect. The user can allow all of them or pick them one by one, under Zepp › Profile › 3rd-party account linking › Health Connect.
  - It's **one-way:** Zepp only writes, and reads nothing back.
  - Neither Zepp nor Amazfit publishes the list of record types. Press coverage names heart rate, sleep, calories, blood pressure and weight among the permissions. Third-party apps that read Zepp's data through Health Connect list steps, heart rate, sleep, calories and **workouts**.
- **Writes (expected):**
  - Steps, heart rate, sleep, active or total calories, and weight are **community**-confirmed.
  - **ExerciseSessionRecord** for workouts Zepp records is **community** (third-party readers list "workouts"). No vendor statement.
  - Distance only for GPS or step-based workouts. The Helio Strap has **no GPS**, so expect no route and little or no distance for indoor work (**inference**).
  - Blood pressure, SpO₂ and stress are **unverified**. PAI and Zepp's readiness or "Body Battery"-style scores stay inside Zepp: they aren't Health Connect types.
- **Granularity:**
  - **Unverified.** No source gives the heart-rate sample rate.
  - Heart rate depends on the device and its continuous-HR setting (**community**). The strap's all-day HR interval is set in Zepp, and workouts sample more densely.
  - Sleep is expected as a session with stages, which isn't confirmed for Health Connect.
- **Latency:** writes happen when the band syncs to the Zepp app over Bluetooth, periodically in the background or when Zepp is opened (**community**). So expect minutes to hours. Open Zepp and pull to sync before checking.
- **During workouts:** the strap measures heart rate every second in training (vendor). Whether Zepp writes that density to Health Connect is **unverified**; see [strength-hr.md](strength-hr.md).
- **Exercise types:** how Zepp's workout modes map to `EXERCISE_TYPE_*` (for example strength, indoor cycling) is **unverified**. Check it on a device with the checklist below.
- **Quirks:**
  - **Workout detection:** reviews of the Helio Strap call automatic workout detection unreliable, so start a workout manually in the Zepp app for it to be recorded as one.
  - **HR during intervals:** reviews report heart rate close to a chest strap on most workouts, but sometimes slow on sharp spikes.
  - **Write-only:** Zepp never reads Health Connect, so a scale or other app's data won't appear in Zepp.
  - **Samsung Health:** users report Samsung Health doesn't pick up Zepp's Health Connect data (**community**).
  - **The 26 types** are counted from January 2025. Later Zepp versions (10.x, 2026) changed cloud-sync controls, and nothing reported says the Health Connect list changed.
- **Sources (checked 2026-12-01):**
  - press: [Gadgets & Wearables, Jan 2025](https://gadgetsandwearables.com/2025/01/24/zepp-health-connect/) and [Notebookcheck](https://www.notebookcheck.net/Amazfit-smartwatches-get-new-Health-Connect-data-sync-feature.951489.0.html);
  - community: [FitMesh](https://www.fitmesh.fit/en/blog/xiaomi-amazfit-health-connect-data-dashboard), [HAID](https://haid.app/en/docs/integrations/amazfit) and [Wellness Project](https://wellnessproject.ai/guides/zepp-sync);
  - reviews: [Wareable](https://www.wareable.com/fitness-trackers/amazfit-helio-strap-review), [Android Authority](https://www.androidauthority.com/amazfit-helio-strap-review-3570632) and [Tom's Guide](https://www.tomsguide.com/wellness/fitness-trackers/amazfit-helio-strap-review);
  - vendor: the [Amazfit FAQ](https://support.amazfit.com/en/amazfit_bip_5/docs/MRugdoNZdoPr9ux1NV6cNxhPnLf), which covers watch-to-app sync only.

### COROS

**Vendor:** COROS · **Devices:** COROS PACE / APEX / VERTIX / DURA · **Confidence:** unverified

- **Granularity:** Unknown.
- **Latency:** Unknown.
- **Quirks:**
  - vendor-doc: COROS lists Health Connect among its third-party sync partners (Profile > Settings > 3rd Party Apps), but publishes no data list
- **Notes:** The integration exists per the vendor; the record types are unverified.
- **Sources (checked 2026-11-30):** [vendor-doc](https://support.coros.com/hc/en-us/articles/360040256531)

### Suunto

**Vendor:** Suunto · **Devices:** Suunto Race / Vertical / 9 Peak / Run · **Confidence:** unverified

- **Granularity:** Unknown.
- **Latency:** Unknown.
- **Quirks:**
  - community: forum users relied on Health Sync for Google Fit and Samsung Health; one integrator describes a 'save to Health Connect' setting
- **Notes:** No Suunto statement found.
- **Sources (checked 2026-11-30):** [community](https://sahha.ai/integrations/in/suunto); [community](https://forum.suunto.com/topic/9207/connection-to-health-sync)

### Wahoo

**Vendor:** Wahoo · **Devices:** ELEMNT bike computers, KICKR trainers, TICKR · **Confidence:** unverified

- **Granularity:** Unknown.
- **Latency:** Unknown.
- **Quirks:**
  - community: a 'Sync to Health Connect' option is reported in the Wahoo/ELEMNT app, inconsistently visible; the old Google Fit sync is obsolete
- **Sources (checked 2026-11-30):** [community](https://wahoox.forum.wahoofitness.com/t/google-connection/31182); [community](https://sahha.ai/integrations/in/wahoo)

### Kinomap

**Vendor:** Kinomap · **Devices:** connected trainers, treadmills, rowers · **Confidence:** unverified

- **Granularity:** Unknown.
- **Latency:** Unknown.
- **Notes:** No source found mentioning Kinomap and Health Connect.
- **Sources (checked 2026-11-30):** none found

### iFit (NordicTrack, ProForm)

**Vendor:** iFIT · **Devices:** NordicTrack / ProForm / Freemotion equipment · **Confidence:** vendor-doc

- **Granularity:** n/a
- **Latency:** n/a
- **Quirks:**
  - vendor-doc: iFit's integrations page lists Apple Health, Garmin Connect, Google Fit and Strava, not Health Connect; Android users can route via Strava (time, distance and calories only, GPS activities only)
- **Notes:** No native Health Connect support as of the vendor page. Note that indoor treadmill workouts relayed through Strava may be excluded by Strava's GPS-only rule.
- **Sources (checked 2026-11-30):** [vendor-doc](https://www.ifit.com/blog/connect-ifit-to-your-favorite-fitness-apps/)

### Concept2 ErgData

**Vendor:** Concept2 · **Devices:** RowErg / SkiErg / BikeErg with PM5 · **Confidence:** unverified

- **Granularity:** n/a
- **Latency:** n/a
- **Quirks:**
  - Apple Health integration is documented on iOS; no Android Health Connect integration found. Workouts reach other platforms via the Concept2 Online Logbook (Strava, Garmin Connect)
- **Sources (checked 2026-11-30):** [vendor-doc](https://apps.apple.com/app/id561716382)

### Hevy

**Vendor:** Hevy · **Confidence:** community

- **Writes:** ExerciseSessionRecord (strength workouts); ActiveCaloriesBurnedRecord (per one integrator; disputed)
- **Reads:** WeightRecord
- **Granularity:** Per-workout summary: type, duration, possibly energy. Sets, reps and loads stay in Hevy.
- **Latency:** Unknown; presumably on workout save.
- **Quirks:**
  - community: FitnessSyncer says Hevy records no calories or heart rate, which contradicts the active-energy claim
- **Notes:** Hevy's help article confirms the Health Connect link (used to relay to MyFitnessPal) but its data list was not read.
- **Sources (checked 2026-11-30):** [community](https://sahha.ai/integrations/hevy/); [community](https://www.fitnesssyncer.com/support/hevy); [vendor-doc](https://help.hevyapp.com/hc/en-us/articles/34895971528727-How-to-Connect-to-MyFitnessPal-Apple-Health-Health-Connect)

### Strong

**Vendor:** Strong Fitness · **Confidence:** unverified

- **Granularity:** Unknown.
- **Latency:** Unknown.
- **Notes:** No source found. Do not confuse it with StrongLifts, listed separately.
- **Sources (checked 2026-11-30):** none found

### StrongLifts

**Vendor:** StrongLifts · **Confidence:** vendor-doc

- **Writes:** ExerciseSessionRecord; TotalCaloriesBurnedRecord / ActiveCaloriesBurnedRecord; WeightRecord
- **Granularity:** Per-workout summary.
- **Latency:** Unknown.
- **Notes:** Seen via a search excerpt of the vendor page (workouts, duration, calories, body weight). Which calorie record it uses is not stated.
- **Sources (checked 2026-11-30):** [vendor-doc](https://support.stronglifts.com/article/158-health-connect)

### OMRON connect

**Vendor:** OMRON Healthcare · **Devices:** OMRON Bluetooth blood-pressure monitors · **Confidence:** unverified

- **Granularity:** n/a
- **Latency:** n/a
- **Quirks:**
  - vendor-doc: OMRON documents Google Fit (reading BP and steps from Fit, US/CAN/EMEA app) and says it does not read from Samsung Health; nothing found on Health Connect
- **Notes:** Health Connect support is unverified. BP cuff users may get BloodPressureRecord only via Samsung Health manual entry, Cronometer, or bridges.
- **Sources (checked 2026-11-30):** [vendor-doc](https://omronhealthcare.com/support/?spid=23701)

### Renpho Health

**Vendor:** Renpho · **Devices:** Renpho smart scales · **Confidence:** unverified

- **Granularity:** n/a
- **Latency:** n/a
- **Quirks:**
  - Apple Health sync is documented (weight, body fat, BMI, lean mass); a 'Google Health integration (replacing Fitbit)' appears in release notes, but nothing names Health Connect
- **Sources (checked 2026-11-30):** [vendor-doc](https://apps.apple.com/app/id1543340610)

### eufyLife

**Vendor:** Anker / eufy · **Devices:** eufy Smart Scale P2 / P3 series · **Confidence:** vendor-doc

- **Writes:** Weight and body composition via Health Connect (types not listed)
- **Granularity:** Per weigh-in (presumed); not stated.
- **Latency:** Not stated.
- **Quirks:**
  - vendor-doc: eufy frames Health Connect as the required route to Google Fit, so the integration predates Fit's retirement
  - vendor-doc: only the main user's data syncs; other household members need their own accounts
- **Notes:** The vendor confirms the Health Connect link exists; the exact record types are unverified.
- **Sources (checked 2026-11-30):** [vendor-doc](https://service.eufy.com/article-description/Is-it-possible-to-sync-data-with-other-apps-like-Apple-Health-Google-Fit-Fitbit-etc-1618458383135)

### Dexcom

**Vendor:** Dexcom · **Devices:** Dexcom G6 (Android app 1.11.0+), G7 / ONE+ / Stelo (unconfirmed) · **Confidence:** vendor-doc

- **Writes:** BloodGlucoseRecord
- **Granularity:** Raw CGM series (every reading), delayed.
- **Latency:** vendor-doc: shared with a 3-hour delay, never real-time.
- **Quirks:**
  - vendor-doc: the US FAQ covers only the G6 Android app; G7 support depends on system and phone per regional FAQs
  - community: a G7 user reports timestamps offset by 6 hours in Health Connect (seen in Samsung Health)
  - Samsung Health and MyFitnessPal read Dexcom glucose from Health Connect and may re-write it (Samsung writes BloodGlucoseRecord too)
- **Sources (checked 2026-11-30):** [vendor-doc](https://www.dexcom.com/en-us/faqs/can-i-share-glucose-data-with-google-health-connect); [vendor-doc](https://www.dexcom.com/en-gb/faqs/how-do-i-share-my-glucose-data-s-health-app); [community](https://us.community.samsung.com/t5/Samsung-Apps-and-Services/Samsung-Health-Offset-on-Glucose-readings-from-Dexcom-G7-via/m-p/3014578)

### FreeStyle Libre (LibreLink / Libre app)

**Vendor:** Abbott · **Devices:** FreeStyle Libre 2 / 3 · **Confidence:** unverified

- **Granularity:** n/a
- **Latency:** n/a
- **Quirks:**
  - No Abbott statement of Health Connect support found. Abbott says LibreLink data is stored and visible through LibreView (its cloud)
- **Notes:** Treat Libre as not writing glucose to Health Connect until Abbott says otherwise. Third-party apps (for example xDrip+, Juggluco) are outside this list and unverified.
- **Sources (checked 2026-11-30):** [vendor-doc](https://www.freestyle.abbott/ie-en/FSL-2_Products/connected-care.html)

### Gadgetbridge

**Vendor:** Gadgetbridge (open source) · **Devices:** many cheap bands and watches (Mi Band, Amazfit, Huawei, Pebble and others) without vendor apps · **Confidence:** vendor-doc

- **Writes:** StepsRecord; DistanceRecord; ActiveCaloriesBurnedRecord; HeartRateRecord; OxygenSaturationRecord; BloodGlucoseRecord
- **Granularity:** Per-sample series as recorded by the device.
- **Latency:** After each device sync.
- **Quirks:**
  - only types the paired device actually records
- **Notes:** Read via a search excerpt of the project's own docs.
- **Sources (checked 2026-11-30):** [vendor-doc](https://gadgetbridge.org/basics/integrations/health-connect/)

### FitnessSyncer

**Vendor:** FitnessSyncer · **Devices:** cloud bridge between many services, including Huawei, Withings, WHOOP, Hevy, Zepp · **Confidence:** vendor-doc

- **Writes:** User-selected types
- **Reads:** User-selected types
- **Granularity:** Depends on source.
- **Latency:** Manual 'Sync' or scheduled sync on Wi-Fi.
- **Quirks:**
  - another bridge that re-writes vendor data under its own package; same duplication risk as Health Sync
- **Notes:** Its type list was not fully read.
- **Sources (checked 2026-11-30):** [vendor-doc](https://www.fitnesssyncer.com/support/google-health-connect)

## Gaps

- **No vendor statement found** for Zwift, Suunto, Wahoo, Kinomap, Concept2 ErgData, Strong, Renpho, OMRON (Health Connect), Huawei, FreeStyle Libre, or COROS's data list.
- **Granularity and latency** are undocumented for most vendors. Only these are stated by a vendor or Google:
  - Samsung;
  - Polar (HR only during workouts);
  - Dexcom (a **three-hour delay**, never real time, per Dexcom's US FAQ for the G6 app);
  - Health Connect's own phone steps (batches of at least one minute).
- **Dexcom G7 and Stelo:** support isn't confirmed by the US FAQ.
