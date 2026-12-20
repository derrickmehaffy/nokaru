# Supersets and paired lifts: contract (#956)

**Status: draft.** Owner: the Server session (shared schema, server, connector). The phone side is
App 1's, and the web plan editor is Site's. The PM approved the design (2026-12-20; the shared notes,
`server-956-supersets-design.md`), with App 1's and Site's reads folded in.

Two or three lifts done in alternating rounds, with one rest after each round, so a short plan fits
in less time.

## 1. The plan field (`PlanDay.supersets`, additive)

```
supersets?: Array<{ keys: PlanKey[]; restBetweenSec: int; restAfterSec: int }>
```

| Field | Rules |
|---|---|
| `keys` | 2 or 3 lift keys of **that day** (a superset or a tri-set) |
| `restBetweenSec` | 0–120: the rest between the group's lifts within a round |
| `restAfterSec` | 15–600: the rest after each round |

**The rules,** in `planIssues`, each a 400 on the exact path:

| Rule | Path |
|---|---|
| each key is one of this day's lift keys (lift keys are already unique across the plan) | `days[i].supersets[j].keys` |
| a lift is in at most one group | `days[i].supersets[j].keys` |
| a group's lifts are **adjacent** in `lifts`, and `keys` lists them **in `lifts` order** | `days[i].supersets[j].keys` |
| at most 7 groups a day (`MAX_DAY_LIFTS / 2`) | `days[i].supersets` |
| `restBetweenSec` 0–120 | `days[i].supersets[j].restBetweenSec` |
| `restAfterSec` 15–600 | `days[i].supersets[j].restAfterSec` |

- There's **no server-side fix-up**: a group that breaks a rule is a plain 400. The editor keeps
  groups valid (Site, §6).
- **`supersets` is plan content through `days`,** which is already in `PLAN_CONTENT_FIELDS`. So a
  group edit bumps `revision` as a sets change does, with no new field in that list (Site).
- **`supersets: []` is valid** and means the same as leaving it out: no groups (Site).

## 2. How a group runs (the phone; shared rules where the server needs them)

- **Warm-ups first:** each grouped lift's warm-up sets run before round 1, the first lift's then
  the next's, **never interleaved** (App 1). The warm-up rules themselves are unchanged.
- **Rounds:** A1 B1 (C1), A2 B2 (C2), and so on.
  - Within a round, the rest is `restBetweenSec`. At 0 there's no timer, and the "next" line names
    the partner.
  - After a round, the rest is `restAfterSec`.
- **Uneven sets:** when a lift runs out (A has 3 sets, B has 4):
  - the rest after A3 B3 is still `restAfterSec`, since the round ended;
  - then B4 onward runs alone, with **B's own `restSec`** between its sets (App 1).
  - Optional sets extend the same way.
  - **In a tri-set,** the two lifts left keep alternating at `restBetweenSec` and `restAfterSec`. A
    lift runs alone only when it's the last one left (App 1).
- **Order follows the ticks, not a forced sequence** (App 1). The queue offers the next untaken
  set in round order. Ticking B2 before A2 just makes A2 next.
- **Progression stays per lift:** `progression`, `repMin`/`repMax`, the hint and "last time" are
  each lift's own. Nothing reads the group.
- **Rest values for a mid-session pairing** (§3) aren't stored. The phone uses 0 between, and the
  longer of the two lifts' `restSec` after.

## 3. Pairing mid-session, and what a session records

- **On the phone:**
  - A lift card's menu offers "Pair with next lift" and "Unpair". It's shown only when the next lift
    in order exists, neither lift is already paired, and neither is warm-up-only or finished.
  - It's this session only, with no plan write. Unpairing keeps the done sets as they are.
  - The built-in plan (`SLOTS`, no plan row) stays ungrouped in v1, so it can only be paired this
    way.
- **The session records its groups**, so History and "Do this again" keep them:
  `WorkoutSessionInput.supersets?: Array<{ exerciseIds: string[] }> | null`.
  - **Each group holds 2–3 ids.** Each is a set's `exerciseId`, **never a `swapId`**: a plan slot's
    id, or an added lift's catalogue id. A swap changes only `swapId`, so the group survives it
    (App 1).
  - **The ids are unambiguous:** `addLift` refuses a plan slot's id and an id already in the
    session, so within a session each `exerciseId` is one lift.
  - **Each id is the `exerciseId` of at least one done working set in the session.**
  - **Each id appears in at most one group.**
  - **A group with fewer than 2 done lifts is refused (400 `superset_needs_two`).** Before saving,
    the phone drops each id with no done working set, then drops a group left with fewer than 2
    ids (a partner skipped or never ticked). So the rule is the same everywhere (App 1).
  - **Omit-keeps on PUT**, through `keepSessionExtras`, so an older app's PUT never clears the
    groups; `null` clears them.
  - **"Do this again"** copies a group only for the lifts the new session has, with the same
    under-2 rule (App 1).
