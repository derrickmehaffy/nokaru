# Body measurements: contract

**Status: draft (v1.6).** Owner: the Server session. The measurements, the Progress card and the
check-in line are Build: App 2's; the privacy line is Site's. The design is
[P10 body tracking](../superpowers/specs/2026-12-02-p10-body-tracking-design.md) §1, from Research's
[body tracking](../reference/body-tracking.md) (#430) and Security's conditions on it (S1–S9). It's
additive and announced by a flag (§5). **Progress photos have no contract:** they never reach the
server.

## 1. The `body-measurements` type

A per-user collection type, `GET/POST/PUT /api/body-measurements` (Bearer, role **Member**). It
follows every rule in [`sync.md`](sync.md): owner-scoped, idempotent by `clientId`, tombstoned by
`deletedAt`, keyset pulls by `updatedAt`, unknown keys dropped.

| Field | Who sets it | Rules |
|---|---|---|
| `clientId` | client | UUID v4, fixed at create |
| `localDate` | client | `YYYY-MM-DD`, the day measured. From 2010-01-01 to a day after today |
| `measuredAt` | client | ISO date-time, within a day of `localDate`'s midnight UTC (the same looseness as an activity's `localDate`) |
| `waistCm` | client | number 20–250, at most 1 decimal, or null |
| `hipsCm` | client | the same |
| `chestCm` | client | the same |
| `armCm` | client | the same |
| `thighCm` | client | the same |
| `armSide` | client | `left` or `right`, or null. Only with `armCm` |
| `documentId`, `updatedAt`, `deletedAt` | server | as on every per-user type |

- **At least one site.** A row with every `…Cm` null is 400 `body_measurement_empty`. That includes
  a `PUT` that would leave every site null: clearing every site is a delete (`deletedAt`), not an
  empty row.
- **`armSide` only with `armCm`.** An `armSide` on a row whose `armCm` is null is 400
  `body_arm_side_without_arm`. The app keeps the side the user picked once and sends it with each arm
  reading.
- **At most 1 decimal.** A value like `95.25` is refused, not rounded; the app averages its readings
  and rounds to 1 decimal before sending.
- **One live row per owner and `localDate`**, the `day-offs` rule (sync.md "One live row per owner
  and key"): a second live row for a date is **409** with `error.details` `{ code: "already_exists",
  field: "localDate", documentId, clientId }`, for the app to adopt. A tombstone frees its date. A
  second entry on the same day updates that day's row (`PUT`).
- **The cross-field rules are checked on the row as it will be stored** (a `PUT`'s fields merged
  over the stored row), so a `PUT` can't clear `armCm` and leave `armSide`, or clear the last site.
- **Bad shape:** 400 `ValidationError` with `error.details.issues[]`. Messages name the field,
  **never the value**. Out of range: 400 `body_date_out_of_range` for a `localDate` before
  2010-01-01 or more than a day ahead, and `body_measured_at_out_of_range` for a `measuredAt` more
  than a day from `localDate`.
- **Shared schemas** in `@nokaru/shared`, landing first as their own PR (COMMON §3):
  - `BodyMeasurementInput` (the client's fields) and `BodyMeasurement` (with the server's);
  - `bodyIssues(row)`: the cross-field rules above, as a list of codes, for the app's form and the
    server's check alike;
  - `BODY_SITES` (`waist`, `hips`, `chest`, `arm`, `thigh`) and the 20–250 cm bounds.

## 2. Health data

Every row is health data (S7–S9):
- **Never logged**, in any field. Validation messages name the field only.
- **Export:** included, as every per-user type. **Account deletion:** hard-deleted, tombstones
  included.
- **Not in the check-in.** The check-in's waist line is worked out on the device when it's shown,
  from these rows, and **never stored in check-in `stats`** (S8). So nothing about the body reaches
  Claude through the `checkins` area.

## 3. The connector: the `body` area (S9)

- **A new area, `body`**, in the area table of [`mcp-write.md`](mcp-write.md) §1 and `lib/mcp-areas.ts`:
  - **What it covers:** body measurements.
  - **Highest level:** `read`. No write tool, ever, without a new review.
  - **Health-sensitive:** in `HEALTH_AREAS`, so **never in a preset** ("Read only" and "Read &
    write all" leave it `none`), off by default, and raised one area at a time.
  - **In `NOT_IN_LEGACY`:** the read-only consent wording never named it, so a legacy grant never
    covers it.
- **The type maps to it:** `UID_AREA['api::body-measurement.body-measurement'] = 'body'`, so
  `lib/owned.ts` leaves every row out of every read for a grant without `body`.
- **Read only in v1, and no tool reads it.** Like `foods`, it isn't offered on the consent screen
  (`CONSENT_AREAS`) until a tool does, so no grant can have it yet. A future tool comes with its own
  consent wording and review.
- **Test:** a grant with every other area at its highest, and every health area but `body`, reads no
  body row through `lib/owned.ts`; and both presets leave `body` at `none`.

## 4. Older apps and servers

- **Apps ≤ 1.5** never call `/api/body-measurements` and don't know the type; nothing changes for
  them.
- **Older servers** have no route: the app reads and writes measurements only when the server
  announces `bodyMeasurements` (§5), and makes no request without it (the #437 pattern).
- **Older grants:** unchanged. A grant's stored levels drop an area they don't name, so `body` is
  `none` on every grant that exists today.

## 5. Compatibility

- **Announced:** `GET /api/app-config` answers **`bodyMeasurements: true`** on a server that has
  this (a literal `true`, COMMON §3). Without it the app shows no Body card and sends nothing.
- **Additive:** a new type and a new area; no change to any existing type or area.

## 6. Design review

1. **What the server can't tell apart:** a careful measurement from a careless one. The app's
   instruction card and its two-readings rule (design §2) are the only quality check; the server
   checks bounds and shape.
2. **Older apps:** untouched (§4).
3. **Offline:** a measurement is an outbox write like any other; the 409 adopt rule settles a second
   device's row for the same date.
4. **Abuse:** bounded numbers at 1 decimal, a closed `armSide`, one live row per date, dates bounded
   to 2010 to a day ahead, so a user's rows are bounded by days.
5. **Privacy:** health data end to end: never logged, never in check-in `stats`, behind the `body`
   area on the connector (in no preset, not in legacy grants, not offered until a tool reads it),
   in export and deletion. Photos stay on the phone (design §4). The privacy page (Site) says what's
   kept, before the release that ships the Body card.
