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
| `weekdays` | null, or one int 0–6 per day (at most 7) | 0 = Sunday … 6 = Saturday (`Date.getDay`); a suggestion only |
| `lighterWeeks` | int[], unique, each 1–`weeks` | at most 24; scheduled lighter weeks (§2a) |
| `weekSets` | `{ fromWeek 1–24, setsDelta −3…3 }[]` | at most 24, `fromWeek` unique; how it applies is §2a |
| `active` | boolean | at most one live active plan per owner (§3) |
| `revision` | int, server | §3 |
| `documentId`, `updatedAt`, `deletedAt` | server | |

**`PlanDay`:**
- `key` (`^[a-z0-9-]{1,16}$`), unique in the plan;
- `name` 1–40, the same text rules as `name`;
- `lifts` 1–14 `PlanLift`;
- `warmupMin` 0–30 and `finisherMin` 0–60;
- **the day cap:** in **every** week 1–`weeks`, after §2a, the day's required plus optional sets,
  plus its warm-up rows at most, are at most `MAX_SETS` (60). The phone gives a lift up to two
  warm-up rows (warm-up 1 and the ramp, app `warmupSync.ts`): to every `warmup: true` lift, and to
  the first lift started whatever its flag. So the cap counts 2 per flagged lift, plus 2 when any
  lift isn't flagged (QA 3 on #833). Validation computes every week; past it the plan is 400 with
  the issue on `days[i]`.

**`PlanLift`:**
- `key` (`^[a-z0-9-]{1,16}$`), unique in the plan and kept across edits;
- `exerciseId`, which must pass `isPlanLift`: a library main, swap or catalogue lift. It is checked by
  the server (a closed set, never free text) and can't appear twice in one day;
- `sets` 1–10 and `optionalSets` 0–3, together at most 10 (`MAX_SETS_PER_LIFT`);
- `byWeek`: optional, at most 24 `{ fromWeek 1–24, sets 1–10, optionalSets 0–3 }` (together at most
  10), `fromWeek` unique: the lift's own sets from a week on (§2a);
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

**On `PUT`:**
- `clientId` is ignored, as sync.md says for every type;
- `revision` is ignored (§3);
- `source` and `templateId` are checked as a pair against the stored row merged with what was sent,
  so a `PUT` of `templateId` alone can't break the pair;