- A session started from a grouped plan day records the plan's groups the same way, so History keeps
  them whatever the plan later becomes.

## 4. The live gym and voice

- **The snapshot** gains `exercises[].group?: 1–7`, the same number for the lifts grouped in this
  session. `LiveSnapshot` is strict, so it's sent **only with app-config `supersets`**, as `unit`
  and `variant` are.
- **The projection follows the phone's queue, as today.** The queue already alternates and follows
  the ticks (§2), so `projectLive` needs no order rule.
- **`do_later` on a grouped lift** moves the group's remaining queued sets. If one lift has
  already finished, only its partner's sets move (App 1). `projectLive` mirrors it, with vectors.
- **`skip_lift`** skips the one lift, and its partner runs alone at its own `restSec`.
- **Voice wording:**
  - `workout_status` and the live answers name the partner, so "what's next" says "dumbbell row,
    then back to the chest press" without the agent guessing (App 1);
  - the rest sentence uses the phone's `restEndsAt` as today;
  - "that was the last set of X" is said only when the group's last round is done.
- **Pairing by voice** is later, behind `accepts`.

## 5. The connector (reads only)

- `get_gym`'s `activePlan.nextDay.lifts` and `get_next_session`'s `exercises` gain `group` (1-based,
  or null), from the plan.
- `list_workouts` and `get_days` session summaries gain `group` per exercise, from the session's
  `supersets`.
- Ids are re-checked on read as today (SEC-036). There's no new user text.
- **No plan writes on the connector** (training-plans.md §8, unchanged).

## 6. The web plan editor (Site)

- **Grouping keeps adjacency:**
  - grouping two lifts moves the second next to the first;
  - a move arrow on a grouped lift moves the whole group;
  - dragging a lift out of the run ungroups it.
  So the editor never shows an adjacency 400 in normal use; the 400 is a guard.
- **Ungrouping a tri-set's middle lift** moves it to just after the group, and A and C stay a pair.
- **The editor paths that carry `supersets`:**
  - duplicating a day remaps the group keys to the new lift keys;
  - removing a lift breaks a pair, and turns a tri-set into a pair; undo restores the group;
  - moving a lift to another day takes it out of its group;
  - removing a day with a group, then undoing, restores it.
- **The defaults** are set when a group is made: `restBetweenSec` 0, and `restAfterSec` the longer of
  the lifts' `restSec`. A grouped lift's own `restSec` stays visible as "Rest if its partner runs
  out". Picking `restBetweenSec` in 5 s steps is a UI choice; the server takes any integer 0–120.
- **A loaded plan's groups are kept on save**, even with the control hidden, since `days` is written
  whole.

## 7. Older readers and the flag

- **Announced:** app-config **`supersets: true`**. Only with it does the web show grouping and send
  a day's `supersets`, and only with it does the phone send `exercises[].group` and the session's
  `supersets` (Site).
- **An older server's `PlanDay` strips the field silently**, so the flag guards against the data
  being lost.
- **An older app** reads a grouped day as plain lifts in order, each with its own rest. That's a
  valid, slower workout.
- **A client that doesn't know `supersets` never PUTs `days`.** The phone doesn't today: it creates
  from a template unedited and only PATCHes `active`, and a test pins its write paths. A PUT of
  `days` that leaves a day's `supersets` out clears that day's groups, as for any other day field.
- **Templates:** none in v1. The field is ready for one, and a template's groups pass the same
  `planIssues`.

## 8. Tests (the server PR)

- **`planIssues`:** each rule at its exact path, including:
  - a key from another day;
  - a lift in two groups;
  - a non-adjacent group, and one out of order;
  - 1 and 4 keys;
  - each rest bound;
  - 8 groups.

  Plus the `revision` bump on a `supersets` edit.
- **The session field:**
  - the id rules (a `swapId` in a group is refused);
  - `superset_needs_two`;
  - omit-keeps on PUT, and `null` clears;
  - a repeat copies it.
- **The snapshot's `group`**, accepted only in range.
- **`projectLive`:** the do-later-the-group vectors (both lifts queued; one finished), and
  `skip_lift` of one.
- **Voice wording** with a group.
- **The connector reads'** `group` fields.
- **The `supersets` app-config pin.**

## 9. Design review

1. **What the server can't tell apart:** a pairing the user made mid-session from one the plan
   made. Both are recorded the same way, which is all History needs.
2. **Older apps:** the flag, a plain read, and never a `days` PUT (§7).
3. **Offline:** the phone runs groups offline, and the session syncs as any session does.
4. **Abuse:** bounded arrays of keys the day or session already has, checked on every write.
5. **Privacy:** no new personal data; workout structure only.
