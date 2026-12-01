# Health Connect API, end to end

Checked 2026-11-30 against Android's developer docs and the Jetpack reference. Every claim is cited as **[Sn]**; the sources table is at the bottom. The text is in our own words, with short quotes at most. **Unverified** marks anything a primary page doesn't state.

Library at the time of writing: `androidx.health.connect:connect-client`.
- **Stable:** `1.1.0` (8 Oct 2025).
- **Latest alpha:** `1.2.0-alpha06` (26 Aug 2026). [S14]

Nokaru uses it through `react-native-health-connect` 4.1.3 (`app/package.json`). That wrapper's behaviour is covered in best-practices.md, not here.

---

## 1. Where Health Connect lives

| Android | What provides Health Connect | Notes |
|---|---|---|
| 14+ (API 34) | A **framework module**, part of the OS. It can't be uninstalled. | It's opened from Settings › Security & privacy › Privacy › Health Connect. [S1][S3] |
| 9–13 (API 28–33) | The **Health Connect app** from Play, `com.google.android.apps.healthdata` (launched 11 Nov 2022). | Settings › Apps › Health Connect. [S1][S3] |
| 8 (API 26) | The SDK will install, but Health Connect itself can't run. | The SDK supports API 26+ while the provider needs API 28+. [S1][S2] As of `1.2.0-alpha05` the **library's** `minSdk` is 24. [S14] |

- **Google Play services are required.** Health Connect is Android- and Play-only. [S3]
- **Work profiles aren't supported.** Permissions can be granted there, but the APIs don't work, because a work profile never counts as foreground. [S3]
- **Moving from 13 to 14:**
  - Data and permissions move from the APK to the module in one **instant migration**.
  - The APIs are blocked with a "migration in progress" state while it runs; Google expects it to finish within 2 hours.
  - Duplicates are dropped by `clientRecordId`, or else by time + type + package. [S17]
- **Features tied to the system module stay unavailable** on Android 13 and lower, even with the APK. [S1][S4]

## 2. Client setup and availability

### Gradle

- `implementation("androidx.health.connect:connect-client:<version>")`.
- From `1.1.0` the library needs `compileSdk = 36` and AGP 8.9.1+. [S1]
- Canary-channel features need `compileSdkPreview = "CANARY"`. [S1]
- **Release channels:** the alpha channel has every documented feature. Stable has all of them **except extended device types**. [S2]

### Manifest

1. **Package visibility:** declare `<queries><package android:name="com.google.android.apps.healthdata"/></queries>`. Without it the SDK can't see the provider. [S1]
2. **Permissions:** one `<uses-permission android:name="android.permission.health.READ_…|WRITE_…"/>` per type. They must **match what you declare in the Play Console** (§9). [S1]
3. **Privacy-policy (rationale) activity.** This is required. Health Connect opens it when the user taps your privacy-policy link on its permission screen.
   - **Android ≤13:** an exported activity handling `androidx.health.ACTION_SHOW_PERMISSIONS_RATIONALE`.
   - **Android 14+:** an `activity-alias` handling `android.intent.action.VIEW_PERMISSION_USAGE` with category `android.intent.category.HEALTH_PERMISSIONS`, guarded by `android.permission.START_VIEW_PERMISSION_USAGE`.
   - It must show **the same privacy policy as your Play listing**. [S1][S9] (Nokaru generates this in `app/plugins/withHealthPrivacyRationale.js`.)
4. **Onboarding activity** (optional but recommended). Health Connect can launch it when the user connects your app **from inside Health Connect**.
   - **Android ≤13:** action `androidx.health.ACTION_SHOW_ONBOARDING`, permission `com.google.android.apps.healthdata.permission.START_ONBOARDING`.
   - **14+:** an alias for `android.health.connect.action.SHOW_ONBOARDING`, permission `android.permission.health.START_ONBOARDING`.
   - It may run more than once, for example after the user revokes and reconnects.
   - It should explain the data use, request permissions, schedule any workers, then let the user close it.
   - Without one, Health Connect just shows its "Manage permissions" screen. [S1][S20]

