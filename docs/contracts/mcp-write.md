# MCP write access with per-area permissions (M7): spec

**Status: approved in principle by the owner (2026-12-01).** This revision follows his model and
security's 8 conditions for widening meals to edit and delete, which the PM accepted. **Security:
GO** at b8849b2, with additions A–E and the C8 extras folded in below. **QA next, then M7a.** Every numbered **requirement** has a test
(§8). Owner: the Server session. The app's settings screen is for an app session (§7).

The owner's words: "I want MCP write access … but the user should have control if MCP is
read/write and specific control over what it can write to. quick options for read or write all,
with advanced section to select specific none, read, or write permissions."

It ships as two PRs, probably just after v1.3.0:
- **M7a:** per-area permissions, the consent screen, filtering and the settings API. No write tool
  yet.
- **M7b:** the write tools, the caps, the marker and undo.

## 1. The permission model

> **1.9 ([`mcp-one-connector.md`](mcp-one-connector.md)):** one connector, with levels set in the
> app. `gym` goes up to `write` on the main connector, every area is reachable up to its highest
> level from the app with step-up, and new connections start at that contract's §2 levels.

Each connection (an `mcp-grant`) has **one level per area: `none`, `read` or `write`**.
- **Write implies read.**
- **An area the grant doesn't list is `none`.** So is any area added later, until the user picks
  it.

| Area | What it covers | Read tools | Write tools (M7b) | Highest level |
|---|---|---|---|---|
| `meals` | meal entries, saved meals | `get_today`, `get_days`, `list_meals` | `log_meal`, `update_meal`, `delete_meal` | write |
| `weights` | weight entries | `get_weights` | `log_weight` (insert-only) | write |
| `days_off` | days off | the day-off flags in `get_today` and `get_days` | `mark_day_off` (insert-only) | write |
| `gym` | gyms, workout sessions (sets, cardio, slot outcomes), the next session; activity sessions only for grants on the v1.4.0 wording ([`activity.md`](activity.md) §6) | `get_gym`, `list_workouts`, `get_next_session` | none in v1 | read |
| `checkins` | check-ins and if-then plans | (later) | none in v1 | read |
| `steps` | daily steps entered in the app | the steps in `get_today` and `get_days` | none | read |
| `water` | water entries | `list_water` (with the goal only when `targets` is granted) | `log_water` (**insert-only**, 2026-12-03) | write |
| `targets` | the profile's targets, units and time zone | `get_targets`, and the targets in `get_today` and `get_days` | **never** | read |
| `health_connect` | **health-sensitive:** rows with `source: health_connect`, in any area, and weigh-ins with an `externalId` (an edited import, SEC-069) | the same tools, with those rows included | none | read |
| `hurt_reports` | **health-sensitive:** a workout session's `somethingHurt` | (later, inside `list_workouts`) | none | read |
| `body` | **health-sensitive:** body measurements ([`body-measurements.md`](body-measurements.md) §3); not offered at consent until a tool reads it | (later) | none | read |
| `recipes` | the user's own recipes and the shared recipe library ([`mcp-recipes.md`](mcp-recipes.md)); not in a legacy grant; consent wording `draft-C`, then `draft-E` with water (1.8) | `find_recipes`, `get_recipe` | `create_recipe`; `update_recipe` and `delete_recipe`, confirmed (§6a); own recipes only, never the library | write |

