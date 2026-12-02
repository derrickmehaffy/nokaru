# Brief 2: Sleep in the weekly check-in and on Today

**Status:** proposal, 2026-11-30; **revised 2026-12-01** for the owner's setup (P7 in the feature-gap study, #384). **Size:** M (server S for a new type; app M).

**What changed in this revision:**
- **Who writes sleep (§1):** checked for Zepp (the Helio Strap) and Samsung Health. **Both write sleep sessions with stages.**
- **The aggregate (§2):** what `SLEEP_DURATION_TOTAL` counts is **settled from the Android source**. It subtracts awake stages only when a session has stages.
- **New sections:** a **Today** line next to the check-in line, plus accuracy (§6), what not to claim (§7) and a proposal summary (§10).

Labels used below:
- **vendor-doc:** platform or vendor docs, including the AOSP source.
- **peer-reviewed:** a journal abstract or full text read.
- **review:** press.
- **unverified:** a forum post, an issue tracker, or something not re-checked.
- **inference:** our own reasoning.

All checked 2026-12-01. No medical claims: this shows the user's own sleep times, as their device estimated them.

## 1. User value, and who gets it

- **Why sleep matters here:** short sleep goes with more hunger, more snacking and weaker training. A line can explain a stalled week or a flat gym day without blame.
- **On Today**, one line in the morning: "Last night: **6 h 50 m** asleep (from Zepp)".
- **In the Monday check-in:** "This week: **avg 7 h 05 m** asleep · 5 of 7 nights recorded · bedtime within ±45 min on 4 nights".
- **No logging:** the device writes it, and Nokaru only reads.