### Checking availability: `HealthConnectClient.getSdkStatus(context, providerPackageName = default)`

`getSdkStatus` returns one of three values; call it before `getOrCreate`. [S5]

| Constant | Value | Meaning | What to do |
|---|---|---|---|
| `SDK_UNAVAILABLE` | 1 | No usable provider on this device | Hide the feature, or explain that Health Connect isn't supported. |
| `SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED` | 2 | A provider is installed but too old | Send the user to Play: `market://details?id=<provider>&url=healthconnect%3A%2F%2Fonboarding` (the reference example). |
| `SDK_AVAILABLE` | 3 | Ready | `HealthConnectClient.getOrCreate(context)` |

- `getSdkStatus` replaced the old `isSdkSupported()` and `isProviderAvailable()`. [S17]
- **Opening Health Connect:**
  - `HealthConnectClient.ACTION_HEALTH_CONNECT_SETTINGS` opens its settings; the action string differs between the APK and the framework, so use the constant, not a literal. [S5][S17]
  - `getHealthConnectManageDataIntent(context)` opens your app's **Manage data** screen. [S5]

### Feature availability: `client.features.getFeatureStatus(flag)`

`getFeatureStatus` returns `FEATURE_STATUS_AVAILABLE` or `FEATURE_STATUS_UNAVAILABLE`. If a feature is missing, a Health Connect update may add it. On Android ≤13 the module-only features never appear. [S4]

| Flag | Gates |
|---|---|
| `FEATURE_READ_HEALTH_DATA_IN_BACKGROUND` | Background reads (§3) |
| `FEATURE_READ_HEALTH_DATA_HISTORY` | Reads older than 30 days (§3) |
| `FEATURE_SKIN_TEMPERATURE` | `SkinTemperatureRecord` |
| `FEATURE_PLANNED_EXERCISE` | `PlannedExerciseSessionRecord` (training plans) |
| `FEATURE_MINDFULNESS_SESSION` | `MindfulnessSessionRecord` |
| `FEATURE_ACTIVITY_INTENSITY` | `ActivityIntensityRecord` |
| `FEATURE_PERSONAL_HEALTH_RECORD` | Medical records (FHIR), see record-types.md |
| `FEATURE_EXTENDED_DEVICE_TYPES` | Extra `Device.type` values. Without the feature they're stored as `TYPE_UNKNOWN`. [S4][S8] |
| `FEATURE_MATCHMAKING` | The Matchmaking API (§12) |
| `FEATURE_EXERCISE_SESSION_IMPROVEMENTS` | Session RPE, and segment weight, `setIndex` and RPE (1.2.0-alpha03). Listed in the `HealthConnectFeatures` reference, not on the guide's table [S6] |

Source: [S4]; the full list is in the `HealthConnectFeatures` reference. [S6]

## 3. Permissions

### Per-type read and write

- Every record type has its own pair: `android.permission.health.READ_<TYPE>` and `WRITE_<TYPE>`.
- In code, use `HealthPermission.getReadPermission(StepsRecord::class)` and `getWritePermission(...)`.
- The full mapping is in [record-types.md](record-types.md) and [record-types.json](record-types.json). [S1][S7]

### Requesting

1. `client.permissionController.getGrantedPermissions()` returns what's already granted.
2. For anything missing, launch `PermissionController.createRequestPermissionResultContract()` with the set of permissions. It shows Health Connect's own screen and returns the set the user granted. [S1]
3. **Re-check before every use.** The user can revoke from Health Connect at any time. [S1]
4. **Partial grants are normal.** The app must keep working with whatever was granted. [S12][S13]
5. **If the user cancels the request twice in a row,** Health Connect stops showing it. Your app must send them to Health Connect settings to grant from there. [S10]
6. `revokeAllPermissions()` exists, but the change only shows in Health Connect after an app restart. Google suggests linking the user to Health Connect settings instead. [S10]

