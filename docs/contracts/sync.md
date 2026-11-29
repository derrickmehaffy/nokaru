# Sync contract: per-user collections (phase 1)

Status: **confirmed** by `server/tests/api/ownership.test.ts`, `sync.test.ts` and
`validation.test.ts`. Roadmap §3.4 is the source; this file records the exact server behaviour.
Owner: Server session. Changes go through the PM.

Types: `meal-entries`, `weight-entries`, `saved-meals`, `day-offs` (all under `/api`, Bearer, role
**Member**). Shared read-only: `recipes` (`find`, `findOne`).

## Writes

| Action | Request | Answer |
|---|---|---|
| Create | `POST /api/<type>` with `{ "data": <Input> }` | **201** `{ data: Entity }` |
| Update | `PUT /api/<type>/:documentId` with `{ "data": Partial<Input> }` | **200** `{ data: Entity }` |
| Delete (tombstone) | `PUT /api/<type>/:documentId` with `{ "data": { "deletedAt": "<iso>" } }` | **200**; there is no `DELETE` (it answers 403) |

- **Validation.** `data` is checked against the shared zod schemas in `@nokaru/shared`:
  `MealEntryInput`, `WeightEntryInput`, `SavedMealInput` and `DayOffInput`. Updates use their
  `.partial()`, plus `deletedAt` (ISO or `null`). Strings are trimmed, and unknown keys are dropped.
  A mismatch is **400**:
  ```json
  { "data": null, "error": { "status": 400, "name": "ValidationError", "message": "Invalid input",
    "details": { "issues": [ { "path": ["localDate"], "message": "Not a calendar date", "code": "custom" } ] } } }
  ```
- **`items` holds at most 50** entries (`MAX_ITEMS`) on meal entries and saved meals.
- **Ignored, never refused:**
  - `owner` is always ignored; the server sets the caller as owner;
  - the server-owned fields `estimateStatus`, `estimateError` and `notes` are ignored;
  - on update, `clientId` is ignored as well. It's fixed at create, and changing it answers no
    differently whether or not the value exists.
- **Idempotent create.** `clientId` (uuid v4) is globally unique. A duplicate gets **409**
  `ConflictError` with no detail, including when the existing row is someone else's. The client
  treats 409 as success and fetches the row with `filters[clientId][$eq]=<clientId>`.
- `recipe` and `savedMeal` on a meal entry are plain documentId strings. A dangling id is stored as
  sent and never causes an error; the app shows such entries as plain entries.

## Pull (compound cursor)

The cursor is the last row's `(updatedAt, documentId)`. Sort on both, so rows that share an
`updatedAt` millisecond are never skipped at a page boundary:

```
GET /api/<type>
  ?sort[0]=updatedAt:asc&sort[1]=documentId:asc
  &pagination[pageSize]=200
  &filters[$or][0][updatedAt][$gt]=<t>
  &filters[$or][1][$and][0][updatedAt][$eq]=<t>
  &filters[$or][1][$and][1][documentId][$gt]=<id>
```

- The first pull omits the three `filters` parameters.
- After each page, set `(t, id)` to the last row's `updatedAt` and `documentId`. Stop on an empty
  page.
- Tombstoned rows (`deletedAt` set) are included.
- The response is Strapi's `{ data: Entity[], meta: { pagination } }`. `pageSize` is at most 200.
- The caller's own rows only. Filters on `owner` are refused (400), and the `$or` above can't reach
  other users' rows.

## Errors at a glance

| Status | When |
|---|---|
| 400 | `data` fails validation (`error.details.issues[]`), or a filter or sort that isn't allowed |
| 401 | Bearer token invalid or expired |
| 403 | no token; Pending user; `DELETE`; writing to `recipes` |
| 404 | the entry doesn't exist or isn't the caller's |
| 409 | duplicate `clientId` on create |