- the day cap and `lighterWeeks` (each at most `weeks`) are checked on the merged plan;
- the whole-plan rules run again in the type's rules, on the row re-read under the owner's lock (QA 3
  on #838), so two parallel one-field PUTs (`weeks`, then `lighterWeeks`) can't together store a plan
  neither would pass alone;
- a tombstone (`deletedAt` set) always goes through, whatever the stored plan holds (sync.md).

### 2a. `setsInWeek(plan, lift, week, { lighter })`

The sets one lift gets in a week, `{ requiredSets, optionalSets }`, in this order:
0. **The week:** a `week` past `weeks` is read as `weeks` (§5), before anything else. So everything
   below, a scheduled lighter last week included, holds for every session past the plan's end.
1. **Base:**
   - the lift's latest `byWeek` entry with `fromWeek ≤ week`, if any. It **replaces** the base, and
     the plan's `weekSets` then doesn't apply to this lift;
   - otherwise the lift's `sets` and `optionalSets`, plus the plan's latest `weekSets` entry with
     `fromWeek ≤ week`. Entries replace each other, they don't add up, and `setsDelta` changes
     **required sets only**.
2. **Clamp:** required to 1–10 and optional to 0–3, then optional cut first until the two together
   are at most 10.
3. **Lighter:** when `week` is in `lighterWeeks`, **or** the user chose a lighter session on the
   phone (the draft's `lighter`, as the built-in plan has today), it removes one required set (at
   least 1) and every optional set, as `setsFor` does (A3, A4). A lighter week changes sets only,
   never weight.

## 3. Server rules (each with a test)

- **At most 20 live plans** (`MAX_PLANS`). A create, or a `PUT` with `deletedAt: null`, past that is
  400 `too_many_plans`. The count and the write happen **under the owner's lock**, in the same
  transaction as the one-active rule. Parallel creates and restores at 19 plans leave exactly 20
  (the gym cap's bug, QA on #33).
- **One active plan:**
  - A create or `PUT` that sets `active: true` sets `active: false` on the owner's other live active
    plans, in the same transaction, under the owner's lock (`owner-lock.ts`, as kept lifts).
  - Those plans are changed in **one UPDATE that moves their `updatedAt`**, as the default gym is
    (document/gym-default.ts), so every device pulls them. (Not through the Document Service: that
    would run this rule again, under the lock it holds.)
  - Tested on SQLite and Postgres: parallel activations leave exactly one active.
  - An offline phone's later `active: true` wins when it syncs (the last write wins, as every
    sync.md field).
- **Active and tombstones:**
  - A `PUT` that sets `deletedAt` stores `active: false`, whatever it sends.
  - `active: true` on a plan that stays tombstoned is stored as `false`.
  - A restore (`deletedAt: null`) with `active: true` activates it, under the one-active rule and the
    cap.
  - With no active plan, the phone runs the built-in plan.
- **`revision`:**
  - It is the server's: 1 at create, +1 when a `PUT` changes `weeks`, `days`, `lighterWeeks` or
    `weekSets`.
  - "Changes" means the zod-parsed values differ, compared as canonical JSON: keys sorted, and an
    absent optional field (`note`, `startWeight`, `byWeek`) the same as `null` or empty. A `PUT`
    that sends the same content, keys reordered, doesn't bump it.
  - `name`, `weekdays`, `active` and `deletedAt` don't bump it: they don't change what a session
    holds.
  - A client-sent `revision` is ignored.
- **`templateId`:** a `PLAN_TEMPLATES` id or null, as §2. A template's content is copied by the
  client; the server never fills it.

## 4. Templates

`PLAN_TEMPLATES` lives in `server/src/shared/gym/plan-templates.ts`: static and bundled.
- A template is `{ id, name, summary, equipment, plan }`, where `plan` is a plan's content fields. There are
  four: the built-in plan and Site's three examples (`full-body-dumbbells-3`, `upper-lower-4`,
  `two-day-minimal`), built only from library lifts.
- The first template is the built-in plan as a plan, `beginner-fatloss-machines`: three identical
  days of the six slots, 12 weeks, with no `weekSets` and no `lighterWeeks`. The built-in plan has
  no scheduled lighter weeks: lighter is the user's choice on the day.
- Each lift's rep range is `repMin: 8, repMax: 12`, the progression rule's lines (back off under 8,
  add weight at 12), so the template's hints are the built-in plan's exactly (§6). The library's
  displayed range for these lifts is 10–12; that's the target shown, not the rule.
- Each lift has `sets: 2` and `optionalSets: 1`, or `optionalSets: 0` for the shoulder press
  (`ALWAYS_TWO`), and `byWeek: [{ fromWeek: 1, sets: 1, optionalSets: 1 }, { fromWeek: 2, sets: 2,
  optionalSets: <as the lift> }]`.
- A test pins that every template parses as `TrainingPlanInput`.
- A second test pins that the first template's `setsInWeek` equals `setsFor` for every week 1–12 and
  every slot, with `lighter` both false and true.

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
- **A `PUT` that omits them keeps them,** as `repeatOf` (gym.md). They're checked all-or-none on the
  stored row merged with what was sent.
- **A repeat of a plan session** ("Do this again") is a plain repeat. It has `repeatOf` and none of
  the plan fields, so it doesn't move the plan's position `n`.
