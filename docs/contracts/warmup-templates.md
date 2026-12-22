# Saved warm-up templates per lift: contract (#976)

**Status: draft.** Owner: the Server session.
- **The scope:** App 1's, approved by the PM (2026-12-22).
- **Reviewers:** App 1, QA 3, Security, and Site for the privacy line.

An experienced lifter sets the same warm-up ramp by hand every session. A template saves that ramp
for one lift (each set's share of the working weight and its reps), and the app applies it when the
lift starts. Templates are optional: warm-up sets can still be turned off from the warm-up menu, and
a lift with no template keeps today's warm-up.

## 1. The type: `warmup-templates` (synced, per user)

`/api/warmup-templates`, Bearer, role **Member**, uid `api::warmup-template.warmup-template`, with
**every rule in [`sync.md`](sync.md)**:
- the owner is the caller;
- a duplicate `clientId` is 409;
- the pull is keyset;
- a delete is a tombstone (`DELETE` answers 403);
- another user's row is 404;
- Pending and anonymous callers get 403.

Shared schemas: `WarmupSet`, `WarmupTemplateInput`, `WarmupTemplate`.

| Field | Type | Rules |
|---|---|---|
| `clientId` | uuid v4 | fixed at create |
| `exerciseId` | string 1–64 | a lift the plan builder takes (`isPlanLift`, a closed set: the bundled library and the catalogue) **and** loaded with external weight (`exerciseLoad(id) === 'external'`). Anything else is 400. Fixed at create (ignored on update) |
| `sets` | array of 1–2 `WarmupSet` | the ramp, lightest first. See below |
| `documentId`, `updatedAt`, `deletedAt` | server | as on every per-user type |

**Only external-load lifts** (QA 3 on #1183). A template is a share of the working weight, and the
app ramps by weight only for those: an assisted lift never gets warm-up sets (its weight is help, so
a lighter "warm-up" would be harder; `warmupSync.ts`, as in [`plan-week-values.md`](plan-week-values.md)
§2), and bodyweight and band lifts get the weightless "easy" warm-up, with no working weight to take a
share of. So an assisted, bodyweight or band lift is 400 at `exerciseId`, and the server never stores
a template the app can't apply. Widening this later is additive; narrowing it would mean tombstoning
rows.

**`WarmupSet`** is `{ pct, reps }`, and nothing else:

| Field | Type | Rules |
|---|---|---|
| `pct` | integer | the share of the working weight, **20–95 in steps of 5** |
| `reps` | integer | **1–20** |

- **`pct` rises:** each set's `pct` is strictly above the one before it, so `[{ pct: 50 }, { pct: 50 }]`
  and `[{ pct: 70 }, { pct: 40 }]` are 400 at `sets.1.pct`.
- **At most 2 sets** (`WARMUP_TEMPLATE_SETS_MAX`). `sets` stays an array so a later change to 3 is a
  constant, not a migration. An empty array is 400: removing a template is a tombstone.
- **Strict:** an unknown key, at the top level or inside a set, is 400. There is never free text.
- **On update** `sets` is replaced whole, and checked as on create. A `PUT` that leaves `sets` out
  keeps it.
- **Errors** name the field (`sets.0.pct`), never the value.

## 2. Rules

- **One live row per owner and `exerciseId`**, [`sync.md`](sync.md)'s natural-key rule. A create,
  or a `PUT` that brings a tombstoned row back (`deletedAt: null`), while another live row has that
  lift is **409** with `error.details` `{ code: "already_exists", field: "exerciseId", documentId,
  clientId }`: the existing row, which the outbox adopts (the app then sends its `sets` as an
  update to it).
- **At most 200 live rows** per user (`MAX_WARMUP_TEMPLATES`). The next create, or a revive, is
  **400** with `error.details.code` `too_many_warmup_templates`. Tombstoned rows don't count, and
  tombstones always work. With one live row per lift and 99 external-load plan lifts today, the cap can't be
  reached yet: it's a guard for a growing catalogue. Its tests fill rows straight into the table, each
  with its own placeholder id that needn't pass the lift rules, so the next real create meets the cap,
  not a 409.
- **Both checks and the write are one step under the owner's lock** (`owner-lock.ts`), as for kept
  lifts, so parallel creates can't pass the checks together. A row whose owner can't be found is
  refused (fail closed). Tests on SQLite and Postgres:
  - two parallel creates for one lift give one 201 and one 409;
  - parallel creates at 199 live rows leave exactly 200.
  The middleware is kept lifts', made a factory both types use (`lift-row-rules.ts`), so the two
  can't drift apart.
- **Per user, not per gym or per plan.** One template per lift, wherever the lift is done.
- **The web session** may use the route like every per-user type (owner-scoped, under its origin
  and header rules); `warmup-templates` is in its family list.
- **Weights stay on the phone.** The server stores percentages and reps only and never computes a
  weight. The app applies each set's `pct` to the working weight with today's warm-up snapping
  (`snapWarmup` in `app/src/features/gym/warmup.ts`): down to the grid (5 lb / 2.5 kg) or to what the
  gym's plates load, and never below the empty bar or a known sled. There's no new rounding rule.
- **"Warm-up sets: Off" wins.** With `preferences.warmupSets` `off` ([`preferences.md`](preferences.md)),
  no warm-up is shown, template or not. Any other client that shows templates (the web, later) follows
  the same rule. The templates are kept, and apply again once warm-ups are back on.
- **Account export and deletion:** included through the per-user registry (`per-user.ts`, in
  `PER_USER_UIDS`), like every per-user type ([`export.md`](export.md)).
- **Logs:** the type is never logged beyond the usual request line; `sets` and `exerciseId` never
  appear in `error.details` values.
- **Connector:** no change in this build. Templates aren't read or written by any tool, and parity
  is a later item.
- **Privacy:** it's new user data, though only lift ids and small numbers. Site's privacy line
  (#1182) reads "your saved warm-up for a lift if you save one (up to two sets, each a percentage of
  your working weight and a number of reps)", and this contract stays within it: at most 2 sets of
  `{ pct, reps }`, strict, no other field. The app release waits until the line is live.

## 3. App switch

`GET /api/app-config` answers **`warmupTemplates: true`** once the type is live and the app half
has merged (the PM flips it in a one-line server PR, as for `liveRateSet`). It's in the sorted
`SHIPPED_FLAGS` list. The app saves and syncs templates only when it's a literal `true`; before
that it never calls `/api/warmup-templates`. Older apps ignore it.

## 4. The five-minute check (qa-playbook)

1. **What the server can't tell apart:** "saved, removed, then saved again" (two rows, one live)
   from "saved twice": the live-row rule settles it.
2. **Older apps** never call `/api/warmup-templates` and never read the flag.
3. **Offline:** templates sit in the outbox. A 409 `already_exists` is adopted by the outbox. Two
   offline phones passing the cap together are handled app-side (the 400 drops the op).
4. **Abuse:** owner-only, at most 200 live rows, one per lift, external-load `isPlanLift` ids only, at most 2 sets
   of small integers, strict keys, checked under the owner's lock. No free text is stored.
5. **Privacy:** lift ids and percentages. Exported and deleted with the account, never logged, not
   on the connector.

## 5. Tests (server)

1. CRUD and pull, and the tombstone; another user's row is 404; Pending is 403.
2. **`sets`:**
   - one set and two rising sets are stored and pulled as sent;
   - 400 at the field for: an empty array, 3 sets, `pct` 15, 100, 52 or 50.5, `reps` 0, 21 or 2.5,
     equal or falling `pct`, a missing `reps`, and an extra key in a set;
   - a `PUT` replaces `sets` whole, and one without `sets` keeps it.
3. **`exerciseId`:** an external-load library lift and catalogue lift are accepted; an id outside
   `isPlanLift`, an assisted lift (`assisted-pullup`), a bodyweight lift and a band lift are 400
   naming the field only; it's ignored on update.
4. **Live rows:** a second live row for one lift, and a revive onto a live lift, are 409
   `already_exists` with its details; after a tombstone the lift is free again.
5. **The cap** (filler rows with distinct placeholder ids): 200 live rows accepted; the 201st and a revive past 200 are
   `too_many_warmup_templates`; a tombstone at 200 works.
6. **Races:** the two tests in §2, on SQLite and Postgres.
7. **Export and deletion** include the type (the per-user registry test).
8. **app-config:** `warmupTemplates` only in the PR that flips it, with `SHIPPED_FLAGS` updated.
