# Gym contract: workout sessions (prototype)

Status: **confirmed** by `server/tests/api/workout-session.test.ts`, by
`tests/shared/workout-schemas.test.ts`, and by the per-user suites that every type runs
(`ownership`, `sync`, `validation`, `performance`). It replaces the PM's draft
(`docs/contracts-draft-gym.md`, 2026-11-28). Owner: Server session; changes go through the PM.

## Exercise library

The library is **static and bundled in the app** (`app/src/features/gym/library.json`, copied from
`docs/research/library/exercise-library.json`). The server has no exercise type. It stores the ids
the app sends and doesn't check them against a list.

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
