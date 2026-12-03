# Gym contract: workout sessions and gyms

Status: **confirmed** by `server/tests/api/workout-session.test.ts`, by
`tests/shared/workout-schemas.test.ts`, and by the per-user suites that every type runs
(`ownership`, `sync`, `validation`, `performance`). It replaces the PM's draft
(`docs/contracts-draft-gym.md`, 2026-11-28). Phase 2 adds [gyms](#gyms-per-user-my-gyms) (confirmed by
`server/tests/api/gym.test.ts` and `tests/shared/gym-schemas.test.ts`) and the
[shared gym rules](#shared-gym-rules-nokarushared). Owner: Server session; changes go through the PM.

## Exercise library

The library is **static and bundled**, and the server has no exercise type: it stores the ids the
app sends and doesn't check them against a list.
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
| `documentId`, `updatedAt`, `deletedAt` | server | as on every per-user type |

### `WorkoutSet`

| Field | Type | Rules |
|---|---|---|
| `exerciseId` | string 1–64 | a library id, such as `goblet-squat` |
| `swapId` | string 1–64, or null/absent | the exercise done instead |
| `setIndex` | integer 0–59 | the set's position within its exercise |
| `warmup` | boolean | |
| `weight` | number 0–2000 | 0 for bodyweight |
| `unit` | `lb` or `kg` | the unit the weight was entered in. The server doesn't convert it |
| `reps` | integer 0–50, or null | null when not logged yet |
| `done` | boolean | |
| `doneAt` | ISO datetime with offset, or null/absent | v1.4.0: when it was ticked done ([`activity.md`](activity.md) §2) |
| `eased` | boolean, or absent | 1.7: a lighter set the user chose on a sore day ([`eased-sets.md`](eased-sets.md)). Progression, "last time", records and e1RM ignore it. Cleared on a warm-up. A `PUT` that omits it keeps it |

### `CardioBlock`

| Field | Type | Rules |
|---|---|---|
| `kind` | `warmup`, `finisher` or `incline_walk` | |
| `minutes` | number 0–90 | |
| `inclinePct` | number 0–8, or null/absent | as the treadmill shows it |
| `speed` | number 0–25, or null/absent | as the treadmill shows it (mph or km/h) |
| `startedAt` | ISO datetime with offset, or null/absent | v1.4.0: when the block started ([`activity.md`](activity.md) §2) |
| `enrichment` | `ActivityEnrichment`, or null/absent | v1.4.0: Health Connect numbers for the block's window ([`activity.md`](activity.md) §2) |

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
| `equipment` | `EquipmentProfile` | one key per family the gym has (14 families; unknown families and attributes are 400). Defaults to `{}` (bodyweight) |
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
- **The logged weight is the total**, including the sled (PM, 2026-12-01). Per side =
  `(total − base) / 2`. Progression stays on its 5 lb / 2.5 kg grid. When a target isn't loadable,
  the app shows "Closest you can load" at or below it, and never snaps silently. **Exception:**
  when the target is below the sled itself, the app shows "Lightest you can load: {sled} ({n}
  over)", and Use sets the sled weight (PM ruling; app display only, with no server effect).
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
