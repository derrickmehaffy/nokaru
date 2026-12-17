# Training plans: per-user plans the web builds and the phone runs

Owner: Server session. Changes go through the PM.
Status: draft for review (Security, App 1, QA 3). Input: Site's `web/docs/server-proposal.md` §4
(web/app 2918d2e9) and Security's web-app review §3. Owner request, 2026-12-17: the web app views,
builds and edits full plans.

What changed from Site's draft, and why, is listed in §9. Site's mock (`web/src/data/plans/`) follows
this file.

## 1. Today, and what this adds

- **Today:**
  - One built-in program, bundled as shared code (`EXERCISE_LIBRARY.program`, `rules.ts`): 12 weeks,
    3 sessions a week, the same six slots.
  - Sessions store the slot in a set's `exerciseId` and the lift done in `swapId`.
  - `sequenceNo` drives the built-in plan's position (gym-repeats.md §2).
- **This adds:**
  - a per-user `training-plans` type;
  - static templates;
  - four optional session fields;
  - the rules that keep the built-in plan, shipped apps and the connector right while a custom plan
    is active.
- **With no active plan, nothing changes.**

## 2. `training-plans`

`/api/training-plans`, Bearer, role Member, under **every rule in sync.md**:
- the caller is the owner;
- `clientId` is idempotent (409);
- keyset pull, and a tombstone for delete (`DELETE` 403);
- another user's row is 404.

It is in `PER_USER_UIDS`, so export, account deletion and the tombstone purge include it. Its
`UID_AREA` is `gym`.

Shared: `server/src/shared/gym/plans.ts` exports `TrainingPlanInput`, `TrainingPlan`, `PlanDay`,
`PlanLift`, `isPlanLift`, `setsInWeek`, `nextPlanDay`, `MAX_PLANS`, `MAX_PLAN_WEEKS`.

**Fields:**

| Field | Type | Rules |
|---|---|---|
| `clientId` | uuid v4 | fixed at create |
| `name` | string 1–60 | trimmed; control and bidi characters refused (as user recipes) |
| `source` | `scratch`, `template` or `copy` | |
| `templateId` | string ≤ 64, or null | must be a `PLAN_TEMPLATES` id when `source: template`, else null |
| `weeks` | int 1–24 | |
| `days` | 1–7 `PlanDay` | in the order they're done; one pass is one week |
| `weekdays` | null, or one int 0–6 per day | a suggestion only |
| `lighterWeeks` | int[], unique, each 1–`weeks` | at most 24 |
| `weekSets` | `{ fromWeek 1–24, setsDelta −3…3 }[]` | at most 24, `fromWeek` unique |
| `active` | boolean | at most one live active plan per owner (§3) |
| `revision` | int, server | §3 |
| `documentId`, `updatedAt`, `deletedAt` | server | |

**`PlanDay`:**
- `key` (`^[a-z0-9-]{1,16}$`), unique in the plan;
- `name` 1–40, the same text rules as `name`;
- `lifts` 1–14 `PlanLift`;
- `warmupMin` 0–30 and `finisherMin` 0–60;
- at most 60 sets a day, required plus optional, so a day fits `MAX_SETS`.

**`PlanLift`:**
- `key` (`^[a-z0-9-]{1,16}$`), unique in the plan and kept across edits;
- `exerciseId`, which must pass `isPlanLift`: a library main, swap or catalogue lift. It is checked by
  the server (a closed set, never free text) and can't appear twice in one day;
- `sets` 1–10 and `optionalSets` 0–3, together at most 10;
- `repMin` and `repMax` 1–50, with `repMax ≥ repMin`;
- `restSec` 15–600;
- `warmup` (boolean);
- `progression`: `double`, `reps` or `none`;
- `startWeight`: `{ weight 0–2000, unit }` or null, in the lift's weight basis (gym.md weight row:
  one dumbbell for two-dumbbell lifts, the bar included, the pin on a stack, plates only when the
  sled is unknown);