**Who writes sleep to Health Connect** (vendor-doc, Google Health's per-partner list unless noted):

| Writer | Sleep sessions | Stages | Notes |
|---|---|---|---|
| **Zepp** (Amazfit, **the owner's Helio Strap**) | Yes | Yes ("duration, stages and schedule") | One-way, with a per-category Sleep toggle in Zepp (review, Notebookcheck). Zepp publishes no stage mapping. Whether naps arrive as separate sessions is **unverified**: Amazfit detects naps outside the sleep schedule (vendor-doc, Amazfit support). |
| **Samsung Health** | Yes | Yes: Awake, Light, REM and Deep (vendor-doc, Samsung developer blog, January 2024) | Sync "can be delayed"; Health Connect must be turned on inside Samsung Health. Reports of UNKNOWN stages and merged sessions are **unverified**: the forum pages wouldn't load. |
| Oura, Garmin | Yes | Yes | Both need their app opened or synced regularly (vendor-doc) |
| Google Health (formerly Fitbit) | Yes | Yes when the session is long enough; short naps have no stages (vendor-doc) | |

**For the owner:** if both Zepp and Samsung Health write the same night, Health Connect's **app priority list** decides between them in aggregates. `readRecords` returns both (vendor-doc, aggregate guide). So Nokaru picks **one origin per night** (§3).

## 2. Records and permissions

| Item | Value |
|---|---|
| Record | `SleepSessionRecord`: an interval (`startTime`, `endTime`, zone offsets, `title`, `notes`) with an optional `stages` list. Stage constants: UNKNOWN 0, AWAKE 1, SLEEPING 2, OUT_OF_BED 3, LIGHT 4, DEEP 5, REM 6, AWAKE_IN_BED 7. Stages sit inside the session, never overlap, and may leave gaps (vendor-doc, Android reference; sleep-sessions guide) |
| Aggregate | `SLEEP_DURATION_TOTAL`. **It subtracts AWAKE, OUT_OF_BED and AWAKE_IN_BED stages from the session span** (`DURATION_EXCLUDE_TYPES` in the framework source on AOSP `main`, rechecked 2026-12-01). **A session without stages counts its whole span**, and gaps and UNKNOWN stages count as sleep. Older Health Connect builds on Android 13 weren't checked. It removes overlaps between apps by the user's priority list |
| Naps | Health Connect has **no field** that marks main sleep against a nap (vendor-doc, by absence). Nokaru classifies them (§3) |
| Permission | `android.permission.health.READ_SLEEP` |
| History | 30 days before the first grant (vendor-doc), which is enough for a weekly check-in. No history or background permission |
| Library | 4.1.3: `aggregateRecord` and `readRecords('SleepSession')`. Aggregates carry `dataOrigins` |

## 3. Read strategy

### Which night a session belongs to

Attribute sleep to the **wake-up date** (best-practices §3). For local date *D*, the night window is **D−1 18:00 → D 18:00** in the device zone, as before. (A noon-to-noon window is the common alternative, inference; either works with the nap rule below.)

### Per night

1. **Choose the origin:** the top app in Health Connect's priority list that wrote a session in the window. Otherwise, the origin with the longest session. Never merge stages across origins.
2. **Read that origin's sessions** in the window (`readRecords`), and **merge overlapping sessions**. Overlapping nights from two writers inflate totals: one open-source app reported about 11.5 h on a single night (unverified, issue tracker).
3. **Main sleep:** the longest merged block that ends in the window. Other blocks shorter than **90 minutes** that start between 09:00 and 18:00 are **naps**, kept out of "last night" (inference; owner question).
4. **Time asleep:** with stages, it's the sum of LIGHT + DEEP + REM + SLEEPING. That matches the aggregate except for gaps and UNKNOWN stages, which we **don't** count, the safer reading. Without stages, it's the session span, labelled **"in bed"** (`staged: false`).
5. **Cross-check:** the aggregate over the window. If it differs from our figure by more than 60 min, log it (no PII) and keep ours.
6. **Plausibility:** skip a night under 30 min or over 16 h.

### Bedtime consistency (check-in only)

- **The figure:** count the nights whose sleep start falls within **±45 min** of the week's median start (inference).
- **Why:** regularity is associated with outcomes in large studies, sometimes more strongly than duration (peer-reviewed, Windred 2024; the Sleep Regularity Index, Phillips 2017). We use it only as a plain count, **never** as a risk statement.

### Cadence

- **First read:** the last 30 nights.
- **Each sync:** re-read the **last 3 nights**. Samsung syncs late, and a session can be **rewritten after the night ends** (vendor-doc, Samsung; unverified, a Gadgetbridge fix for start times that moved).
- **When:** foreground and "Sync now" only, single-flight, as steps.
- **Today's line:** if last night isn't there yet, show nothing. Never "no sleep".

## 4. Dedupe and edge cases

- **Two writers (Zepp and Samsung):** one origin per night (§3). The user can pin the sleep source in Settings › Health Connect.
- **Split nights** (woke at 3:00, slept again 4:00–7:00): sessions from one origin, close together, merged into the main block if the gap is under 60 min (inference).
- **Missing nights:** no row; never 0. The check-in line shows only with **at least 4 of 7** nights.
- **Time zones:** each session keeps its own offsets; the day comes from the end offset. If an offset is null, use the device zone.
- **Permission revoked:** both lines disappear.
- **Sign-out:** clear the local read state; server rows are per owner.

## 5. Where to store it: option A, a `sleep-nights` type (recommended)

| Field | Type | Rules |
|---|---|---|
| `clientId` | string ≤ 36 | as every type |
| `localDate` | `YYYY-MM-DD` | the wake-up date; **one live row per owner and `localDate`** (the `day-offs` 409-adopt rule) |
| `minutesAsleep` | integer 0–1440 | §3 step 4 |
| `minutesInBed` | integer 0–1440, or null | the main block's span |
| `sleepStart` | ISO time, or null | the main block's start, for consistency |
| `staged` | boolean | true when stages were used |
| `source` | `health_connect` | so `owned.ts` hides it from MCP unless the `health_connect` area is granted (SEC-031) |
| `timeZone` | string ≤ 64 | the device zone used |
| `documentId`, `updatedAt`, `deletedAt` | server | as every synced type |

- **Sync:** a re-read that changes a night **updates** the row, and the value can go down.
- **Shared schema first:** `SleepNightInput`.
- **MCP:** an optional `list_sleep` tool behind the `health_connect` area; v1 can skip it.
- **No stages are stored**, only minutes asleep and in bed. That keeps the server row small and avoids over-reading stages (§6).
- **Server effort S.**

**Option B** (a key in check-in `stats`) is still not recommended. It has no history, and it would leak Health Connect data through the `checkins` MCP area.

## 6. Accuracy: what's dependable

- **Time asleep and sleep/wake timing are reasonably dependable; stages are not.**
  - Chinoy 2021: 7 devices against PSG. Sleep detection was good (sensitivity ≥ 0.93), wake detection weak (specificity 0.18–0.54), and stages inconsistent.
  - Schyvens 2025: 6 wrist devices. Most overestimated total sleep by up to about 40 min; stage agreement was fair to moderate.
  - Robbins 2024: sleep duration close to PSG for three popular devices (peer-reviewed; the lead author advises Oura).
- **Amazfit and the Helio Strap:** no polysomnography validation is indexed in PubMed (searched 2026-12-01). One reviewer found the Helio's sleep and wake times usually close to reference devices, with one night starting about 37 min early (review, DC Rainmaker).
- **So:**
  - show **time asleep** as "estimated by your device";
  - keep **stages out of Nokaru**;
  - prefer **weekly averages** to single nights;
  - expect "asleep" to run slightly high, since devices miss short wakings.

## 7. What not to claim

- **FDA's general-wellness guidance (January 2026)** lists "sleep management, such as tracking sleep trends" as a wellness claim. Values, trends, baselines and summaries are fine. Naming disorders or diagnostic thresholds, clinical alerts, treatment guidance or claims of clinical accuracy are not (vendor-doc, FDA).
- **Never use:** apnea, insomnia, disorder, abnormal, deficit or "sleep debt", mortality or disease risk, a sleep **score**, red/amber/green, or a push notification about sleep.
- **General information allowed:** "Many adults aim for 7 hours or more" (peer-reviewed, the AASM/SRS consensus, Watson 2015; vendor-doc, CDC). Show it once in the info sheet as information, **not as a target or a judgement** on the week. Needs vary between people, and the consensus itself says so.
- **The info sheet:** "Sleep times come from {app} via Health Connect and are your device's estimate. Nokaru shows them to help you spot patterns; it isn't medical advice."

## 8. App changes

1. **`hc.ts`** (App 2): `READ_SLEEP` helpers, `sleepSessionsBetween(start, end, origin)` and `sleepDurationBetween(start, end)`.
2. **`readSleep.ts`** (App 2): night windows, origin choice, merging, nap classification, time asleep, the plausibility check, upserts through a `sleep_nights` table and outbox op. Pure functions with fixtures:
   - staged and unstaged nights;
   - two writers;
   - a split night and a nap;
   - a late rewrite;
   - a zone change.
3. **Today** (App 1 owns Today): one optional morning line; the data comes from App 2's reader.
4. **Check-in** (App 2): the week line with average, nights recorded and bedtime consistency, under the steps stat, with a 7-day sparkline.
5. **Settings › Health Connect** (App 2): a sleep toggle and a source picker.
6. **Manifest, privacy page and Play declaration** ("Sleep"): owner; Site for the privacy page.

## 9. Size

**M overall**, in 4 PRs:
1. Server type and shared schema (S).
2. App reader and storage (M).
3. The check-in line (S).
4. The Today line (S).

## 10. Proposal summary (for the backlog)

| Item | Value |
|---|---|
| **What the user sees** | Today: "Last night: 6 h 50 m asleep (from Zepp)". The Monday check-in: the week's average, nights recorded, and bedtime consistency. No stages, scores or judgements. |
| **Data** | One row per night: minutes asleep, minutes in bed, sleep start, a staged flag and the source. Read from one Health Connect origin per night. |
| **Permission** | `READ_SLEEP`, asked when the user turns sleep on. No history or background permission. |
| **Privacy line** (Site) | "If you turn on sleep, Nokaru reads your sleep times from Health Connect when the app is open and saves the nightly totals to Nokaru's server with your other entries. Claude sees them only if you allow Health Connect data." |
| **Owner sessions** | Server (type and shared schema first), App 2 (reader, check-in, settings), App 1 (Today line), Site (privacy). |
| **Size** | M |

## 11. Open questions for the owner

1. **Option A** (a server row per night; recommended) vs device-only, which would lose history across devices.
2. **Naps:** leave them out of "last night" (recommended), or count them separately?
3. **Night window:** 18:00 to 18:00 (as before), or noon to noon?
4. **Asleep vs in bed:** show asleep when stages exist, and in bed otherwise, labelled.
5. **The 7-hour line in the info sheet:** include it, or leave out any reference figure?

## Sources (read 2026-12-01)

| Kind | Source |
|---|---|
| vendor-doc | Google Health: connect third-party devices and apps (per-partner lists): https://support.google.com/googlehealth/answer/14236613 · sleep stages and naps: https://support.google.com/googlehealth/answer/14236712 |
| vendor-doc | Samsung Developer blog, "Managing sleep data with Samsung Health and Health Connect" (2024-01-22): https://developer.samsung.com/health/blog/en/managing-sleep-data-with-samsung-health-and-health-connect |
| vendor-doc | Android: `SleepSessionRecord`, https://developer.android.com/reference/kotlin/androidx/health/connect/client/records/SleepSessionRecord · sleep sessions guide, https://developer.android.com/health-and-fitness/guides/health-connect/develop/sleep-sessions · aggregate guide (priority dedupe), https://developer.android.com/health-and-fitness/guides/health-connect/develop/aggregate-data |
| vendor-doc | AOSP framework `SleepSessionRecord.java` (`DURATION_EXCLUDE_TYPES`): https://android.googlesource.com/platform/packages/modules/HealthFitness/+/refs/heads/main/framework/java/android/health/connect/datatypes/SleepSessionRecord.java |
| vendor-doc | Amazfit support, daytime sleep and naps: https://support.amazfit.com/us/amazfit_active_max/docs/IPUJd2Kfdogs5wxWDJScbOObnBh |
| review | Notebookcheck, Amazfit Health Connect sync: https://www.notebookcheck.net/Amazfit-smartwatches-get-new-Health-Connect-data-sync-feature.951489.0.html · DC Rainmaker, Helio Strap review: https://dcrainmaker.com/2025/06/amazfit-helio-band-in-depth-review-99-no-sub-fee-but-worth-it.html |
| peer-reviewed | Chinoy 2021, *Sleep* (PMID 33378539); Robbins 2024, *Sensors* (PMID 39460013); Schyvens 2025, *SLEEP Advances*, https://academic.oup.com/sleepadvances/article/6/2/zpaf021/8090472 |
| peer-reviewed | Watson 2015, AASM/SRS consensus (PMID 26039963); Windred 2024, *Sleep* (PMID 37738616); Phillips 2017, Sleep Regularity Index (PMID 28607474) |
| vendor-doc | CDC, About sleep: https://www.cdc.gov/sleep/about/index.html · FDA, General Wellness guidance (January 2026): https://www.fda.gov/media/90652/download |
| unverified | Samsung developer-forum threads on UNKNOWN stages and merged sessions (not collected: 404 or empty pages); OpenVitals issue #181 (overlapping nights); Gadgetbridge PR #6301 (session start times moving between syncs) |
| internal | [api.md](../api.md), [record-types.md](../record-types.md), [best-practices.md](../best-practices.md), [sources.md](../sources.md) |
