# Activity contract: `activity-sessions` and Health Connect enrichment

Status: **draft** (v1.4.0; revised for security's NO-GO on #334: activities gated on the consent wording version). It goes to QA 3 and security for review, and to App B for the app side.
Design: the PM's ad-hoc workouts design of 2026-12-01 (its "Decided" section; kept outside the
repo). Owner: Server session once built. Changes go through the PM.

This contract covers a walk, run, ride or other workout outside the 12-week plan, either timed in
Nokaru or imported from Health Connect. It also covers the Health Connect numbers (heart rate,
calories and distance) that the phone adds to these workouts and to a gym day's cardio finisher.
The server stores the app's copy. **Every Health Connect read happens on the phone**, as with steps.

## 1. `activity-sessions` (per-user)

`/api/activity-sessions`, Bearer, role **Member**, with **every rule in [`sync.md`](sync.md)**:
- the owner is the caller;
- a duplicate `clientId` is 409;
- the pull is keyset, and tombstones are included;
- a delete is a tombstone (`DELETE` answers 403);
- another user's row is 404;
- Pending and anonymous callers get 403;
- account deletion and export include the type.

Shared schemas in `@nokaru/shared`:
- `ActivitySessionInput` (what the app sends);
- `ActivitySession` (what the server answers);
- `ActivityEnrichment`;
- `ACTIVITY_TYPES`;
- `MAX_ACTIVITY_SESSIONS_PER_DAY`.

| Field | Type | Rules |
|---|---|---|
| `clientId` | uuid v4 | fixed at create (ignored on update) |
| `localDate` | `YYYY-MM-DD` | a real calendar date: the day in the phone's zone when the workout **started**, within **1 day** of `startedAt`'s UTC date (any zone fits), so the daily cap bounds the total (security) |
| `type` | enum | `walk`, `run`, `ride`, `hike`, `elliptical`, `row`, `swim`, `yoga`, `other` |
| `startedAt` | ISO datetime with offset | required |
| `endedAt` | ISO datetime with offset | required, **after** `startedAt`, at most **24 h** after it |
| `movingSeconds` | integer, from 0 | the time with pauses taken out. At most the span `endedAt − startedAt`, rounded up to the second |
| `pauses` | array of `{ from, to }`, ISO with offset | at most **100**. Each has `from` before `to`, inside `[startedAt, endedAt]`. Defaults to `[]`, and a `PUT` replaces it whole |
| `distanceM` | number above 0, at most 1,000,000, at most 1 decimal, or null | typed by the user, or taken from Health Connect. **Always metres**; the app converts for display |
| `feel` | `easy`, `ok`, `hard`, or null | how it felt |
| `notes` | string, at most 500 after trimming, or null | the user's own note |
| `source` | `nokaru` or `health_connect` | `nokaru` for one timed or typed in the app. `health_connect` for an import that matched no Nokaru entry |
| `hcRecordId` | string, 1–128, or null | the Health Connect record id. **Required when `source` is `health_connect`**. Set on a `nokaru` row when an import merges into it |
| `hcOrigin` | Android package name, at most 255, or null | the app that wrote the Health Connect record (`com.huami.watch.hmwatchmanager`) |
| `enrichment` | `ActivityEnrichment` or null | see §2 |
| `timeZone` | IANA zone name, or null/absent | optional, as on `water-entries` |
| `documentId`, `updatedAt`, `deletedAt` | server | as on every per-user type |

- **Over a cap or a bad shape** (end not after start, over 24 h, a pause outside the window,
  `movingSeconds` above the span, `health_connect` with no `hcRecordId`, a bad date, a `localDate`
  more than a day from `startedAt`): **400**
  `ValidationError` with `error.details.issues[]`. Nothing is stored.
  - Each rule is checked on the row as it will be stored. A `PUT` that sends only `endedAt` is
    checked against the stored `startedAt`.
- **At most 50 live sessions per owner and `localDate`** (`MAX_ACTIVITY_SESSIONS_PER_DAY`).
  - The next create, a `PUT` that brings a tombstone back on a full day, or a move to a full day
    is **400** with `error.details.code` `too_many_activity_sessions`.
  - Tombstones don't count. The app refuses a 51st on its own side, so it never queues one the
    server would refuse.