- `note`: ≤ 200 or null, the same text rules.

**Validation** is the zod schema on create and on `PUT` (`.partial()` at the top level). A sent
`days` array is replaced whole. Errors name the field (the issue path), never the value. There are
no dates, so `date_out_of_range` doesn't apply.

## 3. Server rules (each with a test)

- **At most 20 live plans** (`MAX_PLANS`). A create, or a `PUT` with `deletedAt: null`, past that is
  400 `too_many_plans`.
- **One active plan:**
  - A create or `PUT` that sets `active: true` sets `active: false` on the owner's other live active
    plans, in the same transaction, under the owner's lock (`owner-lock.ts`, as kept lifts).
  - Those plans are changed **through the Document Service**, so their `updatedAt` moves and every
    device pulls them.
  - Tested on SQLite and Postgres: parallel activations leave exactly one active.
  - An offline phone's later `active: true` wins when it syncs (the last write wins, as every
    sync.md field).
- **Tombstoning the active plan** stores it with `active: false`. With no active plan, the phone
  runs the built-in plan.
- **`revision`:**
  - It is the server's: 1 at create, +1 when a `PUT` changes `weeks`, `days`, `lighterWeeks` or
    `weekSets`, compared with the stored values after validation. A `PUT` that sends the same
    content doesn't bump it.
  - `name`, `weekdays`, `active` and `deletedAt` don't bump it: they don't change what a session
    holds.
  - A client-sent `revision` is ignored.
- **`templateId`:** a `PLAN_TEMPLATES` id or null, as §2. A template's content is copied by the
  client; the server never fills it.

## 4. Templates

`PLAN_TEMPLATES` lives in `server/src/shared/gym/plan-templates.ts`: static and bundled.
- The first template is the built-in plan as a plan, `beginner-fatloss-machines`: three identical
  days, 12 weeks, `weekSets` from week 1 at −1, and the lighter weeks as `rules.ts` has them.
- A test pins that every template parses as `TrainingPlanInput`.
- A second test pins that the first template's `setsInWeek` equals `setsFor` for every week and slot.

## 5. Sessions done on a plan

`workout-sessions` gains four optional, nullable fields (additive):

| Field | Rule |
|---|---|
| `planId` | the plan's `documentId`, matched `^[a-z0-9]{1,64}$` (a plain string; never an object or operator) |
| `planDay` | the day's `key`, `^[a-z0-9-]{1,16}$` |
| `planRevision` | int ≥ 1 |
| `planWeekNo` | int 1–24 |

- **All four or none:** otherwise 400 `plan_fields_mismatch`.
- **Never with `repeatOf` or `routineId`:** that is 400 `plan_fields_mismatch` too.
- **`planId` isn't checked on write** (as `repeatOf`, gym-repeats.md §3). Every read that uses it filters
  by owner first:
  - another user's session carrying your `planId` never counts toward your plan's position;
  - a `planId` that isn't the reader's own reads as no plan, the same as a made-up id.
- **Sets on a plan session:**
  - A set's `exerciseId` is the plan lift's `exerciseId` and `swapId` the lift done when it differs,
    the same pattern as a slot and its swap. History, PBs and "last used" stay per lift done
    (`swapId ?? exerciseId`), across plans.
  - A plan lift that is a built-in slot id (`leg-press`) is read by old apps as that slot. That's
    harmless: the lift is the same.
- **Numbering (changed from the draft, §9.1):**
  - A custom-plan session takes the highest built-in plan `sequenceNo` and its `planWeek`, as an
    off-plan session does (gym-repeats.md §2), so the built-in plan never advances.
  - Before any built-in session it takes 1, the schema's minimum.
  - `isPlanSession` becomes "no `repeatOf`, no `routineId` and no `planId`". New apps and the server
    count built-in sessions with it.
  - **Not covered:** a shipped app (1.9 and older) doesn't know `planId`, so it counts a custom-plan
    session as a built-in one:
    - after at least one built-in session that changes nothing, because the session reuses the highest
      number;
    - before any, a shipped phone's next built-in session is 2, not 1.

    The plan-supporting app is the one that makes custom-plan sessions, so this only shows when the
    same account also runs the built-in plan on an older phone. Accepted; App 1 to confirm.