### Special permissions

| Permission (`HealthPermission.` constant) | String | What it unlocks |
|---|---|---|
| `PERMISSION_READ_HEALTH_DATA_IN_BACKGROUND` | `android.permission.health.READ_HEALTH_DATA_IN_BACKGROUND` | Reads while the app isn't in the foreground. Gated by its feature flag. [S12] |
| `PERMISSION_READ_HEALTH_DATA_HISTORY` | `android.permission.health.READ_HEALTH_DATA_HISTORY` | Reads older than the 30-day window. Without it the guide says such reads error [S12][S13]. Per the reference, a single `readRecord` throws, while `readRecords`, `aggregate` and `getChanges` just leave the old data out (see record-types.json). |
| `PERMISSION_READ_EXERCISE_ROUTES` (plural) / `PERMISSION_WRITE_EXERCISE_ROUTE` (singular) | `…READ_EXERCISE_ROUTES` / `…WRITE_EXERCISE_ROUTE` | GPS routes on exercise sessions. Note the plural/singular mismatch. These are on top of the `ExerciseSession` permissions. [S16] |
| `PERMISSION_READ_MEDICAL_DATA_*` (12 categories) and `PERMISSION_WRITE_MEDICAL_DATA` | — | Medical records (FHIR). See record-types.md. [S7] |
| `WRITE_DEVICE_UDI` | A **normal** (install-time) permission | Writing the Device Identifier part of a medical device's UDI. It needs Android 17 (API 37.1) or U extension 23. Writing a UDI without it throws `SecurityException`. [S8] |

### The 30-day read window

The defaults, from [S12]:

| Android | Your own app's data | Other apps' data |
|---|---|---|
| 14+ | No limit | Only back to **30 days before the first grant** |
| ≤13 | 30 days | 30 days |

- **Reinstalling resets the clock.** It drops every permission, the history permission included, so the 30 days count from the new grant. [S12]
- **Reading your own old data after a reinstall:** filter by your own package with `dataOriginFilter = setOf(DataOrigin("<your.package>"))`. [S12]

### Exercise routes need consent per route

- **Background:** reading **another app's** route in the background always returns `ExerciseRouteResult.ConsentRequired`, even with "Always allow". [S16]
- **Foreground:** ask for routes only while the user is actively using your UI. The session's `exerciseRouteResult` is `Data`, `NoData` or `ConsentRequired`. For `ConsentRequired`, launch `ExerciseRouteRequestContract` with the session id to ask the user for that one route. [S16][S30]

## 4. Reading

### `readRecords(ReadRecordsRequest)`

- **Inputs:**
  - `recordType`;
  - `timeRangeFilter`: `between`, `after` or `before`, using `Instant` or `LocalDateTime`;
  - optional `dataOriginFilter` (a set of package names);
  - `ascendingOrder`, `pageSize` (default **1000**) and `pageToken`. [S12][S15]
- **Paging:** loop until `response.pageToken.isNullOrEmpty()`. On some Android 12/13 or APK versions the last page returns `""`, not `null`, so checking for `null` alone can loop forever. [S12]
- **Single record:** `readRecord(type, id)`. [S5]
- **Cumulative types** (steps, distance, calories and so on): **don't add up raw records.** Use `aggregate`. Raw reads include every source's overlapping data, while aggregation removes duplicates (§5). [S1][S12]

### Foreground vs background

- **Foreground:** reads are allowed by default. Google suggests a foreground service for long reads, so a move to the background doesn't cut them off. [S12][S2]
- **Background:** needs `READ_HEALTH_DATA_IN_BACKGROUND` (§3). Google's example is a `WorkManager` `PeriodicWorkRequest` (hourly in the sample) that is enqueued only when the feature flag is available. [S12]
- **Rate limits:** background calls have **stricter rate limits** than foreground (§7). [S11]