- **`slots` (`SlotOutcome`) on a plan session:** one entry per plan lift of the day, with
  `exerciseId` the plan lift's and `order` its 1-based place in the day, and never `added`. A lift
  added on the phone on top of the plan's day is `added: true`, as today. At most `MAX_SLOTS` (20),
  which 14 lifts plus the app's added-lift limit fit.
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
  - **The app sets `sequenceNo`** and `planWeek`, as for a repeat. The server only checks their range,
    as today. The numbering rule is the shared `highestPlanSequenceNo` and `isPlanSession`, so it is
    tested in shared code (PR 1 and PR 3) and in the app's `nextSequenceNo` (App 1, PR 5).
  - `isPlanSession` becomes "no `repeatOf`, no `routineId` and no `planId`". New apps and the server
    count built-in sessions with it.
  - **Not covered:** a shipped app (1.9 and older) doesn't know `planId`, so it counts a custom-plan
    session as a built-in one:
    - after at least one built-in session that changes nothing, because the session reuses the highest
      number;
    - before any, a shipped phone's next built-in session is 2, not 1.

    The plan-supporting app is the one that makes custom-plan sessions, so this only shows when the
    same account also runs the built-in plan on an older phone. Accepted: App 1, on #830. Making
    custom plans wait for a built-in session would block people who only run their own plan.
  - A shipped app's History shows a custom-plan session as an ordinary session, with the six
    built-in slots as skipped (their outcomes aren't in its `slots`) and the lifts done listed by
    their sets.
- **The plan's position:**
  - `n` is the number of the owner's live, **finished** (`endedAt` set) sessions with that `planId`
    and at least one done working set (as `strengthWhere`). A session is saved to the server only
    when it finishes, so the phone and `get_next_session` agree during a workout: the open one
    isn't counted yet.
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
  - With a range, every number in the rule takes it, and nothing else changes:
    - `addWeight` (and, on an assisted lift, `reduceAssist` and `unassisted`) when every top set
      reached `max` (12 today);
    - `hold` targets `max` (12 today);
    - `backOff` after a heavier session when any top set fell below `min` (8 today);
    - the high-increment step targets `min(max + 3, 50)` (15 today);
    - body-weight and band lifts: `repsTo12` targets `max`, and `harder` comes when every set
      reached `max`.
  - **The type:** `ProgressionHint.targetReps` becomes `number` (it is the literals 12 and 15 today),
    and the `type` and `copyKey` values stay. The hint copy takes the number: `hint.repsTo15`,
    `hint.holdWeight` and its assist forms, `hint.repsTo12`, `lift.today.backOff`. That's an app
    change (App 1, PR 5). Until then the app passes no `repRange`, so its numbers are today's.
  - **Owner:** PR 1 (shared). Its test: the existing gym-logic vectors pass unchanged with no
    `repRange`, and `{ min: 8, max: 12 }` gives the same answers as none.
  - Switching to a plan with a different range changes the next hint at once. That's intended: the hint
    is about the next session's target.
  - `progression: 'reps'` never suggests more weight; `'none'` gives no hint.
- **`startWeight`** is used only when the lift has no history. It is converted to the user's unit for
  display, never stored back.
- **Increment** stays the equipment's (gym.md), as today.
- **Switching plans** never moves the built-in plan's position, and it never rewrites history. Switching
  back to a plan resumes it at its own `n`.

## 7. The phone, an open session, and shipped apps

- **The phone's plan library** (PM, 2026-12-17): the phone **offers** starting a plan from a
  template, unedited (`source: 'template'`, the template's `plan` as bundled), activating a plan and
  deleting one. That's product scope, set by each client's screens, **not a server rule**: the server
  accepts any valid create or `PUT` from any first-party client, since every write already passes the
  same whole-plan checks and owner scoping (§3), so a phone write can't make anything a web write
  couldn't (PM and Security on #884).
- **The phone's plan editor** (#1002, PM 2026-12-22): the phone also builds and edits plans, in §7a.
  No server change: it sends the same creates and `PUT`s the web does.
- **`templateId` and the template's metadata are labels only** (Security on #884): `templateId`
  (a known id, §2) and its template's `level`, `notFor` and `next` (`plan-tree.md`). Nothing may use
  them to skip or relax a check on the plan's content: every lift is still checked on its own
  (`isPlanLift`, and `canDo` and rack safeties per gym), and `planIssues` runs on every write.
  Move-up signals that read a level from `templateId` are suggestions only, never a gate.
- **Tests (the plan-tree server PR):** a create from each template, unedited (the built-in
  `beginner-fatloss-machines` included), is stored with `revision: 1`, from the app's session as from
  the web's; a plan whose `templateId` names a beginner template but whose content holds a lift a
  beginner template can't (a rack-safety lift) is still checked per lift exactly as any plan.

- **Shipped apps (1.9 and older)** ignore plans. They run the built-in plan and show custom-plan
  sessions in History as ordinary sessions; the numbering caveat is in §5.
- **The app that supports plans:**
  - It gates on app-config **`trainingPlans: true`**. The server always sends it once it has the
    session fields (PR 3, §12), with no env flag.
  - It runs the active plan from the next Start: the day from `nextPlanDay`, sets from `setsInWeek`,
    rest and reps from the plan.
- **An open session is never changed:**
  - The phone's draft and live snapshot keep the sets they started with.
  - Plan edits and activations apply from the next Start.
  - The web learns that a session is open only through the app's own `GET /api/me/live-session`, never
    through the connector.
- **Equipment:**
  - A plan lift the default gym doesn't have stays in the plan. The phone offers the slot's swaps, a
    catalogue swap, or "Not set up" (App 1, on #830).
  - `get_next_session` reports it with `status: 'missing'` (§8).
- **Rack safeties:** a plan lift that needs rack safeties (`needsRackSafeties`: the barbell squat and
  bench) is gated on the phone exactly as the same lift is today, behind the safeties question.
  `get_next_session` reports it as `status: 'missing'` unless the default gym's rack has safeties.

## 7a. The phone's plan editor (#1002)

- **What it edits:** name, `weeks`, `lighterWeeks`, the plan's `lighterLoadPct` (only with
  `planWeekReps`), `weekdays`, and `days`: add, remove and reorder days and lifts (lifts from the
  catalogue, `isPlanLift` only), each day's name, `warmupMin` and `finisherMin`, and each lift's
  `sets`, `optionalSets`, `repMin`, `repMax`, `restSec`, `warmup`, `progression`, `startWeight` and
  `note`.
- **Not edited in v1:** the per-week values `weekSets`, a lift's `byWeek`, `repsByWeek` and
  `lighterLoadPct`. A plan that has them **keeps them untouched** when saved: the editor carries every
  field it doesn't show through unchanged, matched by the lift's and day's `key` (an app test pins
  this). Editing them on the phone is a later PR.
- **New plans:** blank (`source: 'scratch'`) or from a template's bundled `plan`, saved as
  `source: 'copy'`, `templateId: null`. "Start this plan" (unedited, `source: 'template'`) is
  unchanged.
- **An edited template plan becomes the user's own:** the first save that changes its content (the
  `revision` fields, §3) stores `source: 'copy'`, `templateId: null`, so move-up suggestions
  (plan-tree.md) never read a level off a changed plan. The editor says so before that save
  ("Editing makes this your own plan"). A name-only or `weekdays`-only save keeps the label.
