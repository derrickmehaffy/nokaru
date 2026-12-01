# Brief 3: Resting heart rate and HRV, a recovery hint

**Status:** proposal, 2026-11-30. **Size:** S–M (app only in v1).

**Name it "recovery hint", not "readiness".** Nokaru already has a **Quick readiness check**: the five-question pre-exercise screen in the gym setup. Reusing the word would confuse a safety screen with a wellness hint.

## 1. User value

- **What it shows:** a raised morning resting heart rate, or a dropped HRV, compared with the person's own baseline, is a reasonable sign of poor recovery, illness or stress.
- **How:** on gym days, a quiet line on the Today workout card: "Your resting heart rate is up 7 bpm on your usual. Fine to train; consider the lighter option today."
- **What it never does:** block, change the plan on its own, or make a medical claim. **It is a hint.**

**Who gets it:** only people whose watch or ring writes these types: Samsung, Oura and Garmin (yes), Fitbit/Pixel (sparse, per community reports); see [sources.md](../sources.md). Everyone else sees nothing.

## 2. Records and permissions

| Item | Value |
|---|---|
| Records | `RestingHeartRateRecord`: instantaneous, `beatsPerMinute`; aggregates `BPM_AVG`, `BPM_MIN`, `BPM_MAX`. `HeartRateVariabilityRmssdRecord`: instantaneous, `heartRateVariabilityMillis` (RMSSD, ms); **no aggregates** ([record-types.md](../record-types.md#vitals)) |
| Permissions | `android.permission.health.READ_RESTING_HEART_RATE`, `android.permission.health.READ_HEART_RATE_VARIABILITY`. Each is its own toggle, and either alone is useful |
| Not used | `HeartRateRecord` (the raw all-day series): far more data, and not needed for a daily value |
| Library | 4.1.3: `readRecords` for both types, and `aggregateRecord` for resting HR. Its `RestingHeartRate` aggregate type exists |

## 3. Read strategy

**Health Connect doesn't deduplicate these types across apps**, so use **one origin per type**.

- **Default origin:** the app with the most records in the last 30 days.
- **Settings:** a picker beside the weight source (brief 1).

### Daily value

- **Resting HR:** the day's `BPM_MIN`, aggregated over the local day and filtered to the chosen origin. Most writers produce one value a day anyway.
- **HRV:** the day's records are often a few overnight or morning readings. Use the **median** of the day's RMSSD values from the chosen origin, read raw.

### Baseline

- **Window:** the **median of the previous 28 days**, excluding today, needing **at least 14 days** with data.
- **Spread:** the median absolute deviation. **Recommendation:** medians resist the odd bad night.

### Hint rules

All of these are recommendations, and the thresholds are owner questions.

| Signal | Condition |
|---|---|
| Resting HR "up" | today ≥ baseline + max(5 bpm, 2 × MAD) |
| HRV "down" | today ≤ baseline − max(15%, 2 × MAD) |
| What the hint shows | Show the line when **either** fires. Give a stronger line ("both up and down today") when both do. |
| Suppressed when | Today's value is missing, **or** the baseline has fewer than 14 days. |

### Cadence

- **When:** on foreground and "Sync now", single-flight.
- **How far back:** read the last 35 days on the first run, and the last 2 days after that.
- **Changes tokens:** none needed.

## 4. Where it lives

**v1 stays on the device only.** No server type and no MCP exposure.

- **Storage:** a small local table (`hr_daily`: `localDate`, `restingBpm`, `hrvMs`, `origin`) is enough. It's rebuilt from Health Connect on a new phone, since Health Connect keeps the history.
- **Why:**
  - it keeps sensitive vitals off the server;
  - it avoids a contract;
  - and the hint only matters on the phone in the gym.

### If the owner later wants trends on other devices or for Claude

Add a `daily-vitals` type:

| Field | Type |
|---|---|
| `localDate` | one live row per owner and date |
| `restingBpm` | integer 25–200, or null |
| `hrvRmssdMs` | number 1–300, or null |
| `source` | `health_connect` |
| `timeZone` | string |

It gets the automatic MCP `health_connect` area filter, as in brief 2's option A. Server effort: **S**.

## 5. Edge cases

- **Sick or after a bad night:** that's exactly when the hint should appear. The copy offers the plan's existing lighter options ("Do later", a swap). It never cancels.
- **New device or new origin:** a baseline built from a different device isn't comparable. Reset the baseline when the chosen origin changes, and show nothing for 14 days.
- **Medication:** beta-blockers and similar flatten resting HR, and GLP-1 medicines can raise it. If the profile's weight-loss-medication flag is on, **soften or skip** the resting-HR rule. That's an owner question, and it needs careful copy.
- **Units:** RMSSD in ms. Vendors' "HRV" numbers outside Health Connect (other algorithms or scores) aren't comparable, so only use the Health Connect record.
- **Time zones:** each record's own offset gives its local date. If the offset is null, use the device zone.
- **Permission revoked:** the hint disappears, and local rows are kept but not shown.
- **Sign-out:** clear the local table, because it holds health data on the device.

## 6. App changes

1. **`hc.ts`:** permission helpers for the two types, `restingHrDaily(range, origin)` and `hrvDaily(range, origin)`.
2. **`readRecovery.ts`:** the reads, the local table, the baseline and the rules (pure functions, unit-tested with fixtures: steady, raised, sparse, origin change).
3. **Today workout card:** one optional line with an info sheet ("How this works: compares your morning resting heart rate and HRV from {app} with your last 4 weeks. It's a hint, not medical advice.").
4. **Settings › Health Connect:** two toggles and the origin picker.
5. **Manifest, privacy page and Play declaration** ("Activity and fitness", vitals): owner.

## 7. Size

**S–M, as 2 PRs:**
1. The reader, the table and the rules (S–M).
2. The card line, settings and copy (S).

## 8. Risks and open questions for the owner

1. **Worth the permission prompt?** Two more vitals permissions for a hint that shows on a minority of days. **Recommendation:** ask only when the user opens the hint's settings, not at connect time.
2. **Thresholds:** +5 bpm or 2 × MAD for resting HR, −15% or 2 × MAD for HRV, with a 14-day minimum baseline.
3. **Medication flag:** skip the resting-HR rule when it's on?
4. **Device only vs server:** is v1 on the device fine (recommended)?
5. **Wording:** keep "recovery". Never "readiness", "risk" or anything diagnostic. Copy review needed.
6. **Fitbit/Pixel users** may rarely see it, because of sparse writes. Acceptable?

Sources: [record-types.md](../record-types.md), [sources.md](../sources.md), [best-practices.md](../best-practices.md), [api.md](../api.md). All checked 2026-11-30.
