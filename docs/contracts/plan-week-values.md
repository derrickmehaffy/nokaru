# Per-week reps and lighter-week weights in plans: contract (#1003)

**Status: draft.** Owner: the Server session (shared schema and the connector). The phone's gym
day is App 1's, the web plan editor is Site's, and the template values are Research's (a later
small PR). The PM approved the design (2026-12-20; the shared notes,
`server-1003-week-reps-design.md`) and answered its three questions (§6).

It extends [`training-plans.md`](training-plans.md) §2 and §2a. Everything here is optional and
additive.

## 1. Reps per week: `PlanLift.repsByWeek`

```
repsByWeek?: Array<{ fromWeek: int 1–24, repMin: int 1–50, repMax: int 1–50 }>
```

| Rule | Path |
|---|---|
| at most 24 entries | `days[i].lifts[j].repsByWeek` |
| each `fromWeek` once | `days[i].lifts[j].repsByWeek[k].fromWeek` |
| `repMax` ≥ `repMin` | `days[i].lifts[j].repsByWeek[k].repMax` |
| `fromWeek` ≤ the plan's `weeks` (`planIssues`, on the merged plan) | `days[i].lifts[j].repsByWeek[k].fromWeek` |

- **`repsInWeek(plan, lift, week)`** (shared) gives `{ repMin, repMax }`:
  - the lift's latest `repsByWeek` entry with `fromWeek ≤ week`, otherwise its own `repMin` and
    `repMax`;
  - a `week` past `weeks` is read as `weeks`, as in `setsInWeek` §2a step 0.
- **The hint** takes that week's range through the existing `repRange` input
  (training-plans.md §6). No hint rule changes.
- **Its own list,** apart from `byWeek` (whose entries require sets), so reps can change without
  restating sets.

## 2. Lighter weeks may drop the weight: `lighterLoadPct`

```
TrainingPlan.lighterLoadPct?: int 50–95 | null   // the plan's
PlanLift.lighterLoadPct?:     int 50–95 | null   // a lift's own, overriding the plan's
```