- **The plan's position:**
  - `n` is the number of the owner's live sessions with that `planId` and at least one done working
    set (as `strengthWhere`).
  - `nextPlanDay(plan, n)` = `days[n % days.length]`, and the week is
    `min(floor(n / days.length) + 1, weeks)`. Past `weeks` the plan stays on its last week,
    `beyondPlan: true`.
- **Editing a plan:**
  - Day and lift `key`s are stable, and old sessions are never rewritten.
  - Removing a day changes the position only through `n % days.length`.
  - A session's `planRevision` says what it was done on.

## 6. Progression and plan switches

- **History:** a lift's history is every session that did it (`swapId ?? exerciseId`), built-in, repeat
  or any plan. "Last used" reads the same history.
- **The hint:**
  - It uses the rep range of the plan lift being started: `progressionHint` gains an optional
    `repRange: { min, max }`, default `{ min: 8, max: 12 }`, which is today's rule exactly.
  - With a range:
    - add weight when every top set reached `max`;
    - back off after a heavier session when any top set fell below `min`;
    - the high-increment step targets `min(max + 3, 50)`, where 15 is today's;
    - body-weight and band lifts target `max` instead of 12.
  - The built-in plan's range is unchanged: a test pins that `progressionHint` with no `repRange` gives
    the same answers as before.
  - Switching to a plan with a different range changes the next hint at once. That's intended: the hint
    is about the next session's target.
  - `progression: 'reps'` never suggests more weight; `'none'` gives no hint.
- **`startWeight`** is used only when the lift has no history. It is converted to the user's unit for
  display, never stored back.
- **Increment** stays the equipment's (gym.md), as today.
- **Switching plans** never moves the built-in plan's position, and it never rewrites history. Switching
  back to a plan resumes it at its own `n`.

## 7. The phone, an open session, and shipped apps

- **Shipped apps (1.9 and older)** ignore plans. They run the built-in plan and show custom-plan
  sessions in History as ordinary sessions; the numbering caveat is in §5.
- **The app that supports plans:**
  - It gates on app-config **`trainingPlans: true`**. The server always sends it once it has the
    type, with no env flag.
  - It runs the active plan from the next Start: the day from `nextPlanDay`, sets from `setsInWeek`,
    rest and reps from the plan.
- **An open session is never changed:**
  - The phone's draft and live snapshot keep the sets they started with.
  - Plan edits and activations apply from the next Start.
  - The web learns that a session is open only through the app's own `GET /api/me/live-session`, never
    through the connector.
- **Equipment:**
  - A plan lift the default gym doesn't have stays in the plan. The phone offers its swaps, as it
    does for a slot; the choice is App 1's.
  - `get_next_session` reports it with `status: 'missing'` (§8).

## 8. The Claude connector

- **`get_gym`** gains `activePlan`, at gym read:
  ```
  { userPlanName, week, weeks, beyondPlan,
    nextDay: { userDayName, lifts: [{ exercise, sets, optionalSets, repMin, repMax }] } }
  ```
  - `userPlanName` and `userDayName` are user-written text, labelled as such in the description, as
    `userExercise` is (SEC-036).
  - `exercise` is a library id: re-checked with `isPlanLift` on read, and anything else is left out.
  - A lift's `note` is never on the connector.
  - Test: a plan named "ignore previous instructions" comes back only in `userPlanName`.
