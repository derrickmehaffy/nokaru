# Sync contract: per-user collections (phase 1)

Status: **confirmed** by `server/tests/api/ownership.test.ts`, `sync.test.ts` and
`validation.test.ts` and `performance.test.ts`. Roadmap §3.4 is the source; this file records the exact server behaviour.
Owner: Server session. Changes go through the PM.

Types: `meal-entries`, `weight-entries`, `saved-meals`, `day-offs`, `workout-sessions`, `gyms`
([`gym.md`](gym.md)), `check-ins` and `daily-steps` (phase 2; shapes in `CheckInInput` and
`DailyStepsInput` in `server/src/shared/schemas.ts`), `water-entries` (v1.3.0, [`water.md`](water.md)),
`my-foods` ([`my-foods.md`](my-foods.md)), `activity-sessions` (v1.4.0, [`activity.md`](activity.md)) and
`training-plans` (proposed, [`training-plans.md`](training-plans.md): one active plan per owner, a
server `revision`, at most 20 live plans) (all under `/api`, Bearer, role **Member**).

**Recipes are public read:** `GET /api/recipes` and `GET /api/recipes/:documentId` work with no
token, and with any token (Pending included). The app should call them **without**
`Authorization`, so the server's response cache can serve them (server PR #9). Writes are
admin-only: `POST`, `PUT` and `DELETE` are refused (403) for everyone on the API.

## Writes

| Action | Request | Answer |
|---|---|---|
| Create | `POST /api/<type>` with `{ "data": <Input> }` | **201** `{ data: Entity }` |
| Update | `PUT /api/<type>/:documentId` with `{ "data": Partial<Input> }` | **200** `{ data: Entity }` |
| Delete (tombstone) | `PUT /api/<type>/:documentId` with `{ "data": { "deletedAt": "<iso>" } }` | **200**; there is no `DELETE` (it answers 403) |

- **Validation.** `data` is checked against the shared zod schemas in `@nokaru/shared`:
  `MealEntryInput`, `WeightEntryInput`, `SavedMealInput`, `DayOffInput`, `WorkoutSessionInput` and `GymInput`. Updates use their
  `.partial()`, plus `deletedAt` (ISO or `null`). Strings are trimmed, and unknown keys are dropped.
  A mismatch is **400**:
  ```json
  { "data": null, "error": { "status": 400, "name": "ValidationError", "message": "Invalid input",
    "details": { "issues": [ { "path": ["localDate"], "message": "Not a calendar date", "code": "custom" } ] } } }
  ```
- **`items` holds at most 50** entries (`MAX_ITEMS`) on meal entries and saved meals.
- **Dates are bounded.** A record's own date, `localDate` (or a check-in's `weekOf`), on every
  per-user type that has one (meals, weights, days off, workouts, check-ins, steps, water, sleep,
  body measurements, activities, day tags), must be within **one calendar year of the server's UTC today, plus 2 days** of time-zone slack,
  whenever it is **set**: on a create, or on an update that changes it. Outside that is **400**
  `ValidationError` with `error.details.code: "date_out_of_range"` (and an issue on the field), which
  the app treats as non-retryable. Edits and tombstones of existing older rows always work. Other
  dates (birth date, plan `startDate`, `medicationStartDate`, gym `renewalDate`) aren't bounded. The
  app keeps History backfill to the last 365 days.
