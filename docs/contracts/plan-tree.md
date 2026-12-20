# Plan tree: template levels, next steps and move-up rules

Owner request (2026-12-17): a library of plans from beginner to advanced, with a clear next step. Research's
draft is `docs/superpowers/specs/2026-12-17-training-plan-tree.md` (with its `.json`, generator and
check test). This contract adds the metadata the tree needs to `PLAN_TEMPLATES`
(`training-plans.md` §4) and the 16 new plans, with the PM's calls on its §7 and §10.

Site's Plans screen draws the tree; the phone and Claude's connector use the same data later.

## 1. Scope (PM)

- **In:** template metadata (`level`, `branch`, `next`, `notFor`) and the move-up rules **as data**;
  the 16 new templates; a fixed summary for `full-body-dumbbells-3`.
- **Out, as follow-ups:** per-week rep ranges and a lighter week that drops the weight
  (Research §7.1 items 1 and 2); the 12 lifts the library lacks (the lift-library PR, after this).
  The v1 plans use only existing library ids, as drafted.
- **Out, for later work the PM places:** computing the move-up signals (§4) on the phone or the
  connector. This contract only ships the rules as data and their wording.
- **Unchanged:** the plan schema and user plans. Metadata is **never copied** into a user's plan;
  a plan started from a template keeps only `templateId`.

## 2. Template metadata

`PlanTemplate` (`server/src/shared/gym/plan-templates.ts`) gains four fields. Pure data, with no Node or RN
imports and nothing secret: the web imports it through `@nokaru/shared` and `check-bundle` keeps it
that way (Site).

| Field | Type | Meaning |
|---|---|---|
| `level` | `'beginner' \| 'intermediate' \| 'advanced' \| 'any'` | Where the plan sits. `any` is `maintain-2` only: reachable from every level, shown in its own lane (Site), never in the tree |
| `branch` | `{ split, focus, gear, minutes? }` | Structured, not prose (below) |
| `next` | `string[]` (template ids) | The plans it leads to. **`next[0]` is the default suggestion**, not necessarily a step up. `[]` for `maintain-2` |
| `notFor` | `string`, optional, ≤ 80 characters | One line on who should pick something else, for the plan's detail pane (Site) |

**`branch`:**
- `split`: `'full-body' | 'upper-lower' | 'push-pull-legs' | 'upper-lower-ppl' | 'strength-block' | 'maintenance'`;
- `focus`: `'general' | 'muscle' | 'strength'`;
- `gear`: `'machines' | 'barbell' | 'dumbbells' | 'home' | 'mixed' | 'full-gym'`;
- `minutes`: `30`, on the two short-session plans only.

**Days a week aren't stored.** They're `plan.days.length`: a plan's "week" is one pass through its
days (Research §7.1 item 6), and every template keeps that true. The shared helper
`daysPerWeek(template)` returns it.

**Direction:** `next` can name a plan at the same level (a sideways move, such as `full-body-30-3` →
`machines-full-body-3`). A client compares levels: "moving up" only when the target's level is
higher; the same level is "another plan" (Site). No flag is needed.

**Main lifts** (for the stall signal, §4) are each plan day's lifts with `warmup: true`. Templates
already mark them, so there's no new field (Site).

## 3. The templates

