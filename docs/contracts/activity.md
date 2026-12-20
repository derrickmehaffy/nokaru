# Activity contract: `activity-sessions` and Health Connect enrichment

Status: **draft** (v1.4.0), revised for the #334 reviews: security, QA 3 and App B. It goes to QA 3
and security for review, and to App B for the app side.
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
| `localDate` | `YYYY-MM-DD` | a real calendar date: the day in the phone's zone when the workout **started**, within **1 day** of `startedAt`'s UTC date (any zone fits). Stored as sent: the server **never recomputes** it from `startedAt`, so a workout begun before midnight stays on that day |
| `type` | enum | `walk`, `run`, `ride`, `hike`, `elliptical`, `row`, `swim`, `yoga`, `other` |
| `startedAt` | ISO datetime with offset | required; from 2010-01-01 to a day from now (security: with `localDate` tied to it, the daily cap bounds the total) |
| `endedAt` | ISO datetime with offset | required, **after** `startedAt`, at most **24 h** after it |
| `movingSeconds` | integer, from 0 | the time with pauses taken out. At most the span `endedAt − startedAt`, rounded up to the second |
| `pauses` | array of `{ from, to }`, ISO with offset | at most **100** stored pauses (an open pause on the device isn't sent until it ends; the app stops offering Pause at 100). Each has `from` **strictly before** `to` (a zero-length pause is invalid, and the app drops them before sending), inside `[startedAt, endedAt]`, **in order and not overlapping** (each `from` at or after the previous `to`). Defaults to `[]`, and a `PUT` replaces it whole |
| `distanceM` | number above 0, at most 1,000,000, at most 1 decimal, or null | typed by the user, or taken from Health Connect. **Always metres**; the app converts for display |
| `feel` | `easy`, `ok`, `hard`, or null | how it felt |
| `effort` | integer 0–10, or null/absent | v1.6: the user's "how hard overall?" rating ([`session-effort.md`](session-effort.md)). A `PUT` that omits it keeps it; `feel` is never turned into it |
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
    names the owner's existing row, for the app to adopt. Because the rule is per owner, those
    ids are **always the caller's own** row's, never another user's.
  - A merge that sets `hcRecordId` on a Nokaru row while another live row has it also gets 409.
    §3 says what the app does then.
- **Both limits are atomic.** The `hcRecordId` check and the 50-a-day count each run under the
  per-owner lock, held until the write's transaction ends (`lib/owner-lock.ts`, as for the gym and
  water caps and `my-foods`). Each has its own lock key, and a write takes them in a fixed order,
  so they never deadlock. Tests pin both:
  - concurrent creates of one `hcRecordId` give exactly one 201 (the others 409);
  - concurrent creates on a day with 49 already there give exactly one 201 (the others 400).

  A partial unique index can't express it: Strapi 5 keeps the owner in a link table.
- **Indexes:**
  - `(updated_at, document_id)` for the pull;
  - `local_date` for day views;
  - `hc_record_id` for the dedupe;
  - the unique `client_id`;
  - the owner link.

## 1a. `distanceSource`: where the distance came from (v1.6, GPS)

Status: **draft** (v1.6, GPS distance; owner-approved). Build: App 2's design, §6. Additive, and
announced by a flag.

| Field | Type | Rules |
|---|---|---|
| `distanceSource` | `gps`, `health_connect`, `typed`, or null/absent | describes `distanceM`: measured by the phone's GPS while tracking, read from Health Connect, or typed by the user |

- **Only with a distance:** a non-null `distanceSource` needs a non-null `distanceM`, on the row as it
  will be stored (400 `distance_source_without_distance`).
- **Never required:** apps 1.4 and 1.5 send `distanceM` without it, and must keep saving. A
  `distanceM` without a source reads as unknown (null). Rows from before 1.6 stay null.
- **A `PUT` that changes `distanceM` without `distanceSource`** sets it to null (unknown), because
  the old source no longer describes the new number. That's how an older app's edit stays honest. A
  `PUT` that doesn't touch `distanceM` leaves it as it is. `distanceM: null` clears both.
- **No pace field:** pace is derived on display from `distanceM` and `movingSeconds`.
- **No coordinates, ever:** no route, track or location is sent or stored. GPS is used on the phone
  to measure the distance, and only the number reaches the server.
- **No splits in v1.**
- **Announced:** `GET /api/app-config` answers **`gpsDistance: true`** on a server that has this.
  Without it, the app sends no `distanceSource` (it still sends `distanceM`), and an older server
  would drop the key anyway.
