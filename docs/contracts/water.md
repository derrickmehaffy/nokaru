# Water contract: `water-entries` (per-user)

Status: **approved** (PM, 2026-12-01). The server builds it (#237); the app ships against it (#240).
Until the server is deployed the app keeps water entries on the phone and their outbox ops pending
(see "Before the server has it").
Owner: Server session once built. Changes go through the PM.

`/api/water-entries`, Bearer, role **Member**, with **every rule in [`sync.md`](sync.md)**:
- the owner is the caller;
- a duplicate `clientId` is 409;
- the pull is keyset;
- a delete is a tombstone (`DELETE` answers 403);
- another user's row is 404;
- Pending and anonymous callers get 403.

One row per drink, modelled on `weight-entries` and `daily-steps`. Shared schemas in
`@nokaru/shared`: `WaterEntryInput` (what the app sends), `WaterEntry` (what the server answers) and
`MAX_WATER_ENTRIES_PER_DAY`.

| Field | Type | Rules |
|---|---|---|
| `clientId` | uuid v4 | fixed at create (ignored on update) |
| `loggedAt` | ISO datetime with offset | when it was logged (the tap) |
| `localDate` | `YYYY-MM-DD` | a real calendar date: the day in the phone's zone when logged |
| `amountMl` | number, above 0, at most 5000, at most one decimal | the amount drunk, **always millilitres** (16.9 fl oz is sent as 499.8). The app converts for display; the server never converts |
| `source` | `manual` | the only value for now (`health_connect` is reserved for later) |
| `timeZone` | IANA zone name, or null/absent | optional, as on `daily-steps` |
| `documentId`, `updatedAt`, `deletedAt` | server | as on every per-user type |
| `addedBy`, `lastEditedBy`, `byClient` | server | the Claude marker ([`mcp-write.md`](mcp-write.md) §6, 2026-12-03): set only when Claude's `log_water` adds the entry; stripped from every create, update and push, as `owner` is. Returned on the pull; older apps ignore them |

- **No uniqueness** beyond `clientId`: a person drinks many times a day.
- **At most 100 live entries per owner and `localDate`** (`MAX_WATER_ENTRIES_PER_DAY`). The next
  create (or a `PUT` that brings a tombstone back to life on a full day) is **400** with
  `error.details.code` `too_many_water_entries`. Tombstones don't count. The app refuses a 101st
  drink itself, so it never queues one the server would refuse.
- **No names on the server.** "My containers" (Glass, Bottle, "Yeti") are a device-local
  convenience; an entry stores the amount only.
- **Indexes:** `(updated_at, document_id)` for the pull, `local_date` for day views, the unique
  `client_id`, and the owner link (as `weight-entries`).
- **Over a cap** (0, a negative or over 5000, more than one decimal, a bad date): **400**
  `ValidationError` with `error.details.issues[]`. Nothing is stored.
- **Account deletion and export** include water entries, like every other per-user type.

## The goal

The daily goal (default 64 fl oz, about 1,893 ml; user-editable) is a device setting in 1.3.0.
The server keeps an optional `waterGoalMl` on the profile (500–6000 ml, [`profile.md`](profile.md)),
so a later app can sync it across devices with `PATCH /api/me/profile { waterGoalMl }`.

## Before the server has it

The app enqueues `water_entries` ops as usual. While `/api/water-entries` answers **404** (the type
doesn't exist yet), the push leaves those ops **pending**, never dropped, and the rest of the sync
carries on. Once the server lands they go up on the next pass.

## Over the Claude connector (2026-12-03)

The `water` area ([`mcp-write.md`](mcp-write.md) §1) has two tools:
- **`list_water`** (`water: read`): the drinks of up to 31 days, each in ml with its local time,
  each day's total, and `goalMl` (the profile's `waterGoalMl`, or null) only when `targets` is
  also granted.
- **`log_water`** (`water: write`): one drink, `{ clientId, amountMl, localDate? }`, checked with
  `WaterEntryInput` and the 100 a day above. It's an ordinary entry with the marker, a change-log
  row and Undo in the app, like a weigh-in. There's no tool to change or delete a drink.