### Steps recorded by the phone itself (Android 14+)

- **Availability:** with SDK extension **20**+, Health Connect counts steps itself from `TYPE_STEP_COUNTER`. It also derives distance and active calories. [S12][S18]
  - It runs only while **at least one app holds `READ_STEPS`**.
  - It writes in batches, **at most about once a minute**.
  - The user can switch it off per type. [S12][S18]
- **The June 2026 attribution change.** Before June 2026, phone steps had `dataOrigin` = `android`. Since then they use a per-device, **per-app** "synthetic package name", e.g. `com.android.healthconnect.phone.<hash>`. [S12]
  - Never hardcode an SPN. Get it from the framework call `HealthConnectManager.getCurrentDeviceDataSource()` (extension **22**+). That call isn't in Jetpack yet. [S12]
  - Old data keeps `android`.
  - Aggregates **without** an origin filter include phone steps automatically. Filtered queries must match `android` **or** the SPN. [S12]
- **Android ≤13:** Google suggests pairing Health Connect with the on-device **Recording API** (part of Play services) to cover phone steps there. [S12]

## 5. Aggregation

### `aggregate(AggregateRequest(metrics, timeRangeFilter, dataOriginFilter?))`

- **Cumulative metrics** give a total, e.g. `StepsRecord.COUNT_TOTAL`.
- **Statistical metrics** give min, max and avg over samples, e.g. `HeartRateRecord.BPM_AVG`.
- **Result:** each metric comes back as a nullable value in `AggregationResult`. Its `dataOrigins` lists which apps contributed. [S13]

### Buckets

| Call | Bucket | Time type | Note |
|---|---|---|---|
| `aggregateGroupByDuration(metrics, range, timeRangeSlicer: Duration)` | Fixed length (minutes or hours) | `Instant` or `LocalDateTime` | — |
| `aggregateGroupByPeriod(metrics, range, timeRangeSlicer: Period)` | Calendar days, weeks or months | **`LocalDateTime` only** | Passing `Instant` throws `IllegalStateException`. [S13][S12] |

- **Buckets are sparse.** A bucket with no data is left out, so your UI must fill the gaps. [S13]
- **DST bug:** before `1.1.0-rc03`, aggregating over a daylight-saving boundary could throw `IllegalArgumentException`. [S14]
- **Bucket origins:** on Android 14+, bucketed results report the origins that contributed (from `1.1.0-alpha12`). [S14]

### How aggregation removes duplicates

- **The user sets the priority.** In Health Connect the user ranks apps separately for **Activity** and **Sleep**. When sources overlap, aggregation keeps only the highest-ranked app's data. [S13]
- **Only those two categories are deduplicated.** Every other aggregate **adds up all sources**. An app needing per-source numbers must do its own maths with `dataOriginFilter`. [S13]
- See best-practices.md for how Nokaru should handle this.

### The full metric list

The full metric-per-record table is in record-types.json. Highlights:
- **Steps, distance, floors, elevation, hydration, wheelchair pushes:** totals.
- **Active, total and basal calories:** totals.
- **Heart rate:** min, max, avg and count. **Resting heart rate:** min, max, avg.
- **Blood pressure:** systolic and diastolic min, max, avg.
- **Speed, power, cadence:** min, max, avg.
- **Weight and height:** min, max, avg.
- **Durations:** exercise, sleep, mindfulness and activity-intensity minutes.
- **Nutrition:** about 40 nutrient totals.
- **Skin temperature:** delta min, max, avg. [S13]

## 6. Changes (differential sync)

1. **Get a token:** `getChangesToken(ChangesTokenRequest(recordTypes = setOf(X::class), dataOriginFilters?))`. [S19]
   - Use **one token per record type.** If a bundled token covers a type whose permission was revoked, the whole call throws. [S19]
   - Bundle types only if you always use them together. [S19]