- **One live row per owner and `hcRecordId`** (when it isn't null). This works like
  `weight-entries.externalId` in [`sync.md`](sync.md):
  - The rule is per owner: another user may store the same `hcRecordId`, and the index isn't
    unique.
  - A second import of the same record, from a second phone or a retry, is **409** with
    `error.details` `{ code: "already_exists", field: "hcRecordId", documentId, clientId }`. That
    names the owner's existing row, for the app to adopt.
  - A merge that sets `hcRecordId` on a Nokaru row while an import row has it live also gets 409.
    The app tombstones the import row first (§3).
- **Indexes:**
  - `(updated_at, document_id)` for the pull;
  - `local_date` for day views;
  - `hc_record_id` for the dedupe;
  - the unique `client_id`;
  - the owner link.

## 2. `enrichment` (activity sessions and cardio blocks)

These are numbers the phone read from Health Connect for a workout's time window. The shape is
the same on an activity session and on a gym session's cardio block.

| Field | Type | Rules |
|---|---|---|
| `avgHr` | integer 20–250, or null | beats per minute |
| `maxHr` | integer 20–250, or null | at least `avgHr` when both are set |
| `activeKcal` | number 0–10,000, at most 1 decimal, or null | burned during the window. **Shown only, never added back to "eaten"** (design non-goal) |
| `distanceM` | number 0–1,000,000, at most 1 decimal, or null | the Health Connect distance (the session's own `distanceM` stays the user's) |
| `from` | array of package names, at most 10 | the apps the numbers came from, for "from Zepp" |
| `readAt` | ISO datetime with offset | when the phone read them. A later read replaces the whole object |

- `hcOrigin` and each `from` entry must look like a package name (`^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$`),
  not only fit the length.
- Unknown keys are dropped. An object with every number null is allowed; it means "read, nothing
  there yet".
- **Gym finishers.** `CardioBlock` in `workout-session.cardio` gains `enrichment`
  (`ActivityEnrichment` or null, optional). Nothing else about cardio changes.
- **Older apps keep it** (1.3.0 replaces `cardio` whole on a `PUT` and doesn't know the field).
  When a sent block **omits** `enrichment`, the server copies the stored block's `enrichment`, if
  the stored block at the same index has the same `kind`. Sending `enrichment: null` clears it.
  A changed `kind` or a block past the stored count gets none.
- No time window is stored on a cardio block. The phone derives it (the session's times and the
  block's minutes) and reads Health Connect itself.

## 3. Import and merge (the phone's job)

The server can't see Health Connect, so these rules are the app's. The server enforces only the
`hcRecordId` uniqueness above.
- **Import.** An exercise session another app wrote becomes an `activity-session` with
  `source: health_connect`, `hcRecordId` and `hcOrigin`. The fields map like this:
  - `type` comes from Health Connect's exercise type (the closest one, else `other`);
  - `startedAt` and `endedAt` are the record's times;
  - `movingSeconds` is the span less any segments marked paused;
  - `enrichment` comes from the window.
- **Merge.** If an import overlaps a Nokaru workout, or a gym finisher's window, by **more than
  half of the shorter one**, it never gets a row of its own. Instead it fills that entry's
  `enrichment`, and on an activity session it also sets `hcRecordId` and `hcOrigin`. Its `source`
  stays `nokaru`.
  - An import row that existed before the merge is tombstoned first, so the 409 above can't fire.
- **Re-reads.** Zepp writes only after the band syncs. Until it does, the app shows "Waiting for
  strap data" and re-reads later. Each re-read replaces `enrichment` (with a new `readAt`).

## 4. Sync

The same as `water-entries` and `weight-entries`: the outbox, the keyset pull and the 409 handling
in [`sync.md`](sync.md). While `/api/activity-sessions` answers **404**, which only happens if
the app reaches a server without the type, the app leaves those ops **pending** and never drops
them, as for water. The server ships before the app, so in practice this never happens.

## 5. The Claude connector: `list_workouts`

`list_workouts` stays read-only and keeps its shape. Its additions are all additive:
- **`activities`**: the activity sessions in `[from, to]` (by `localDate`), oldest first by
  `startedAt`, at most **100**.
  - They come only on the **first page** (the call without `cursor`); later pages answer `[]`.
  - `activitiesTruncated: true` when there were more. The description tells the model to narrow
    the range.
  - Each item:
    - `date`, `type`, `startedAt`, `endedAt`;
    - `movingMinutes`: `movingSeconds / 60`, to 0.1;
    - `distanceKm`: `distanceM / 1000`, to 0.01, or null;
    - `feel`;
    - `userNote`: user data, as `userNote` on sessions;
    - `enrichment`: `{ avgHr, maxHr, activeKcal, distanceKm }` or null.
  - Never returned: `hcRecordId`, `hcOrigin`, `enrichment.from`, `pauses`, `clientId`.
- **`cardio[].enrichment`**: the same object, on gym sessions.
- **Areas** ([`mcp-write.md`](mcp-write.md) §1):
  - Activities need **`gym` at read**, the same area as gym sessions.
  - Rows with `source: health_connect` are left out unless the grant has **`health_connect` at
    read**. This is the existing SEC-031 filter in `lib/owned.ts`, which applies on its own
    because the type's `source` enum includes `health_connect`.
  - **`enrichment` is Health Connect data**, on activities and cardio alike. It's null unless the
    grant has `health_connect` at read. Like `somethingHurt`, the field is filtered, not the row.
  - **Only grants consented on the 1.4.0 wording see activities** (security, on #334).
    - The `gym` area's consent label becomes "workouts (gym sessions, activities) and gyms", with
      new consent wording versions: the read and the write screen each get a new version.
    - A grant whose stored `consentVersion` is one of those versions, or a later one, sees
      activities.
    - Every other grant answers `activities: []`, so the rule fails closed. That includes:
      - the legacy grant (areas null);
      - grants on `draft-A-areas-2026-12-01` or `draft-A-areas-write-2026-12-01`, whose screen said
        "gym sessions and gyms";
      - a grant with no version stored.

      These grants still resolve to `gym: read`, which is why the version is checked and not the
      area. A fresh consent covers activities.
    - The connector's readers carry the grant's `consentVersion` alongside its areas, so the
      check sits with the area checks in `lib/owned.ts`, never in tool code.
    - Cardio `enrichment` needs no version check: it's already gated by `health_connect`, which
      no old grant has without its own disclosure.
- **No write tools for activities** in v1. The `gym` area's highest level stays `read`.

## 6. Design review (playbook)

1. **What can't the server tell apart?**
   - **A manual workout and an import of the same activity.** The phone sees both and merges by
     overlap (§3). The server backs it with the one-live-row rule on `hcRecordId`, so two phones
     importing the same record can't both create a row.
   - **A rescale or edit of `enrichment` and a fresh read.** The server doesn't need to tell them
     apart: a read always replaces the whole object, and `readAt` says when.
   - **An older app omitting cardio `enrichment` and a newer app clearing it.** Omitting keeps
     it; `null` clears it (§2).
2. **Older apps (1.2.x and 1.3.0):**
   - They never call `/api/activity-sessions`, so the new type changes nothing for them.
   - They pull workout sessions whose cardio blocks may carry `enrichment`. Their `CardioBlock`
     parse strips unknown keys, so nothing breaks.
   - Their `PUT` of a session keeps the stored `enrichment` (§2).
   - The connector's `list_workouts` keeps every existing field.
   - The server PR is additive and can merge any time.
3. **Offline:**
   - The timer, save and edits work fully offline (the outbox), and the summary shows what the
     user typed.
   - Enrichment and import run when Health Connect has data. Until the band syncs, the summary
     says "Waiting for strap data" and nothing waits on the server.
4. **Abuse:**
   - 50 live sessions a day, at most 24 h each, and 100 pauses.
   - Bounded numbers: heart rate 20–250, at most 10,000 kcal, at most 1,000 km.
   - Owner-scoped like every per-user type, with `hcRecordId` unique per live owner row.
   - The connector stays read-only for activities, capped at 100 a call with no new write
     surface.
   - Package names are length- and shape-checked. They are stored and never shown to the
     connector.
   - A `localDate` within a day of `startedAt` stops the per-day cap from being spread over
     arbitrary dates.
   - Validation issues never echo a value: no heart rate, kcal, note or package name, and no
     zod `received`.
5. **Privacy:**
   - Heart rate and calories are health data. They stay on the record (owner-only, in export and
     deletion) and are **never logged** server-side: no request-body logging, and validation
     messages name the field, never the value.
   - On the connector, Health Connect rows and every `enrichment` need the `health_connect`
     area.
   - Package names (`hcOrigin`, `enrichment.from`) reveal which apps the user has. They're stored
     for the app's "from Zepp" label and never leave the owner's own API.
   - The privacy page gets a line about workout heart rate and calories before 1.4.0 ships (the
     website's job, flagged to the PM).

## Errors at a glance

| Status | When |
|---|---|
| 400 | validation (§1, §2), or `too_many_activity_sessions` |
| 403 | no token, a Pending user, `DELETE` |
| 404 | not the caller's row |
| 409 | duplicate `clientId`, or `already_exists` on a live `hcRecordId` |
