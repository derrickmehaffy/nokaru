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
| `sequenceNo` | integer 1–100,000 | the Nth gym session. The plan follows the sequence, not the calendar |
| `planWeek` | integer 1–12 | the week of the 12-week plan. The app derives it from `sequenceNo` (3 sessions = 1 week); the server only checks the range |
| `gymId` | documentId string ≤ 64, or null/absent | **phase 2:** the gym the session was at: the documentId of **one of the user's own gyms**. Another user's gym, an unknown id or a clientId is **400 `gym_not_found`** (`error.details.code`). So that offline sync never loses a workout, two cases are accepted: the user's own gym after it was deleted, and on update the `gymId` the session already has (even once that gym is purged). The app syncs gyms before sessions, so a new gym's documentId is known first. Optional, so older apps are unaffected |
| `sets` | array of `WorkoutSet`, **at most 60** | defaults to `[]` |
| `cardio` | array of `CardioBlock`, **at most 4** | defaults to `[]` |
| `notes` | string, at most 500, trimmed, or null | the user's own text |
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

### `CardioBlock`

| Field | Type | Rules |
|---|---|---|
| `kind` | `warmup`, `finisher` or `incline_walk` | |
| `minutes` | number 0–90 | |
| `inclinePct` | number 0–8, or null/absent | as the treadmill shows it |
| `speed` | number 0–25, or null/absent | as the treadmill shows it (mph or km/h) |

### Writes

- **Create:** `POST /api/workout-sessions` with `{ "data": WorkoutSessionInput }` answers **201**.
- **Update:** `PUT /api/workout-sessions/:documentId` answers **200**. It takes any subset of the
  fields, and **a `sets` or `cardio` it sends replaces the stored array as a whole**. The app
  sends the full array on every change, and fields it leaves out are unchanged.
- **Over a cap** (61 sets, 5 cardio blocks, reps 51, a negative weight, and so on): **400**
  `ValidationError` with `error.details.issues[]`, on create and on update. Nothing is stored.
- **Indexes** (roadmap §3.6): `(updated_at, document_id)` for the pull, `local_date`, the unique
  `client_id`, and the owner link.

## Health Connect workouts (proposed, phase 4; not built)

> **Status: a proposal for the App session to review.** No fields exist until it's agreed (PM,
> 2026-11-30). It's the server's half of spec §11's HC writes and write-side overlap rule.
> Workouts only: weight and meal writes wait for the owner.

**What stays on the device, with no server state:**
- Our write to HC: `ExerciseSession`, `EXERCISE_TYPE_STRENGTH_TRAINING`, session-level only (start,
  end, title, notes), never calories or heart rate.
- `clientRecordId = clientId` and a local `clientRecordVersion`, so a retry upserts. HC is per
  device, so the record and its version only ever live on the phone that wrote it.
- The changes tokens and the "skip our own `dataOrigin`" rule.

**What the server would store, so every device agrees.** Two new optional fields on
`workout-sessions`:

| Field | Type | Rules |
|---|---|---|
| `linkedExternalId` | string 1–64, or null/absent | The HC record id of **another app's** `ExerciseSession` that this workout is linked to: the watch recorded the same gym session. Set when that session overlaps ours by **more than 50%**, whichever came first. If it was there before we wrote, we don't write ours and link. If it arrived after, the device deletes its own HC copy by `clientRecordId` and links. `null` unlinks. |
| `externalCalories` | integer 0–5000, or null/absent | The workout calories from the linked session's window (`TotalCaloriesBurned`, as Samsung writes it). Shown on the workout and counted in the day's activity, instead of a second session. `null` when unlinked or unknown. |

- **Writes:** set through the normal `PUT /api/workout-sessions/:documentId`, owner-only, by the
  device that saw the overlap. They're left out of an update that doesn't name them (as every
  field), and both default to `null` on create. `externalCalories` without `linkedExternalId` is
  **400** (a calorie figure must come from a linked session).
- **Validation:** `linkedExternalId` is an opaque string (`[A-Za-z0-9-]{1,64}`; HC ids are UUIDs),
  never a URL or free text. `externalCalories` is a whole number.
- **Sync:** both fields ride the normal pull, so a second device shows the link and the calories
  without reading HC itself. Last write wins, as for every other field.
- **Dedupe across devices:** the link is by the other app's record id, so two devices that saw the
  same watch session store the same `linkedExternalId`. Nothing else needs a server rule.
- **Account delete:** they go with the session (no change; they're fields on it).
- **MCP** (`list_workouts`): `externalCalories` would be returned when the `gym` area is granted
  (M7's area table). `linkedExternalId` isn't returned: it's an id from another app, of no use to
  Claude.
- **Shared schemas:** both are optional in `WorkoutSessionInput` and `WorkoutSession`, so older apps
  and fixtures are unaffected.

**Open questions for the App session:**
1. **Showing which app recorded it** ("Linked to Samsung Health"): that would need the other app's
   package name. I'd store it only as a fixed list of known packages mapped to names on the device,
   never the raw string. Wanted?
2. **A watch session with no overlapping workout of ours** (an HC-only gym session): does the app
   import it as a workout-session, or only show it from HC? If imported, it needs a
   `source: 'health_connect'` and an `externalId` on `workout-sessions`, as `weight-entry` has. That's
   a bigger change, separate from this.
3. **Unlinking** when the overlap no longer holds (the user edits our times): the app's call, by
   `PUT { linkedExternalId: null, externalCalories: null }`?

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
