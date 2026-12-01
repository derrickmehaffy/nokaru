# Brief 2: Sleep duration in the weekly check-in

**Status:** proposal, 2026-11-30. **Size:** M (server S for a new type; app M).

## 1. User value

- **Why sleep matters here:** short sleep goes with more hunger, more snacking and weaker training. A line in the Monday check-in ("You averaged **6 h 10 min** of sleep, 4 of 7 nights under 6½ h") explains a stalled week without blame. It also gives the if-then suggestions a new lever (for example "If I'm in bed by 23:00, I'll…").
- **No logging:** nothing to log. Anyone who wears a watch or ring that writes sleep to Health Connect (Samsung, Oura, Garmin, Google Health and others; [sources.md](../sources.md)) gets it for free.
- **Scope:** **duration only**, never stages. Stages differ by device and invite over-interpretation.
- **Nokaru's design** lists weekly sleep in the check-in as a v2 item. This brief is that item.

## 2. Records and permissions

| Item | Value |
|---|---|
| Record | `SleepSessionRecord`: an interval with nested `stages` (8 values) ([record-types.md](../record-types.md#sleep)) |
| Aggregate | `SleepSessionRecord.SLEEP_DURATION_TOTAL`. Health Connect deduplicates **sleep** by the user's app priority ([api.md §5](../api.md#5-aggregation)) |
| Permission | `android.permission.health.READ_SLEEP` |
| Library | 4.1.3: `aggregateRecord` and `readRecords('SleepSession')`. Every aggregate result carries `dataOrigins: string[]` (`BaseAggregate` in `src/types/aggregate.types.ts`) |

## 3. Read strategy

### Which night a session belongs to

Attribute sleep to the **wake-up date** (best-practices §3). For local date *D*, the "night window" is **D−1 18:00 → D 18:00** in the device zone, so naps after 18:00 count toward the next night. **Recommendation**; the cut-off is an owner question.

### Per night

1. **Duration, with duplicates removed:** `aggregateRecord(SLEEP_DURATION_TOTAL)` over the night window. Priority removes duplicates when a ring and a watch both wrote a session.
   - Use one call per night, never `aggregateGroupByDuration`. The library's duration buckets are shifted on Android 14+ (library issue #279, noted in `hc.ts`).
   - Calendar-day period buckets would split a night at midnight.
2. **Asleep vs in bed:** the reference describes `SLEEP_DURATION_TOTAL` as the **sleep session duration**. Whether it subtracts awake stages isn't stated (**unverified**), so treat it as **time in bed**. Then refine it:
   - Read the raw `SleepSessionRecord`s in the window from the aggregate's `dataOrigins`. If it lists more than one (the docs say "contributing" origins, and whether that means only the priority winner is **unverified**), take the origin with the longest session in the window.
   - If stages exist, **asleep = session − (`AWAKE` + `AWAKE_IN_BED` + `OUT_OF_BED`)**.
   - Without stages, asleep = the session length, flagged `staged: false`.
3. **Store one row per night** (§5).

### Cadence

- **First read:** the last 30 nights.
- **Each sync:** re-read the **last 3 nights**, because watches and rings sync late (Samsung, Oura).
- **When:** foreground and "Sync now" only, single-flight, as steps.
- **Changes tokens aren't needed:** aggregates are cheap and re-reading three windows is bounded.

### The check-in

The check-in's week stats read the stored rows:
- **average asleep**;
- **nights recorded** (n of 7);
- **nights under the threshold** (6½ h is the default, but it's an owner question).

**Show the line only when at least 4 of 7 nights have data.**

## 4. Dedupe and edge cases

- **Two devices (ring + watch):** aggregation applies priority. We never merge stages across origins (best-practices §5).
- **Split nights** (woke at 3:00, slept again 4:00–7:00): several sessions from one origin in one window. Sum their asleep minutes.
- **Naps:** a nap in the afternoon of *D* counts toward *D*'s window. An 18:00 cut-off keeps most evening naps out of the next night, but a 30-minute nap still adds to the day. **Owner question:** count naps or not.
- **Missing nights:** no row. Never 0, as with steps.
- **Implausible values:** asleep > 16 h or < 30 min means skip the row and log it.
- **Time zones:** use the device zone, as for steps. A night spanning a zone change keeps the session's own offsets. Day attribution uses the end offset.
- **Permission revoked or unavailable:** the check-in simply omits the line.
- **Sign-out:** clear sleep read state. Rows are per owner on the server.

## 5. Where to store it: two options

### Option A (recommended): a new `sleep-nights` type

| Field | Type | Rules |
|---|---|---|
| `clientId` | string ≤ 36 | as every type |
| `localDate` | `YYYY-MM-DD` | the wake-up date. **One live row per owner and `localDate`** (the same 409-adopt rule as `day-offs`) |
| `minutesAsleep` | integer 0–1440 | asleep minutes (§3.2) |
| `minutesInBed` | integer 0–1440, or null | session span |
| `staged` | boolean | true when stages were used |
| `source` | `health_connect` | an enum, so `owned.ts` hides it from MCP unless the `health_connect` area is granted (SEC-031), with nothing extra needed |
| `timeZone` | string ≤ 64 | the device zone used |
| `documentId`, `updatedAt`, `deletedAt` | server | as every synced type |

- **Sync:** a re-read that changes a night **updates** the row. Unlike steps, the value can go down, because priority or late data can legitimately shorten a night.
- **Shared schema:** `SleepNightInput`. MCP: a `sleep` read in a `list_sleep` tool, behind the `health_connect` area. Optional, v1 can skip it.
- **Server effort S:**
  - a content type, routes and controller via the generic per-user factory;
  - a sync cursor index;
  - the live-key rule;
  - tests.

### Option B: no new type, a key in check-in `stats`

- **How it works:** the device computes `stats.sleep = { avgMinutes, nights, shortNights }` at check-in time. `stats` is free JSON of ≤ 4000 bytes, so there's no server change.
- **Costs:**
  - no history view;
  - no second-device computation;
  - and **it leaks Health Connect data past the `health_connect` MCP area**, because check-ins are exposed under the `checkins` area.
- **Verdict:** not recommended, unless the check-in tool strips `stats.sleep` for grants without `health_connect`.

## 6. App changes

1. **`hc.ts`:** `READ_SLEEP` permission helpers, `sleepDurationBetween(start, end)`, and `sleepSessionsBetween(start, end, origin)`.
2. **`readSleep.ts`:** night windows, the stage refinement, upserts through a new `sleep_nights` table and outbox op, and state in `healthState`.
3. **Check-in:** `checkin/model.ts` gains a sleep stat. `CheckInSheet` shows the line under the steps stat, with a 7-day sparkline like the others. Copy covers the ≥4-of-7 rule and a "no sleep data" state that says nothing.
4. **History (optional):** a sleep figure on the day row.
5. **Manifest, privacy page and Play declaration:** "Sleep management" (owner).

## 7. Size

**M overall**, as 3 PRs:
1. Server type and shared schema (S).
2. App reader and storage (M).
3. The check-in line and copy (S).

## 8. Risks and open questions for the owner

1. **Option A vs B.** Recommendation: A, for the MCP privacy boundary and history.
2. **Asleep vs in bed:** show asleep where stages exist, and in-bed otherwise, with a small "≈"?
3. **Night cut-off:** 18:00, and whether naps count.
4. **Short-night threshold** (6½ h?), and whether short sleep may drive an if-then suggestion. Keep it supportive: sleep advice can feel judgmental.
5. **Sparse writers:** Fitbit/Pixel and Polar sleep coverage varies ([sources.md](../sources.md)). Fine with the ≥4-of-7 rule.
6. **Library check, done:** 4.1.3 returns `dataOrigins` on aggregates. Still to test on a device: whether a priority-deduplicated sleep aggregate lists only the winning app.

Sources: [api.md](../api.md), [record-types.md](../record-types.md), [best-practices.md](../best-practices.md), [sources.md](../sources.md); the `SleepSessionRecord` reference (https://developer.android.com/reference/kotlin/androidx/health/connect/client/records/SleepSessionRecord). All checked 2026-11-30.
