# What Zepp actually writes to Health Connect (observed)

This page records what the Zepp app wrote to Health Connect on one real phone, and what Nokaru would need to read it. Until now, what we knew about Zepp came from press and community posts ([sources.md](sources.md#zepp-amazfit)). This page answers the checklist in sources.md for Zepp with direct observation.

**What was checked, and how (2026-12-04):**
- **The phone:** one Android 17 device with Health Connect module 17, Zepp 10.11.1 and Nokaru 1.7.0.
- **The device:** one Amazfit wearable, synced through Zepp.
- **The method:** read-only.
  - `dumpsys package` and `dumpsys healthconnect` over adb showed which permissions were granted and which apps had contributed data.
  - Health Connect's own export file showed the record types, their fields and their spacing.
- **Structure only:** no values, times or dates from the data appear here.
- **Labels:**
  - **observed:** seen directly in this check, on one device with about two days of data.
  - **vendor-doc**, **review**, **inference:** as in the rest of this folder.

**Still to do:** a second pass after a gym session with the device, to see how a Zepp strength workout comes through (§4).

## Summary

- **Zepp writes nothing until the user links it.** Zepp declares about 29 Health Connect write permissions, but it writes only after the user goes to Zepp › Profile › 3rd-party account linking › Health Connect and allows the types. Before linking, Health Connect listed Zepp as declared, with no data contributed. (observed)
- **Once linked, it writes sleep with stages, minute-by-minute heart rate, overnight HRV and respiratory rate, a daily resting heart rate, steps, distance and total calories.** (observed)
- **It writes HRV.** That corrects [brief 3](briefs/03-recovery-hint.md), which said Zepp doesn't share HRV with Health Connect, based on Google's partner list. (observed)
- **It wrote no SpO₂, no active calories and no exercise sessions** in the data checked. It holds the permissions for all three. There was no workout yet, so the exercise check is still open. (observed)
- **Nokaru 1.7.0 already holds the reads for Zepp's sleep, heart rate, steps and distance.** It also declares HRV, resting heart rate and total calories. Those are granted when the user turns on the feature that uses them: the recovery hint for HRV and resting HR, and workout calories for total calories. Only respiratory rate is not declared (§5). (observed, plus the app's code)
- **1.7.0 can't keep up with Zepp's HRV density.** The recovery hint's reader stops at 1,000 vitals, oldest first. At about one HRV reading a minute through each night, that cap is reached within a few nights, so the most recent nights are missed. App 1 has a fix planned for 1.8 (§5).

## 1. Record types Zepp wrote

All records carry `recordingMethod` = automatically recorded and a `clientRecordId` (observed). The device fields are sparse: sleep is tagged with device type *watch*, while heart rate, steps, distance and calories are tagged *unknown*. None of them carries a manufacturer or model (observed).

| Record type | Kind | Shape seen (observed) | Nokaru 1.7.0 can read it? |
|---|---|---|---|
| `SleepSessionRecord` | interval with stages | One session per night, with `title` set and `notes` empty. About 25–30 stages a night. The stage types used are **awake, light, deep, REM** only; never "sleeping", "out of bed" or "unknown". | Yes (`READ_SLEEP`) |
| `HeartRateRecord` | series | **One sample per record, one record per minute**, all day: about 1,440 records a day. | Yes (`READ_HEART_RATE`) |
| `HeartRateVariabilityRmssdRecord` | instant | About one a minute, **only during sleep**. | Declared; granted when the recovery hint is turned on |
| `RespiratoryRateRecord` | instant | About one a minute, only during sleep, at the same times as HRV. | **No**: not declared |
| `RestingHeartRateRecord` | instant | **One a day.** | Declared; granted when the recovery hint is turned on |
| `StepsRecord` | interval | Fixed **10-minute** buckets. | Yes (`READ_STEPS`) |
| `DistanceRecord` | interval | Short intervals of a few minutes to about half an hour, paired one-to-one with the calorie records below. They look like activity bouts (inference). | Yes (`READ_DISTANCE`) |
| `TotalCaloriesBurnedRecord` | interval | The same intervals as distance. | Declared; asked for as a workout-calorie fallback when no active calories exist |

**Permitted but not seen:**

| Record type | Notes |
|---|---|
| `ActiveCaloriesBurnedRecord` | Nokaru reads active calories first, so for Zepp it relies on the total-calories fallback. |
| `OxygenSaturationRecord` (SpO₂) | Not written, although the permission is granted. It may need SpO₂ tracking switched on in Zepp (inference). |
| `ExerciseSessionRecord` | No workout had been recorded yet (§4). |
| `Vo2MaxRecord` | Zepp 10.11 did not request this permission. |
| Weight and body composition | No scale was linked. |

**Sample spacing:** the "about one a minute" figures for heart rate, HRV and respiratory rate are medians. Gaps happen (observed).

## 2. Sync timing

- **On first link, Zepp backfilled everything the device held**, about two days on this device. Every record arrived in one burst, so this check says nothing about day-to-day latency (observed).
- **How far back Zepp backfills on a device with a long history is unknown.** The device here was new.
- **Day-to-day latency** is still to measure in pass 2, by comparing each record's `lastModifiedTime` with its end time. Until then, the community figure stands: minutes to hours, whenever the band syncs to the phone ([sources.json](sources.json)).

## 3. Sources and priority

- **Two writers for steps:** on this phone, Samsung Health and the phone's own step counter also write steps. That makes Zepp a second writer, so the de-duplication and priority rules in [best-practices.md](best-practices.md) apply (observed).
- **Sleep and heart rate:** Zepp was the only writer of sleep in the data checked. It was nearly the only writer of heart rate; one other app had written a few records (observed).
- **Health Connect's export:** on Android 17 it is a **scheduled** export to cloud storage, with no one-off button. The file is a zip holding an unencrypted SQLite database (observed). That makes it a useful test tool, but it is not something the app can rely on.

## 4. Exercise sessions (pending)

No Zepp workout existed at the time of this check. After a gym session, pass 2 will record:
- the `exerciseType` Zepp uses for strength training, and whether it is the strength type or a generic one;
- whether it writes `segments` (sets and reps) or `laps`;
- whether `title`, `notes` or a rate of perceived exertion are set;
- how heart-rate density during the session compares with the all-day one-a-minute rate (see [strength-hr.md](strength-hr.md));
- calories and distance written for the session;
- the delay from the end of the workout to the record appearing.

For comparison, the one other writer of exercise sessions on this phone, a gym-equipment app, sets `title` and a rate of perceived exertion, and writes no segments or laps (observed).

## 5. What Nokaru would need

| To use… | Read permission | Status in 1.7.0 and note |
|---|---|---|
| Overnight HRV (the [recovery hint](briefs/03-recovery-hint.md)) | `READ_HEART_RATE_VARIABILITY` | **Declared** (#493). Granted when the user turns on Settings › Health Connect › Recovery hint. Zepp writes it during sleep only, about one a minute. The reader's 1,000-record cap, oldest first, misses recent nights at this density; a fix is planned for 1.8. Take the night's median or mean, not a single reading (inference). |
| Resting heart rate (recovery hint) | `READ_RESTING_HEART_RATE` | **Declared** (#493), granted with the recovery hint. One a day. |
| Calories from Zepp | `READ_TOTAL_CALORIES_BURNED` | **Declared.** Asked for as a workout-calorie fallback when there are no active calories. Zepp writes total, not active. Total calories include resting burn (record-types.md), so they can't be dropped in as active calories. |
| Respiratory rate | `READ_RESPIRATORY_RATE` | **Not declared.** Optional; no feature uses it yet. |

**How to read it:**
- **Sleep** needs no new permission. Map the four stage types Zepp uses, and don't expect "sleeping" or "unknown" from Zepp.
- **Heart rate** at one record a minute means about 1,440 records a day. Use the aggregate API (`HeartRateRecord.BPM_AVG`, `BPM_MIN` and `BPM_MAX`) rather than `readRecords` for any day-level number, and page through any raw reads ([api.md](api.md)).
- **Filtering by source:** to show Zepp's data only, filter on the data origin `com.huami.watch.hmwatchmanager` (observed package name).
- **Background reads:** if a check-in should update before the app is opened, it needs `READ_HEALTH_DATA_IN_BACKGROUND` ([api.md](api.md)). 1.7.0 doesn't hold it.

## 6. Corrections to other files

- **[brief 3](briefs/03-recovery-hint.md):** Zepp **does** write HRV (RMSSD) to Health Connect (observed). The brief's "resting HR alone" conclusion for Zepp users no longer holds, so both signals are available.
- **[sources.json](sources.json), Zepp entry:** updated in this change with the observed types, heart-rate density, the missing SpO₂ and active calories, and the backfill-on-link behaviour.
