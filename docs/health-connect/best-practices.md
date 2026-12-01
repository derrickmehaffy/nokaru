# Health Connect best practices

How to read health data that is **correct**, **not double-counted** and **cheap on battery**, and how to ask for it without losing the user's trust.

This file is the practical layer over [api.md](api.md), [record-types.md](record-types.md), [sources.md](sources.md) and [devices-live.md](devices-live.md). §11 reviews how Nokaru reads steps today.

Checked 2026-11-30. `[Sn]` points to the sources table at the bottom. **Recommendation** marks our own advice, where no primary page says it.

---

## 1. Choose the read path per type

| You want | Use | Why |
|---|---|---|
| A **total** over a time window (steps today, distance this week, calories, hydration) | `aggregate` / `aggregateGroupByPeriod` | It removes duplicates by the user's app priority (steps, distance, sleep and other activity types) and is cheaper on quota. **Never add up raw interval records.** [S1][S2] |
| **Average, min or max** (heart rate, BP, weight, speed, power) | `aggregate` with the `_AVG`, `_MIN`, `_MAX` metrics | Same reasons. Watch out: these are **not** deduplicated outside Activity and Sleep, so all sources are mixed (§2). [S2] |
| The **latest** measurement (weight, body fat, resting HR, VO₂ max) | `readRecords` over a short window, newest first (`ascendingOrder = false`, small `pageSize`) | No "latest" aggregate exists. |
| Sessions (workouts, sleep, meals) with their detail | `readRecords`, then join the associated records by time range | Session subtype data (stages, segments, laps) comes inside the session. Associated data (HR during sleep, power during a ride) is in separate records. [S6][S7] |
| Incremental sync of raw records into your own database | `getChanges` with **one token per type**, plus a fallback re-read when the token expires | [S3] |

## 2. Deduplicating across sources

### What Health Connect does for you

- **The user ranks the apps.** In Health Connect settings they rank the apps per category. `aggregate` keeps only the top-ranked app's data where sources overlap in time. [S2]
- **Only some categories are covered.** Google's guide limits this to **Activity and Sleep**, and the aggregate guide names steps and distance as examples. Everything else (heart rate, weight, nutrition, vitals) **adds every source together** in aggregates. [S2]
- **Phone steps rank last** by default; the user can reorder them. [S12]

### What breaks the built-in deduplication