**Water at `write` (2026-12-03, MCP parity, [`food-ideas.md`](../reference/food-ideas.md)):**
- Raising the area's highest level widens no grant. Every existing grant stores `water` at `read` or
  not at all, and its ceiling too, so writing water needs a **fresh consent** in Claude (the app's
  settings can't go above the ceiling: `reconsent_required`).
- A legacy grant never holds water (`NOT_IN_LEGACY`), so it sees neither water tool.
- The gym connector never offers water.
- Tested: a `water: read` grant can't list or call `log_water`, and a call by name writes and counts
  nothing.

**Presets** (the consent screen and the app's settings):
- **"Read only":** every area at `read`, except the health-sensitive ones.
- **"Read & write all":** every area at its highest level, except the health-sensitive ones.

In both presets, **`health_connect`, `hurt_reports` and `body` stay `none`**. They are never in a preset
and change only through **Advanced**. Advanced shows every area with its three-way choice, and a
level above the area's highest isn't offered.

**Storage:** two JSON objects on the grant, each `{ [area]: 'none' | 'read' | 'write' }`, both
validated against the fixed table above on every write:
- **`ceiling`:** the most the user has **consented to in Claude**. Only a completed consent sets
  it.
- **`areas`:** the levels in effect now, each at or below the ceiling. The user moves them in the
  app (§2).
- **Migration:** every existing grant gets `areas` and `ceiling` of `read` for each non-health area,
  and `health_connect: read` only if `includeHealthConnect` was on. **No migrated ceiling contains
  `write`.** Nothing widens.
- `includeHealthConnect` is derived from `areas` until a later PR drops it.

**Scopes on the wire:** `nokaru.read` is always granted. **`nokaru.write`** is granted only when at
least one area is `write`, and the consent screen shows it.

## 2. Consent and changes (security conditions 1 and 5)

> **1.9 ([`mcp-one-connector.md`](mcp-one-connector.md) §3–§4):**
> - The consented ceiling (2.2) is replaced by Security's (b) 1–7. The consent screen sets no
>   levels, and `reconsent_required` goes away.
> - Every tool is listed, and a call to an off area gets one fixed message (it replaces 2.4's
>   hidden tools).
> - Step-up, the audit, lowering at once and the health-area rules are unchanged.

**Requirements:**
1. **Area levels live on the grant and are checked on every call.** The token's scope is the
   ceiling; the grant's `areas` decides. **A downgrade or a revoke** (in the app, or by SEC-054
   revocation) **takes effect at once, for live tokens too.**
2. **The consented ceiling** (security's 7 conditions, accepted by the PM):
   - **Raising the ceiling needs fresh consent in Claude.** The consent screen lists **every area
     with the exact level**, and the presets. `grants.upsert` sets `ceiling` (and `areas`) to
     exactly what the user picked there, never more than the requested scopes allow. **A refresh
     asking for a scope beyond the grant's is refused** with `invalid_scope`.
   - **In the app**, the user moves each area anywhere **from `none` up to the ceiling**, as often
     as they like. So the owner's toggles are real both ways: write can be turned off and on again
     without leaving the app, while it stays within what was consented. **Above the ceiling is
     400 `reconsent_required`.**
   - **Step-up for any raise in the app** (`none` to `read`, or `read` to `write`, within the
     ceiling): the request is accepted only if the app session's **last credential check** was
     within the **last 10 minutes**. That is the later of the session's `createdAt` (written at
     sign-in, after the password, or the code and the 2FA step) and its last successful step-up
     (`stepUpAt`, kept server-side per session). A session refresh or a token rotation never counts
     (QA 1). Otherwise it needs the **TOTP code** if two-factor is on, or else the
     **password**, and answers 401 `step_up_required` until given. **Lowering never needs
     step-up.**
     - **Step-up is not a guessing oracle** (security, at 5fa4f0d). It reuses the existing verify
       paths and their protections: the TOTP replay claim and attempt cap (SEC-044), and for the
       password, the sign-in rate limit per user and per IP. A wrong step-up is one fixed 401 that
       doesn't say which part was wrong; past the limit it is 429.
     - `stepUp` values are **never logged, audited or echoed** in an error.
   - **The settings endpoints take an app session only.** An MCP access token presented there is
     refused (401), tested.
   - **Every raise and every lower writes an audit row**: the grant id, the area, and the levels
     before and after. Ids and levels only.
   - **SEC-054 revocation** (enrolment, a password change, a reset) **deletes the grant, its
     ceiling with it.** A later connection starts from a new consent.
3. **Health-sensitive areas default to `none`** on every consent and in both presets. **Presets
   never touch them**, in Claude or in the app. In the app, a health area can be raised only
   **within its ceiling, one area at a time, through Advanced**. Raising `health_connect` also needs
   its disclosure: the PATCH carries `healthConnectDisclosureShown: true`, otherwise 400.
4. **Tools follow the levels:**
   - a tool appears in `tools/list` only when its grant has every area it reads (at `read` or
     above) or writes (at `write`);
   - a hidden tool called by name answers "not allowed" (an MCP tool error) and does nothing;
   - a tool that reads several areas (for example `get_today`: meals, days off, steps and
     targets) **leaves out** the parts of an area the grant doesn't have, instead of being hidden.
     Its output schema marks those parts optional.
   - The output never reveals what was left out: the keys are simply **absent**. There are no
     "hidden" counts, and no empty-but-present keys that differ by whether data exists.
   - **No `notifications/tools/list_changed`:** the endpoint is stateless (each request builds its
     own server from the grant), so there is no open stream to send it on. Visibility is
     re-evaluated on every request instead. After a downgrade, the next `tools/list` reflects it, and
     a call to a now-hidden tool is "unknown tool" and runs nothing (QA 1).

**Settings › Claude access (the app):**
- `GET /api/me/connected-apps` adds `areas` and `ceiling` per connection.
- `PATCH /api/me/connected-apps/:id { areas, preset?, stepUp? }`:
  - `stepUp` is `{ code }` when two-factor is on (a 6-digit authenticator code, or a backup code),
    or `{ password }` when it's off. It's needed only for a raise outside the 10-minute window.
    These are the only names: any other key (`totp`, for example) is ignored, so the step-up
    fails with the same fixed 401 `step_up_failed`. Sending the wrong one of the two (a password
    while two-factor is on) is that same 401;
  - `preset` is `read_only` or `read_write_all`, applied within the ceiling and never to the health
    areas;
  - a level above the ceiling is 400 `reconsent_required`, and nothing is changed;
  - a PATCH applies all its areas or none.
- Every raise and lower is audited (ids and levels only).

## 3. Filtering (unchanged from the approved spec, renumbered)

5. **The filter is central**, in the injected context's `listOwned` and `getOwned`. Tools never see
   the areas.
   - A fixed table maps each per-user content type to its area, and a test checks that every
     `PER_USER_UIDS` entry is mapped.
   - `health_connect` filters rows by `source`, and weigh-ins also by `externalId`: an imported
     weigh-in the user edited is `source: manual` but keeps its Health Connect id, so it stays
     Health Connect data (SEC-069). Weights only: a Nokaru-timed workout matched to Health Connect
     carries an id and stays the user's own; `hurt_reports` filters the `somethingHurt` field.
6. **An unmapped type is `none`**, so it reads as empty. This is tested with a fake uid.
7. **Area filters compose.** With `steps` granted but `health_connect` not, Health Connect step rows
   stay out (tested with them present).
8. **A populated relation is filtered by its own area, or left out.**

## 4. Write tools (M7b) (security conditions 2, 3 and 4)

| Tool | Area level | Input | What it does |
|---|---|---|---|
| `log_meal` | `meals: write` | `{ clientId, text, localDate?, slot? }` | Creates a meal entry from text and runs the estimator, as the app does (the caps in §5) |
| `update_meal` | `meals: write` | `{ documentId, calories?, proteinG?, description?, slot?, eatenAt? }` | Edits one of the user's meals by hand: Duet's label-based fixes |
| `delete_meal` | `meals: write` | `{ documentId }` | Tombstones one of the user's meals |
| `log_weight` | `weights: write` | `{ clientId, kg, localDate? }` | Adds a weigh-in (**insert-only**) |
| `mark_day_off` | `days_off: write` | `{ clientId, localDate }` | Marks a day off (**insert-only**) |
| `log_water` | `water: write` | `{ clientId, amountMl, localDate? }` | Adds one drink, in ml (**insert-only**; the app's schema and its 100 a day, [`water.md`](water.md)) |

**Dates (QA 1):** `localDate` on `log_meal`, `log_weight`, `log_water` and `mark_day_off` is computed and
checked in the **user's time zone**. It defaults to today, may be at most **30 days back**, and is
**never in the future**; anything else is a tool error that writes nothing. The general record-date
bound (`sync.md`, "Dates are bounded") applies too.

**Tool annotations:**
- `log_*` and `mark_day_off`: `readOnlyHint: false`, `destructiveHint: false`, `idempotentHint:
  true`;
- `update_meal` and `delete_meal`: `readOnlyHint: false`, `destructiveHint: true`.

**Requirements:**
9. **One documentId per call, owner-only.** An id that isn't the caller's, doesn't exist, or is
   already tombstoned answers the same **404 tool error** ("No such meal"), with no oracle: the
   same text, and no timing difference by design. There are no bulk or filtered writes, and no
   "all meals on a day".
   - `update_meal` and `delete_meal` reach only meals of the **last 30 days** (by the meal's
     current `localDate`, in the user's zone), as `log_meal` does: an older one gets the same 404
     ("No such meal") as any other, so the answer is no oracle, and every MCP change stays inside
     the undo and snapshot window (security and the PM, on #265).
10. **`delete_meal` only tombstones** (`deletedAt`), through the same path as the app's delete,
    so the meal's thumbnail is removed as today. Nothing is ever hard-deleted.
11. **Weights, days off and water are insert-only, enforced on the server:** the context exposes no
    update or delete for those types. A lint rule plus a test check it (SEC-034/035, extended).
    When an app rule would replace something (a second weigh-in on a day, or a day off that would
    move a planned session), MCP refuses and says what's already there.
    - The same-day weigh-in check counts **only weigh-ins the grant can read**: a Health Connect one
      counts only when Health Connect is shared, so the refusal never reveals Health Connect data.
      The cost: an MCP weigh-in can then be the one the app shows for that day. It's marked "Added
      by Claude" and can be undone (security, on #265).
    - Days off move no gym session (nothing in the app or the server does), so `mark_day_off` only
      refuses a date that is already a day off.
12. **`update_meal` goes through validate-input**, with the meal-entry `.partial()` schema, and a
    fixed **allowlist: `calories`, `proteinG`, `description`, `slot`, `eatenAt`**.
    - Anything else is refused before validation: `owner`, `clientId`, `deletedAt`,
      `estimateExact`, `estimateStatus`, `label`, `source`, `items`, the marker fields,
      `restaurantPortion` and `correction`.
    - It's an ordinary hand edit, the same as the app's: `calories` or `proteinG` sent without
      items are **kept as the user's edit**, and the stored `items` are left unchanged. So the items
      may then not sum to the totals, exactly as after a hand edit of the totals in the app
      (`sync.md`, "Meal entries edited by hand"). The app shows the totals as edited. The entry
      becomes `estimateExact: false`, as meal-label.ts does for any hand edit (QA 1).
13. **No model spend from an MCP update** (condition 4): `update_meal` never re-estimates. A
    `restaurantPortion` or `correction` can't be sent (requirement 12), and changing the
    description doesn't trigger an estimate. Only `log_meal` calls the model, under the caps in §5.
14. **Idempotent creates**, as approved before:
    - `clientId` is required;
    - an existing one (the owner's, the same type) returns the existing entry's id and status, and
      never updates it;
    - one from another type or owner is refused;
    - a soft-deleted one is refused;
    - a mismatched payload keeps the first result.

## 5. Caps (security condition 5, the owner's numbers)

15. **Writes:** at most **50 a day per grant**, and at most **100 a day per user across all their
    grants** (both config), across all write tools. **The day is UTC**, as the estimator's daily
    limit. **Every write attempt that passes the area check counts**, including one refused by
    validation or a 404, so retries can't probe for free. A call refused by the cap itself (429), or
    hidden by the levels, doesn't count (QA 1). Past either one, the call is a **429** tool
    error. Against prompt injection, this caps what a hijacked conversation can do. The per-user
    cap stops more grants from multiplying the per-grant one (security A).
16. **The estimator (`log_meal`)** reserves atomically through `services/ledger.ts`:
    - the per-user daily 60 (`DAILY_LIMIT`), which always wins;
    - **30 a day across all of the user's grants** (config);
    - the per-user monthly cap (`AI_USER_MONTHLY_BUDGET_USD`, #238), once that exists;
    - the monthly budget, with **MCP limited to 50% of it**.

    A refusal is released, never charged. Past a cap, the entry is still saved with
    `estimateStatus: "failed"`, as the app does.
17. **The same text length limit as the app**, and the text goes into the prompt as data (the
    encoded data tags, #226).

## 6. Marker and undo (security condition 6)

On `meal-entry`, `weight-entry`, `day-off` and `water-entry` (2026-12-03), three **server-owned** fields:
- `addedBy`: `mcp` or null;
- `lastEditedBy`: `mcp` or null;
- `byClient`: the grant's `clientHost`, at most 255 characters. The app shows it as **plain text
  only, never a link** (security C).

18. **Only the server sets them, and only for an MCP write.**
    - `log_*` sets `addedBy`; `update_meal` and `delete_meal` set `lastEditedBy`.
    - The app's create and update, and the sync push, can't set, change or clear them: they're
      stripped, as `owner` is. A test covers each path.
    - A later hand edit in the app clears `lastEditedBy`, because the app's edit is now the latest.
19. **Every MCP change keeps an exact before-snapshot** in a private `mcp-change` table:
    - the grant id, the tool, the entry's documentId, the time, and the entry's user-editable
      fields as they were (none for a create);
    - **the entry's `updatedAt` right after the change**, which undo compares against (security D);
    - owner-only;
    - no Content API routes and hidden from the admin content manager and the connector. The same
      holds for `mcp-audit`, and a test checks `GET /api/mcp-changes` and `/api/mcp-audits` give
      403 or 404 (security E);
    - **not in an account export** (the server has none; security and the PM, on #265): a snapshot
      holds only the prior values of the user's own fields, is owner-only, is reachable only
      through undo, is purged after 30 days, and is deleted with the entry and with the account.
      If an account export is added later, the snapshots go in it. The privacy policy's M7
      wording (Site session) says "Claude's changes are kept for 30 days so you can undo them";
    - kept 30 days, purged by **a real daily cron task**, with a test.
20. **Undo works only in the app** (`POST /api/me/claude-changes/:id/undo`). Its answers, which
    the app maps (App B):
    - **200** `{ change }`: undone, with the change's item as in requirement 22 (`undoable: false`,
      `undoneAt` set);
    - **409** with `error.details.code: "changed_since"`: the entry was edited after this change;
    - **409** with `error.details.code: "already_undone"`: this change was undone before;
    - **404**: no such change for this user, or its entry is gone. It's the same answer for another
      user's id;

    And the rules:
    - it's owner-scoped, and another user's id is 404;
    - it restores the snapshot exactly: a create's undo tombstones the entry, an update's restores
      the fields, and a delete's un-tombstones the entry. **The photo isn't restored:** a delete
      removed the thumbnail, so an undone delete comes back with `hasPhoto: false` (security B);
    - it re-runs the owner and live checks, and any cap that applies to that type's writes
      (security B);
    - it **never calls the model**;
    - it's refused (409 `changed_since`) if the entry's `updatedAt` differs from the one stored in
      the snapshot row, so it never overwrites the user's own later edit. The comparison is
      server-side and never uses a client time (security D). An app edit clears `lastEditedBy` but
      keeps `addedBy`, the snapshot and the audit row, so undo after it is that 409;
    - **an undo happens once:** a second undo of the same change is 409 `already_undone`, never a second
      effect;
    - there's no MCP tool for undo.

21. **The marker comes down on the normal pulls.** `addedBy`, `lastEditedBy` and `byClient` are
    returned on every per-user read and keyset pull of meal entries, weight entries, days off and water entries
    (`docs/contracts/sync.md`), so the app can show the tags. They are **server-owned**: stripped from
    every create, update and sync push, as `owner` is (requirement 18).
22. **`GET /api/me/claude-changes`** lists Claude's changes for the app's history and Undo (App B's
    gap):
    - **an app session only:** an MCP access token is refused (401), as on the settings endpoints;
    - **owner-scoped:** only the caller's own changes, from the `mcp-change` table;
    - newest first, within the **30-day** window (what the purge keeps);
    - keyset paging with `?before=<id>`, and **at most 50** per page (`?limit`, capped). The
      server pages by comparing values inside the owner-scoped query (`id < before`) and never
      looks the `before` row up. So any value, the caller's own, someone else's or unknown, gives
      an ordinary page of the caller's own rows, never a 404 or a different answer (security);
    - **the answer is `{ changes: [...], nextBefore }`**: `changes` is the page, and `nextBefore` is
      the `before` value for the next page, or null after the last (App B);
    - each item is exactly `{ id, at, tool, type, documentId, clientId, byClient, undoable,
      undoneAt }`:
      - `type` is `meal`, `weight` or `day_off`; also `gym` for the voice connector's live commands,
        only when the app asks with `?include=gym` ([`mcp-live-gym.md`](mcp-live-gym.md) §8a),
        `water` for `log_water`, only with `?include=water` (older apps parse only the first three),
        and `pushup_rung` for `set_pushup_rung`, only with `?include=pushup_rung`, with
        `pushupRung: { from, to }` ([`profile.md`](profile.md) `pushupRung`); the names combine,
        comma-separated, each once, in any order (`include=gym,water,recipes,pushup_rung`).
        `GET /api/app-config` answers `mcpWater: true` (a literal) on a server that has it, so the
        app asks for water only there;
      - `include` is one value, comma-separated names (`gym`, `water`, `recipes`, `pushup_rung`), each
        at most once, in any order; anything else, a repeated parameter included, is 400;
      - `documentId` and `clientId` are the entry's, so the app can match its local row;
      - `byClient` is the host, plain text;
      - `undoable` is false once undone, when the entry changed since (`changed_since`), or when
        the entry is gone;
      - `undoneAt` is a time, or null;
    - **no entry text or numbers:** no description, calories, weights or snapshot contents. Those
      stay in the snapshot, reachable only by undo.

**In the app:** "Added by Claude" or "Edited by Claude" (or the `byClient` host), with **Undo**
while a change is `undoable`.

## 6a. Confirming a delete or an overwrite (MCP parity, Security's confirm-token review)

A delete, or an update that overwrites values the user already has, needs the user's yes. This is
how a tool asks for it. Creates are exempt, since they can be undone and are idempotent by
`clientId`. `update_meal` and `delete_meal` stay as they are for now; moving them onto this step is a
follow-up. The first tools to use it are `update_recipe` and `delete_recipe`.

**Flow:**
1. **Preview.** The tool is called without `confirmToken`. It changes nothing and answers:
   - `preview`, written by the server from stored values: no model call, the user's text marked
     with `TEXT_NOTE` and capped;
   - `confirmToken`;
   - `expiresAt`.

   The tool's description says to read the preview to the user and to call again with
   `confirmToken` only after a clear yes, never on its own (`CONFIRM_NOTE`).
2. **Confirm.** The same call again, with the same arguments plus `confirmToken`.

**The token** (`src/lib/mcp-confirm.ts`, table `api::mcp-confirm`, no routes, hidden in the admin):
- 32 random bytes, base64url. Only its SHA-256 is stored.
- **Bound to:**
  - the grant;
  - the user;
  - the tool;
  - the SHA-256 of the zod-parsed arguments as canonical JSON (sorted keys, `undefined` dropped,
    `confirmToken` left out);
  - the entry's `documentId`;
  - the entry's `updatedAt` at the preview, stored as milliseconds.
- **It lives 2 minutes and works once.**
- **Never in a log, an audit row, a change snapshot or an error text.**

**The confirmed call, in this order:**
1. **Claim.**
   - The token is looked up by its hash together with the grant, the user and the tool, unused and
     unexpired. Anything else is `confirm_invalid`. An unknown token, another grant's and another
     user's all give the same text.
   - It is **burned at once**, in its own committed statement (`usedAt` set where it was null), so
     of two concurrent confirms exactly one gets it.
   - Then the arguments are compared: different ones are `confirm_mismatch`.
2. **Write.** Inside the write's own transaction, under the owner's lock (`inChange`), the entry is
   read again. It must be the same entry, with the same `updatedAt`; otherwise `changed_since`.
   Only then does the write run, with the marker and the change row as in §6.

A refused confirm writes nothing. The token stays burned whatever happened after the claim: a
mismatch, `changed_since` or a failed write. The model must preview again and ask the user again.

| Code | When | Text (each says nothing was changed) |
|---|---|---|
| `confirm_invalid` | No such token for this grant, user and tool; used; expired | "That confirmation isn't valid or has expired…" |
| `confirm_mismatch` | Other arguments, or another entry | "That confirmation was for a different change…" |
| `changed_since` | The entry changed after the preview | "This entry changed since the preview…" |
| `too_many_pending` | A preview past the pending caps | "Too many changes are waiting for confirmation…" |

**Caps:**
- A grant can have at most **10** pending tokens (unused and unexpired), and a user at most **20**
  across their grants. Past either one, a preview is refused with `too_many_pending`.
- A preview is **not a write**:
  - it isn't reserved against the §5 write caps;
  - its audit row has status `preview` and the grant's id;
  - it still counts against the endpoint's rate limit.
- The confirmed call is reserved as any write (§5). Its audit row's status is `confirmed`.

**Deleted:**
- on every preview, the user's used and expired tokens, and those of grants that aren't live;
- when the user revokes a connection or all connections, or turns sharing off (the connected-apps
  endpoints);
- with the account (`OWNED_UIDS`).

Other revocations, such as the admin's disconnect, a password change or a reset, leave a token
row until the next preview or its expiry. A revoked grant can't call any tool, so such a row can
never be used.

**For a tool** (`registerTool`): set `confirm: true`. Only a write tool on the write caps may.
Add `confirmToken: z.string().max(100).optional()` to the input schema. Then:
- without a token: `issueConfirm(strapi, scope, args, entry)`, and answer the preview;
- with a token: `claimConfirm(strapi, scope, token, args)` outside the transaction, then
  `assertUnchanged(claim, entryReadInside)` inside `inChange`, before the write.

## 7. Audit, revocation and consent wording (condition 7)

- **Audit:** every write logs `{ grantId, tool, documentId, result, at }` in `mcp-audit`, and so
  does every undo. It never logs meal text or numbers.
- **Unchanged:** SEC-054 revocation (enrolment, a password change and a reset disconnect apps)
  kills write grants too. The SEC-034/035 guards and the HC filter stay.
- **Consent wording:**
  - the read part lists the areas at `read` or `write`;
  - a write section, shown only when some area is `write`, says in plain words: "{client} can log
    meals, weigh-ins, water and days off, add recipes, and **change or delete meals and your own
    recipes**. It can't change your weights, water, days off or targets, or the recipe library. You
    can see and undo every change in the app". Water and recipes ship together at the 1.8 cut on
    one screen, **`draft-E-areas-2026-12-05`** and **`draft-E-areas-write-2026-12-05`**. The
    single-feature drafts (`draft-C-areas-write-2026-12-03` for water, `draft-D-areas-write-2026-12-05`
    for recipes) were never served but stay in `ACTIVITY_CONSENT_VERSIONS` with every earlier one;
  - Health Connect keeps its disclosure;
  - `CONSENT_WORDING_VERSION` becomes `draft-A-areas-<date>`, logged on each grant.
- **The site:** the privacy policy's "read-only" line changes when M7b merges (Site session).

**For the app** (an app session):
- **Settings › Claude access** shows:
  - the two presets;
  - **Advanced**, with each area's none, read or write choice. A level above the area's highest
    isn't shown, and one above the consented ceiling shows as "Reconnect in Claude to allow".
    Health areas are off by default and raised one at a time, with the Health Connect disclosure;
  - a step-up prompt (TOTP or password) for a raise when the session is older than 10 minutes;
  - the list of Claude's changes, each with Undo.
- An entry with `addedBy` or `lastEditedBy` shows the badge. The app never sends those fields.

## 8. Tests (a test per requirement; security's 8 conditions are marked C1–C8)

- **C1, permissions (1–4):**
  - a grant at `meals: read` (and one at `none`) calling `update_meal` and `delete_meal` by name
    changes nothing (security's C8 test 2);
  - a downgrade in the app hits a live token on its next call;
  - a revoke kills it;
- **The ceiling (security's 7):**
  1. a PATCH above the ceiling is 400 `reconsent_required` and changes nothing; within it, it
     applies;
  2. a migrated grant's ceiling has no `write`, so a PATCH to `write` is 400;
  3. an MCP access token on the settings endpoints is 401;
  4. a raise with a session whose last credential check is older than 10 minutes is 401
     `step_up_required`, even right after a session refresh; with the right TOTP
     (2FA on) or password (2FA off) it applies; a wrong one is the same fixed 401; a lower never
     asks; after N wrong step-ups the PATCH is 429; a TOTP code reused within its window is
     refused; no `stepUp` value appears in logs, the audit or an error body;
  5. presets leave the health areas as they are; a health raise works only within its ceiling,
     one area at a time, with the disclosure flag (without it, 400);
  6. every raise and lower writes an audit row with ids and levels only;
  7. SEC-054 revocation deletes the grant and its ceiling, and the next connection needs a new
     consent.
  - re-consent stores exactly what was picked;
  - a wider refresh gets `invalid_scope`;
  - health areas are `none` under both presets;
  - a hidden tool called by name does nothing;
  - `get_today` leaves out an area it lacks, and its output is the same shape whether or not that
    area has data.
- **Filtering (5–8):**
  - every per-user type is mapped;
  - a fake uid reads as empty;
  - HC rows stay out with `steps` only;
  - `somethingHurt` is absent without `hurt_reports`;
  - relations stay within their areas.
- **C2 (9–11):**
  - another user's meal, a missing one and a tombstoned one each give the **same** 404 text;
  - there's no bulk path;
  - `delete_meal` leaves a tombstone, with the thumbnail gone;
  - lint plus test: no update or delete reachable for weights, days off or water.
- **C3 (12):** each non-allowlisted field is refused and nothing changes; allowlisted edits pass
  validate-input (an out-of-range calorie value is the app's 400).
- **C4 (13):**
  - `update_meal` makes no ledger row and no model call, whatever it changes;
  - `restaurantPortion` and `correction` are refused.
- **C5 (15–16):**
  - the 51st write on a grant is 429, and the 101st across two grants of one user is 429;
  - a write refused by validation counts toward the cap; a 429 doesn't; the count resets at 00:00
    UTC;
  - `log_*` and `mark_day_off` refuse a future `localDate` and one more than 30 days back, in the
    user's time zone;
  - `update_meal` with totals and no items keeps the items and stores the totals as the edit;
  - `log_meal` caps refuse and release;
  - concurrent calls can't pass a cap;
  - the MCP 50% share holds;
  - the destructive annotations are set.
- **C6 (18–20):**
  - the marker can't be set by the app's create or update, the sync push, or an outbox replay;
  - undo restores exactly, is owner-scoped, makes no model call, and is refused after a later
    edit (409 `changed_since`, by the stored `updatedAt`);
  - a create's undo, then a second undo of it: one effect only, then 409 `already_undone`;
  - the list answers `{ changes, nextBefore }`, and the undo answers 200 `{ change }`, 409
    `changed_since`, 409 `already_undone` or 404, as specified;
  - an undone delete comes back with `hasPhoto: false`;
  - the snapshot is purged after 30 days by the cron task, and deleted with the entry and the
    account;
  - `GET /api/mcp-changes` and `/api/mcp-audits` are 403 or 404;
  - there's no MCP undo tool;
  - **(21)** the marker fields are present on the meal, weight and day-off pulls, and a create,
    update or sync push that sends them has them stripped;
  - **(22)** `GET /api/me/claude-changes`:
    - an MCP token is 401;
    - another user's changes never appear;
    - the order is newest first, and `?before=` pages without gaps or repeats;
    - a `before` naming another user's change, or an unknown id, gives an ordinary page of the
      caller's own rows, the same as any `before` value would;
    - `limit` above 50 is capped;
    - a change older than 30 days isn't listed;
    - each item has exactly the listed keys, and no entry text or numbers appear anywhere in the
      body;
    - `undoable` turns false after an undo (with `undoneAt` set), after a later app edit, and when
      the entry is gone.
- **C7:**
  - audit rows carry no text;
  - SEC-054 revocation kills a write grant.
- **C8:** security's eight are mapped above: 1 → C2, 2 → C1 (`meals: read` on write tools),
  3 → C1, 4 → C3, 5 → C5, 6 → C4, 7 → C6 (with sync and outbox replay), 8 → C6 (a create's undo
  and a re-undo).
- **Idempotency (14):** as approved before (retry, another type or owner, soft-deleted, mismatch).
