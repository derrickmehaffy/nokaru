# Writing gym sessions to Health Connect: what Samsung Health, Zepp and Health Connect do with them

**The question (feature-gap P4; #168's proposed contract):**
- When Nokaru writes a finished gym session to Health Connect as an `ExerciseSessionRecord`, what happens in Samsung Health and Zepp?
- Does anything get counted twice?
- Does #168's overlap rule hold up?
- How can QA test it?

**The short answer:**
- **Health Connect never merges or de-duplicates workout sessions.** A Zepp strap session and a Nokaru session for the same gym visit are stored as **two records**, and each reading app decides what to do.
- **Only Activity and Sleep aggregates** are de-duplicated by the user's app priority list.
- **Nokaru writes no calories,** so Health Connect's own totals can't double count.
- **Zepp never reads** from Health Connect, so it never sees our session.
- **Samsung Health syncs exercise both ways,** but doesn't document how it shows overlapping third-party sessions. A forum report says it showed one of two overlapping copies.
- **#168's rule ("if another app recorded it, link, don't write") is the right defence.** The open risk is a **late** Zepp session: our copy may already be in Samsung Health when we delete it. That needs a test on the owner's phone.

Checked 2026-12-02. Labels:
- **vendor-doc:** Android, Samsung or Google documentation.
- **review:** press.
- **unverified:** a forum post or search snippet.
- **inference:** our own reasoning.

## 1. Findings

| Question | Finding | Label |
|---|---|---|
| **Does Health Connect merge overlapping sessions?** | **No.** Only Activity and Sleep data are de-duplicated, and only in aggregates: "Only the Activity and Sleep data types are deduped by Health Connect" (rechecked on the aggregate-data page). Sessions are separate records. HC may **reject** a session that overlaps the **same app's** existing data, and tells apps to keep their own sessions from overlapping. Overlaps across apps are allowed and left to readers. | vendor-doc (aggregate guide; workouts guide) |
| **Is exercise duration de-duplicated by priority?** | Not documented. Exercise sits under Activity in HC's UI, so it might be. **Test it** (§3). | unverified |
| **Calories** | A session holds no energy. Calories are separate `ActiveCaloriesBurned` / `TotalCaloriesBurned` records over the same time range. Nokaru writes **no** calories (#168), so HC holds only Zepp's, and its totals can't double count. A *reader* app could still attribute Zepp's calories to both overlapping sessions (inference). | vendor-doc; inference |
| **Zepp** | **Write-only** to HC since January 2025; it never reads. A Nokaru session never appears in Zepp. | review (Notebookcheck; Gadgets & Wearables) |
| **Samsung Health** | Documents a **two-way** HC sync. `ExerciseSessionRecord` is in its mapping, with exercise calories, distance and heart rate as their own types. The **activity tracker** (daily steps and activity) isn't synced. It doesn't document whether third-party sessions show in Exercise or history, or count toward daily goals. Forum reports, about 2 years old: Hevy lifting sessions did appear, but late and sometimes without calories; with an overlapping Strava copy, Samsung showed **Strava's** instead. | vendor-doc (Samsung developer blog, February 2025; HC FAQ); unverified (forum) |
| **Google Health app** | Reads and writes exercise via HC. It publishes **no de-dupe rule** for overlapping third-party sessions, and warns users not to record one workout in two apps. | vendor-doc |
| **Writing well** | Required: start, end, exercise type, and `metadata` with **recording method** and **device type** (mandatory). Use `clientRecordId` and an increasing `clientRecordVersion` for idempotent upserts. `WRITE_EXERCISE` permission. Strength segments with weight, set index and RPE need connect-client ≥ 1.2.0-alpha06. Google gives **no** guidance on avoiding a duplicate when another app recorded the same workout. | vendor-doc (write-data guide; `ExerciseSessionRecord`, `ExerciseSegment` reference) |

## 2. What this means for #168 (inference unless noted)

1. **Keep the overlap rule.** Linking instead of writing, when another app already has the gym visit, is the only thing standing between the user and two strength sessions in Samsung Health or Google Health. HC itself won't merge them.
2. **The late-arrival case is the real risk.**
   - **The sequence:** Zepp often syncs hours later. #168 then deletes our HC copy and links.
   - **The unknown:** Samsung Health stores what it reads, and nobody documents whether it **removes** its copy when the HC record is deleted. If it doesn't, the user keeps a stale duplicate.
   - **A cheap mitigation if the test shows stale copies:** **delay the write** until the next app open at least **2 hours after the session ends**, so a strap that syncs reasonably soon is already in HC and we never write. Keep the immediate write as an option for users without a strap.
3. **Never write calories or heart rate.** Already #168's rule; this confirms it avoids double counting in HC.
4. **Never write overlapping Nokaru sessions.** A gym session's cardio blocks stay inside the session record, and are never written on their own. An ad-hoc walk that overlaps a gym session (unusual) is written only for the non-overlapping one, or not at all. HC may reject same-app overlaps.
5. **Metadata:** `recordingMethod = ACTIVELY_RECORDED` (the user logged it live in the app). Device type: phone. Title: "Strength training (Nokaru)" or the routine's name (P14). Notes left empty by default: other apps may show them.
6. **Exercise duration:** if the §3 test shows HC's exercise-duration aggregate **isn't** priority-de-duplicated, a user with both sessions would see doubled "exercise minutes" in HC's own summary. The overlap rule prevents that too.

## 3. Test plan

### A. Emulator (QA 1; no Samsung Health)

- **Setup:**
  - A Nokaru dev build with `WRITE_EXERCISE` and the #168 code.
  - A stand-in "other app" writer (the Toolbox, below).
- **The writer:** Google's **Health Connect Toolbox** writes any record type under its own package, so its records have a different data origin (vendor-doc; the origin use is inference).
  - **Approved by the owner (2026-12-02, through the PM), for the QA emulator only, never his phone.** It's an APK, outside COMMON §7's standing download OK, so these conditions apply (security on #492):
    - download only from the official link (`goo.gle/health-connect-toolbox`, a ZIP);
    - record the **sha256 of both the ZIP and the APK** in the QA notes;
    - install it only on a **throwaway QA AVD**, never on the shared Fold AVDs;
    - **uninstall it after the run** and delete the AVD, ZIP and APK (cleanup, below);
    - **never commit it** to the repo or use it in CI.
  - **When:** QA 1 runs plan A **after #492 merges** and the #168 code is in a dev build.
  - **Without it:** unit-test the matching with `FakeHealthConnectClient`, and skip A2 and A3 on the device.

**Running it** (all adb through the guarded wrapper, COMMON §7):

1. **Make the throwaway AVD:** a **Google APIs, API 34+** image, which has Health Connect built in (vendor-doc; inference for emulators):
   `avdmanager create avd -n nokaru-qa-hc -k "system-images;android-34;google_apis;x86_64"`
2. **Boot it with the main checkout's `app/scripts/emu-start.sh nokaru-qa-hc <port>`** (not a worktree's copy, COMMON §5). The machine allows **two emulators at once**, and the script refuses a third. If two are running, stop one of yours, or ask the PM which to stop.
3. **Unzip the Toolbox into a new, empty directory** (it's untrusted data), record both sha256s, then install both apps through the wrapper:
   `ADB_EMU_SERIAL=emulator-<port> app/scripts/adb-emu.sh install <toolbox>.apk` (and the same for the Nokaru dev build).
4. **Run A1–A9.**
5. **Clean up:**
   - `ADB_EMU_SERIAL=emulator-<port> app/scripts/adb-emu.sh uninstall <toolbox package>`;
   - `ADB_EMU_SERIAL=emulator-<port> app/scripts/adb-emu.sh emu kill`;
   - `avdmanager delete avd -n nokaru-qa-hc`;
   - delete the ZIP, the APK and their directory.

| # | Steps | Expected |
|---|---|---|
| A1 | Finish a gym session with no other app's session | One `ExerciseSessionRecord`: origin `app.nokaru`, strength type, our start and end, `clientRecordId` = the session's `clientId`. **No** calorie or heart-rate records from Nokaru. |
| A2 | Toolbox writes a strength session covering 70% of the gym visit, **plus an `ActiveCaloriesBurnedRecord` in the same window**, **before** we finish | We **don't** write. `linkedExternalId` is set; `externalCalories` comes from the Toolbox's calories, labelled. |
| A3 | Toolbox writes the overlapping session **after** ours was written; then send Nokaru to the background and reopen it (or tap "Sync now") to trigger the re-match | Our HC record is deleted by `clientRecordId` and the link is set. |
| A4 | Toolbox session overlaps only 30% | We write ours; both records exist; no link. |
| A5 | Edit our session's end time | Same record upserted (higher `clientRecordVersion`), no duplicate; re-match runs. |
| A6 | Delete the workout | Our HC record is deleted. |
| A7 | With A4's two records, set the order in **Health Connect settings › Data and access › Activity › App priority**, with each app first in turn. Each time, read the exercise-duration total over the window: in the **Toolbox**, if it offers aggregates (its docs show only raw reads, so check); otherwise in a **dev-build-only Developer options row** that shows the total on screen, never in logs (App 1's design; it needs App 2's OK on `hc.ts` and a PM slot) | Record whether the total is de-duplicated. **This settles the open question in §1.** |
| A8 | Revoke `WRITE_EXERCISE` in Health Connect settings › Apps › Nokaru, or with `ADB_EMU_SERIAL=emulator-<port> app/scripts/adb-emu.sh shell pm revoke app.nokaru android.permission.health.WRITE_EXERCISE`; then finish a session | No write, no crash; the setting shows as off. |
| A9 | A gym session plus an ad-hoc walk overlapping it | Nokaru never writes two overlapping records of its own. |

### B. The owner's Fold (owner-run; sessions never touch his phone, COMMON §7)

A short checklist, like [sources.md › Checking a source on a phone](sources.md#checking-a-source-on-a-phone), once a build with #168 is installed:

1. **No strap workout:** after a gym session, does Samsung Health › Exercise show "Strength training" from Nokaru? Note how long it took.
2. **Strap workout started in Zepp:** Nokaru should link and not write. Samsung shows only Zepp's session.
3. **The late case:** finish without opening Zepp, so Nokaru writes. Then sync Zepp hours later, so Nokaru deletes its copy and links. **Does Samsung Health still show Nokaru's session the next day?** This decides whether the §2.2 delay is needed.
4. **Daily totals:** do Samsung's activity, calories or Together numbers change because of Nokaru's session? Expected: no.
5. **Google Health app**, if installed: as 1–3.
6. **A deleted session** (the narrowed #168, which writes only): with "Save gym sessions to Health Connect" on, finish a gym session, check that Samsung Health › Exercise shows it, then delete that session. The app has no way to delete a gym session yet (only the API does: a tombstone, `PUT /api/workout-sessions/:documentId` with `{ "data": { "deletedAt": "<iso>" } }` (sync.md; there is no `DELETE`, it answers 403)), so this check waits for one. **Does Samsung Health still show it the next day?** If it does, the app adds those ids to the deleted-record list (activity.md §3), as gym.md says.

Since #168 was narrowed to writing only (no links), checks 2 and 3 are out of scope; check 6 replaces check 3 for the stale-copy question (QA 3 on #168).

## 4. Proposal summary (for #168 and the backlog)

| Item | Value |
|---|---|
| **Design changes to #168** | none required. Add the §2.4 same-app overlap rule, the §2.5 metadata, and, **if B3 shows stale copies,** the §2.2 delayed write (next open at least 2 h after the session ends; an "immediately" option for users without a strap). |
| **Permissions** | `WRITE_EXERCISE` only, as #168 says. |
| **Privacy** | Health Connect then holds our sessions under the user's control. Other apps may read them, which the existing write-setting copy should say. |
| **Owners** | Build: Server (#168 contract notes), App 1 (the write and matching), QA 1 (plan A), the owner (checklist B). |
| **Size** | **S** for the test plan and contract notes; the delayed write, if needed, **S**. |

## 5. Open questions

1. ~~Install the Health Connect Toolbox?~~ **Approved by the owner** (2026-12-02), on a throwaway QA AVD only, with the §3A conditions.
2. **If Samsung keeps stale copies (B3):** delay by default, or keep the immediate write and accept the occasional duplicate?

## Sources (read 2026-12-02)

| Kind | Source |
|---|---|
| vendor-doc | Android: Aggregate data (priority de-duplication, Activity and Sleep only), https://developer.android.com/health-and-fitness/health-connect/aggregate-data (rechecked by direct fetch) |
| vendor-doc | Android: Workouts experience (clientRecordId, same-app overlaps, the Toolbox, `FakeHealthConnectClient`), https://developer.android.com/health-and-fitness/health-connect/experiences/workouts · Write data (upsert, versions, mandatory metadata), https://developer.android.com/health-and-fitness/health-connect/write-data |
| vendor-doc | Android reference: `ExerciseSessionRecord`, https://developer.android.com/reference/kotlin/androidx/health/connect/client/records/ExerciseSessionRecord · `ExerciseSegment`, https://developer.android.com/reference/kotlin/androidx/health/connect/client/records/ExerciseSegment · Training plans, https://developer.android.com/health-and-fitness/health-connect/features/training-plans |
| vendor-doc | Android: Health Connect Toolbox, https://developer.android.com/health-and-fitness/health-connect/test/health-connect-toolbox |
| vendor-doc | Samsung Developer: Accessing Samsung Health data through Health Connect (2025-02-18), https://developer.samsung.com/health/blog/en/accessing-samsung-health-data-through-health-connect · Health Connect FAQ, https://developer.samsung.com/health/health-connect-faq.html |
| vendor-doc | Google Health: connect third-party devices and apps, https://support.google.com/googlehealth/answer/14236613 · use Health Connect, https://support.google.com/googlehealth/answer/14506680 |
| review | Notebookcheck (2025-01-23), https://www.notebookcheck.net/Amazfit-smartwatches-get-new-Health-Connect-data-sync-feature.951489.0.html · Gadgets & Wearables (2025-01-24), https://gadgetsandwearables.com/2025/01/24/zepp-health-connect/ |
| unverified | Samsung Community: third-party sessions in Samsung Health (Hevy late, Strava's copy chosen), https://community.samsung.com/us/conversations/Galaxy-Watch/Samsung-Health-calorie-count/us_3176996 |
| not collected | Hevy help centre (403); two Android Authority articles on Google Health (403) |
| internal | #168 (proposed contract for Health Connect workout links); the design spec §11 write rules; [brief 04](briefs/04-strength-segments.md) |
