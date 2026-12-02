# "Sore, go easy": eased sets (1.7)

On a sore day, the app offers a **lighter set** or **skip this exercise today** ("Sore today", App 1).
This contract is the data for that choice:
- a lighter set is marked **`eased`**;
- progression, "last time", personal records and estimated 1RM ignore eased sets.

Research's brief: [`../reference/sore-go-easy.md`](../reference/sore-go-easy.md) (#489). These are
training display choices, not medical advice; pain stays on the existing "Something hurt" path.

## 1. The field

`WorkoutSet` ([`gym.md`](gym.md)) gains one optional field:

| Field | Type | Rules |
|---|---|---|
| `eased` | boolean, or absent | `true`: the user chose "Lighter today" for this set. Absent and `false` mean the same: a normal set. Only on a working set (not a warm-up) |

- **The rule:** `eased: true` on a set with `warmup: true` is **400 `eased_warmup`**
  (`error.details.code`). The message names the field. A warm-up is already left out of progression,
  and a set that's both would be ambiguous.
- **No other field changes.** The lighter weight is just the set's `weight`; the server stores no
  percentage and no "intended" weight.
- **Skipping because sore** uses the existing slot outcome `skipped` with reason **`energy`**. **No new
  `SkipReason` or `SwapReason` value:** apps 1.3–1.6 validate those enums when they pull, so a new
  value would make them reject the whole session.

## 2. Writes: omit keeps

- A `PUT` that sends `sets` whose set **omits** `eased` keeps the stored value. The stored set is
  matched by `exerciseId` and `setIndex`, like `doneAt` and `hr` ([`gym.md`](gym.md) "Writes"),
  **whether or not the set is done**, because an eased set the user hasn't ticked yet is still the
  lighter one.
- `false` clears it.
- So an older app that edits a session (a review edit, the heart-rate patch) never turns an eased set
  back into a normal one. **The server tests this.**
- `sets` is a JSON column, so no migration is needed. The heart-rate patch (`setHeartRates`) already
  keeps a set's other fields.

## 3. What ignores an eased set

An eased set is treated like a warm-up **for progression only**:

| Reader | Rule |
|---|---|
| **`progressionHint`** (shared) | Its working sets exclude eased sets, as they exclude warm-ups. |
| **"Last time"** (shared, the app and `get_next_session`) | The last session where the exercise had at least one completed working set **that isn't eased**. A session where every working set for that exercise was eased is skipped. The previous top weight comes from the session before that one, by the same rule. |
| **Personal records and estimated 1RM** (app, #386) | Eased sets are never a record and never feed e1RM. |
| **Weekly sets per muscle** (P5, shared) | **Counted.** The work was done; the app labels them as lighter in the tap-through list. This is Research's recommendation, for the PM to confirm in review. |
| **The plan's sequence** | Unchanged. A session with eased sets is still a gym session. |
| **Session effort** (P13) | Unchanged. The user rates the whole session. |

So the next suggestion comes from the last **normal** session for that exercise. It never holds at
the lighter weight, and the step back up is never read as a jump that triggers a back-off.

## 4. Older apps and servers

- **Older apps** (≤ 1.6) parse `WorkoutSet` without `.strict()`, so they drop `eased` on pull and see a
  normal working set. Their next hint may hold for one session. That's acceptable, since the owner
  uses the current app. Their edits keep `eased` (§2).
- **Older servers** don't know `eased`. The app sends it, and offers "Lighter today", only when the
  server announces `easedSets` (§6). Without the flag it offers only "Skip it today", which needs
  nothing new.

## 5. The connector

- **`list_workouts` and `get_today`:** each set gains `eased` (`true` or `false`), under the existing
  `gym` area. Claude then reads a lighter set as a lighter set, not as a drop in strength.
- **`get_next_session`:** uses the shared rules in §3, so its hint and "last time" match the app's.
- **No write tool** touches sessions.

## 6. Compatibility

- **Announced:** `GET /api/app-config` answers **`easedSets: true`** on a server with §2's omit-keeps.
  It's a literal `true` (COMMON §3).
- **Additive:** one optional key inside `sets`. Export and deletion include it with the session.

## 7. The tests

- **Shared:**
  - `eased` parses as an optional boolean, and `eased` with `warmup` is refused;
  - `progressionHint` with fixtures:
    - a lighter session followed by a normal one;
    - lighter right after a weight increase;
    - every set lighter;
    - a mix in one session;
  - "last time" skips a session whose working sets for the exercise were all eased.
- **Server:**
  - `eased` stored and returned;
  - `eased_warmup` 400 on create and on `PUT`;
  - **omit keeps**, on a done and an undone set, through the plain `PUT` and the heart-rate patch;
  - `false` clears it;
  - the connector's `eased` on each set;
  - `get_next_session`'s hint ignores an eased session;
  - `easedSets: true`.

## 8. Order

1. This contract, with QA 3 and Security.
2. **Shared:**
   - `eased` on `WorkoutSet`, and the `eased_warmup` rule;
   - `LoggedSet.eased`, with `progressionHint`'s working sets excluding it;
   - a shared "last normal sets" helper for "last time".

   The server stores `eased` as soon as the shared schema has it, because `sets` is JSON. So the
   shared PR also adds the server's omit-keeps, to keep older apps from clearing it.
3. **The server:** the connector's `eased` and `get_next_session`, the flag, and the tests in §7.
4. **The app** (App 1), against step 3: the "Sore today" sheet, the set list, the review copy, and
   records and e1RM.

## 9. Design review

1. **What the server can't tell apart:** a set the user eased because they were sore from one they
   just did lighter. `eased` is the user's own choice, stored as a fact about the set. Nothing infers
   soreness.
2. **Older apps:** unaffected. They drop `eased` on pull and keep it through their edits (§2, §4).
3. **Offline:** a boolean inside the session's sets, written with the session; nothing waits on the
   server.
4. **Abuse:** one boolean per set, under the existing caps of 60 sets per session.
5. **Privacy:** no new health data. Soreness isn't stored as a body state, only as "this set was
   eased". Pain stays in `SomethingHurt`, which is health data and not on the connector. Eased sets
   are part of the workout log under the `gym` area. Nothing is logged.