- **Keys:** a day's and a lift's `key` are kept across edits; a new one gets a fresh key unique in
  the plan. A saved session on a day since removed shows as an ordinary session (§5).
- **One write per Save:** the editor works on a local draft and sends one create, or one `PUT` with
  `days` whole, after the shared `TrainingPlanInput` and `planIssues` pass on the phone. Issues are
  shown on the field from their path, never echoing the value.
- **Another device's change:** when the pull brings a newer `revision` while the editor is open, the
  editor says so and reloads; nothing is merged silently. Offline, the last write wins (sync.md).
- **An open session is never changed** (§7).
- **The connector** is unchanged here: plan reads and writes for Claude are #1172.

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
  - `exercises` from the day, keyed by `exercise` (the plan lift's id; `slot` is null). Each lift is
    re-checked with `isPlanLift` on read, as `get_gym` does, and one that fails is left out
    (SEC-036);
  - `slotInWeek`: the day's 1-based position in the plan's week.
  - **Mid-switch:** it always describes the next Start from the active plan. It never says whether a
    workout is open (that is presence, gym write on the main connector). Its description says that a
    workout already open on the phone keeps its own sets.
- **`get_next_session`'s numbers** with an active plan:
  - `sequenceNo` and `planWeek` are what the session will take: the highest built-in number and its
    week (§5);
  - `beyondPlan` is the plan's;
  - each exercise's `hint` uses the lift's rep range (§6), none with `progression: 'none'`, and the
    body-weight rule with `'reps'`;
  - a lift with no history and a `startWeight` gets `firstTime` with that weight, in the user's unit.
- **`list_workouts`** (and `get_today`'s session) say `kind: 'custom'` for a session done on a plan
  (QA 3 on #833). `plan`, `repeat` and `routine` keep their meanings. The app's own `sessionKind` is
  unchanged until App 1's PR 5.
- **No plan writes on the connector** in this build. Later ones are gym write, with the same labelling.
- **Voice** (live tools): the addendum is in mcp-voice-control.md §2. The live snapshot gains an
  optional `customPlan: true`, and `LIVE_MAX_EXERCISES` goes to 22 (14 day lifts + 8 added). Both
  ship in PR 3 with the flag, since the phone needs them to run a custom plan; `add_lift`'s change
  is PR 4.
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
5. **Deactivated siblings** get a new `updatedAt`, so other devices pull the change.
6. **The connector:** user-text names in `userPlanName` and `userDayName`, never `name`. Lift notes
   stay off. `get_next_session` never reveals an open session.
7. **Validation:** `planId` and `planDay` shapes are checked, `exerciseId` with `isPlanLift` on the
   server, and plan text uses the user-recipe text rules.
8. **Sets per week (QA 3 on #830):** the draft's plan-wide `weekSets` couldn't express the built-in
   plan, where the shoulder press is 1 + 1 in week 1 but 2 + 0 after. Lifts gain `byWeek`, and
   §2a defines `setsInWeek` exactly. Lighter is also the user's choice on the day, as today, not
   only scheduled weeks.
9. **The day cap** is checked for every week after §2a, warm-ups included.
10. **The flag** `trainingPlans: true` ships with the session fields (PR 3), not with the type.
11. **The cap and the lock:** `too_many_plans` is checked under the owner's lock.

## 10. Security items carried here (web-app review §3)

- labelling of user text (§8);
- `isPlanLift` on the server (§2);
- owner-first `planId` reads and shapes (§5);
- the lock, the restore cap and the server `revision` (§3);
- `PER_USER_UIDS` for export, deletion and purge (§2); the export is [export.md](export.md)
  (`json/training-plans.json`);
- no connector writes (§8);
- errors name fields only (§2);
- the dev seed `npm run user:seed`: refused when `NODE_ENV=production` and for any address not on
  `@example.test`, and it never prints or writes a password.

## 11. Tests (server PRs)

**PR 1, shared:**
- schema bounds, including `byWeek`, and the day cap computed for every week, warm-ups included
  (a plan that is fine in week 1 but over 60 sets in a `weekSets` +3 week is refused);
- `isPlanLift`: main, swap and catalogue lifts are in, free text is out;
- `setsInWeek`:
  - `byWeek` replaces the base and skips `weekSets`;
  - `weekSets` entries replace each other and change required sets only;
  - the clamps, with optional sets cut first;
  - a scheduled and a chosen lighter week;
  - a week past `weeks`;
- the template against `setsFor` for weeks 1–12 and every slot, lighter and not;
- `nextPlanDay`: the wrap, the last week, `beyondPlan`;
- `progressionHint`:
  - the existing gym-logic vectors pass unchanged with no `repRange`, and `{ 8, 12 }` matches none;
  - a range moves each threshold in §6, assisted and body-weight included;
- `highestPlanSequenceNo` and `isPlanSession` skip `planId` sessions.

**PR 2, the type:**
- sync rules: owner, 404, tombstone, 409;
- `too_many_plans` on create and on restore, and parallel creates and restores at 19 leave exactly 20;
- one active on SQLite and Postgres:
  - parallel `PUT`s, and a parallel create with `active: true`, leave exactly one;
  - the deactivated plans' `updatedAt` moves;
- tombstoning the active plan stores `active: false`, and `active: true` on a tombstoned plan is
  stored `false`;
- `revision`:
  - bumps only on content;
  - not on the same days with keys reordered, or `note` absent versus null;
  - a client-sent `revision` is ignored on create and on `PUT`;
- `clientId` is ignored on `PUT`, and `source`/`templateId` are checked as a merged pair;
- errors name the field, never the value;
- account deletion removes plans (a seeded plan in `account-delete.test.ts`) and the tombstone purge
  covers them; export is export.md's (`json/training-plans.json`).

**PR 3, sessions (with app-config `trainingPlans: true`):**
- all-or-none, not with a repeat or routine, a `PUT` that omits the fields keeps them;
- the `planId` and `planDay` shapes, including an object or operator refused;
- `slots` on a plan session (no `added` for plan lifts);
- an older app's pull of a custom-plan session parses with the 1.9 schema;
- the built-in next number skips plan sessions;
- the live snapshot's `customPlan` and 22 exercises.

**PR 4, the connector and voice:**
- the plan's position (moved from PR 3, QA 3 on #844: the reads that count it land here):
  - `n` counts only the owner's finished sessions with a done working set, and a repeat of a plan
    session (no plan fields) doesn't move it;
  - B's session carrying A's `planId` doesn't move A, and B reads no plan: A's id and a made-up one
    read the same;
- `list_workouts` and `get_today` say `kind: 'custom'` for a plan session;
- `get_gym.activePlan`:
  - user-text labels and the injection-name test;
  - no `note`;
  - a stored `exercise` that fails `isPlanLift` (written straight to the database) is left out;
- `get_next_session`:
  - answers from the plan, `slotInWeek` is the day's position, and the same `isPlanLift` drop;
  - `status: 'missing'` for a lift the default gym lacks, and for a rack-safety lift without
    safeties;
  - unchanged with no active plan;
- voice:
  - `skip_lift` and `end_workout` count plan lifts;
  - `add_lift` refuses a lift already in the day.

## 12. PRs (Server, each off main, backward compatible)

1. Shared: `plans.ts` (with `setsInWeek` and `nextPlanDay`), `plan-templates.ts`, `progressionHint`'s
   `repRange`, and `isPlanSession`/`highestPlanSequenceNo`, with tests.
2. The `training-plans` type, its rules and `PER_USER_UIDS`. **No app-config flag yet:** the web can
   use the type, and the phone doesn't run plans.
3. The session plan fields, with app-config **`trainingPlans: true`**. The flag ships with the last
   server piece the phone needs, so a plan-supporting app never sends plan fields to a server that
   would refuse or strip them.
4. MCP: `get_gym.activePlan`, `get_next_session`, and the voice addendum.
5. (App 1) The phone runs the active plan, behind `trainingPlans`, with the hint copy taking `{reps}`.
6. (App 1, #1002) The phone's plan editor (§7a). App only, no server change.

The seed script and `/api/me/daily` are separate, smaller PRs (Site's §5), not in this order.