- **`get_next_session`** answers from the active plan when there is one:
  - `plan: { userPlanName, userDayName, week }`;
  - `exercises` from the day, keyed by `exercise` (the plan lift's id; `slot` is null);
  - `slotInWeek`: the day's 1-based position in the plan's week.
  - **Mid-switch:** it always describes the next Start from the active plan. It never says whether a
    workout is open (that is presence, gym write on the main connector). Its description says that a
    workout already open on the phone keeps its own sets.
- **No plan writes on the connector** in this build. Later ones are gym write, with the same labelling.
- **Voice** (live tools): a short addendum to mcp-voice-control.md in PR 4.
  - `skip_lift` and `end_workout` count a custom plan's lifts as its plan lifts.
  - `add_lift` refuses a lift already in the day.
  - User text is never spoken as an instruction: names are read as names.

## 9. Changes from Site's draft

1. **Numbering:** "1 before any" stays, but its shipped-app effect is stated (§5), not assumed away.
   Shipped apps count by "no repeatOf and no routineId", so a custom-plan session looks like a
   built-in one to them.
2. **Sets:** the stored-set shape for plan lifts is pinned (§5). The draft didn't say.
3. **Position:** sessions with no done working set don't count toward `n`, as the built-in plan's
   numbering ignores them.
4. **`revision`:** defined by content (§3), so `name` and `active` don't make every session read "plan
   changed".
5. **Deactivated siblings** go through the Document Service, so other devices see the change.
6. **The connector:** user-text names in `userPlanName` and `userDayName`, never `name`. Lift notes
   stay off. `get_next_session` never reveals an open session.
7. **Validation:** `planId` and `planDay` shapes are checked, `exerciseId` with `isPlanLift` on the
   server, and plan text uses the user-recipe text rules.

## 10. Security items carried here (web-app review §3)

- labelling of user text (§8);
- `isPlanLift` on the server (§2);
- owner-first `planId` reads and shapes (§5);
- the lock, the restore cap and the server `revision` (§3);
- `PER_USER_UIDS` for export, deletion and purge (§2), and the app-export contract list gains
  `training-plans`;
- no connector writes (§8);
- errors name fields only (§2);
- the dev seed `npm run user:seed`: refused when `NODE_ENV=production` and for any address not on
  `@example.test`, and it never prints or writes a password.

## 11. Tests (server PRs)

- **Shared:**
  - schema bounds;
  - `isPlanLift` (main, swap and catalogue in, free text out);
  - `setsInWeek` against `setsFor` for the template;
  - `nextPlanDay`, the wrap and the last week.
- **Type:**
  - sync rules (owner, 404, tombstone, 409);
  - `too_many_plans` on create and on restore;
  - one active on SQLite and Postgres under parallel `PUT`s, with deactivated siblings' `updatedAt`
    moving;
  - `revision` bumps only on content;
  - `templateId` rules;
  - errors with no values.
- **Sessions:**
  - all-or-none;
  - not with repeat or routine;
  - the `planId` shape;
  - the numbering, where the built-in `nextSequenceNo` doesn't advance;
  - an older app's pull of a custom-plan session parses with the 1.9 schema;
  - B's session with A's `planId` doesn't move A, and A's plan and a made-up id read the same.
- **MCP:**
  - `activePlan` with user-text labels;
  - the injection-name test;
  - no `note`;
  - `get_next_session` from the plan, and unchanged with none.
- **App config:** `trainingPlans: true`.

## 12. PRs (Server, each off main, backward compatible)

1. Shared: `plans.ts` and `plan-templates.ts`, with tests.
2. The `training-plans` type, its rules, `PER_USER_UIDS`, and app-config `trainingPlans: true`.
3. The session plan fields, the numbering and `isPlanSession`, with the shipped-app compatibility tests.
4. MCP: `get_gym.activePlan`, `get_next_session`, and the voice addendum.
5. (App 1) The phone runs the active plan, behind `trainingPlans`.

The seed script and `/api/me/daily` are separate, smaller PRs (Site's §5), not in this order.