| Problem | Effect | Source |
|---|---|---|
| A writer that records **one big interval** for a whole day (Samsung Health steps, per community reports) | Health Connect can't line up overlapping minutes, so priority dedupe gets coarse | [sources.md](sources.md#samsung-health) |
| **Bridges** (Health Sync, FitnessSyncer) re-writing another vendor's data under their own package | A second "app" that the user may rank separately | [sources.md](sources.md#health-sync-android) |
| **Echo loops** (two-way apps re-writing what they read) | The same reading appears under several origins | [sources.md](sources.md#biggest-duplication-risks) |
| The same workout from several apps (watch app, Strava re-upload, Peloton) | Several overlapping `ExerciseSessionRecord`s; session lists aren't deduplicated | [sources.md](sources.md#biggest-duplication-risks) |

### Rules that work

1. **Prefer aggregates** wherever an aggregate exists. Let the user's priority list decide, and don't add a second, hidden priority list of your own. **Recommendation:** if you show per-source numbers, label each one with its source app (§9).
2. **Never write back what you read.** Google forbids writing data read from Health Connect back into it. Skip your own `dataOrigin` when processing changes. [S4][S3]
3. **One source per type for types that aren't deduplicated.** For weight, heart rate, BP, nutrition and similar, pick **one `dataOrigin` per type**. Use the user's choice, or default to the source that most recently wrote that type. Read with `dataOriginFilter`. **Recommendation.**
4. **Overlapping sessions:** treat two sessions as the same event when they overlap by **more than 50% of the shorter one**. If several candidates match, keep the one with the **largest overlap**. This is the rule Nokaru's gym contract proposal uses (#168). **Recommendation.**
   - **Sleep:** prefer the higher-priority app's session as a whole. Don't stitch stages from different devices together; they use different classifiers.
   - **Workouts:** prefer the session with the richest associated data (HR series, power). Take calories from **that one origin only**.
5. **Same-instant readings:** for duplicates at the same instant (a scale writing weight, fat and water at once, or a cuff re-sending stored readings), dedupe on **(type, time, value, origin)**. **Recommendation.**
6. **Manual entries:** keep them, but mark them. `metadata.recordingMethod == RECORDING_METHOD_MANUAL_ENTRY` lets you show "entered by hand" and rank it below sensor data if you choose. [S5]

## 3. Time zones and offsets

- **Every record should carry a zone offset.**
  - On Android 14+, a record written without one gets the device's default zone.
  - On Android 13 and lower it may have **no offset at all**.
  - Readers must handle a null offset; fall back to the user's zone at that instant. [S5][S4]
- **Day boundaries:**
  - Use `aggregateGroupByPeriod` with **`LocalDateTime`** ranges (Kotlin) for calendar-day totals. Period buckets reject `Instant`. [S2]
  - Duration buckets are fixed lengths and won't line up with local midnight across a daylight-saving change.
  - Library versions before `1.1.0-rc03` could throw on a daylight-saving boundary. [S8]
- **Travel:**
  - Interval records keep their **start and end offsets**, so a flight across zones gives records with different offsets on the same "day".
  - Decide whose day counts. A good default is the device's **current** zone for "today" and the record's own offset for history. **Recommendation.**
- **Writing:**
  - Never default to UTC; take the offset from `ZoneId.systemDefault()` at each record's time. [S4]
  - Google's own experience guides show sample code with `ZoneOffset.UTC` and the old `Metadata(...)` constructor. Both contradict the write guide and the 1.1.0-alpha12 metadata rules, so don't copy those snippets. [S6][S5]
- **Sleep belongs to the night it ends.** Assign a sleep session to the **local date of its end** (the morning), so a session starting at 23:30 counts toward the next day. **Recommendation:** this is a common convention, and Health Connect doesn't define one.

## 4. Steps, distance and calories

- **Steps:**
  - The reliable total is `StepsRecord.COUNT_TOTAL`.
  - A record holds at least 1 step, so a day with no records means **no data, not zero**. Show "no data" differently from 0. [record-types.md]
- **Distance:**
  - Use `DISTANCE_TOTAL`.
  - The phone's own tracking derives distance from steps, and GPS or wheel sensors are more accurate. Priority picks one, and that one may be the phone's estimate. [S12]
- **Calories:**
  - `ActiveCaloriesBurned` **excludes** basal metabolic rate (BMR), and `TotalCaloriesBurned` **includes** it. **Never add active and total**, and never mix them across sources. [record-types.md]
  - Writers differ: Oura writes active only, and Samsung writes calories only for exercise. [sources.md]
- **Energy balance in a diet app:**
  - If your calorie target already includes BMR or a TDEE (total daily energy expenditure) estimate, adding Health Connect's **total** calories counts BMR twice. Adding **active** calories as "earned food" is a product decision that tends to over-feed, because device estimates run high.
  - **Recommendation:** show exercise calories **labelled and separate** ("312 active cal"), and keep them out of the target unless the spec says otherwise. This matches the decision in Nokaru's #168 proposal.
- **Cross-checks:**
  - Steps vs distance: distance ÷ steps should be a plausible stride (roughly 0.5–1 m).
  - Calories vs steps: active calories with no steps and no session usually come from a strap or a gym machine.
  - Flag outliers instead of "fixing" them. **Recommendation.**

## 5. Merging sleep sessions

- **Durations:** for total sleep, use `SLEEP_DURATION_TOTAL`, which is deduplicated by priority. [S2]
- **Stages:** pick **one session per night**, using the same overlap rule as §2.4 and the user's priority. Never union the stages from two devices.
- **Gaps and naps:** stages may have gaps, but must not overlap. Treat a nap as a separate session when it doesn't overlap the night's main session. [S7]
- **Time in bed vs asleep:** count `AWAKE`, `AWAKE_IN_BED` and `OUT_OF_BED` as time in bed, not sleep. `SLEEPING` is generic sleep from devices without stage detection. [S7]
- **Associated data:** HR, SpO₂ and respiratory rate during sleep are separate records. Read them over the session's time range from the **same origin** as the session. **Recommendation.**
- **Deleting a session doesn't delete its associated data.** [S7]

## 6. Weight and body measurements

- **Latest reading per day:** read the day's records, prefer **automatically recorded** (scale) over manual, and take the latest. **Recommendation.**
- **Weight trend:** use a **moving average** or exponentially weighted trend, not single readings. Daily weight swings of 0.5–2 kg from water and gut contents are normal. **Recommendation** (product practice, not Health Connect guidance).
- **Household scales:** the BLE `User ID` field and vendor-app accounts keep members apart. A shared scale writing into one person's Health Connect is a real risk (eufy syncs only the main user). [devices-live.md][sources.md]
- **Echoes:** several apps echo weight (Cronometer, MacroFactor, Samsung Health), so pick one origin (§2.3).

## 7. Sync cadence, background work and battery

### Reading

- **When to read:**
  - Read when the app comes to the foreground, and periodically while it stays open. Health Connect sends **no push notifications**. [S3]
  - Background reads need `READ_HEALTH_DATA_IN_BACKGROUND` (feature-gated). Schedule them with WorkManager, at most every 15 minutes in Google's write guidance; its background-read example runs hourly. [S9][S4]
- **Re-total window for late writers:**
  - Samsung pushes watch data late, Dexcom glucose arrives 3 h late, and Garmin and Oura sync whenever their app runs. [sources.md]
  - Re-aggregate the **last few days** on every read, not just today.
  - Late data can also arrive **lower**: the user changes the priority, or deletes a duplicate source. Allow a re-totalled day to go down as well as up when the same device reads it. **Recommendation** (see §11).
- **Changes tokens:** one per type. A token expires after 30 days unused; then re-read from your last-read timestamp and dedupe by id. [S3]
- **Quota:** background quotas are stricter. Prefer aggregates and changes over wide raw reads. [S10]

### Writing

- **Batching:** ≤1000 records per call, about every 15 minutes for continuous data.
- **Sessions** are written once, when they end.
- **Idempotence:** `clientRecordId` plus a growing `clientRecordVersion` (a timestamp works).
- **Errors:** resume from where a write failed; don't delete and retry the whole batch. [S4][S10]

### Live sensors

For live sensors, keep the Bluetooth connection in a `connectedDevice` or `health` foreground service and write to Health Connect when the workout ends ([devices-live.md](devices-live.md#3-reading-ble-on-android)).

## 8. Consent UX

- **When to ask:**
  - Ask **in context**, at the moment a feature needs the data ("Show your steps on Today?"), not as a wall of permissions at first launch.
  - Ask only for the types that feature uses. Play rejects broader requests. [S11][S9b]
- **Rationale screen:** add an in-app explanation first, then Health Connect's own sheet. The privacy-policy link on that sheet must open **the same policy as the Play listing**. [S13]
- **Partial grants are normal.** Each type is its own toggle, so build every feature to work with whatever was granted. [S9]
- **Cancelled twice:** after two cancels Health Connect stops prompting. Show a screen that sends the user to Health Connect settings instead. [S14]
- **Settings screen:** add a "Sync with Health Connect" switch, "Manage access" (which opens Health Connect), and a clear "insufficient access" state. [S14]
- **Onboarding activity:** export one so connecting **from inside Health Connect** also runs your consent and setup. It may run more than once. [S13]
- **Attribution:** show which app the data came from (app name and icon from `dataOrigin.packageName`). In detail screens, link to Health Connect's app-permissions page. [S15]

## 9. Privacy

- **Read the minimum:** the fewest types, the shortest window, and **daily totals rather than raw records** where totals are enough.
- **Keep raw data on the device.** Send derived summaries to your server only if a feature needs them. **Recommendation.**
- **Play rules** (summarised in [api.md §11](api.md#11-play-policy-and-declarations)):
  - Banned uses: advertising, data brokers, credit, insurance and employment decisions, and sharing without explicit consent.
  - Required: encryption in transit and at rest, and a declaration for every type. [S11]
- **Account boundaries:**
  - On sign-out or an account switch, clear changes tokens, cached reads and "already written" bookkeeping, so a second account on the phone never sees or edits the first account's data.
  - Health Connect permissions belong to the **app**, not your account, so your app must enforce this itself. **Recommendation** (Nokaru does: `connect.ts`, `clearAccountDeviceState`).
- **Asking for `READ_STEPS` turns on the phone's own step counting** for the whole device on Android 14+ (SDK extension 20). It's worth one line in the rationale ("your phone may start counting steps"). [S12]
- **`revokeAllPermissions()`** doesn't take effect in Health Connect until the app restarts. Prefer sending users to Health Connect settings. [S14]

## 10. Testing

- **Tools:**
  - **Health Connect Toolbox** (a Google APK, installed with `adb`) inserts and reads any type: use it to seed multi-source data (two steps writers, overlapping sleep) and to check what your app wrote. [S16]
  - **`FakeHealthConnectClient`** (`connect-testing`) covers unit tests for revoked permissions, exceptions, paging and change tokens. [S17]
- **Google's test cases:** a published list covers onboarding, installed vs not installed, linking and unlinking, deny and allow, write, read, aggregate, update, display and delete. Use it as the QA checklist. [S18]
- **Platform matrix:**
  - **Android 13 with the Health Connect app:** a different provider. Module-only features are missing, and paging may return `""` instead of `null` at the end. [S9]
  - **Android 14+ without SDK extension 20:** no phone step counting.
  - **14+ with extension 20 or later:** phone steps, with the June 2026 per-device source name.
  - **A work profile:** Health Connect is unusable there. [api.md §1]
- **Edge cases:**
  - days with zero records;
  - travel across time zones and daylight-saving days;
  - a 31-day-old record (the history window);
  - an expired changes token;
  - the same data from two sources;
  - an app reinstall, which resets the 30-day window.

## 11. How Nokaru reads steps today, and what to change

### Today

The code is in `app/src/features/health/`; the library is `react-native-health-connect` 4.1.3, built on `connect-client` 1.1.0.

| Aspect | What the code does | Assessment |
|---|---|---|
| Availability | `hcStatus()` maps `getSdkStatus` to available / needsUpdate / unavailable. Nothing throws (`hc.ts`). | ✓ Matches [S9]. |
| Permissions | `READ_STEPS` only. `WRITE_STEPS` appears only in debug builds with `NOKARU_HC_DEV_WRITE=1`. Rationale activity and alias are in `plugins/withHealthPrivacyRationale.js`, pointing at `nokaru.app/privacy/#health-connect`. | ✓ Minimal, and the rationale is wired correctly. |
| Read | `aggregateGroupByPeriod` for Steps, 1-day buckets, **no `dataOriginFilter`** (`hc.ts` `stepsByLocalDay`). | ✓ An **unfiltered aggregate** gets priority dedupe **and** includes phone steps under their June 2026 per-device names automatically [S12]. Keep it unfiltered. If Nokaru ever shows steps by source, match `android` **or** the device's synthetic name; never hardcode a name. |
| Day boundaries | Sends local midnights in the device zone; the library 4.1.1+ uses a local time-range filter for period aggregation. | ✓ Exact while the profile zone equals the device zone; the code comments say so. |
| Window | First read: 30 days. Later reads: re-total from 2 days before the last read's day, at least the last 3 days, never more than 30 (`readSteps.ts`). | ✓ Covers late writers (Samsung pushes, watch syncs). |
| Zero | 0 steps means no data: no row. | ✓ Matches the StepsRecord rule (count ≥ 1). |
| Two phones | A Health Connect day **only ever rises** (`readSteps.ts`, `merge.ts`), so two phones never undo each other. | ⚠ See change 1 below. |
| Cadence | Foreground and "Sync now" only, single-flight. No background reads. | ✓ Fine for daily totals and the cheapest on quota. |
| Account safety | `canReadSteps()` checks that the signed-in member owns the connection. State is cleared on sign-out. | ✓ Better than Health Connect's app-level permissions on their own. |

### Suggested changes, smallest first

1. **Let a same-device re-total go down.**
   - **Problem:** when a user removes a duplicate source or changes priority, Health Connect's total for a recent day **falls**. Under the "only rises" rule, the inflated number stays forever.
   - **Fix:** allow a decrease when the row was written by **this** device (store a device id on the row). Keep "only rises" between **different** devices. Effort **S**, an app change plus a sync rule.
2. **Fix a code comment.** `readSteps.ts` says Health Connect "keeps 30 days of history from the first grant". In fact Health Connect keeps everything; an app can read only 30 days before its first grant without `READ_HEALTH_DATA_HISTORY` [S9]. Effort XS.
3. **Tell the user about phone counting.** One line in the Connect screen copy: reading steps can turn on the phone's own step counting [S12]. Effort XS.
4. **Optional: `READ_HEALTH_DATA_HISTORY`** for a longer first baseline (more than 30 days back). The library supports it (`ReadHealthDataHistory`). It costs another Play declaration and a consent line. Effort S. Only if the 14-day baseline or progress charts need older days.
5. **Optional: show the source.** Health Connect doesn't say which app "won" a day. A per-day "from Samsung Health / your phone" needs raw reads plus our own priority logic. **Recommendation: don't**; the unfiltered aggregate is the right number.
6. **Library gap.** 4.1.3 pins `connect-client:1.1.0`, so `getFeatureStatus`, matchmaking and the 1.2-alpha additions (set-level exercise segments, activity intensity) aren't reachable from JavaScript. These need a native module or a library update; see [nokaru-opportunities.md](nokaru-opportunities.md).

### For the workout proposal (#168)

The proposal already follows this file:
- `clientRecordId` plus a version taken from `updatedAt`;
- the >50%-overlap rule;
- active calories preferred, shown separately, never in the target;
- our own `dataOrigin` skipped.

Two notes:
- **The package map needs checking.** Its fixed map of package names to app names ("Fitbit") needs a check now that the Fitbit app is **Google Health** (since May 2026) [sources.md]. The display name has changed; whether the package name changed is **unverified**.
- **Duplicate sessions are expected.** Strava and Peloton re-uploads mean several candidate sessions per workout, and the largest-overlap rule handles them.

---

## Sources (checked 2026-11-30)

| Key | Source |
|---|---|
| S1 | Read data: https://developer.android.com/health-and-fitness/health-connect/read-data |
| S2 | Aggregate data (incl. app priority): https://developer.android.com/health-and-fitness/health-connect/aggregate-data |
| S3 | Sync data: https://developer.android.com/health-and-fitness/health-connect/sync-data |
| S4 | Write data: https://developer.android.com/health-and-fitness/health-connect/write-data |
| S5 | Metadata: https://developer.android.com/health-and-fitness/health-connect/metadata; Data format: https://developer.android.com/health-and-fitness/health-connect/data-format |
| S6 | Workouts experience guide: https://developer.android.com/health-and-fitness/health-connect/experiences/workouts |
| S7 | Sleep sessions: https://developer.android.com/health-and-fitness/health-connect/features/sleep-sessions; sleep experience guide: https://developer.android.com/health-and-fitness/health-connect/experiences/sleep |
| S8 | Jetpack release notes: https://developer.android.com/jetpack/androidx/releases/health-connect |
| S9 | Get started: https://developer.android.com/health-and-fitness/health-connect/get-started (and api.md) |
| S9b | Publish and declare access: https://developer.android.com/health-and-fitness/health-connect/publish |
| S10 | Rate limiting: https://developer.android.com/health-and-fitness/health-connect/rate-limiting |
| S11 | Google Play health permissions policy: https://support.google.com/googleplay/android-developer/answer/12991134 |
| S12 | Steps (on-device counting, synthetic package names): https://developer.android.com/health-and-fitness/health-connect/features/steps; phone data-source priority help: https://support.google.com/android/answer/16786157 |
| S13 | Onboard users: https://developer.android.com/health-and-fitness/health-connect/ui/onboard-users |
| S14 | Permissions UI: https://developer.android.com/health-and-fitness/health-connect/ui/permissions |
| S15 | Data attribution UI: https://developer.android.com/health-and-fitness/health-connect/ui/data |
| S16 | Health Connect Toolbox: https://developer.android.com/health-and-fitness/health-connect/test/health-connect-toolbox |
| S17 | Unit tests: https://developer.android.com/health-and-fitness/health-connect/test/unit-tests |
| S18 | Test cases: https://developer.android.com/health-and-fitness/health-connect/test/test-cases |
| L1 | `react-native-health-connect` releases: https://github.com/matinzd/react-native-health-connect/releases |
