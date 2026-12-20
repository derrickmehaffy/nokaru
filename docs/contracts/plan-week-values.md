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
- **Only on a scheduled lighter week** (`week` in `lighterWeeks`). There, each working set's
  planned weight is the hint's weight × pct ÷ 100, rounded **down** to the lift's increment. The
  sets are reduced as `setsInWeek` §2a step 3 does.
- **A lighter session the user picks** on the phone gets **no automatic drop** (the PM). It stays
  sets-only, as today.
- **Body-weight lifts** (`progression: 'reps'`) and `progression: 'none'`: no weight to drop.
  Only the sets change.
- **`lighterLoadOf(plan, lift)`** (shared): the lift's value, else the plan's, else null.

### 2a. The hint and progression

- **`progressionHint`** gains an optional `lighterPct`. With it, the answer is
  `{ type: 'lighter', nextWeight, unit, targetReps }`: the reduced weight, with the week's
  `repMax`. It **never** says `addWeight` on a lighter week. Without it, today's hint, unchanged
  (the existing vectors pin this).
- **The phone saves a lighter week's reduced working sets as `eased`** (eased-sets.md). So
  progression, "last time" and the next hint skip them, exactly as a sore day's sets. The week
  after resumes from the last full session. **No new session field.**
- The hint copy for `type: 'lighter'` is the app's (App 1), for example "Lighter week: 8 at 50 kg".

## 3. Older apps, the flag and revision

- **Older apps** parse plans with these fields stripped (`z.object`), so they run the base reps
  and today's lighter rule. That's a valid, slightly different workout.
- **Announced:** app-config **`planWeekReps: true`**.
  - The web sends the new fields only with it. An older server's schema strips them silently, so
    the flag guards against the data being lost.
  - The phone applies them only with it.
- **Omit-keeps:** a `PUT` that leaves out `TrainingPlan.lighterLoadPct` keeps it, as for the plan's
  other fields. `null` clears it. The lift fields travel inside `days`, which is written whole.
- **Revision:** the plan's `lighterLoadPct` joins `PLAN_CONTENT_FIELDS`. `repsByWeek` and the
  lift's `lighterLoadPct` are content through `days`. An edit to either bumps `revision`.
- **Templates:** unchanged in this build (the PM: fields first). Research proposes per-template
  values for a later small PR, and its template tests will pin them.

## 4. The connector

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
  - on a lighter week, the weight is rounded down to the increment, `type: 'lighter'`, and never
    `addWeight`;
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
