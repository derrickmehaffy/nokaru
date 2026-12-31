# Gym contract: workout sessions and gyms

Status: **confirmed** by `server/tests/api/workout-session.test.ts`, by
`tests/shared/workout-schemas.test.ts`, and by the per-user suites that every type runs
(`ownership`, `sync`, `validation`, `performance`). It replaces the PM's draft
(`docs/contracts-draft-gym.md`, 2026-11-28). Phase 2 adds [gyms](#gyms-per-user-my-gyms) (confirmed by
`server/tests/api/gym.test.ts` and `tests/shared/gym-schemas.test.ts`) and the
[shared gym rules](#shared-gym-rules-nokarushared). Owner: Server session; changes go through the PM.

## Exercise library

The library is **static and bundled**, and the server has no exercise type: it stores the ids the
app sends and doesn't check a set's id against a list. Since 1.9, an added slot's id and a kept
lift's id must be catalogue ids ("Lift library" below).
- **Phase 2 (D6):** the single source is `EXERCISE_LIBRARY` in `@nokaru/shared`, generated verbatim
  from `docs/research/library/exercise-library.json`.
- Every main exercise and swap also has `load`: `'external' | 'bodyweight' | 'band' | 'assisted'`
  (type `ExerciseLoad`; `exerciseLoad(id)` looks one up). It is not in the research file:
  `server/scripts/generate-exercise-library.mjs` derives it from the equipment families each
  exercise needs in `gym-equipment.json`: bands → `band`; a counterweight-assisted machine →
  `assisted` (the weight is help, so more is easier); nothing beyond the floor, a bench or a chair →
  `bodyweight`; else `external`. The app uses it to leave out "(about half weight)" where it doesn't
  apply.
- The app switches from its own copy (`app/src/features/gym/library.json`) after the Monday APK.

## `workout-sessions` (per-user)

`/api/workout-sessions`, Bearer, role **Member**. It follows **every rule in
[`sync.md`](sync.md)**:
- the owner is the caller, and an `owner` sent in the data is ignored;
- `clientId` makes the create idempotent: a duplicate is **409**, resolved with
  `filters[clientId][$eq]`;
- the pull is keyset, sorted on `(updatedAt, documentId)`, 200 rows at most;
- a delete is a tombstone: `PUT` with `{ deletedAt }`. `DELETE` answers 403;
- another user's row answers 404;
- Pending and anonymous callers get 403.

There's no estimation, so no AI call and no ledger.

Shared schemas in `@nokaru/shared`: `WorkoutSessionInput` (what the app sends), `WorkoutSession`
(what the server answers), `WorkoutSet` and `CardioBlock`.

| Field | Type | Rules |
|---|---|---|
| `clientId` | uuid v4 | fixed at create (ignored on update) |
| `localDate` | `YYYY-MM-DD` | a real calendar date |
| `startedAt` | ISO datetime with offset | required |
| `endedAt` | ISO datetime, or null | null while the session is in progress. Not checked against `startedAt` |
| `sequenceNo` | integer 1–100,000 | the Nth gym session. The plan follows the sequence, not the calendar. **Not unique:** a repeat of a session ("Do this again", P14) saves the same number. Wherever "the latest session" is picked (the connector's `get_next_session` and `get_today`), the order is `sequenceNo` descending, then `startedAt` descending, never the row id (sync order). The next plan number is the highest **plan** `sequenceNo` plus one: repeats and routine sessions never count ([`gym-repeats.md`](gym-repeats.md) §2) |
| `planWeek` | integer 1–12 | the week of the 12-week plan. The app derives it from `sequenceNo` (3 sessions = 1 week); the server only checks the range |
| `gymId` | documentId string ≤ 64, or null/absent | **phase 2:** the gym the session was at: the documentId of **one of the user's own gyms**. Another user's gym, an unknown id or a clientId is **400 `gym_not_found`** (`error.details.code`). So that offline sync never loses a workout, two cases are accepted: the user's own gym after it was deleted, and on update the `gymId` the session already has (even once that gym is purged). The app syncs gyms before sessions, so a new gym's documentId is known first. Optional, so older apps are unaffected |
| `sets` | array of `WorkoutSet`, **at most 60** | defaults to `[]` |
| `cardio` | array of `CardioBlock`, **at most 4** | defaults to `[]` |
| `notes` | string, at most 500, trimmed, or null | the user's own text |
| `effort` | integer 0–10, or null/absent | v1.6: the user's "how hard overall?" rating ([`session-effort.md`](session-effort.md)). A `PUT` that omits it keeps it |
| `repeatOf` | uuid, or null/absent | P14 phase 2: the `clientId` of the session this repeats ([`gym-repeats.md`](gym-repeats.md)). Stored without a lookup; a `PUT` that omits it keeps it |
| `routineId`, `routineName` | uuid and string 1–60, or null/absent | P14 phase 2: the saved routine this session came from, and a snapshot of its name ([`gym-repeats.md`](gym-repeats.md)). Set together; a `PUT` that omits them keeps them |
| `planId`, `planDay`, `planRevision`, `planWeekNo` | string, string, int, int, or null/absent | **Proposed** ([`training-plans.md`](training-plans.md) §5): the custom plan, day, revision and week the session was done on. All four or none, never with `repeatOf` or `routineId`; a `PUT` that omits them keeps them; `planId` is stored without a lookup and read owner-first. A custom-plan session takes the highest built-in `sequenceNo`, as an off-plan session does |
| `setsRev` | integer ≥ 0, server | the sets revision: +1 on every write that changes `sets` (an app `PUT` that sends `sets`, the connector's past-set tools, their undo), never on a heart-rate patch, cardio, notes or effort. A row from before it (stored NULL, never migrated) is answered as 0 and checked as 0, and its first sets write stores 1, so an app always has a revision to send. A client-sent `setsRev` is ignored. See "Stale saves" below |
| `documentId`, `updatedAt`, `deletedAt` | server | as on every per-user type |

### Stale saves (`ifSetsRev`)

A whole-`sets` `PUT` from a phone's stale copy would overwrite a newer edit (the connector's past-set
tools, another phone), since the last write wins. So a `PUT` that sends `sets` may also send
**`ifSetsRev`**: the `setsRev` the client's copy was built on (write-only, never stored).
- It's checked under the session's arrays lock, in the same step as the write. When it differs from
  the stored `setsRev`, nothing is written: **409** with
  `error.details = { code: 'stale_sets', field: 'sets', setsRev: <current> }` and no set data. The app
  pulls the session, and the user re-applies the edit on the newer sets.
- Sent without `sets`, it's ignored. Left out, the last write wins, as before: shipped apps are
  unchanged.
- Every answer carries the row's current `setsRev` (0 for a row from before it), so after its own
  save the app moves a queued edit's base forward. An app with no revision for a row sends 0 (QA 2 on
  #845).
- App-config answers `setsPrecondition: true`, so the app sends it only to a server that checks it.

### `WorkoutSet`

| Field | Type | Rules |
|---|---|---|
| `exerciseId` | string 1–64 | a library id, such as `goblet-squat` |
| `swapId` | string 1–64, or null/absent | the exercise done instead |
| `setIndex` | integer 0–59 | the set's position within its exercise |
| `warmup` | boolean | |
| `weight` | number 0–2000 | 0 for bodyweight. Since 1.9.1 (owner decision, 2026-12-16): a dumbbell lift's weight is that of **one** dumbbell, a barbell's the total with the bar (a trap bar's too; there's no assumed empty-bar floor for a trap bar, since they vary by gym, about 20–35 kg, as EZ and Smith bars do: PM, 2026-12-18), a stack machine's the pin, and a landmine press's the plates loaded only (the anchor carries part of the bar, so the bar's own weight isn't the load). The owner's earlier two-dumbbell sets were logged as the total of both; the server halves them once (`server/src/lib/dumbbell-halving.ts`: the two-dumbbell lifts, sets logged before `DUMBBELL_HALVING_CUTOFF`, in one transaction with its marker, so a failed run changes nothing and a rerun never halves twice). In the same run, a chest-press slot's `db-bench` set from a session before barbell bench was offered as a chest-press swap (#810, 2026-12-17T01:41:37Z) is relabelled to `barbell-bench-press` with its weight unchanged and not halved: until then `db-bench` was the only bench option, and it was used for barbell sets (PM, 2026-12-17). A plate-loaded machine's weight is in Plates below. **Not covered:** a phone on 1.9.0 or older keeps logging two-dumbbell totals after the cutoff (the owner moves to 1.9.1 at the promotion); an edit to an earlier session's sets queued offline before the phone pulled the halved row sends the old totals back for that session (sets are sent whole, and the last write wins); tombstoned sessions are skipped, and the app never revives one |
| `unit` | `lb` or `kg` | the unit the weight was entered in. The server doesn't convert it |
| `reps` | integer 0–50, or null | null when not logged yet |
| `done` | boolean | |
| `doneAt` | ISO datetime with offset, or null/absent | v1.4.0: when it was ticked done ([`activity.md`](activity.md) §2) |
| `eased` | boolean, or absent | 1.7: a lighter set the user chose on a sore day ([`eased-sets.md`](eased-sets.md)). Progression, "last time", records and e1RM ignore it. Cleared on a warm-up. A `PUT` that omits it keeps it |

### Set effort and tags (#950, additive)

App 1's plan (`app1-set-effort-plan.md`, the PM's go): an optional rating per set, and two set tags.

- **The fields** on `WorkoutSet` (`@nokaru/shared`):
  - `effort`: `'easy' | 'ok' | 'hard'` (`SET_EFFORTS`), or null or absent: how the set felt. These
    are three words, not RIR. They map to RIR only for Health Connect and for the hint: easy ≈ 3+ reps
    left, ok ≈ 1–2 left, hard ≈ 0 left.
  - `tag`: `'drop' | 'failure'` (`SET_TAGS`), or null or absent. A warm-up stays `warmup: true`,
    never a third tag.
- **Server rules,** cleared rather than refused, because older apps echo sets back unchanged:
  - a warm-up carries neither field;
  - a set that isn't done carries no `effort`.
  - Omitted on a PUT, each keeps its stored value, whether or not the set is done, as `eased` does.
    `null` clears it.
  - Anything off the lists is a 400 `ValidationError`.
- **Announced:** `GET /api/app-config` answers **`setEffort: true`**. The app sends the fields only
  then.
  - The "Rate each set" setting (`rateSets`, a synced preference) lands with the app's PR. It needs
    the app's preference table to grow at the same time.
- **The progression hint** (`progressionHint`, `shared/gym/rules.ts`):
  - **Drop sets** are left out of the working sets, like eased ones. That covers the decision, the
    top weight the app prefills (`topWorkingWeight`) and "last time".
  - **Every working set at the top of the range, but the last one `hard` or tagged `failure`:** hold
    at the same weight (or the same help, for an assisted lift), `copyKey: 'hint.holdHard'`. It
    replaces "add weight", "reps to 15", "less help" and "unassisted".
  - **Effort never speeds progression.** Easy sets under the top still hold. Easy sets at the top
    raise the weight, exactly as before.
  - **No effort on any set:** the rule as before.
  - **Bodyweight and band moves:** unchanged. No weight is suggested, so `effort` doesn't change their
    hint.
  - The vectors are in `server/tests/fixtures/gym/set-effort-vectors.json` (v1.0, 12 cases). The
    existing gym-logic vectors are unchanged.
- **The connector** (gym area):
  - `list_workouts` answers `effort` and `tag` on every set (null when none);
  - `get_next_session`'s hints read them;
  - `add_past_set` takes `effort` and `tag`;
  - `update_past_set` sets them, or clears them with null. On a warm-up it refuses both, and on a
    set that isn't done it refuses `effort`.
  - **The live gym is a follow-up:** `log_set` and voice "that was hard". The phone parses live
    commands strictly (mcp-live-gym.md §3), so a rating has to be a new command kind (`rate_set`),
    sent only when the snapshot's `accepts` lists it. That's its own contract change in
    mcp-live-gym.md and its own app work.
- **Design review:**
  - **What the server can't tell apart:** an unrated set from one the user left unrated on purpose.
    Both read as "no effort", and that's today's rule.
  - **Older apps:** they never send the fields, and their PUTs keep them.
  - **Offline:** a rating syncs with the session.
  - **Abuse:** three words and two tags, nothing free.
  - **Privacy:** how a set felt is training data, kept like the sets themselves (in export and
    deletion), and on the connector at gym read.

### `CardioBlock`

| Field | Type | Rules |
|---|---|---|
| `kind` | `warmup`, `finisher` or `incline_walk` | |
| `minutes` | number 0–90 | |
| `inclinePct` | number 0–8, or null/absent | as the treadmill shows it |
| `speed` | number 0–25, or null/absent | as the treadmill shows it (mph or km/h) |
| `speedUnit` | `mph` or `km/h`, or null/absent | additive: the unit `speed` is in. Null or absent means unknown, as for every block saved before it |
| `startedAt` | ISO datetime with offset, or null/absent | v1.4.0: when the block started ([`activity.md`](activity.md) §2) |
| `enrichment` | `ActivityEnrichment`, or null/absent | v1.4.0: Health Connect numbers for the block's window ([`activity.md`](activity.md) §2) |

`speedUnit` (owner feedback, 2026-12-30) is backward compatible:
- **Older blocks and apps:** a block without it stays valid. A `PUT` whose block **omits** it keeps
  the stored unit, from the block at the same index with the same `kind` (as for `startedAt`), so an
  older app's edit never drops it. `null` clears it.
- **Refused:** any other value (`kph`, `MPH`, a number) is a **400** `ValidationError`, on create and
  on update. Nothing is stored.
- **Connector:** `list_workouts` shows `speedUnit` next to `speed` in each cardio block, `null` when
  unknown.
- **The app** sets it from the user's units when it saves a block (App's part).

### Writes

- **Create:** `POST /api/workout-sessions` with `{ "data": WorkoutSessionInput }` answers **201**.
- **Update:** `PUT /api/workout-sessions/:documentId` answers **200**. It takes any subset of the
  fields, and **a `sets` or `cardio` it sends replaces the stored array as a whole**. The app
  sends the full array on every change, and fields it leaves out are unchanged. **Except for the
  v1.4.0 fields:** a set's `doneAt` and a block's `startedAt` and `enrichment`, when a sent set or
  block **omits** them (a 1.3.0 app), keep the stored values (matching rules in
  [`activity.md`](activity.md) §2). `null` clears them.
- **Over a cap** (61 sets, 5 cardio blocks, reps 51, a negative weight, and so on): **400**
  `ValidationError` with `error.details.issues[]`, on create and on update. Nothing is stored.
- **Indexes** (roadmap §3.6): `(updated_at, document_id)` for the pull, `local_date`, the unique
  `client_id`, and the owner link.

### Slot outcomes and "something hurt" (v1.3.0, additive)

Status: **agreed (the PM, 2026-12-01), not built yet**. Server first; the app side comes after the
release unless the app sessions finish early.

Two optional fields on a workout session record how it went. Both are **additive**:
- 1.2.x and the current app leave them out and drop them when they parse a session (a plain
  `z.object` drops unknown keys), so they are never broken by them;
- a `PUT` that leaves them out keeps them, as for every field;
- a `PUT` that sends one replaces it as a whole, like `sets` and `cardio`;
- `null` clears one.

They are owner-only like the rest of the session.

**`somethingHurt` is health data:**
- it is included in account export and deletion, like every per-user record (the session is
  exported and deleted whole);
- it is never sent to analytics or written to logs;
- it is not exposed to the Claude connector until the owner decides on M7.

`slots` are not exposed to the connector in this version either.

**`slots`**: an array of `SlotOutcome`, at most 20, or null/absent. One entry per planned exercise
slot.

| Field | Type | Rules |
|---|---|---|
| `exerciseId` | string 1–64 | the **planned** exercise (a library id). Unique within `slots`. What was done instead is still each set's `swapId` |
| `order` | integer 1–20, or null/absent | the position it was done in (1 = first). **Required** for `done`, `done_later` and `swapped`; **must be null** (or absent) for `skipped`. Unique within `slots` when set |
| `outcome` | `done`, `skipped`, `done_later` or `swapped` | `done_later`: done after its planned place. It keeps its real `order`, so the review can show "moved later" from the order alone |
| `reason` | see below, or null/absent | **required** for `skipped` and `swapped`; **refused** for `done` and `done_later` |

`reason` is one of:
- for `skipped`: `equipment_busy`, `equipment_missing`, `pain`, `time`, `energy`, `sore` (1.7, [`eased-sets.md`](eased-sets.md) §1; only with `easedSets`) or `other`;
- for `swapped`: `equipment_busy`, `equipment_missing`, `pain`, `preference` or `other`.

There is no free text on a slot: `other` is enough for v1.3.

**Decided with QA 1 (2026-12-01):**
- a slot that was swapped **and** done later has the outcome `swapped`; its `order` shows the move;
- unknown keys inside a slot or `somethingHurt` are **stripped**, not refused, as everywhere else on
  the wire (the 1.2.x compatibility approach);
- a `note` that is empty after trimming is **400**.

**`somethingHurt`**: an object, or null/absent (not asked).

| Field | Type | Rules |
|---|---|---|
| `answer` | `none` or `yes` | |
| `area` | `knee`, `back`, `shoulder` or `other`, or null/absent | only with `yes` (with `none` it is **400**) |
| `note` | string, trimmed, 1–100, or null/absent | only with `yes`. **The only free text** in this section |

**The note is never logged.** It is health text the user typed. Neither the server nor the app
writes it outside the session itself: not in logs, error messages, `error.details` or crash
reports. At most they record its length. The same rule applies to `notes`.

**Refused (400 `ValidationError` with `error.details.issues[]`, nothing stored):**
- an unknown `outcome`, `reason`, `answer` or `area`;
- a missing or refused `reason`;
- a duplicate `exerciseId` or `order`;
- 21 slots;
- an `area` or `note` with `none`;
- a missing `order` on a done, done-later or swapped slot, or an `order` on a skipped one;
- a `note` over 100 characters, or one that is blank after trimming.

Messages name the field, never the value.

**Tests (server):**
1. Creating and reading back both fields, and a pull carries them.
2. A `PUT` without them keeps them; one with them replaces them; `null` clears them.
3. A session created as 1.2.x sends one (without them) reads back `slots: null`,
   `somethingHurt: null`, and the shared `WorkoutSession` schema parses it.
4. Each refusal above is 400, with nothing stored.
5. Another user's session is 404, as today.
6. The note never appears in `strapi.log` output or in a 400 body.

## Health Connect: Nokaru writes its gym sessions (phase 4, app only)

> **Status: agreed (the owner's go, 2026-12-06, narrowed), not built.** Nokaru writes each finished
> gym session into Health Connect as an exercise session, so other health apps see it. That's all:
> no linking to another app's workout, no calories from another app, no server fields. The earlier
> proposal's `linkedExternalId`, `externalCalories` and `externalCaloriesKind` are dropped. Users who
> log workouts only in Nokaru don't need them, and a band app that writes no exercise sessions has
> nothing to link.

**The server needs nothing.** No field, endpoint, app-config key or MCP change. Everything below is
the device's, and its bookkeeping stays on the device.

**What's written.** One `ExerciseSessionRecord` per finished gym session:
- `exerciseType` = `EXERCISE_TYPE_STRENGTH_TRAINING`;
- `startTime` = `startedAt`, `endTime` = `endedAt`, as exact instants. The zone offsets are left
  unset: react-native-health-connect 4.1.3 always writes them as null (App 1's review);
- `title` = a fixed "Strength training" (never a routine name or any text the user typed);
- no notes, segments, sets, weights, laps, heart rate or calories (no other record types at all);
- `metadata`: `clientRecordId` = the session's `clientId`, `recordingMethod` =
  `RECORDING_METHOD_ACTIVELY_RECORDED`, device type phone.

A cardio block stays inside the session's record and is never written on its own, so Nokaru never
writes two records of its own that overlap.

**When.**
- **Write or upsert** when the session has an `endedAt` later than its `startedAt`. An in-progress
  session (`endedAt` null) isn't written. One whose end isn't after its start is skipped, and if a
  record was already written for it, that record is deleted.
- **Edits** (times changed on any device; the connector can't change session times) reach the
  writing device through the normal pull, and it upserts the same `clientRecordId`.
- **Deletes:** a tombstone (`deletedAt`), local or pulled, makes the writing device delete its
  record with `deleteRecordsByUuids('ExerciseSession', [], [clientId])`.
- **`clientRecordVersion`** comes from `updatedAt` (epoch ms), so an edit always upserts. Health
  Connect ignores a lower version, so the device writes the larger of `updatedAt` and its last
  written version + 1. A device clock that runs ahead, or an offline edit before the server's
  `updatedAt` comes back, can't make an edit get dropped.
- **Offline:** the write is local and needs no server, so it happens offline too, at finish. Before
  the first sync the version is the local edit time; the rule above keeps it growing afterwards.
- Only sessions **created after the setting is turned on** are written. Turning it on writes no
  history.

**Which device writes, when two devices sync the same session: the one that created it.** A session
is created on exactly one device: the one that generated its `clientId` (a duplicate create is a
409). That device marks the session "mine to write" and is the only one that writes, upserts or
deletes its record. Every other device only pulls the row and never writes it.
- **Why:** Health Connect is per device. Two phones each writing would give the user two records, and
  an app that syncs Health Connect to its cloud (Samsung Health does both ways) would show the
  session twice.
- **A session started on one phone and finished on another:** the creating phone writes it when it
  pulls the ended row.
- **Known limits.** The creating phone must still be signed in to this account, with the setting on.
  If it was reinstalled, signed out or reset, the session isn't written or kept up to date anywhere.
  It's never handed to another device: two devices can't agree on that without server state, and a
  missed write is better than a duplicate. A session created on the server (none are today) is
  never written.
- **The bookkeeping** (the "mine to write" ids and the last version written per id) is held on the
  device. It's never sent, synced or logged, and it's **cleared in `clearAccountDeviceState()`** on
  sign-out or account switch, like the steps tokens. A second account on the same phone then never
  upserts or deletes the first account's records. Records already in Health Connect stay there:
  they're the user's Health Connect data from then on.

**Permissions: `WRITE_EXERCISE` only.**
- **`READ_EXERCISE` isn't needed for this.** Nothing is read back: no overlap check, no link. Upserts
  and deletes by `clientRecordId` need only the write permission. The existing import (activity.md
  §4) still asks for `READ_EXERCISE` for its own reasons, unchanged.
- **Asked** when the user turns on the new setting ("Save gym sessions to Health Connect"), off by
  default, never at startup. It needs Health Connect's rationale screen, the **Play Console
  health-permissions declaration** for `WRITE_EXERCISE` and a **privacy-page update**: owner and Site
  work, listed in the app PR.
- **Revoked** in Health Connect settings: writes and deletes stop without an error, and the setting
  shows as off. Records already written stay until the user deletes them in Health Connect.
- **Turning the setting off** stops writing; it deletes nothing.

**With the existing import (activity.md §3).**
- The import already skips our own origin (`OWN_PACKAGE`, with `importPlan` tests), so our records
  never come back as activity rows.
- If another app copies our record into Health Connect under its own origin, the "whole gym
  session" rule already gives that copy no row: it overlaps the session completely.
- **One edge:** a gym session deleted in Nokaru whose copy another app keeps. With nothing left to
  overlap, an import could bring that copy back as a strength activity. It needs import on, and an
  app that copies and keeps deleted sessions (Research's exercise-write.md §3B, check 6). If check 6
  shows it, the app PR adds those ids to the deleted-record list activity.md §3 already describes.

**The five-minute check** ([qa-playbook](../superpowers/qa-playbook.md)).
1. **What the server can't tell apart:** nothing new. It stores nothing for this.
2. **Older apps:** they don't write. Their edits and deletes still reach the writing device through
   the pull, which upserts or deletes. A session created on an older app is never written, as it has
   no "mine to write" mark.
3. **Offline:** the write, upsert and delete are local Health Connect calls, so they work offline.
   The app shows nothing new per session: the setting is the only UI.
4. **Abuse:** no server surface. On the device, writes use only the session's own times and a fixed
   title, and one record per session, so a bad row can't fill Health Connect.
5. **Privacy:**
   - **What leaves Nokaru:** start, end, the strength-training type and a fixed title. No sets,
     weights, notes, heart rate or calories. Other apps the user allows can read it in Health
     Connect, and the setting's copy says so.
   - **Logs:** no record contents, ids or times are logged.
   - **Export and account delete:** these are server data and unchanged. Records already in Health
     Connect stay after account delete, as Health Connect is the user's own store. The device that
     deletes the account deletes the records it wrote, best effort, **before**
     `clearAccountDeviceState()` empties the "mine to write" list. A test pins that order. The delete screen and privacy
     page say the user can remove the rest in Health Connect.

**Tests (the app PR).**
- **Fake client:**
  - finish → one insert with the fields above;
  - an edit → a higher version on the same `clientRecordId`;
  - a tombstone → a delete;
  - an in-progress or invalid session → nothing written;
  - a pulled session this device didn't create → nothing written;
  - `clearAccountDeviceState()` empties the bookkeeping;
  - account delete removes this device's records first, then clears the bookkeeping;
  - the release Health Connect allow-list test allows exactly one write permission, `WRITE_EXERCISE`;
  - revoked → no throw.
- **QA on a throwaway emulator:** A1, A5, A6, A8 and A9 from Research's exercise-write.md §3. The
  link cases (A2–A4) are out of scope.

**Size:** app **S–M**, one PR (the setting, permission, writer and bookkeeping). Server: none
(this contract only).

## Lift library (1.9, additive)

Status: **agreed (owner's design, 2026-12-07; the PM approved the server plan), not built.** It's
the server's half of "Add a lift". Four server PRs follow this contract, each off main:
1. equipment families;
2. the catalogue in the generator;
3. added lifts in `slots`;
4. kept lifts.

The server ships ahead of the app. Sets don't change: they keep `exerciseId`, and progression,
"last time", PBs and history stay per id.

### The catalogue (`EXERCISE_LIBRARY.catalog`)

A new top-level `catalog[]` in the research fixture (`server/tests/fixtures/gym/exercise-library.json`).
`server/scripts/generate-exercise-library.mjs` turns it into `EXERCISE_LIBRARY.catalog` in
`library.ts`. It's still bundled and offline, with one source for the app and the server.

**Two kinds of entry:**
- **A reference** to a lift the library already defines: `{ "ref": "<id>", "bodyArea": "..." }`.
  - The id must be a strength main exercise, a swap, or a core move under the accessory finisher.
    Cardio, stretches and the finisher itself aren't lifts and can't be referenced.
  - The generator copies the definition in, so no lift is defined twice.
  - A ref may **add** a main-exercise field the definition lacks, but never **override** one it
    has (the generator fails on that). This is for the core moves, which have only `name`, `dose`,
    `cue` and `imageId`: their refs add `cues`, `commonMistake`, `pattern` and the rest. The
    finisher keeps using its own fields.
- **A new lift:** the fields of a main exercise:
  - `id`, `name`, `equipment`, `category`, `pattern`, `muscles`, `warmupSet`, `cues`,
    `commonMistake`, `stopSigns`, `imageId`;
  - `bodyArea`;
  - optional: `repRange` (only when a lift differs from the plan's 10–12), `startingLoad` and
    `tierNote` (a path in `readiness`, such as `tierNotes.barbell-compound`).

**No holds.** Timed holds (a plank) aren't in the catalogue: a set has reps, not seconds. A timed
set would be its own change. The finisher keeps its holds.

**Added by the generator, on every catalogue entry, as for main exercises:**
- **`load`:** from the entry's `gym-equipment.json` requirements, with the existing rule.
- **`muscleMap`:** from `muscle-map.json`.
  - A muscle the map has no group for (calves, forearms, lower back) is left out. It's never mapped
    to a muscle the lift doesn't work (the PM, 2026-12-07).
  - `primary` may be empty: that lift simply doesn't light up.
  - Side shoulders count as `front_shoulders` for now, since both are the deltoid.
  - Adding groups is a later, separate change.
- **`equipmentFamily`:** the families in the entry's requirements, de-duplicated, in order. It's
  derived, never hand-written, so it can't disagree with `canDo`.

**The generator fails (no output) on:**
- an id defined twice, across `exercises`, swaps, accessory moves and new catalogue entries;
- a `ref` that isn't a lift the library defines;
- the same `ref` twice;
- a `bodyArea` outside `legs`, `glutes-hips`, `chest`, `back`, `shoulders`, `arms`, `core`;
- a `tierNote` that isn't a path in the fixture's `readiness`;
- a stop-sign ref that isn't in `stopSigns`;
- a catalogue entry that, after a ref is resolved, lacks a main-exercise field;
- a ref that overrides a field its definition already has;
- any catalogue id (a ref's included: the core moves have none today) with no `muscle-map.json`
  map or no `gym-equipment.json` requirements.

A fixture without `catalog` gives the same `library.ts` as today, apart from an empty
`catalog: []`.

**Lookups in `@nokaru/shared`:**
- `catalogEntry(id)`: the catalogue entry, or null;
- `isCatalogLift(id)`: true for every catalogue id.

**Lookups that now read the catalogue too:**
- `exerciseLoad(id)`;
- the app's `exerciseInfo`;
- the server's `libraryName` (`lib/mcp-live.ts`), so `list_workouts` and the live view name an added
  lift.

**Release order.** A new catalogue id is accepted in `slots` and kept lifts only once the server has
it. So a catalogue change is always promoted to production before the app release that uses it, as
the release checklist already requires for server changes.

**Catalogue ids are never removed** (QA 3 on #756). A stored added slot is checked again whenever an
app re-sends that session's `slots` (a 1.9 edit of an old session), so removing an id would turn
that edit into a 400. To retire a lift, the generator keeps its id and entry, and the app's picker
leaves it out (a later field). Research and review keep to this rule. `get_gym` still leaves out a
kept lift whose id isn't in the catalogue, as a guard.

### Equipment families

`EquipmentProfile` gains the families the catalogue needs. Research's final list comes with their
fixture.

**The families:**
- `barbell {}`. Plates come from the gym's existing **Plates** section, not a flag.
- `smith {}`, `ez-bar {}`, `pullup-bar {}`, `dip-station {}`.
- `rack { safeties?: boolean }`: a boolean only.
- `kettlebells { maxLb?: number }`, 5–200, in lb like `dumbbells`.
- **Single-purpose machines**, one family each, so `canDo` can tell them apart:
  - `hack-squat`, `leg-extension`, `hip-abductor`, `hip-adductor`, `back-extension`, `pec-deck`
    and `preacher-curl`, each `{}`;
  - `calf-raise { variants: ('standing' | 'seated')[] }`, 1–2 of them, no repeats, the same shape
    as `leg-curl`. A requirement names one: `{ "variant": "standing" }`.
- **For the plan tree** (Research's lift additions, 2026-12-17; equipment fixture 1.3), each `{}`:
  `trap-bar`, `landmine`, `incline-chest-press`, `chest-supported-row`, `hip-thrust` and `ab-wheel`.
  The big-box preset gains the first four; the home-dumbbells preset gains `ab-wheel`.
- **Load:** `pullup-bar`, `dip-station` and `ab-wheel` carry no load of their own, so a lift needing
  only them (or a bench) is `bodyweight`. Every other new family is `external`.
- **The ab wheel** (PM and Security, 2026-12-17): one lift, `ab-wheel-rollout`, named "Ab wheel
  rollout (kneeling)". There's no standing form anywhere: not as a lift, a swap, a progression or in
  any description. Its "harder" step is more reps or range, never standing or added weight. It is
  never picked for the user: it's in no slot's candidates and no shipped template, so it appears only
  when the user adds it. Its cues add "Start with a short roll and add a little range over weeks."
  and "Stop if you feel it in your lower back rather than your stomach.", beside the usual four stop
  signs.
- **The assisted dip** (owner feedback, 2026-12-30): `assisted-dip`, "Assisted dip machine", is a
  catalogue lift on the same machine as `assisted-pullup` (most gyms have one combined assisted
  pull-up/dip machine). It needs the `assisted-pullup` family and nothing else, so its load is
  `assisted`: the weight is help, as for the assisted pull-up, and it gets no warm-up sets and no
  saved warm-up. It's in no slot's candidates and no template, so it appears only when the user adds
  it. Because both lifts use one machine, it can be grouped with the assisted pull-up as a superset
  ([`supersets.md`](supersets.md)). Help is still logged per set, so a round on one counterweight
  setting is the same number on both lifts' sets.

**Rules:**
- Every family stays strict: unknown attributes are 400, as today.
- **Older apps:** they read a gym's `equipment` with a catchall, keeping families they don't know.
  They write them back unchanged on a gym `PUT`, and `canDo` ignores them. A test pins both.
- **Connector:** `get_gym` parses with the new schema, which ships with it.

### Added lifts in `slots`

A `SlotOutcome` may carry **`added: true`**: a lift added to today's session, not a plan slot. The
rest of the entry has the same shape.

| Field | Rule for an added entry |
|---|---|
| `added` | `true`, or absent/false for a plan slot. Anything else is 400 |
| `exerciseId` | a **catalogue** id (`isCatalogLift`), and **not one of the six plan slot ids** (`SLOTS`). Anything else is **400** (`error.details.issues[]`, naming the field, never the value) |
| `outcome` | `done` or `skipped` only. `done_later` and `swapped` are 400: an added lift can't be moved or swapped |
| `order` | as today: required for `done`, null or absent for `skipped`, unique when set |
| `reason` | as today: required for `skipped` (a `SkipReason`), refused for `done` |

**Further rules:**
- **The added lift's sets** carry `exerciseId` = its catalogue id and `swapId` null. That's why a
  plan slot's id can't be added: its sets would look exactly like the plan slot's to a repeat,
  "last used" and the plan.
- **Unique ids.** `exerciseId` stays unique across the whole `slots` array, plan and added entries
  together, so a lift already in the session can't be added again. The picker hides those.
- **Cap stays 20.** 6 plan slots, the extra and up to 8 added lifts make 15, so no raise is
  needed.
- **Removed before any set:** the app leaves the entry out. A `PUT` with `slots` replaces them
  whole, as today.
- **Plan maths is unchanged.** `sequenceNo`, `planWeek` and "n of 3" don't read `added` entries.
  Added lifts' sets count in set totals, the review, PBs and the muscle map like any set.

**Older apps (1.2–1.8):** they never send `slots`, and never parse or read them on a pull, so added
entries don't reach them at all.
- A `PUT` from an older app (an edit on another phone) leaves `slots` out, so the added entries are
  kept. A test pins that.
- An added entry still keeps every rule a plan entry has (a known outcome, `order` as required,
  unique ids and orders, at most 20), so any later reader of `SlotOutcome` parses it.
- **The connector** doesn't expose `slots` (unchanged). It names added lifts through their sets.

**Edit sets on a finished session (#1201, PM decision 2026-12-30).** The phone doesn't store a
session's `slots`, so History › Edit sets never sends them. When it adds a lift or changes an added
lift (`mcp-past-sets.md` §7), the server keeps `slots` in step itself. The rule runs on a `PUT` that
sends `sets` and leaves `slots` out, when the stored session is finished (`endedAt` set) and its
stored `slots` is an array. It runs under the session's lock, before the write:
- **The candidates:** each `exerciseId` among the new sets that has no `swapId` on any of its sets,
  isn't any set's `swapId` (as `add_past_lift`), is a catalogue lift (`isCatalogLift`), isn't one
  of the six plan slot ids (`SLOTS`), has a done working set, and has no `slots` entry yet.
- **The vanished:** each `added: true` entry with outcome `done` whose `exerciseId` has no set left.
  A skipped added entry never has sets, so it never counts (QA 3 on #1202).
- **A rename:** exactly one vanished entry and exactly one candidate. The entry takes the
  candidate's id and keeps its `outcome` and `order`.
- **Otherwise,** each candidate is appended as `{ exerciseId, added: true, outcome: 'done', order:
  <the highest order + 1> }`, in the order the sets list them. Vanished entries stay as they are.
- **Never touched:** plan-slot entries (no `added: true`). The app can't express them. A swap is
  each set's `swapId` and never moves a slot.
- **Never refused:** when the result would pass 20 entries or an order past 20, or wouldn't parse
  as `SlotOutcomes`, the stored `slots` are kept unchanged and the `PUT` goes through. A sent
  `slots` (a live session's finish) always wins, as today. A session without `slots` keeps none.
- **Tests:** an added lift gets its entry; a renamed added lift's entry moves and keeps its order;
  a skipped added entry stays and the new lift is appended; a lift that is another set's `swapId`
  gets no entry; a prototype name (`__proto__`, `constructor`, `toString`) as a set's id gets no
  entry; a reconcile that changes `slots` leaves a `mcp-past-sets.md` §7 lift row `undoable: false`
  with undo 409 `changed_since` (this test lands in whichever of the two builds merges second);
  a plan-slot swap changes no entry; two candidates with one vanished append both; the 20-entry cap
  keeps `slots` and saves the sets; a sent `slots` is stored as sent; an unfinished session and one
  without `slots` are untouched.

### Kept lifts (`/api/kept-lifts`, per-user)

A lift the user chose to **keep** for later sessions. It's a new small per-user collection with
**every rule in [`sync.md`](sync.md)**:
- the owner is the caller;
- a duplicate `clientId` is 409;
- the pull is keyset;
- a delete is a tombstone (`DELETE` answers 403);
- another user's row is 404;
- Pending and anonymous callers get 403.

Shared schemas: `KeptLiftInput`, `KeptLift`.

| Field | Type | Rules |
|---|---|---|
| `clientId` | uuid v4 | fixed at create |
| `exerciseId` | string 1–64 | a **catalogue** id, and **not one of the six plan slot ids** (`SLOTS`), as for added slots: the plan has those already (Security on #766). Anything else is 400. Fixed at create (ignored on update) |
| `addedAt` | ISO datetime with offset | when the user kept it. Required, and at most 24 hours after the server's clock (400 otherwise). Fixed at create (ignored on update) |
| `documentId`, `updatedAt`, `deletedAt` | server | as on every per-user type |

**Rules:**
- **Why a collection and not a profile field.** Each keep is its own row with a clientId and a
  tombstone, so two phones that keep or remove lifts offline merge cleanly. A JSON field on the
  profile is replaced whole by a `PUT`: the last write would win, and one phone's keep would remove
  the other's.
- **No sets or weights.** Set counts follow the plan's week, including the lighter week and eased
  sets.
- **At most 20 live rows** per user (`MAX_KEPT_LIFTS`). The next create, or a `PUT` that brings a
  tombstoned row back (`deletedAt: null`), is **400** with `error.details.code`
  `too_many_kept_lifts`, as for saved meals. Tombstoned rows don't count; tombstones always work.
- **One live row per owner and `exerciseId`**, [`sync.md`](sync.md)'s natural-key rule. A create,
  or a `PUT` that brings a tombstoned row back, while another live row has that id is **409** with
  `error.details` `{ code: "already_exists", field: "exerciseId", documentId, clientId }`: the
  existing row, which the outbox adopts.
- **Both checks and the write are one step under the owner's lock** (`owner-lock.ts`), so parallel
  creates can't pass the checks together. Tests on SQLite and Postgres:
  - two parallel creates of one id give one 201 and one 409;
  - parallel creates at 19 live rows leave exactly 20.
- **Removing:** "Stop adding this" or Settings › Gym › Added lifts tombstones the row. Keeping the
  lift again later creates a new row (a new `clientId`), or brings the old one back; both run the
  checks above.
- **Errors** name the field, never the value.
- **Per user, not per gym.** A kept lift a gym can't do is the app's "Not set up at {gym}" row.
- **Account export and deletion:** included through the per-user registry (`per-user.ts`), like
  every per-user type.
- **Connector:** `get_gym` adds a read-only `keptLifts: [{ exerciseId, name }]` under the **gym**
  area, live rows only, in `addedAt` order. A kept id no longer in the catalogue is left out. There's
  no connector write in this build.
- **Privacy:** it's new user data. Site writes the privacy line ("lifts you chose to keep in your
  sessions"), and the app release waits until it's live.

### App switch

`GET /api/app-config` answers **`liftLibrary: true`** once the server takes added slots and kept
lifts. The app shows "Add a lift" and syncs kept lifts only when it's a literal `true`. It's always
sent, with no env var. Older apps ignore it.

### The five-minute check (qa-playbook)

1. **What the server can't tell apart:**
   - "Kept, removed, then kept again" (two rows, one live) from "kept twice": the live-row rule
     settles it.
   - An added lift from a plan slot: only by `added`, which the app sends.
2. **Older apps:** they never send or read `slots`, never call `/api/kept-lifts`, and keep unknown
   equipment families. Their session `PUT`s leave `slots` out, which keeps added entries.
3. **Offline:** added lifts live in the session draft and kept lifts in the outbox, both offline.
   The app shows its local copy until sync. A 409 `already_exists` is adopted by the outbox. Two
   offline phones passing the cap together are handled app-side (the 400 drops the op).
4. **Abuse:**
   - kept lifts are owner-only, at most 20 live rows, one per id, with catalogue ids only, checked
     under the owner's lock; `addedAt` can't be far in the future;
   - slots stay at most 20, with catalogue ids for added entries;
   - every id is checked against a fixed bundled list, so no free text is stored.
5. **Privacy:** kept lifts are exercise ids and a time. They're exported and deleted with the
   account and never logged, and on the connector they're read-only under gym. An added slot is
   part of the session, unchanged.

### Tests (server)

1. **Generator:**
   - a synthetic 3-entry catalogue (a ref and two new lifts) gives `load`, `muscleMap`,
     `equipmentFamily` and the copied ref;
   - each failure above stops the run;
   - today's fixture gives today's output plus `catalog: []`.
2. **Equipment:**
   - each new family and attribute is accepted, and an unknown attribute is 400;
   - an older app's catchall keeps an unknown family through a `PUT`.
3. **Slots:**
   - an added `done` or `skipped` entry is stored and pulled;
   - a non-catalogue id, a plan slot id, `done_later`, `swapped`, `added: "yes"`, or a duplicate id
     is 400;
   - a `PUT` without `slots` keeps the added entries.
4. **Kept lifts:**
   - CRUD and pull, and the tombstone;
   - 20 live rows accepted, the 21st and a revive past 20 `too_many_kept_lifts`;
   - a second live row for one id, and a revive onto a live id, 409 `already_exists` with its details;
   - the two race tests above, on SQLite and Postgres;
   - a non-catalogue id, and an `addedAt` over 24 hours ahead, is 400, naming the field only;
   - `exerciseId` and `addedAt` ignored on update;
   - another user's row is 404;
   - account export includes them and deletion removes them;
   - `get_gym` lists live ones by name and skips an id not in the catalogue.
5. **app-config:** `liftLibrary: true`.

## Gyms (per-user, "My gyms")

`/api/gyms`, Bearer, role **Member**, with **every rule in [`sync.md`](sync.md)**:
- the owner is the caller;
- a duplicate `clientId` is 409;
- the pull is keyset;
- a delete is a tombstone (`DELETE` answers 403);
- another user's row is 404;
- Pending and anonymous callers get 403.

Shared schemas: `GymInput`, `Gym`, `WeeklyHours`, `EquipmentProfile`.

| Field | Type | Rules |
|---|---|---|
| `clientId` | uuid v4 | fixed at create |
| `name` | string 1–80, trimmed | required |
| `location` | string ≤ 200, or null | **free text only, never coordinates** |
| `hours` | `WeeklyHours` or null | `{ mon … sun: [{ open, close }] }`, in the gym's **local** time (`HH:MM`, `close` may be `24:00`, after `open`). Up to 3 intervals a day, in order and not overlapping. A day left out is unknown, and `[]` is closed. Overnight hours are two intervals |
| `holidayNotes` | string ≤ 500, or null | free text |
| `planName` | string ≤ 80, or null | the plan or tier |
| `monthlyCost` | number 0–10,000 (2 dp), or null | **needs `currency`** (400 `currency_required`, on create and update) |
| `currency` | ISO 4217 (`USD`), or null | |
| `renewalDate` | `YYYY-MM-DD`, or null | |
| `checkIn` | `app`, `card`, `key-fob`, `code`, `front-desk`, `other`, or null | **the method only: never a code, barcode or membership number** |
| `equipment` | `EquipmentProfile` | one key per family the gym has (35 families since the plan tree's additions; unknown families and attributes are 400). Defaults to `{}` (bodyweight) |
| `preset` | `big-box`, `hotel`, `home-dumbbells`, `bodyweight`, `bodyweight-bands`, or null | display only: what the profile started from |
| `isDefault` | boolean, default false | **at most one per owner** |
| `notes` | string ≤ 500, or null | |

- **One default.** Writing `isDefault: true` (create or update) sets `isDefault: false` on the
  owner's other live gyms in the same transaction, and moves their `updatedAt`, so the next pull
  carries it. Concurrent writes leave exactly one. A tombstone sets the row's own `isDefault` to
  false; zero gyms, or no default, is fine.
- **At most 20 live gyms per owner:** the 21st create is 400 `too_many_gyms`. A tombstoned gym
  doesn't count.
- **Equipment attributes:** `leg-curl.variants` (1–2 of seated or lying), `dumbbells.maxLb` (5–200),
  `bench.adjustable`, `treadmill.maxInclinePct` (0–30). Every other family is `{}`. The floor and a
  sturdy surface are always assumed.
- **Indexes (§3.6):** `gyms_sync_cursor_idx (updated_at, document_id)`, the unique `client_id`, and
  the owner link.

### Plates: plate-loaded machines (proposed for 1.5, additive)

Status: **proposed**. Build: Server owns it and builds it after the receipt-photo work. The app side
waits for `gymPlates: true` (below).

**What it's for:** plate math on the gym day, e.g. "Sled 90 + 2×25 per side". The plate data lives
in a **new top-level gym field**, not in `equipment`. Every family in `EquipmentProfile` is
`.strict()`, so a new key there would be 400 on today's servers and dropped by today's apps.
`GymInput` itself isn't strict, so older apps and servers strip a new top-level key without error.

| Field | Type | Rules |
|---|---|---|
| `plates` | `GymPlates` or null, optional | `null` or absent: no plate data, and the app shows no plate math |

`GymPlates` (shared schema, strict):

| Key | Type | Rules |
|---|---|---|
| `unit` | `lb` \| `kg` | the unit of every number below |
| `available` | number[] | plate sizes on hand, one entry per size (pairs are assumed); each > 0, ≤ 100, a multiple of 0.25; at most 12; unique. The server stores them sorted high → low |
| `machines` | `{ [family]: { base } }`, default `{}` | the plate-loaded machines. `family` is one of `leg-press`, `chest-press`, `seated-row`, `shoulder-press`, `lat-pulldown`, `leg-curl`. `base` is the empty sled or carriage weight in `unit`, 0–500, a multiple of 0.5. `0` means unknown or none, and the app says "Plates only". A strict object of the six optional keys: any other key (`__proto__` and `constructor` included) is 400, never stored |

- **Families must exist:** each key in `plates.machines` must also be in `equipment`. Otherwise
  400 `plates_without_equipment`. When an update removes a family from `equipment`, the server drops
  its `plates.machines` entry in the same write.
- **Omit keeps:** an update **without** the `plates` key leaves it unchanged, as for any gym field (a
  gym `PUT` changes only the keys it sends). Only an explicit `null` clears it. That's what protects
  an app ≤ 1.4: it strips `plates` on pull and PUTs the gym without it (e.g. after editing hours).
  The removal rule above runs under the gym's lock in the same write, a `preset` change that
  replaces `equipment` included, so a concurrent update can't bring an entry back.
- **Connector:** `get_gym` doesn't show `plates` in v1. When it does, it re-parses the stored value
  with the strict `GymPlates` and drops it if invalid (SEC-035).
- **Storage:** an optional json attribute `plates` on `gym`, re-parsed with `GymPlates` on read. It's
  additive, so no migration is needed.
- **The logged weight** (PM, 2026-12-16, from 1.9.1): when the gym gives the machine's sled
  (`base` > 0), it's the total, including the sled, as before. Per side = `(total − base) / 2`.
  When the sled is unknown (`base` 0), it's the plates only, and per side = `weight / 2`.
  Progression stays on its 5 lb / 2.5 kg grid. When a target isn't loadable, the app shows
  "Closest you can load" at or below it, and never snaps silently. **Exception:** when the target is
  below a known sled, the app shows "Lightest you can load: {sled} ({n} over)", and Use sets the
  sled weight (PM ruling; app display only, with no server effect).
- **Earlier plate-loaded entries are not migrated:** their sled weights are unknown, and the
  history already mixes three machines.
- **Not in v1:** barbells (the library has no barbell lifts), and plate counts per size.

**Design review.**
1. **What the server can't tell apart:** "never set" and "set to nothing" both mean no plate math.
2. **Older apps:** they don't send or read `plates`, and their updates keep it (omit keeps).
   Older **servers** strip it, so the app sends it only when `gymPlates: true`.
3. **Offline:** it's part of the gym row: the gym outbox, last write wins on the row.
4. **Abuse:** numbers only, small bounded arrays, no free text.
5. **Privacy:** gym equipment detail only, nothing personal. The privacy page already covers gym
   equipment.

**Announced:** `GET /api/app-config` answers **`gymPlates: true`** on a server that stores `plates`
with the rules above. Without it, the app hides every plate control and never sends the key
(notices.md, app-config).

### Setup notes (additive)

How the user sets up a lift's machine at this gym ("Seat 4 · pin 7 · handles wide"), one note per
lift per gym (App 1's plan, option A: on the gym, synced).

- **The field:** `setupNotes` on `gyms`, `Nullable(SetupNotes)` in `@nokaru/shared`:
  - **Keys** are a closed set (`isLiftId`): a library exercise's id, one of its swaps', or a
    catalogue lift's (`isLiftId`, shared/gym/lift-ids.ts). A key outside it is 400; `__proto__` is
    dropped by the parser, never stored.
  - **Values:** trimmed, 1–80 characters (`SETUP_NOTE_MAX`), one plain line: no `UNSAFE_TEXT`
    character (control, zero-width, bidi, line separators: the routine-name set).
  - At most 150 entries (`SETUP_NOTES_MAX`), above today's 135 lift ids, so a guard for later.
  - A PUT without the field leaves it as is; the app writes the whole map, as for `plates`. `null`
    clears every note.
- **Locking:** a PUT of `setupNotes` takes the gym's row lock (the `plates` one), and so do
  `set_setup_note` and its undo, so they never interleave.
- **Privacy:** free text the user typed about a machine, stored like the gym's `notes`: never logged,
  never in a notification, a share or the live-gym snapshot. Export: with the gym. Site's privacy
  line is #1009.
  - **Change records:** a `set_setup_note` change keeps the note before and the note written
    (`{ exerciseId, before, written }`) in its owner-only snapshot, because undo restores it. Like
    every change record ("before-values"), it's kept 30 days and deleted with the account. The
    Changes by Claude list and audit rows never carry the text.
- **The connector** (gym area):
  - `get_gym` answers `setupNotes` for the default gym, re-parsed on read and each note cleaned as
    user text (an invalid stored map reads as `{}`).
  - **`set_setup_note`** `{ exerciseId, note | null }` at `gym: write`: sets or clears one lift's note
    on the **default gym** only. `status: "unchanged"` when it's already that note (nothing written).
    No default gym: a tool error, nothing written. A note that breaks the rules, or a map that would
    pass 150: a tool error, nothing written.
  - Each change is in "Changes by Claude" as type `setup_note` with `?include=setup_notes`
    (`setupNote: { exerciseId }`, never the text). Undo restores the note before (none removes the
    key) while the change is the newest for that lift on that gym and the note is still the one
    Claude wrote; otherwise `changed_since`.
- **Announced:** `GET /api/app-config` answers **`setupNotes: true`**. The app sends and reads the
  field only then. Older apps never send it, and a PUT from them leaves it as is.
- **Design review:** the server can't tell a note the app wrote from one Claude wrote except by the
  change log; older apps keep working (the field is optional and kept on their PUTs); offline edits
  replace the whole map (last write wins, as for `plates`); abuse is bounded by the caps above and
  the connector's daily write limit; privacy as above.

## Imported sessions (#955, additive)

Lift history from another app (Strong or Hevy) comes in as ordinary workout sessions. The app
parses the file on the phone (App 1's plan, the shared notes); the server stores the sessions in
bulk and marks them. Owner: Build: Server; the app is App 1's.

- **The field:** `WorkoutSession.importedFrom`: `'strong' | 'hevy' | null`, additive and nullable.
  - **Write-once:** only the import endpoint sets it. An ordinary create that sends a non-null value
    is 400 `imported_from_import_only`, so every import goes through the daily cap. A PUT that
    leaves it out keeps it, a PUT with the stored value is fine, and any other value is 400
    `imported_from_fixed`.
  - Older apps never send it, and their PUTs keep it.
- **The endpoint:** `POST /api/workout-sessions/import` (role Member, the app's end-user JWT; a web
  session and an MCP token are refused), body `{ "sessions": [...] }`, 1–100 sessions a call.
  - **Each session** is a `WorkoutSessionInput`, validated as an ordinary create (every set rule,
    the repeat-field rules), except for the date window, with:
    - **its own date window** (QA 3 on #1041): sync.md's one-year bound would refuse any older
      history. An import's `localDate` must be from **2010-01-01** to the server's UTC today plus 2
      days, and `startedAt` and `endedAt` likewise. Outside is `invalid_import` with the index;
    - `importedFrom` required and non-null;
    - `gymId`, `repeatOf`, `routineId` and the plan fields null (an import is none of these);
    - **`sequenceNo: 1` and `planWeek: 1`**, inert placeholders (App 1 on #1041); any other value is
      invalid;
    - **every set's `exerciseId` and `swapId` passing `isLiftId`** (a library or catalogue lift;
      Security on #1041). `exerciseId` is free text elsewhere, and this path takes data from an
      outside file, so anything else is `invalid_import` with its index. The app maps every name to
      a lift, or skips it, before sending;
    - its own `clientId`.
  - **All or nothing:** one invalid session refuses the whole batch with 400
    `ValidationError`, `error.details.code: "invalid_import"`, and the first bad session's index and
    issues (field paths and codes, never values). Two sessions with the same `clientId` in one batch
    are invalid. Nothing is stored.
  - **Idempotent on `clientId`:** a live session whose `clientId` the owner already has answers
    `exists` and changes nothing.
  - **A tombstoned one is restored** (QA 3 on #1041): "Remove imported sessions" and then a
    re-import of the same file brings them back. The tombstone is cleared and the row takes the
    batch's content, `importedFrom` included. It answers `restored` and counts toward the daily
    cap. Only a tombstoned session that was itself an import is restored. A Nokaru session the user
    deleted, with a colliding id, refuses the batch as `client_id_taken`. A `clientId` held by another account refuses
    the batch with 409 `client_id_taken` and the index. Deterministic ids that include the account
    make that practically impossible.
  - **The answer:** `200 { "results": [{ "clientId", "status": "created" | "exists" | "restored", "documentId" }] }`,
    in the batch's order, so the app can resume from where it stopped.
  - **Atomic:** the batch's creates run in one transaction under the owner's gym lock, so a crash
    or a second import at the same time never leaves half a batch.
- **Limits:**
  - **3,000 created or restored sessions a day per owner** (UTC; `exists` answers don't count). A batch that
    would pass it is refused whole: 429 with `error.details.code: "import_daily_limit"` and
    `retryAfter` in seconds (also the `Retry-After` header). That's years of history in a day.
  - The route's shared rate limit, like every other route.
  - **How it's counted:** a private `importedAt` (never in the API or the export) is stamped on a
    create or restore. The cap counts it, so an ordinary edit of an imported session never does.
    `api.import.perDay` (Strapi config) lowers the cap in tests.
  - **A web session** is refused with the guard's 403 `WEB_NOT_ALLOWED` (the route isn't under
    `/api/me`, so the controller refuses it itself).
- **What imported sessions don't do:**
  - **No live gym:** an import never touches the live snapshot, its commands or the projection.
  - **No Health Connect:** the server writes nothing to Health Connect for any session. The app's
    gym-write path skips `importedFrom` sessions (App 1, with a test).
  - **No announcements:** no server path announces a personal best or sends a notice for an
    imported session. `get_month_review` reviews a month's sessions, imported ones included: it's
    history, not a celebration.
  - **No change rows:** the import is the app's own write, never Claude's.
- **The plan and "last time"** (App 1 on #1041): `sequenceNo` drives the built-in plan (the next
  session follows the highest done one) and "last time" sorts by it. So imports never count:
  - **Everything that picks "next" by sequence ignores `importedFrom` sessions:** `get_next_session`
    and the plan's next session, slot and week. An import never moves them (a test).
  - **The progression hint's numbers come from "last time"** (below), with its fallback: an import
    can give a lift its first hint, but never decides which session is next.
  - **"Last time" for a lift** is the latest Nokaru session with it, by `startedAt`. Only when no
    Nokaru session has that lift does it fall back to the latest import, so an import never
    overrides a recent Nokaru session (a test) but still gives a new user their history.
- **Reads:** the sync pulls, `list_workouts` and `get_days` include `importedFrom`. The export has
  it in `json/workout-sessions.json`. Nothing new is editable on the connector.
- **Deleting:** the ordinary tombstone, one session at a time (the app's "Remove imported
  sessions" deletes only `importedFrom` sessions, with a confirm step).
- **The `clientId`:** the shared `ClientId` is a v4 UUID. A deterministic id (App 1's plan: from
  the source, the session's key and the account) must be shaped as v4: the hash's bytes with the
  version nibble set to 4 and the variant bits to `10`. No schema widens.
- **Announced:** app-config `liftImport: true`. The app sends `importedFrom` and calls the endpoint
  only then.
- **Tests (the server PR):**
  - the field: write-once (an ordinary create with it, a PUT changing it), and kept on a PUT that
    leaves it out;
  - the endpoint: a mixed batch (`created` and `exists`), all or nothing with the index, a duplicate
    in the batch, another account's `clientId`, the 100 limit, the non-null `importedFrom` and the
    null gym, repeat and plan fields;
  - the daily cap (refused whole, `retryAfter`, `exists` not counted);
  - credentials: the end-user JWT only;
  - the placeholders (`sequenceNo` and `planWeek` other than 1 refused);
  - the date window: a session from 3 years ago imported, one before 2010 or in the future refused;
  - remove and then re-import: `restored`, the tombstone cleared, counted toward the cap; a deleted
    Nokaru session's id refused;
  - a set whose `exerciseId` or `swapId` isn't a lift id refused as `invalid_import`, with its index;
  - an import never moves `get_next_session` or the hint; "last time" prefers a Nokaru session and
    falls back to an import; no live-gym rows from an import;
  - `list_workouts` and `get_days` showing `importedFrom`;
  - the `liftImport` app-config pin.
- **Design review:**
  - **What the server can't tell apart:** a real Strong or Hevy history from one the user made up.
    It's the user's own record either way, and the sets pass the same rules.
  - **Older apps:** they never see `liftImport`, and their PUTs keep the field.
  - **Offline:** the import needs the server. The app resumes from the `results`.
  - **Abuse:** 100 a call, 3,000 a day, the same validation as every create, owner-only.
  - **Privacy:** training data the user already had in another app, stored like their other
    sessions. The file never reaches the server; only the parsed sessions do.

## Shared gym rules (`@nokaru/shared`)

These are pure functions, so the app, the server and (later) the MCP use one implementation. Every
research vector is a test.

| Function | What it answers |
|---|---|
| `weekOf(sequenceNo)` | `{ planWeek, rawWeek, slotInWeek, beyondPlan }` |
| `setsFor({ planWeek, exercise, lighterWeek })` | `{ requiredSets, optionalSets, maxSets }`. A swap follows its slot |
| `progressionHint({ lastSessionSets, increment, previousTopWeight })` | `firstTime`, `hold`, `backOff`, `repsTo15` or `addWeight`, with a copy key and the next weight in the increment's unit |
| `inclineStep({ state, lastSession, planWeek, today, lastChangeDate, firstWalkDate, walksLogged, cap })` | `locked`, `hold`, `progress`, `stepBack`, `repeat` or `maxed`, with the new duration and peak incline. See the incline-walk notes below the table |
| `selectExercise({ equipment, slot, busy, lastUsed })` | `{ exercise, status }`: `main`, `swap`, `lastUsed`, `skip` or `allBusy` |
| `selectCardio({ equipment, kind })`, `inclineCap(equipment)` | the machine for a warm-up, finisher or incline walk |
| `PRESETS`, `EQUIPMENT_FAMILIES`, `SLOTS`, `canDo` | the "My gym" toggles and presets |

**Incline walk (`inclineStep`).**
- **Dates:** `today`, `lastChangeDate` and `firstWalkDate` are the user's local `YYYY-MM-DD` (`localDateOf(date, timeZone)`).
- **Unlock:** plan week ≥ 5, **or** at least 28 days since `firstWalkDate` **and** `walksLogged` ≥ 6.
- **`lastSession`:** the last **structured** incline walk, or null before the first one. Never pass an easy walk from before the unlock, so the first decision after unlocking holds at the start.
- **Step back:** hard, very hard, or pain over a day **always** steps back, even right after a change.
- **Steps up:** at most one per 7 days since `lastChangeDate`. That is the date of the last `progress` **or** `stepBack`, so the app stores it after either.
- **Fallback:** without `today`, the older `changedThisWeek` boolean decides.