Order: beginner, then intermediate, then advanced, then `maintain-2`. The built-in plan stays first
(`training-plans.md` §4). **20 templates in all: the four on main and 16 new.**
- **The four on main, ids unchanged** (user plans reference them as `templateId`):
  `beginner-fatloss-machines` (the built-in plan: `builtIn()` takes its id from the library's
  `program.id`, so it isn't a literal in the file), `full-body-dumbbells-3`, `upper-lower-4` and
  `two-day-minimal`. Each gains its metadata row below; its `plan` is unchanged (apart from the
  summary fix below).
- **The 16 new** are every other row; their `plan` objects are Research's, as drafted.

| id | level | split | focus | gear | next |
|---|---|---|---|---|---|
| `beginner-fatloss-machines` | beginner | full-body | general | machines | `machines-full-body-3` |
| `two-day-minimal` | beginner | full-body | general | machines | `beginner-fatloss-machines`, `full-body-30-3` |
| `full-body-dumbbells-3` | beginner | full-body | general | dumbbells | `upper-lower-dumbbells-4`, `home-dumbbells-3` |
| `home-bodyweight-band-3` | beginner | full-body | general | home | `full-body-dumbbells-3`, `home-dumbbells-3` |
| `machines-full-body-3` | beginner | full-body | general | machines | `upper-lower-4`, `upper-lower-machines-4`, `full-body-muscle-3`, `full-body-strength-3` |
| `full-body-30-3` | beginner | full-body | general | mixed, 30 min | `upper-lower-30-4`, `machines-full-body-3` |
| `upper-lower-4` | intermediate | upper-lower | general | mixed | `upper-lower-ppl-5`, `push-pull-legs-6` |
| `full-body-strength-3` | intermediate | full-body | strength | barbell | `upper-lower-strength-4`, `full-body-advanced-3` |
| `upper-lower-dumbbells-4` | intermediate | upper-lower | general | dumbbells | `dumbbell-advanced-4` |
| `upper-lower-machines-4` | intermediate | upper-lower | general | machines | `upper-lower-ppl-5`, `push-pull-legs-6` |
| `full-body-muscle-3` | intermediate | full-body | muscle | mixed | `full-body-advanced-3`, `upper-lower-4` |
| `home-dumbbells-3` | intermediate | full-body | general | home | `upper-lower-dumbbells-4`, `dumbbell-advanced-4` |
| `upper-lower-30-4` | intermediate | upper-lower | general | mixed, 30 min | `upper-lower-4`, `maintain-2` |
| `upper-lower-strength-4` | intermediate | upper-lower | strength | barbell | `strength-block-4`, `upper-lower-ppl-5` |
| `push-pull-legs-6` | advanced | push-pull-legs | muscle | full-gym | `upper-lower-ppl-5`, `maintain-2` |
| `upper-lower-ppl-5` | advanced | upper-lower-ppl | muscle | full-gym | `push-pull-legs-6`, `strength-block-4`, `maintain-2` |
| `strength-block-4` | advanced | strength-block | strength | barbell | `upper-lower-ppl-5`, `maintain-2` |
| `dumbbell-advanced-4` | advanced | upper-lower | general | dumbbells | `maintain-2` |
| `full-body-advanced-3` | advanced | full-body | muscle | full-gym | `upper-lower-ppl-5`, `maintain-2` |
| `maintain-2` | any | maintenance | general | mixed | (none) |

- **`notFor`:** each advanced plan has "Not for your first year of lifting: start with a beginner
  plan." The others have none in v1; Research or the PM may add lines later.
- **`full-body-dumbbells-3`'s summary (PM, QA 2):** it has two days, A and B, so a week is two
  sessions. The summary says so: "Two full-body sessions, A and B, twice a week for 8 weeks. A lighter
  week at week 4 and 8." Its `plan` is unchanged. (Fixed ahead of the plan-tree build, since 1.9.3's
  plan library shows it.)
