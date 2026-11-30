# MCP write access with per-area control (M7): spec

**Status: proposed. The owner approves it before the build.** The PM answered the open questions
and security set the requirements below (both 2026-11-29). Every **requirement** needs a test.
Owner: the Server session. The app side is in "For the app" at the end.

It ships as two PRs:
- **M7a:** scopes, areas and filtering. No write tool yet.
- **M7b:** the write tools, the estimator caps, idempotency and the `addedBy` marker.

**What changes for the user:** Claude can still only read, unless the user also ticks "Also let
Claude add entries for you" on the consent screen. Even then, it can only **add** a meal, a
weigh-in or a day off. It can't change or delete anything. The user picks which areas Claude sees
(food, weight, gym, check-ins, steps, Health Connect) when connecting, and can change them later
in Settings › Claude access.

## 1. Scopes

- `nokaru.read` is the base scope and is always granted.
- **`nokaru.write`** becomes an extra scope. The consent screen shows it as an opt-in, **unticked
  by default**. `validateConfig` accepts an extra scope only if the consent page renders it (a
  fixed known set: `nokaru.write`). Any other scope is still refused at boot.

**Requirements (scope never widens silently):**
1. **Consent stores what was requested and ticked**, nothing more. `grants.upsert` stores the
   intersection of the requested scopes and the ticked opt-ins, never `req.scope` as given. A
   re-consent never keeps a wider scope from before. The token response's `scope` is what was
   granted (RFC 6749 §3.3).
2. **A refresh asking for a scope beyond the grant's is refused** with `invalid_scope`
   (RFC 6749 §6). Asking for less narrows that token only.
3. **A write needs both the token's scope and the grant's `write` flag**, read on every call. So
   turning write off in the app takes effect at once, even for live tokens.
4. **The write tools are hidden** in `tools/list` unless both hold. A hidden tool called by name
   answers "not allowed" (an MCP tool error) and writes nothing.
5. **Turning Health Connect on from the app's PATCH requires the HC disclosure** (the PATCH carries
   `healthConnectDisclosureShown: true`). Without it, the PATCH answers 400.

## 2. Areas

| Area | Types | Read tools | Write tools |
|---|---|---|---|
| `food` | meal entries, saved meals and recipes | `get_today`, `get_days`, `list_meals` | `log_meal` |
| `weight` | weight entries | `get_weights` | `log_weight` |
| `gym` | gym, workouts, days off, planned sessions | `get_gym`, `list_workouts`, `get_next_session` | `mark_day_off` |
| `checkins` | check-ins and if-then plans | (later) | none in v1 |
| `steps` | daily steps entered in the app | the steps in `get_today` and `get_days` | none |
| `health_connect` | rows with `source: health_connect` | the same tools, HC rows included | none |
| `profile` | the profile and targets | `get_targets` | **none, even with write** |

- **Storage:** `mcp-grant.areas` is a JSON list, validated against this fixed set on every write.
  - A migration gives every existing grant every area except `health_connect`, which it gets only
    if `includeHealthConnect` was on. So no existing access widens.
  - `includeHealthConnect` is kept in sync, then dropped in a later PR.
- **Consent defaults:** every area is ticked except Health Connect (off, per Play policy). Write is
  unticked.
- **Settings › Claude access:**
  - `GET /api/me/connected-apps` adds `areas` and `write`;
  - `PATCH /api/me/connected-apps/:id { areas?, write? }` can toggle areas freely, with HC behind
    its disclosure (§1.5). Write can only be turned **off** here; turning it on again needs a new
    consent in Claude;
  - every change is audited (the grant id, before and after; ids only).

**Requirements (filtering):**
6. **The filter is central**, in the injected context's `listOwned` and `getOwned`. Tools never see
   the areas. A fixed table maps each per-user content type to its area, and a test checks that
   every `PER_USER_UIDS` entry is mapped.
7. **An unmapped type means no access**, so it reads as empty. This is tested with a fake uid.
8. **The area filter composes with `owned.ts`'s HC filter.** With only `steps` granted, HC rows stay
   out (tested with HC rows present). With `health_connect` granted, they come back.
9. **A populated relation is filtered by its own area, or left out**, so a relation can't carry data
   of an area the grant doesn't have.
10. **A tool that derives from several types needs every area it reads**, for example `get_today`
    (food, steps and profile targets). If one is missing, that tool is hidden and refused.
11. **`createOwned` checks the target type's area** before anything is written.

## 3. Write tools (M7b)

The v1 set: **`log_meal`, `log_weight`, `mark_day_off`.** `add_if_then_plan` stays out of v1; it
lives inside the check-in's safety flow, so it's for later.

| Tool | Area | Input | What it does |
|---|---|---|---|
| `log_meal` | food | `{ clientId, text, localDate?, slot? }` | Creates a meal entry from text and runs the estimator, as the app does. |
| `log_weight` | weight | `{ clientId, kg, localDate? }` | Adds a weigh-in, with the app's range checks. |
| `mark_day_off` | gym | `{ clientId, localDate }` | Marks a day off, with the app's rules. |

All of them have `destructiveHint: false` and `idempotentHint: true`. `localDate` defaults to today
in the user's time zone.

**Requirements (no deletes, no changes):**
12. **The context exposes `createOwned` only.** A lint rule plus a test make sure no tool can reach
    an update, a delete or a direct `db` write (the existing SEC-034/035 rules, extended).
13. **When an app rule would replace or rewrite something, MCP refuses instead.** Examples: a
    weigh-in on a day that has one already, or a day off that would move or cancel a planned
    session or touch a check-in. The tool says what's already there and changes nothing.
