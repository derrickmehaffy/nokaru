# Sleep nights: contract

**Status: draft (v1.6).** Owner: the Server session. The reader, check-in line and settings are
Build: App 2's; the Today line is Build: App 1's; the privacy line is Site's. The design and its
sources are in [Brief 2](../health-connect/briefs/02-sleep-in-checkin.md) (#425), option A: one row
per night on the server. Additive, and announced by a flag (§5).

## 1. The `sleep-nights` type

A per-user collection type, `GET/POST/PUT /api/sleep-nights` (Bearer, role **Member**). It follows
every rule in [`sync.md`](sync.md): owner-scoped, idempotent by `clientId`, tombstoned by
`deletedAt`, keyset pulls by `updatedAt`, unknown keys dropped.

| Field | Who sets it | Rules |
|---|---|---|
| `clientId` | client | UUID v4, fixed at create |
| `localDate` | client | `YYYY-MM-DD`, the **wake-up date**: the night is the window from 18:00 the day before to 18:00 on this date, in `timeZone` (Brief 2 §3). From 2010-01-01 to a day after today |
| `minutesAsleep` | client | whole minutes, 0–1,440: the main sleep block's time asleep (stages LIGHT + DEEP + REM + SLEEPING when staged; the block's span otherwise) |
| `minutesInBed` | client | whole minutes, 0–1,440, or null: the main block's span. When set, at least `minutesAsleep` |
| `sleepStart` | client | ISO date-time, or null: the main block's start. When set, within a day of `localDate`'s midnight UTC (the same looseness as an activity's `localDate`) |
| `staged` | client | boolean: true when stages gave `minutesAsleep`; false when it is the span ("in bed" in the app) |
| `source` | client | `health_connect`, the only value in v1 |
| `timeZone` | client | IANA zone, at most 64 characters: the device zone the window used |
| `documentId`, `updatedAt`, `deletedAt` | server | as on every per-user type |

- **One live row per owner and `localDate`**, the `day-offs` rule (sync.md "One live row per owner
  and key"): a second live row for a date is **409** with `error.details` `{ code: "already_exists",
  field: "localDate", documentId, clientId }`, for the app to adopt. A tombstone frees its date.
- **A re-read updates the row** (`PUT`), and a value may go down: Samsung syncs late and a session
  can be rewritten after the night (Brief 2 §3).
- **A missing night has no row.** There is never a 0 row for "no data".
- **Bad shape:** 400 `ValidationError` with `error.details.issues[]`; messages name the field, never
  the value. Cross-field (`minutesInBed` ≥ `minutesAsleep`, `sleepStart` near `localDate`) is checked
  on the row as it will be stored: 400 `sleep_in_bed_below_asleep`, `sleep_start_out_of_range`, and
  `sleep_date_out_of_range` for a `localDate` before 2010-01-01 or more than a day ahead.
- **No stages are stored**, only the totals (Brief 2 §5–§6).
- **Shared schemas** in `@nokaru/shared`, landing first as their own PR (COMMON §3): `SleepNightInput`
  and `SleepNight`.

## 2. Health data

Every row is Health Connect data:
- **Never logged**, in any field. Validation messages name the field only.
- **Export:** included, as every per-user type. **Account deletion:** hard-deleted, tombstones
  included.
- **The connector:** no tool reads sleep in v1. The type is mapped to the **`health_connect` area**
  (the area table in [`mcp-write.md`](mcp-write.md) §1), and its `source` is `health_connect`, so the SEC-031 filter in `lib/owned.ts`
  leaves every row out without that area. A future `list_sleep` tool comes with its own review.
- **The check-in's sleep line** (the week's average, nights recorded, bedtime consistency) is worked
  out on the device when it's shown, from these rows. It's **never stored in check-in `stats`**, so
  nothing about sleep reaches Claude through the `checkins` area (security on #432).

## 3. Older apps and servers

- **Apps ≤ 1.5** never call `/api/sleep-nights` and don't know the type; nothing changes for them.
- **Older servers** have no route: the app reads sleep only when the server announces `sleepNights`
  (§5).

## 4. The app's rules (Brief 2 §3–§4, for reference)

The server doesn't check these; they are the reader's (App 2):
- one origin per night (the Health Connect priority list), never merging stages across origins;
- overlapping sessions merged; a block under 90 minutes starting 09:00–18:00 is a nap, left out;
- a night under 30 minutes or over 16 hours is skipped;
- the last 3 nights re-read on each sync; foreground and "Sync now" only.

## 5. Compatibility

- **Announced:** `GET /api/app-config` answers **`sleepNights: true`** on a server that has this (a
  literal `true`, COMMON §3). Without it the app shows no sleep setting and sends nothing.
- **Additive:** a new type, no change to any existing one.

## 6. Design review

1. **What the server can't tell apart:** a night the device estimated well from one it didn't. The
   values are the device's estimate, labelled as such in the app, and only totals are kept.
2. **Older apps:** untouched (§3).
3. **Offline:** a night is an outbox write like any other; the 409 adopt rule settles a second
   device's row for the same date.
4. **Abuse:** bounded integers, a closed `source`, one live row per date, dates bounded to 2010 to a
   day ahead, so a user's rows are bounded by days.
5. **Privacy:** health data end to end: never logged, behind the `health_connect` area on the
   connector, in export and deletion. The privacy page (Site, 1.6) says what's read and kept (Brief 2
   §10).

## 7. Open for the owner (Brief 2 §11)

Naps (left out, recommended), the 18:00 window, and the 7-hour reference line are app choices and
don't change this contract.