- **No template uses `ab-wheel`** (PM, with Security's conditions for the lift-library PR): it's never
  in a shipped template, and this contract adds none.

## 4. Move-up rules, as data

One shared table, by level, not per template: every plan at a level moves up the same way
(Research §4.2).

```ts
type Signal = 'trainingWeeks' | 'consistency' | 'plansDone' | 'stalledShare' | 'medianRate';
interface Criterion {
  signal: Signal;
  op: '>=' | '<';
  value: number;
  /** plansDone only: count finished plans at this level, each at or above this consistency. */
  level?: 'beginner' | 'intermediate';
  minConsistency?: number;
}
interface MoveUpRule { to: 'intermediate' | 'advanced'; all: Criterion[]; any: Criterion[] }
export const MOVE_UP: { beginner: MoveUpRule; intermediate: MoveUpRule };
```

A rule holds when **every** `all` criterion holds and **at least one** `any` criterion holds.

| From | All of | Any of |
|---|---|---|
| beginner → intermediate | `trainingWeeks ≥ 12`; `plansDone ≥ 1` (level beginner); `consistency ≥ 0.75` | `stalledShare ≥ 0.5`; `trainingWeeks ≥ 24` |
| intermediate → advanced | `trainingWeeks ≥ 52`; `plansDone ≥ 2` (level intermediate, minConsistency 0.8) | `medianRate < 0.25`; `stalledShare ≥ 0.5` |

The signals are Research §4.1's, from data Nokaru already stores. `medianRate` is the median main-lift
`rate` on the **last finished intermediate plan** (Research §4.2; never `maintain-2` or a beginner
plan), in equipment steps a week, so 0.25 is one step every 4 weeks.
`stalledShare` is the share of main lifts that are `stalled`.

**The wording is shared too:** `moveUpLabel(c: Criterion): string`, next to the table, so the phone
and the web say the same thing (Site).

| Criterion | Label |
|---|---|
| `trainingWeeks ≥ n` | "Trained for at least n weeks" |
| `consistency ≥ 0.75` | "Did at least 3 of every 4 planned sessions over the last 8 weeks" |
| `consistency ≥ x` (other) | "Did at least x% of your planned sessions over the last 8 weeks" |
| `plansDone ≥ 1`, beginner | "Finished a beginner plan" |
| `plansDone ≥ n`, intermediate, minConsistency 0.8 | "Finished n intermediate plans, each with at least 80% of sessions done" |
| `stalledShare ≥ 0.5` | "Half or more of your main lifts haven't gone up over their last 4 sessions" |
| `medianRate < 0.25` | "Your main lifts went up less than one step every 4 weeks on your last intermediate plan" |

The offer is a suggestion with the reason in plain words, never automatic, and the user can stay
where they are (Research §4.2).

## 5. Tests (the server PR)

- Every template parses as `TrainingPlanInput` (exists), and uses library ids only.
- **The safety rule:** no beginner template has a lift behind the rack-safety gate or with a tier note.
- `next`: every id exists; none names itself; every target is the same level or one up, apart from
  `maintain-2`; `maintain-2` has `[]`; every template but `maintain-2` has a non-empty `next`.
- `level`, `branch` and `notFor` parse (enums, `minutes` only 30, `notFor` ≤ 80 characters); every
  advanced template has `notFor`.
- `daysPerWeek` equals `plan.days.length` for every template.
- Order: the built-in plan first, then by level as §3; 20 templates; the four existing ids
  (`beginner-fatloss-machines`, `full-body-dumbbells-3`, `upper-lower-4`, `two-day-minimal`) are
  present and unchanged; **every template, the built-in plan included, has `level`, `branch` and
  `next`** (none is optional).
- No template uses `ab-wheel`.
- `MOVE_UP` matches §4's table, and `moveUpLabel` gives §4's wording for every criterion in it.
- The metadata isn't copied: a plan made from a template has none of `level`, `branch`, `next` or
  `notFor` (the plan schema drops unknown keys, and the server stores the parsed value).
- Research's check test, adapted into the server suite where it isn't already covered above.

## 6. Design review

1. **Older apps** read `PLAN_TEMPLATES` from their own bundle, so they keep their four. The web and
   newer apps see all 20. Nothing on the server changes for user plans.
2. **Equipment:** some new plans need gear the user's gym lacks. The tree's picker filters by the
   default gym (Research §2); a plan's lifts still swap or show as missing, as today.
3. **Safety:** beginner plans have no rack-safety or tier-noted lift (tested). The move-up offer is
   never automatic.
4. **Privacy:** static data only; nothing about the user is stored or sent.