14. **Writes go through the same validation as the app:** the Document Service middlewares
    (validate-input, meal-estimate, gym-rules), with the owner and `clientId` fixed by the context.

**Requirements (idempotency: insert-only):**
15. `clientId` is required (a UUID). **A clientId that already exists returns the existing entry's id
    and status and never updates it.** No upsert or sync path is reused. The lookup is scoped to
    **the owner and the target type**: a clientId that exists in another type (or for another owner)
    is refused, never returned.
16. **A soft-deleted clientId is refused**, never brought back.
17. **If the payload doesn't match the first one, the first result is kept** and returned as is.

**Requirements (the estimator, a paid call):**
18. **The caps are reserved atomically** through the existing reservation and release path
    (`services/ledger.ts` `reserve`/`settle`):
    - the per-user daily 60 (`DAILY_LIMIT`, which always wins);
    - a **per-grant** cap of **20 a day** (config);
    - a **per-user cap across all grants** (config; **proposed default 30 a day**, inside the 60; the owner confirms);
    - the monthly budget.

    A refusal is released, never charged.
19. **MCP may use at most 50% of the monthly estimator budget** (PM decision). Past that, `log_meal`
    still saves the entry with `estimateStatus: "failed"`, as the app does over budget, and says why.
    The app keeps the rest of the budget.
20. **The same text length limit as the app.** The text goes into the estimator prompt **as data**
    (the existing prompt framing), never as instructions.

**Other limits:**
- **Writes:** 30 a day per grant (config), plus a **per-user ceiling across all grants of 60 a day**
  for writes that don't call the estimator (config). Both are on top of the existing per-user tool
  limits. Each refusal is tested.
- **Audit:** every write logs `{ grantId, tool, entryDocumentId, result }` in `mcp-audit`. Ids only:
  no text, no numbers.
- **Unchanged:** the revoker (enrolment, a password change and a reset disconnect apps), the SEC-034
  and SEC-035 guards, and the HC filter.

## 4. "Added by Claude"

`source` already says how an entry was made (`ai`, `manual`, `photo`, `health_connect` and so on),
so the MCP marker is a **separate field**, not a new `source` value:

- `addedBy`: an enumeration, `mcp` or null, on `meal-entry`, `weight-entry` and `day-off`.
- `addedByClient`: the grant's `clientHost` (for example `claude.ai`), at most 255 characters.

**Requirement:**
21. **The server sets these, and only for an MCP write.** The app's create and update, and the
    **sync push path**, can't set, change or clear them: the input is stripped, as `owner` is today,
    and a test checks each path.

## 5. Consent wording (Draft A, extended)

- **Read:** as today, but it lists only the ticked areas.
- **New opt-in, unticked:** "**Also let {client} add entries for you.** It can log meals (and
  estimate them, as the app does), weigh-ins and days off. It can't change or delete anything
  that's already there, or change your targets."
- **Area toggles,** each in plain words. Health Connect keeps its existing disclosure.
- `CONSENT_WORDING_VERSION` becomes `draft-A-write-<date>`, and is logged on each grant as now.
- **The site:** the privacy policy's "read-only" line changes when M7b merges (Site session).

## 6. For the app (contract notes)

- **Settings › Claude access** (#126) adds:
  - an **area toggle per area**. Health Connect shows its disclosure before turning on, and the
    PATCH sends `healthConnectDisclosureShown: true`;
  - a **write switch** that can only be turned off. To turn it on again, the user reconnects in
    Claude.
- **History and Today:** an entry with `addedBy: "mcp"` shows "Added by Claude" (or
  `addedByClient` for another client), with **one-tap delete** through the app's normal delete.
  - The API returns `addedBy` and `addedByClient` read-only.
  - The app never sends them; if it does, they're ignored.
- **Sync** (`docs/contracts/sync.md`): an MCP-made entry syncs like any other, and its `clientId` is
  the one Claude sent.

## 7. Test list (a test per requirement)

- **Scopes (1–5):**
  - re-consent stores requested ∩ ticked;
  - a wider refresh gets `invalid_scope`;
  - write turned off → a live token is refused and the tools are hidden;
  - a hidden tool called by name writes nothing;
  - the HC PATCH without the disclosure flag → 400.
- **Areas (6–11):**
  - the mapping covers every type;
  - a fake uid reads as empty;
  - HC rows stay out with only `steps` granted;
  - populated relations stay within their areas;
  - `get_today` is hidden when one of its areas is missing;
  - `createOwned` is refused outside the grant's areas.
- **No changes (12–14):**
  - lint plus test: no update, delete or `db` path reachable;
  - a second weigh-in on a day is refused and nothing changes;
  - a day off that would touch a planned session is refused;
  - the app's validation errors are passed through.
- **Idempotency (15–17):**
  - a retry returns the first result;
  - a clientId that exists in another type, or for another owner, is refused;
  - a soft-deleted clientId is refused;
  - a payload mismatch keeps the first result.
- **Estimator (18–20):**
  - each cap refuses, and the refusal is released, not charged;
  - concurrent calls can't pass a cap (atomic);
  - at the 50% MCP share, the entry is saved as failed;
  - an over-long text is refused;
  - the text is framed as data.
- **Marker (21):** the app's create and update, and a sync push, can't set or clear `addedBy` or
  `addedByClient`; an MCP write sets them.
- **Write limits:** the per-grant 30 and the per-user 60 across grants each refuse when reached.
- **Kept:**
  - the revoker still kills write tokens;
  - the audit rows are ids only;
  - no tool deletes.