2. **Fetch:** `getChanges(token)` or `getChanges(token, pageSize)`, which returns a `ChangesResponse`:
   - `changes`: a list of `UpsertionChange(record)` or `DeletionChange(recordId)`;
   - `nextChangesToken`;
   - `hasMore`;
   - `changesTokenExpired`.
   The `pageSize` overload (1–5000, a soft limit) is new in `1.2.0-alpha03`. [S5][S14][S21]
3. **Loop until `hasMore` is false,** then store `nextChangesToken`. [S19]
4. **Skip your own upserts.** Check `metadata.dataOrigin` so you don't re-import data you wrote. [S19]
5. **Deletions carry only the id,** not the type, for privacy. You must either keep a map of the Health Connect `id` values you've imported, or use single-type tokens. [S19]
6. **Tokens expire after 30 days unused.** When `changesTokenExpired` is true:
   - Google's preferred fix is to **re-read from your last-read timestamp (or the last 30 days) and drop duplicates by id or clientRecordId**;
   - "Delete and re-read 30 days" is acceptable;
   - Re-reading without deduplication is the worst option. [S19]
7. **No push notifications.** Health Connect never notifies you of new data. Google says to check when the app comes to the foreground, and periodically while it stays there. [S19]

Google prefers changes over repeated raw reads, because they cost less of the rate-limit quota. [S11]

## 7. Writing, updating, deleting

### Insert and upsert: `insertRecords(list)` returns `InsertRecordsResponse.recordIdsList`

- **Store the returned ids.** Deletion changes only give you ids (§6). [S19]
- **Upserts:** if `metadata.clientRecordId` matches an existing record **and** `clientRecordVersion` is **higher**, the record is overwritten. If the version is lower or the same, the write is silently ignored. With no match, a new record is created. [S19][S22]
  - Versions don't auto-increment, so bump them yourself (a timestamp `Long` is fine). [S22]
  - Google prefers `insertRecords` with client ids over `updateRecords` for syncing. [S22]
- **Batch size:** at most **1000 records per write request**. [S22]

### Other write calls

- **Update:** `updateRecords(list)` takes records that already carry a Health Connect `id` (read them first, change them, write them back). [S22]
- **Delete by id:** `deleteRecords(type, recordIdsList, clientRecordIdsList)`. Either list may be empty. [S23]
- **Delete by time:** `deleteRecords(type, timeRangeFilter)`. [S23]
  - An app can only delete what it wrote; the user can delete anything from Health Connect itself (inference from the data-ownership model; **unverified** on these pages).
- **Mirror deletions.** When the user deletes something in your app, delete it from Health Connect too. [S19]

### Write rules Google sets

- **Don't write fake zeros.** Write `0` only for real inactivity while the device was worn, never for gaps (off-wrist, dead battery). [S22]
- **Don't write back what you read.** Data read from Health Connect must not be written back to it. Data you imported from another service should be written by **that** app. If you do write third-party data, attribute it correctly. [S22]
- **Zone offsets are required in practice.** Never default to UTC. Use `ZoneId.systemDefault().rules.getOffset(t)`.
  - If the offset is missing, Android 14+ fills in the device zone; Android ≤13 stores none. Readers must handle both cases. [S22][S24]
- **Cadence:**
  - Write at least every **15 minutes** while new data arrives. Use `WorkManager` periodic work (15 min, with a 5-min flex), only when the device is idle and the battery isn't low. [S22]
  - **Session data** (workouts, sleep, meals) is written **when the session ends**, not held open. [S22]