- **Null or absent everywhere is today's rule:** a lighter week changes sets only.
- **Only on a scheduled lighter week** (`week` in `lighterWeeks`), and only on an external-load
  lift. There, each working set's planned weight steps **down from the working weight `W` in
  whole increments** (the hint's one `increment` for the lift; Research 39, note 1):
  ```
  lighterWeight(W, pct, inc) = W − k × inc,   k = max(1, ceil(W × (1 − pct/100) / inc))
  ```
  The step count is computed on the quotient rounded to 9 decimals first, so floating-point noise
  (4.0000001) never adds a step. `W` is the working weight: `progressionHint`'s `nextWeight` for the
  lift, as it would be **without** `lighterPct` (App 1). So it's the fewest whole steps that reach `W × pct/100` or below, and **always at least one step**
  below `W` (Research's "one step below if it would round back"). It works from `W` itself, so a
  working weight that isn't a multiple of the increment stays on its own steps.
  - **The floor:** when `W ≤ inc` (or the result would be 0 or less), there's no weight drop, and
    the week is sets-only.
  - **Vectors** (the build PR pins them):

    | `W` | `inc` | pct | result | why |
    |---|---|---|---|---|
    | 100 | 2.5 | 90 | 90 | 4 steps |
    | 102.5 | 5 | 90 | 87.5 | 10.25 needs 3 steps; a working weight that's not a multiple |
    | 37.5 | 5 | 90 | 32.5 | 3.75 needs 1 step |
    | 4 | 2 | 90 | 2 | 0.4 still needs 1 step |
    | 2 | 2 | 90 | 2 | `W ≤ inc`: no drop |
  - **The empty bar (#1155):** a barbell lift never drops below the empty Olympic bar, 45 lb or
    20 kg in the lift's unit. That's a lift whose equipment needs a `barbell` and isn't
    plates-only (a `landmine` lift has no bar floor); EZ, Smith and trap bars vary by gym, so they
    have none. Shared: `emptyBarWeight(exerciseId, unit)` gives the bar, or 0 for any other lift.
    - The drop is `max(lighterWeight(W, pct, inc), bar)`.
    - When `W ≤ bar` there's no weight drop: the week is sets-only and its sets aren't `eased`,
      as for the floor above.
    - `progressionHintFor` takes it as `floor` (the bar, or absent); the app and
      `get_next_session` both pass it.
    - **Vectors** (lb, `inc` 5, pct 70; the build PR pins them):

      | lift | `W` | result | why |
      |---|---|---|---|
      | barbell | 45 | no drop | `W ≤ bar` |
      | barbell | 55 | 45 | 35 by the steps, raised to the bar |
      | barbell | 100 | 70 | above the bar, unchanged |
      | dumbbell | 55 | 35 | no bar |
  - The sets are reduced as `setsInWeek` §2a step 3 does.
- **Assisted lifts are left out** (QA 3): their weight is the help, so a smaller number would make
  the week harder. An assisted lift's lighter week is sets-only, as today, and its sets aren't
  `eased`.
- **A lighter session the user picks** on the phone gets **no automatic drop** (the PM). It stays
  sets-only, as today. Research 39 suggests 90% there too; the PM kept v1's rule.
- **Body-weight lifts** (`progression: 'reps'`) and `progression: 'none'`: no weight to drop.
  Only the sets change.
- **A lighter week with no `lighterLoadPct`** (null on the lift and the plan) is today's, unchanged:
  sets-only, its sets **not** `eased`, and they count for progression as they do now (QA 3).
- **`lighterLoadOf(plan, lift)`** (shared): the lift's value, else the plan's, else null.
- **`dropsOnLighterWeek(lift)`** (shared, App 1): true only for an external-load lift with
  `progression: 'double'`. Assisted lifts, `progression: 'reps'` and `progression: 'none'` are
  false. The app and the connector both use it, so they agree which lifts drop.

### 2a. The hint and progression

- **`progressionHint`** gains an optional `lighterPct`. With it, the answer is
  `{ type: 'lighter', nextWeight, unit, targetReps }`: the reduced weight, with the week's
  `repMax`. It **never** says `addWeight` on a lighter week. Without it, today's hint, unchanged
  (the existing vectors pin this).
- **Lighter weeks never count for move-up checks** (Research 39, note 3). The phone saves a lighter
  week's working set as `eased` **only when its weight is below `W`** (App 1). A set the user typed
  back up to full weight counts as a normal set, and so does the floor case (no drop). So the reduced
  sets are `eased` (eased-sets.md, whose definition this widens: a lighter set
  the user chose, **or** one of a scheduled lighter week with a weight drop), so progression, "last time" and the next
  hint skip them, exactly as a sore day's sets. The next normal week uses **the working weight from
  before the lighter week**: reps done at 85–90% are never read as progress. **No new session
  field.**
- **At a block change** (Research 39, note 2): the first session of a week whose `repsInWeek` range
  is **lower** than the last full session's. "Lower" means this week's `repMax` is below the
  `repMax` of the range that session was done under (`repsInWeek` at that session's
  `planWeekNo`). Only a drop in `repMax` is a block change; a range that rises or stays the same
  isn't (QA 3). There, the hint adds **one weight step** only if that session's top set reached the
  **top of its old range**. Otherwise it keeps the weight, and the user rebuilds reps in the new
  range. The lighter week between blocks doesn't count; the last *full* session decides.
  `progressionHint` gains an optional `previousRange` for this; without it, today's rule.
  - **A last full session without `planWeekNo`** (built-in, a repeat or an import) passes no
    `previousRange`, so today's rule applies (App 1).
- The hint copy for `type: 'lighter'` is the app's (App 1), for example "Lighter week: 8 at 50 kg".
- **Types:** the lighter answer is its own `LighterHint`. `progressionHint`'s overloads return it only
  when `lighterPct` is passed, so an app that doesn't pass it yet keeps the plain `ProgressionHint`
  and needs no `hint.lighter` copy until it does. `progressionHintFor` takes either, for a caller
  that passes `lighterPct` only sometimes (the connector).

## 3. Older apps, the flag and revision

- **Older apps** parse plans with these fields stripped (`z.object`), so they run the base reps
  and today's lighter rule (the set cut only). Research 39, note 4, checked that this is safe for
  every template.
- **Announced:** app-config **`planWeekReps: true`**.
  - The web sends the new fields only with it. An older server's schema strips them silently, so
    the flag guards against the data being lost.
  - The phone applies them only with it.
- **Omit-keeps:** a `PUT` that leaves out `TrainingPlan.lighterLoadPct` keeps it, as for the plan's
  other fields. `null` clears it. The lift fields travel inside `days`, which is written whole.
- **Revision:** the plan's `lighterLoadPct` joins `PLAN_CONTENT_FIELDS`. `repsByWeek` and the
  lift's `lighterLoadPct` are content through `days`. An edit to either bumps `revision`.
- **Templates:** unchanged in this build (the PM: fields first). The values are in Research 39
  (`docs/research/library/39-plan-week-reps-and-lighter-loads.md`), for a later small PR once these
  fields land. Its template tests will pin them:
  - per-week reps on the 6 block plans' main lifts (patterns B and C);
  - a 90% lighter-week load, and 85% for the heavy main lifts in the block plans;
  - body-weight and band plans unchanged.

## 4. The connector

- **`eased`'s description** on `list_workouts` and `get_today` changes from "A lighter set the user
  chose" to "A lighter set (the user's choice or a scheduled lighter week); not a drop in strength"
  (QA 3).

- `get_gym`'s `activePlan.nextDay.lifts` and `get_next_session`'s `exercises` report the
  **week's** `repMin` and `repMax`, from `repsInWeek`.
- On a scheduled lighter week, `get_next_session`'s exercises carry `lighter: true`, and the hint
  is the reduced one (§2a).

## 5. Tests (the server PR)

- **`repsInWeek`:**
  - no entries;
  - an entry from a later week;
  - several entries;
  - a week past the plan's end.
- **The schema:**
  - each rule in §1 at its path;
  - `lighterLoadPct` 49, 96 and 72.5 each a 400;
  - `fromWeek` past `weeks` on a merged `PUT`.
- **`lighterLoadOf`:** a lift's own value overrides the plan's; null everywhere means none.
- **`progressionHint`:**
  - the existing gym-logic vectors pass unchanged without `lighterPct`;
  - `lighterWeight` against §2's vectors, the floor included;
  - the empty bar against §2's bar vectors, with `emptyBarWeight` for a barbell, a landmine, an EZ-bar
    and a dumbbell lift, in lb and kg;
  - on a lighter week, `type: 'lighter'`, never `addWeight`;
  - an assisted lift's lighter week has no weight drop, and `dropsOnLighterWeek` is false for
    assisted, `reps` and `none`;
  - with no `previousRange` (a session without `planWeekNo`), today's hint;
  - a lighter week with no pct is unchanged, and its sets still count;
  - a block change only on a `repMax` drop;
  - at a block change: one step up when the last full session topped the old range, otherwise the
    same weight; the lighter week between doesn't decide;
  - a body-weight lift gets no weight;
  - with the lighter week's sets saved `eased`, the next week's hint comes from the last full
    session.
- **The connector:**
  - the week's reps;
  - `lighter: true` and the reduced hint on a scheduled lighter week only, never on a week the
    user chose lighter.
- **Revision and omit-keeps:** the plan's `lighterLoadPct` kept on a `PUT` that leaves it out;
  each new field's edit bumps `revision`.
- **The app-config pin.**

## 6. The PM's answers (2026-12-20)

1. `lighterLoadPct` is **50–95**.
2. A lighter session the user picks gets **no automatic drop**.
3. **Fields first,** with templates unchanged. Research's per-template values come in a later PR.

## 7. Design review

1. **What the server can't tell apart:** a lighter week's eased sets from a sore day's. It doesn't
   need to: both are left out of progression the same way.
2. **Older apps:** §3. They strip the fields and run today's rules.
3. **Offline:** the plan is on the phone, and the lighter week is known from the plan and the week
   number, with no server round trip.
4. **Abuse:** bounded integers and a capped list inside an already capped plan, checked on every
   write.
5. **Privacy:** no new personal data.