- **The connector:** `list_workouts` activities gain `distanceSource` (§6, gym area). A
  `health_connect` source is Health Connect data, so without the `health_connect` area both it and
  the distance (`distanceKm`) read null: the fields are filtered, like `enrichment` (security on
  #383). `gps` and `typed` show as they are.
- **Design review:**
  1. **What the server can't tell apart:** a distance an older app edited and one it kept. The
     server handles it: a changed `distanceM` without a source reads as unknown.
  2. **Older apps:** they never send the field and keep saving; their edits of the distance reset
     it to unknown; their parsers drop it on pull.
  3. **Offline:** it's part of the session row; the outbox as usual.
  4. **Abuse:** a closed enum, nothing free-form.
  5. **Privacy:** no location or coordinates are stored, and a `health_connect` source is gated on
     the connector. The privacy page (Site, 1.6) says GPS is used on the phone to measure the
     distance and that no location is stored or sent.

## 2. `enrichment` (activity sessions and cardio blocks)

These are numbers the phone read from Health Connect for a workout's time window. The shape is
the same on an activity session and on a gym session's cardio block.

| Field | Type | Rules |
|---|---|---|
| `avgHr` | integer 20–250, or null | beats per minute |
| `maxHr` | integer 20–250, or null | at least `avgHr` when both are set |
| `activeKcal` | number 0–10,000, at most 1 decimal, or null | burned during the window. **Shown only, never added back to "eaten"** (design non-goal) |
| `totalKcal` (1.7) | number 0–10,000, at most 1 decimal, or null | **total** energy over the window, **including resting**. Only when `activeKcal` is null: a session never has both (400 on `totalKcal`). Some watches write only a total. Shown labelled "total, includes resting", and never added back to "eaten" either |
| `distanceM` | number 0–1,000,000, at most 1 decimal, or null | the Health Connect distance (the session's own `distanceM` stays the user's) |
| `from` | array of at most 10 Android package names, each at most 255 and matching the pattern below | the apps the numbers came from, for "from Zepp" |
| `readAt` | ISO datetime with offset | when the phone read them. A later read replaces the whole object |

- `hcOrigin` and each `from` entry must look like a package name (`^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$`),
  not only fit the length.
- Unknown keys are dropped. An object with every number null is allowed; it means "read, nothing
  there yet".
- **`totalKcal`** (Research #496, PM 2026-12-02):
  - **Never with `activeKcal`.** The rule runs on the object as sent: both together is 400 on
    `totalKcal`.
  - **The phone reads it only for the workout's own window** and only when there's no active
    calories record: never a whole day.
  - **Omit keeps the total** (QA 3 on #511). An `enrichment` object that leaves out the `totalKcal`
    **key**, and whose `activeKcal` is null, keeps the stored `totalKcal`. This holds wherever the
    object is written: an activity session's `enrichment`, a gym session's own `enrichment`, a
    `cardio[]` block sent whole (matched by index and `kind`) and a `cardioEnrichment` patch.
    - **Why:** apps 1.4–1.6 store a pulled `enrichment` as it is, so they keep `totalKcal`, but
      their "is it empty?" check ignores it. So they re-read a total-only workout for 48 hours, and
      a read that finds heart rate or distance sends a whole new object without the key. A current
      app never re-reads an object that has heart rate, so without this rule the total would be
      lost for good.
    - **Current apps always send the key**, `null` when there's no total, so their read still
      replaces it. `totalKcal: null` clears it.
    - An object with `activeKcal` set never keeps a stored total, so the two never meet.
  - **For the app (App 2):** the current app's "is it empty?" check counts `totalKcal` as a
    number, so a total-only workout isn't re-read for 48 hours.
  - **Older apps (1.4–1.6) show a total-only workout as "Waiting for strap data"** for those 48
    hours, because their line has nothing to show. This is display only and accepted.
  - **No flag.** An older server drops the unknown key, so the app keeps working, just without the
    total.
- **Gym sessions gain optional fields** (App B and the app session, for design goal 6). All are
  additive, and all **keep the stored value when a `PUT` omits them**, because 1.3.0 replaces
  `sets` and `cardio` whole and doesn't know them:

  | Field | Type | Kept from the stored session when omitted, matched by… |
  |---|---|---|
  | `cardio[].enrichment` | `ActivityEnrichment` or null | the same index **and** the same `kind` |
  | `cardio[].startedAt` | ISO datetime with offset, or null: when the block started, so its Health Connect window is exact | the same index **and** the same `kind` |
  | `sets[].doneAt` | ISO datetime with offset, or null: when the set was ticked done (per-set heart rate) | the same `exerciseId` **and** `setIndex`, and only while the sent set is still `done` (an un-tick by an old app drops it) |
  | `sets[].hr` | `SetHeartRate` or null (below): the set's heart-rate summary | as `doneAt` |
  | `enrichment` (the session's own) | `ActivityEnrichment` or null: the whole session's window | a top-level field, so a `PUT` that leaves it out changes nothing (as every field) |

  **`SetHeartRate`** (PM, 2026-12-01: synced so it survives a reinstall and reaches a second
  device; Health Connect reads only about 30 days back without the history permission, so it can't
  be worked out again later). Numbers only, **never raw samples**. Unknown keys are dropped.

  | Field | Type | Meaning |
  |---|---|---|
  | `avg` | integer 20–250, or null | average bpm over the set |
  | `max` | integer 20–250, or null | highest bpm over the set; at least `avg` when both are set |
  | `recoveryDrop` | integer 0–200, or null | how far the rate fell in the minute after the set, in bpm |

  - **The app sends only what the server accepts** (App B, #342), so one bad reading never blocks
    a session's sync:
    - a rate that **rose** in the minute after the set is sent as `recoveryDrop: 0`, never a
      negative number;
    - `avg` is rounded to a whole number;
    - any value outside its range (a strap artifact) is sent as `null`.

    A set's window runs from the previous set's `doneAt` (or the session's start) to its own
    `doneAt`, and its recovery is the 60 s after `doneAt`. The session's `enrichment` uses the
    session's window.

  These are **health data**, like every `enrichment`:
  - On the connector they need `health_connect` at read. Without it they're null, and the field
    is filtered, not the row (§6, `lib/owned.ts`).
  - They're never logged, and validation messages name the field, never the value.
  - They're in the account export and removed by account deletion, with the session they belong
    to.

  - Sending `null` clears the field. A block or set with no stored match gets none.
  - Copying happens only from the caller's own stored session.
  - **The known limit:** if a 1.3.0 user deletes a cardio block so that a later block shifts onto
    an index whose stored block has the same `kind`, the shifted block inherits that block's
    numbers. Sessions have at most 4 blocks, mostly of different kinds, so it's rare. The next
    1.4.0 read replaces them.
- **Heart-rate patches** (QA 2 on #352: saving heart rate mustn't overwrite another phone's edit
  of the same session). A workout-session `PUT` may carry two **write-only** fields instead of
  `sets` and `cardio`. They're applied to the **stored** arrays and never stored as fields:

  | Field | Each item | Applies to |
  |---|---|---|
  | `setHeartRates` | `{ exerciseId, setIndex, hr }`, where `hr` is a `SetHeartRate` or `null` (clears it). At most 60 items | the stored set with that `exerciseId` and `setIndex`, **only while it's done** |
  | `cardioEnrichment` | `{ index, kind, enrichment }`, where `enrichment` is an `ActivityEnrichment` or `null` (clears it). At most 4 items | the stored block at `index`, **only while its `kind` matches** |

  - **Skipped, not refused:** an item with no match (a set gone or no longer done, a block whose
    kind changed) is skipped, and the rest applies. If one key appears twice, the last one wins.
  - **Not with the arrays:** sending them together with `sets` or `cardio` is **400**
    `heart_rate_patch_with_arrays`.
  - **The answer** is the full stored session, so the app refreshes its copy from it.
  - **Announced:** `GET /api/app-config` answers **`gymHrPatch: true`** on a server that takes
    the patches. The app reads it like `activities` (only a literal `true` counts). Without it (an
    older server), the app falls back to sending whole `sets` and `cardio`, so heart rate never
    becomes a failed op.
  - **One update at a time:** every update that touches a session's `sets` or `cardio` (whole
    arrays or patches) runs under that session's lock, in one transaction with the write. That's
    the per-process lock plus a Postgres advisory lock (`lib/owner-lock.ts`). So a patch's read of
    the stored arrays and its write can't straddle another phone's update, and neither is lost.
    The session's own `enrichment` is a top-level field and needs no patch.
- The phone reads Health Connect itself. A block's window is its `startedAt` plus its minutes,
  or, when that's absent (older rows), it's derived from the session's times.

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
  - An import row the phone already has is tombstoned first, in the same sync pass, before the
    merge `PUT`.
  - **A 409 on the merge `PUT`** (another phone imported or merged the record first, and this phone
    hasn't pulled it yet). The 409 names the caller's own row:
    - **an import row** (`source: health_connect`): the app tombstones it, then retries the merge
      **once**;
    - **a `nokaru` row** (another phone merged the record into a different workout): the app drops
      this merge. It keeps its own `enrichment` and sets no `hcRecordId` or `hcOrigin`.

    A second 409 is treated like the second case. App tests pin both paths.
- **A whole gym session** (App B, import). An import that overlaps a gym session's own window
  (`startedAt` to `endedAt`) by more than half of the shorter one also gets **no row**. It doesn't
  join the session as a record: the session's own `enrichment` (§2) is read for that window. So a
  band's "strength training" record for a gym day never shows as a second workout of type `other`.
- **One record per workout.** A Nokaru workout takes at most one record: the one that overlaps it
  most. Its `hcRecordId` and `hcOrigin` are the ones stored. Any other record that meets the
  overlap rule for the same workout also gets **no row**: it's the same activity from another app,
  and a row would count it twice (a design anti-goal).
- **Which record is kept.** When several records are one activity (under the rules above), the one
  kept is the earliest `startedAt`, then `hcOrigin`, then the record id. So the result doesn't
  depend on the order Health Connect returns them, and every phone keeps the same one. App tests
  check that three orders give the same result.
- **Between imports.** A record that overlaps an imported workout by more than half of the
  shorter one also gets **no row**, whether that workout is already stored or was created earlier
  in the same pass. So one walk recorded by both Zepp and Samsung Health counts once.
- **A deleted import stays deleted.** Today the only deletes are merges, and a merged record stays
  held by the live Nokaru workout's `hcRecordId`, which the import always skips. The app can't
  delete a workout yet, and the connector is read-only. While a phone keeps syncing, its
  tombstones (which keep their `hcRecordId`, [`sync.md`](sync.md)) are never pruned.
  - **The gap:** after the 90-day purge, a full re-pull or a new phone with a history import (§4)
    could bring back a deleted import. That opens only once deleting a workout exists.
  - **When the app adds deleting a workout,** it keeps a bounded on-device list of deleted record
    ids, so a history import can't bring one back after the purge. The list holds ids only, is
    never sent or logged, and is cleared with the account (`clearAccountDeviceState`). Security's
    conditions on #345 apply to that PR.
- **Re-reads.** Zepp writes only after the band syncs. Until it does, the app shows "Waiting for
  strap data" and re-reads later. Each re-read replaces `enrichment` (with a new `readAt`).

## 4. Health Connect permissions (the phone)

The feature asks for these read permissions **only when the user first opens a workout summary or
the import setting**, never before. Each is optional, and the feature degrades without it:

| Permission | Used for | Without it |
|---|---|---|
| `android.permission.health.READ_EXERCISE` | importing other apps' workouts, and the merge | no import; Nokaru's own workouts still save |
| `android.permission.health.READ_HEART_RATE` | `avgHr`, `maxHr`, per-set heart rate | those stay null |
| `android.permission.health.READ_ACTIVE_CALORIES_BURNED` | `activeKcal` | null |
| `android.permission.health.READ_TOTAL_CALORIES_BURNED` (1.7) | `totalKcal`, only for a workout's window and only when there's no active calories record | null |
| `android.permission.health.READ_DISTANCE` | `enrichment.distanceM` | null; a typed distance still works |
| `android.permission.health.READ_HEALTH_DATA_HISTORY` (Android 14+) | only if the import setting reaches back more than 30 days | the import covers the last 30 days |

`READ_STEPS` is unchanged. This feature writes nothing to Health Connect. Gym sessions are written by their own setting ([`gym.md`](gym.md), "Health Connect: Nokaru writes its gym sessions"), with `WRITE_EXERCISE` only. App B confirms the final
list in the app PR, and the privacy page and Health Connect's rationale screen name these.

## 5. Sync

`GET /api/app-config` answers **`activities: true`** once the server has the type (and
**`gymHrPatch: true`** once it takes the heart-rate patches, §2). When it's
absent, or anything but a literal `true`, the feature is off, and the app reads it exactly like
`myFoods`: the app offers Start a workout and import only when it's `true`.

The same as `water-entries` and `weight-entries`: the outbox, the keyset pull and the 409 handling
in [`sync.md`](sync.md). While `/api/activity-sessions` answers **404**, which only happens if
the app reaches a server without the type, the app leaves those ops **pending** and never drops
them, as for water. The server ships before the app, so in practice this never happens.

## 6. The Claude connector: `list_workouts`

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
    - `enrichment`: `{ avgHr, maxHr, activeKcal, totalKcal, distanceKm }` or null. The
      description says `totalKcal` includes resting energy, so it's never read as active
      calories.
  - Never returned: `hcRecordId`, `hcOrigin`, `enrichment.from`, `pauses`, `clientId`.
- **On gym sessions:** `cardio[].enrichment` and the session's own `enrichment` (the same object),
  and each set's `hr` as `{ avg, max, recoveryDrop }` or null. All three are null without
  `health_connect`.
- **Areas** ([`mcp-write.md`](mcp-write.md) §1):
  - Activities need **`gym` at read**, the same area as gym sessions.
  - Rows with `source: health_connect` are left out unless the grant has **`health_connect` at
    read**. This is the existing SEC-031 filter in `lib/owned.ts`, which applies on its own
    because the type's `source` enum includes `health_connect`.
  - **`enrichment` and a set's `hr` are Health Connect data**, on activities, gym sessions and
    cardio alike. They're null unless the grant has `health_connect` at read. Like `somethingHurt`, the field is filtered, not the row.
  - **Only grants consented on the 1.4.0 wording see activities** (security, on #334).
    - The `gym` area's consent label becomes "workouts (gym sessions, activities) and gyms", with
      new consent wording versions: the read and the write screen each get a new version.
    - A grant sees activities only when its stored `consentVersion` is on an **explicit
      allowlist**: `ACTIVITY_CONSENT_VERSIONS` in `lib/mcp-areas.ts`, today
      `draft-B-areas-2026-12-01` and `draft-B-areas-write-2026-12-01`.
      - There is no "later than" comparison, because the strings don't sort.
      - A new wording that still names activities is added to the list in the same PR, and a test
        checks the list matches the plugin's current versions.
      - An unknown or malformed version fails closed, and is tested.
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

## 7. Design review (playbook)

1. **What can't the server tell apart?**
   - **A manual workout and an import of the same activity.** The phone sees both and merges by
     overlap (§3). The server backs it with the one-live-row rule on `hcRecordId`, so two phones
     importing the same record can't both create a row.
   - **A rescale or edit of `enrichment` and a fresh read.** The server doesn't need to tell them
     apart: a read always replaces the whole object, and `readAt` says when.
   - **An older app omitting cardio `enrichment`, `startedAt`, or a set's `doneAt` or `hr`, and a
     newer app clearing it.** Omitting keeps it; `null` clears it (§2).
   - **Which phone's merge came first.** The 409 names the row that holds the record, and §3 says
     what the app does next.
2. **Older apps (1.2.x and 1.3.0):**
   - They never call `/api/activity-sessions`, so the new type changes nothing for them.
   - They pull workout sessions whose cardio blocks and sets may carry the new fields. Their
     `CardioBlock` and `WorkoutSet` parses strip unknown keys, so nothing breaks.
   - Their `PUT` of a session keeps the stored values (§2).
   - The connector's `list_workouts` keeps every existing field.
   - The server PR is additive and can merge any time.
3. **Offline:**
   - The timer, save and edits work fully offline (the outbox), and the summary shows what the
     user typed.
   - Enrichment and import run when Health Connect has data. Until the band syncs, the summary
     says "Waiting for strap data" and nothing waits on the server.
4. **Abuse:**
   - 50 live sessions a day, at most 24 h each, and 100 pauses.
   - Bounded numbers: heart rate 20–250, at most 10,000 kcal (active or total), at most 1,000 km.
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
   - Heart rate and calories (active and total) are health data. They stay on the record (owner-only, in export and
     deletion) and are **never logged** server-side: no request-body logging, and validation
     messages name the field, never the value.
   - On the connector, Health Connect rows and every `enrichment` need the `health_connect`
     area.
   - Package names (`hcOrigin`, `enrichment.from`) reveal which apps the user has. They're stored
     for the app's "from Zepp" label and never leave the owner's own API.
   - The privacy page gets a line about workout heart rate and calories, naming the §4
     permissions, before 1.4.0 ships (the website's job, flagged to the PM).
   - **The total-calories permission (1.7):** the privacy page names it before the app asks for
     it (Security's condition). It's read only for a workout's own window.

## Errors at a glance

| Status | When |
|---|---|
| 400 | validation (§1, §2), or `too_many_activity_sessions` |
| 403 | no token, a Pending user, `DELETE` |
| 404 | not the caller's row |
| 409 | duplicate `clientId`, or `already_exists` on a live `hcRecordId` |