- **Series records:** don't keep growing one day-long record. Write **one record per minute** (for example, a `HeartRateRecord` holding that minute's samples) and sync them in batches. [S22]
- **Expected detail** (Google's tables; full detail in record-types.md):
  - **All day:** steps, distance and cadence each minute; calories every 15 minutes; heart rate 4×/min; HRV and respiratory rate each minute; SpO₂ hourly. [S22]
  - **During exercise:** "Expected" is every minute and "Best" is every second for steps, speed, power, cadence and calories. Routes every 3–5 s (best 1 s). Heart rate ideally every second. [S22]
  - **Sleep:** one segment per stage. Resting heart rate and SpO₂ once each morning. [S22]
- **Multi-sport:** sessions aren't linked; readers work out a triathlon from how close the sessions are in time. Health Connect has no total for the whole event. [S22]

## 8. Metadata (every record)

Since `1.1.0-alpha12` you can't construct `Metadata` directly. Use the factories below; the **recording method is mandatory** (and the **device type** too when recorded by a device). Using the constructor gives a "Constructor internal" build error. [S8][S14]

| Factory | Recording method | Device |
|---|---|---|
| `Metadata.manualEntry(…)` | `RECORDING_METHOD_MANUAL_ENTRY` | Optional |
| `Metadata.autoRecorded(device, …)` | `RECORDING_METHOD_AUTOMATICALLY_RECORDED` | **Required** |
| `Metadata.activelyRecorded(device, …)` | `RECORDING_METHOD_ACTIVELY_RECORDED` (the user started or stopped it) | **Required** |
| `Metadata.unknownRecordingMethod(…)` | `RECORDING_METHOD_UNKNOWN` | Optional |

- **Variants:** each factory also comes as `(clientRecordId, clientRecordVersion = 0, …)` and `…WithId(id, …)`. [S8]

### Fields

| Field | Set by | Meaning |
|---|---|---|
| `id` | Health Connect | Unique id. Sessions have one id, and their child data has its own. Not time-based. [S24] |
| `dataOrigin.packageName` | Health Connect | The app that wrote it. Use it for per-source logic. For phone steps see §4. [S24][S12] |
| `lastModifiedTime` | Health Connect | Set on insert and on every update. [S22] |
| `clientRecordId` / `clientRecordVersion` | Your app | Your key and version for upserts. [S22] |
| `device` | Your app | `type` (required for auto or actively recorded data), plus optional `manufacturer`, `model`, and `udi` (the DI part only, never serial or batch). [S8][S24] |
| `recordingMethod` | Your app | One of the four above. Readers can use it to tell manual entries from sensor data. [S8] |

### Device types

- **Standard:** `TYPE_UNKNOWN`, `TYPE_WATCH`, `TYPE_PHONE`, `TYPE_SCALE`, `TYPE_RING`, `TYPE_HEAD_MOUNTED`, `TYPE_FITNESS_BAND`, `TYPE_CHEST_STRAP`, `TYPE_SMART_DISPLAY`.
- **Extended (feature-gated):** `TYPE_CONSUMER_MEDICAL_DEVICE`, `TYPE_GLASSES`, `TYPE_HEARABLE`, `TYPE_FITNESS_MACHINE`, `TYPE_FITNESS_EQUIPMENT`, `TYPE_PORTABLE_COMPUTER`, `TYPE_METER`. [S8]

## 9. Rate limits, quotas and errors

### Limits

- **Read and changes calls:** a periodic quota and a daily quota.
- **Insert, update and delete:** a periodic quota, a daily quota, plus memory caps on bulk and single inserts. [S11]
- **Background quotas are stricter** than foreground. [S11]
- **No numbers are published.** The rate-limit page gives no figures (**unverified** beyond "fixed request rate quotas"). [S11]
- **Avoiding limits:**
  - prefer changes over raw reads, and aggregation over summing raw records;
  - write in batches of ≤1000;
  - on a write error, **resume from where it failed**, not delete and redo. [S11][S22][S12]

### Exceptions

Exceptions each call may throw, per [S12][S22]:

| Exception | Typical cause | Handling |
|---|---|---|
| `SecurityException` | A permission isn't granted, the type isn't declared in Play, or a UDI is written without `WRITE_DEVICE_UDI` | Check permissions, show "insufficient access" UI [S10], and check the Play declaration. |
| `IllegalStateException` | Service unavailable, or a malformed request (e.g. `Instant` with period buckets) | Validate inputs, and check `getSdkStatus` first. |
| `IOException` | Disk read or write failure | Retry with backoff, and keep going through the rest of a batch. |
| `RemoteException` | IPC or service error (e.g. deleting an id that doesn't exist) | Retry with backoff, and resync your id map. |
| *Reads older than 30 days without the history permission* | — | Documented to throw an error. [S12] Which class isn't stated (**unverified**). |

## 10. Background work

- **Scheduling:** use `WorkManager`, with `PeriodicWorkRequest` for syncs. Google's write guidance says 15 minutes at most between writes. Its background-read example runs hourly. [S12][S22]
- **Gate it:** enqueue background reads only when `FEATURE_READ_HEALTH_DATA_IN_BACKGROUND` is available **and** granted. [S12]
- **Constraints:** Google's write guidance runs only when the device is idle and the battery isn't low. [S22]
- **Wearables with low latency:** a `CompanionDeviceService` (after `CompanionDeviceManager` association) can receive BLE notifications and write to Health Connect even when the app isn't running. See devices-live.md. [S19]

## 11. Play policy and declarations

### Publishing steps [S9]

1. Comply with Play's **User Data** policy and the **health permissions** policy. [S9][S25]
2. Fill in the **Data safety** form. [S9]
3. Fill in the **Health apps declaration** (App content › Health apps):
   - pick the health features you offer (for Nokaru, "Activity and fitness" and "Nutrition and weight management");
   - then **justify each data type** separately. [S9]
4. Post the **same privacy policy** on the Play listing as the rationale activity shows. [S9]

### Updating the declaration

- **When to resubmit:** whenever you add or drop a data type.
- **What to include:** list every type still used, add the new ones, and remove the old. Access is allow-listed per package, not per version, but a new version may be reviewed again. [S9]
- **What happens if you skip it:** a published app that never declared its types shows users a "can't access Health Connect" dialog. [S9]

### Policy rules from [S25]

- **Minimum access.** Request only the types behind user-facing features. Apps reading from many sources should use **Matchmaking** before prompting.
- **Banned uses:**
  - selling or transferring data to ad platforms or brokers;
  - using it for ads;
  - credit, insurance, employment or lending decisions;
  - sharing with third parties or publicly without explicit consent;
  - headless apps (no visible icon);
  - syncing between "incompatible devices or platforms";
  - apps aimed solely at children.
- **Security:** encryption at rest and in transit, access controls, and secure development are the **minimum**.
- **New permissions:** the policy page lists newer ones: `READ_ALCOHOL_CONSUMPTION`, `READ_MENSTRUAL_CYCLE_PHASE`, and **per-symptom** permissions such as `READ_SYMPTOM_COUGH` (there is no "all symptoms" permission). See record-types.md for their status.
- **Android 16 sensor permissions:** apps targeting Android 16+ use `android.permission.health.*` sensor permissions (for example `READ_HEART_RATE`) instead of `BODY_SENSORS` for **live on-body sensors**. This is separate from reading Health Connect's store. [S25]

### Settings-screen UX Google expects [S10]

- a **Sync with Health Connect** toggle;
- a **Manage access** button that opens Health Connect;
- a clear **insufficient access** state on every entry point.

## 12. Matchmaking (experimental)

- **What it is:** a screen that lists installed apps and devices **able to write** the types you're **already allowed to read**, so the user can turn on their writes. [S26]
- **Calls:** `checkIfMatchmakingIsPossible(request)` and `createMatchmakingIntent(request)`, added in `1.2.0-alpha04`. [S14][S26]
- **Requirements:**
  - the `@ExperimentalMatchmakingApi` opt-in;
  - `FEATURE_MATCHMAKING`;
  - your app must **already hold** read permission for those types. [S26]
- **Limit:** the onboarding-activity trigger doesn't support matchmaking. [S20]

## 13. Testing

- **Health Connect Toolbox:**
  - a Google companion APK (install with `adb install`) that reads and writes every data type;
  - use it to seed fake data, or to inspect what your app wrote. [S27]
- **Testing library:**
  - `androidx.health.connect:connect-testing` gives `FakeHealthConnectClient` for unit tests, plus `MetadataTestHelper` to fill in the metadata the platform would set;
  - latest version `1.0.0-alpha04` (the guide's snippet still shows alpha03). [S8][S14][S28]
- **Google's test cases:** a published test-case list covers permission and sync scenarios. [S29]

---

## Sources (all checked 2026-11-30)

| Key | Source |
|---|---|
| S1 | Get started: https://developer.android.com/health-and-fitness/health-connect/get-started |
| S2 | Architecture: https://developer.android.com/health-and-fitness/health-connect/architecture |
| S3 | Availability: https://developer.android.com/health-and-fitness/health-connect/availability |
| S4 | Feature availability: https://developer.android.com/health-and-fitness/health-connect/features/availability |
| S5 | `HealthConnectClient` reference: https://developer.android.com/reference/kotlin/androidx/health/connect/client/HealthConnectClient |
| S6 | `HealthConnectFeatures` reference: https://developer.android.com/reference/kotlin/androidx/health/connect/client/HealthConnectFeatures |
| S7 | `HealthPermission` reference: https://developer.android.com/reference/kotlin/androidx/health/connect/client/permission/HealthPermission |
| S8 | Metadata: https://developer.android.com/health-and-fitness/health-connect/metadata |
| S9 | Publish and declare access: https://developer.android.com/health-and-fitness/health-connect/publish |
| S10 | Permissions UI: https://developer.android.com/health-and-fitness/health-connect/ui/permissions |
| S11 | Rate limiting: https://developer.android.com/health-and-fitness/health-connect/rate-limiting |
| S12 | Read data: https://developer.android.com/health-and-fitness/health-connect/read-data |
| S13 | Aggregate data: https://developer.android.com/health-and-fitness/health-connect/aggregate-data |
| S14 | Jetpack release notes: https://developer.android.com/jetpack/androidx/releases/health-connect |
| S15 | `ReadRecordsRequest` reference: https://developer.android.com/reference/kotlin/androidx/health/connect/client/request/ReadRecordsRequest |
| S16 | Exercise routes: https://developer.android.com/health-and-fitness/health-connect/features/exercise-routes |
| S17 | Migrate from Android 13 to 14: https://developer.android.com/health-and-fitness/health-connect/migration/android-13-to-14 |
| S18 | Built-in tracking: https://developer.android.com/health-and-fitness/health-connect/features/native-tracking |
| S19 | Sync data: https://developer.android.com/health-and-fitness/health-connect/sync-data |
| S20 | Onboard users: https://developer.android.com/health-and-fitness/health-connect/ui/onboard-users |
| S21 | `ChangesResponse` reference: https://developer.android.com/reference/kotlin/androidx/health/connect/client/response/ChangesResponse |
| S22 | Write data: https://developer.android.com/health-and-fitness/health-connect/write-data |
| S23 | Delete data: https://developer.android.com/health-and-fitness/health-connect/delete-data |
| S24 | Data format: https://developer.android.com/health-and-fitness/health-connect/data-format |
| S25 | Google Play, health permissions policy: https://support.google.com/googleplay/android-developer/answer/12991134 |
| S26 | Matchmaking: https://developer.android.com/health-and-fitness/health-connect/ui/matchmaking |
| S27 | Health Connect Toolbox: https://developer.android.com/health-and-fitness/health-connect/test/health-connect-toolbox |
| S28 | Unit tests: https://developer.android.com/health-and-fitness/health-connect/test/unit-tests |
| S30 | Contracts package (`ExerciseRouteRequestContract`): https://developer.android.com/reference/kotlin/androidx/health/connect/client/contracts/package-summary |
| S29 | Test cases: https://developer.android.com/health-and-fitness/health-connect/test/test-cases |