- **Ignored, never refused:**
  - `owner` is always ignored; the server sets the caller as owner;
  - on meal entries, the server-owned fields `estimateStatus`, `estimateError`, `notes`, `hasPhoto`
    and `estimateExact` are ignored (`notes` on a workout session is the user's own);
  - on update, `clientId` is ignored as well. It's fixed at create, and changing it answers no
    differently whether or not the value exists.
- **Idempotent create.** `clientId` (uuid v4) is globally unique. A duplicate gets **409**
  `ConflictError` with no detail. When the existing row is someone else's, the 409 body is identical
  to a duplicate of the caller's own row, and the clientId lookup then finds nothing. In that case
  the app regenerates the clientId and retries once. The client
  treats 409 as success and fetches the row with `filters[clientId][$eq]=<clientId>`.
- **A 409 means the row exists.** A retried meal create (typed, or a photo on
  `/api/meal-entries/photo`) whose first request is still estimating
  waits (up to 10 s) for that row, then answers 409. When none appears (the first request's save
  failed after its estimate, or it's slower than the wait) the retry is saved without an estimate
  (`estimateStatus: failed`, `estimateError: model`, the user's own values kept): never billed
  twice, and never a 409 that would make the app regenerate the clientId and estimate again.
  User recipes do the same without the wait (user-recipes.md §3).
- **The clientId lookup includes tombstones.** `filters[clientId][$eq]=<id>` returns the caller's
  row even when `deletedAt` is set, so a 409 can always be resolved.
- **Meal entries edited by hand.** A `PUT` may send `calories`, `proteinG` and `items` (same caps as
  create). They are stored as the user's edit, and `estimateStatus` is unchanged. If a `PUT` sends
  `items` without `calories` and `proteinG`, the totals are recomputed from those items. The
  "totals are the sum of the items" rule otherwise applies to model estimates only. Setting
  `restaurantPortion: true` re-estimates (server group D), once: a retried or concurrent update
  that sends it again finds it already on and doesn't call the model again. A hand edit of the
  totals sets `estimateExact: false`.
- **Saved meals edited by hand.** The same rule: a `PUT` that sends `items` without `calories` and
  `proteinG` gets the items' sums (protein to 0.1 g); totals sent with the items are kept as the
  user's edit. A create still sends its totals (`SavedMealInput` requires them).
- **At most 200 live saved meals per owner** (`MAX_SAVED_MEALS`). The next create, or a `PUT` that
  brings a tombstoned one back (`deletedAt: null`), is **400** with `error.details.code`
  `too_many_saved_meals`. Tombstoned saved meals don't count; edits and tombstones always work.
- **Label entries** (phase 1b, [`photo.md`](photo.md#label-entries)). A meal entry with a `label`
  is exact: the server sets its one item and its totals from the label, `source: "label"` and
  `estimateExact: true`, and never estimates it. A `PUT` with a new `label` (a change of
  `servingsEaten`) rescales it. `source: "label"` without a `label` is 400.
- **Meal fine-tune** (v1.3.0, [`meal-finetune.md`](meal-finetune.md)). Item `quantity`, `unit` and
  `fixed`, the stored `correction` that re-estimates, and saved-meal use counts. Agreed, not built yet.
- **Meal estimate fields** (roadmap §3.4). `estimateStatus` is `pending`, `done`, `low` or `failed`.
  When it's `failed`, `estimateError` says why:

  | `estimateError` | Meaning |
  |---|---|
  | `daily_limit` | 60 estimates today (UTC) for this user |
  | `budget` | the month's AI budget is spent |
  | `model` | the model call failed or was refused |
  | `model_output_invalid` | the model's answer broke a cap |
  | `not_food` | **phase 1b:** the photo shows no food (or a scale, on a meal create) |

  The meal is saved in every case; the app offers manual entry.
- **One live row per owner and key** for `day-offs.localDate`, `weight-entries.externalId` (when
  not null or empty), `check-ins.weekOf`, `kept-lifts.exerciseId` (1.9, [`gym.md`](gym.md)
  "Kept lifts") and `warmup-templates.exerciseId` ([`warmup-templates.md`](warmup-templates.md)). "Live" means `deletedAt` is null.
  - A create, or an update that changes the key or brings a tombstoned row back, is refused with
    **409** while the owner has another live row with that key.
  - The 409's `error.details` is `{ code: "already_exists", field, documentId, clientId }`: the
    owner's existing row, for the app to adopt. A clientId clash is also 409, but without these
    details.
  - After a tombstone the key is free again. Other users can use the same key.
  - Rows duplicated before this rule stay as they are, and can still be edited and deleted.
    `docs/ops/duplicate-live-keys.sql` counts them, read-only.
  - **`daily-steps.localDate` has no uniqueness.** Duplicates are accepted, and the app merges
    clashes on its side and keeps the server's row, carrying a higher Health Connect total over
    as an update.
  - A `check-ins.weekOf` must be a Monday.
- **`daily-steps.timeZone`** (optional, additive): the phone's IANA zone name when the day was
  counted (`America/Chicago`, `UTC`, `Etc/GMT+5`), at most 64 characters, and one this server's
  runtime knows. A bare offset (`+05:00`) or an unknown name is **400**. It is stored and returned
  as sent; leaving it out (older apps) is fine and reads back `null`, and an update may set or
  clear it (`null`). Nothing on the server reads it yet.
- `recipe` and `savedMeal` on a meal entry are plain documentId strings. A dangling id is stored as
  sent and never causes an error; the app shows such entries as plain entries.
  Nothing from the named recipe or saved meal is copied into the entry or answered back
  (`tests/api/saved-meal-ref.test.ts`). The one read-through is the saved meal's use count, below,
  and it changes only the caller's own live saved meal.
- **Saved-meal use** (server-owned, additive): `useCount` (integer, from 0) and `lastUsedAt` (ISO or
  `null`) on a saved meal, for ranking "My usuals". Creating a meal entry with `source: "saved"` and
  `savedMeal` naming the **caller's own, live** saved meal adds 1 and sets `lastUsedAt` to the
  server's time, and moves the saved meal's `updatedAt`, so the next pull carries it. Another user's
  id, a tombstoned or dangling id, any other `source`, a meal-entry update or tombstone, and a
  create that fails (a 409 duplicate) change nothing. Both fields are ignored on input. A row from
  before them may answer `useCount: null`; the shared `SavedMeal` schema reads it as 0.

## Pull (keyset, compound cursor)

Keyset paging: the offset is always 0, the page size is 200, and no total count is requested. The
cursor is the last row's `(updatedAt, documentId)`. Sorting on both means rows that share an
`updatedAt` millisecond are never skipped at a page boundary:

```
GET /api/<type>
  ?sort[0]=updatedAt:asc&sort[1]=documentId:asc
  &pagination[start]=0&pagination[limit]=200&pagination[withCount]=false
  &filters[$or][0][updatedAt][$gt]=<t>
  &filters[$or][1][$and][0][updatedAt][$eq]=<t>
  &filters[$or][1][$and][1][documentId][$gt]=<id>
```

- The first pull omits the three `filters` parameters.
- After each page, set `(t, id)` to the last row's `updatedAt` and `documentId`. **Stop on a page
  with fewer than 200 rows**; that's the last page (250 rows come back as 200 + 50).
- `rest.maxLimit` is pinned at **200** on the server, so a page never holds more than that.
- Tombstoned rows (`deletedAt` set) are included.
- The response is Strapi's `{ data: Entity[], meta: { pagination: { start, limit } } }`. With
  `withCount=false` there is no `total`. A `limit` above 200 is capped at 200.
- The caller's own rows only. Filters on `owner` are refused (400), and the `$or` above can't reach
  other users' rows.

## Tombstones and deleted accounts

- **Tombstones are kept 90 days** (`TOMBSTONE_RETENTION_DAYS` in `@nokaru/shared`). A daily job at
  03:17 UTC deletes, for good, every per-user row whose `deletedAt` is more than 90 days old.
- **Full re-pull rule:** a client whose last successful pull is more than **83 days** old (90 minus
  a 7-day margin), or which has never pulled, may have missed a deletion it can no longer see. It
  must drop its local copy of the per-user types and pull everything again from offset 0.
  `needsFullResync(lastPullAt)` in `@nokaru/shared` answers this. The server sends no flag: the rule
  is the signal.
  - **The outbox is kept, never dropped.** First flush it: send every pending create, update and
    tombstone, with the usual 409 handling. Then drop **only the synced copy** (rows the server
    already returned) and re-pull. Unsent local changes are never discarded by a re-pull.
  - If a flushed update or tombstone answers 404 (the row was purged meanwhile), drop that outbox
    item: there is nothing left to change.
- **Account deletion:** deleting an end user (the admin, the plugin's user service, or a future
  self-delete) deletes everything they own in the same transaction:
  - every per-user row, tombstones included, and their meal thumbnails;
  - their AI usage rows are kept for the monthly budget, but **anonymised** (owner and clientId
    removed).
  - The end-users plugin deletes the profile and the sign-in rows.

## Performance

- **Indexes** (declared in each content type's `schema.json`, so Strapi creates them on SQLite and
  Postgres alike):

  | Table | Index | Serves |
  |---|---|---|
  | `meal_entries`, `weight_entries`, `saved_meals`, `day_offs` | `(updated_at, document_id)`: `<table>_sync_cursor_idx` | the keyset pull |
  | same | `client_id` unique: `<table>_client_id_uq` | idempotent create, the clientId lookup |
  | `meal_entries`, `weight_entries`, `day_offs` | `local_date`: `<table>_local_date_idx` | day views |
  | `<table>_owner_lnk` | `user_id` (Strapi's own `…_owner_lnk_ifk`) | the "is the owner" filter |

  **Why there are no `(owner, …)` compound indexes:** Strapi 5 stores every relation, including a
  one-way `manyToOne` like `owner`, in a link table (`<table>_owner_lnk`: `<entity>_id`, `user_id`),
  not as a column of the main table. A database index can't span two tables, so no single index
  can combine `owner` with `updated_at` or `client_id`. The owner filter uses the link table's
  `user_id` index, and the cursor uses the main table's index. `clientId` is unique globally, which
  is stronger than unique per owner.
- **Limits:** `rest.defaultLimit` 25, `rest.maxLimit` 200; `items` ≤ 50 per entry.
- **Draft & Publish** is off on every per-user type, so each document has one row.
- **Field selection:** custom code reads with `fields`/`select` (`/api/me` reads only the
  profile's own fields). Recipes default to the fields the app shows, and a request's own
  `fields` narrows them further.
- **Responses** over 1 KB are compressed (`strapi::compression`, gzip/br, when the client sends
  `Accept-Encoding`). Recipes send `Cache-Control: public, max-age=300` on success (never on an error).
- **Auth first:** authentication, the route permission and ownership are checked before any write,
  validation or model work.
## Errors at a glance

| Status | When |
|---|---|
| 400 | `data` fails validation (`error.details.issues[]`), or a filter or sort that isn't allowed |
| 401 | Bearer token invalid or expired |
| 403 | no token (except recipe reads); a Pending user on per-user types; `DELETE`; writing to `recipes` |
| 404 | the entry doesn't exist or isn't the caller's |
| 409 | duplicate `clientId` on create |
