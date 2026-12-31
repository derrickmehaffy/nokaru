# Editing a finished gym session through the connector

Owner: Server session. Changes go through the PM.
Status: agreed (owner request, 2026-12-17: MCP parity with History › Edit sets).

`log_set` and the other live tools only reach the workout open on the phone. A finished session's sets
could be fixed only in the app (History › the session › Edit sets). These three tools give the
connector the same edits, on the main connector, at `gym: write`
([`mcp-one-connector.md`](mcp-one-connector.md) §4). The gym connector gets no new tools (§7 there).

## 1. The tools

| Tool | Does | Asks first (`needs_confirmation`) |
|---|---|---|
| `add_past_set` | adds a done set to one exercise of the session, at a position | when the numbers look unlikely |
| `update_past_set` | changes one set's `reps` and/or `weight` | when the numbers look unlikely |
| `remove_past_set` | removes one set | always |

Common arguments:

- `clientId` (uuid v4): idempotent, as `log_set` (§4).
- `sessionId` **or** `date`, exactly one:
  - `sessionId` is the session's `documentId`. `list_workouts` now returns it on every session as
    `sessionId` (additive).
  - `date` (YYYY-MM-DD) is accepted when the user has exactly one session that day. Two or more is a
    tool error that asks for `sessionId`.
- `exercise`: the id as `list_workouts` shows the exercise, its `exercise` or `userExercise` (the lift
  done: `swapId`, else `exerciseId`).
- `set`: 1-based, among that exercise's working sets in the order `list_workouts` lists them (by
  `setIndex`). With `warmup: true` it counts warm-ups instead. These are the app's own names,
  "Set 2" and "Warm-up 1".
- `confirm: true` goes only on a second call, after the user agreed. That call needs a new
  `clientId`, as with `log_set`.

`add_past_set` takes `reps` (required), `weight` and `unit` (optional) and `set` (optional; left out,
the new set goes after the last). `set: 1` puts it before the others. `update_past_set` takes `set`
plus at least one of `reps` and `weight` (`unit` optional). `remove_past_set` takes `set`.

**Weight convention** (gym.md weight row, repeated in every tool's description):
- two-dumbbell lifts: the weight of **one** dumbbell;
- a barbell: the total including the bar;
- a stack machine: the pin;
- a plate-loaded machine: the total with the sled when the sled is known, plates only when it isn't.

`unit` defaults to the unit of the neighbouring set (the set that `set` points at, else the
exercise's last). A sent weight is stored as sent, in the unit sent (or the neighbour's), as
with a set's own unit in the app. When `add_past_set` gets a `unit` but no `weight`, the
neighbouring set's weight is converted into that unit; `update_past_set` does the same when only
`unit` changes.

## 2. What is written

Every edit matches the app's Edit sets (`app/src/features/gym/sessionEdit.ts` `editedSets`):

- **Add:**
  - The new set is `{ exerciseId, swapId, setIndex, warmup, weight, unit, reps, done: true,
    doneAt: <session endedAt>, hr: null }`. `exerciseId` and `swapId` come from the neighbouring
    set, so a catalogue swap stays one.
  - Appended (no `set`), a working set takes one past the highest `setIndex` in its slot. A warm-up
    goes after the last warm-up instead, before the working sets, as if inserted there.
  - Inserted before set *n*, it takes that set's `setIndex`. Every set of the same slot
    (`exerciseId`) at or above that index moves up one. That keeps the app's order: the review
    sorts a lift's sets by `setIndex`.
  - It sits in the array before the set it was inserted before (or after the exercise's last set).
  - Weight defaults to the neighbouring set's.
- **Update:**
  - `weight` and/or `reps` change. Everything else, `doneAt`, `hr` and `eased` included, is kept.
  - Setting `reps` on a set that wasn't done marks it done (`doneAt` = the session's `endedAt`),
    as ticking it in the edit does.
- **Remove:**
  - The set leaves the array. Its `setIndex` is left unused, as the app does.
  - A slot's only set can't be removed: the app's Edit sets doesn't allow it either.
- **Refused, with a tool error that changes nothing:**
  - a session that isn't the caller's own;
  - a session that is tombstoned or not finished (no `endedAt`);
  - a session dated more than 30 days back, in the user's days, as every MCP write
    (mcp-write.md §4).

  All of these give one text: "No such session." The same text whether a session exists, is
  someone else's or is too old.
- An exercise the session doesn't have, a `set` out of range, or a result past the caps
  (`MAX_SETS` = 60 sets, `setIndex` ≤ 59) is a tool error.
- The whole new `sets` array is checked against the shared `WorkoutSet` schema before it's written.

### Sync (how it reaches the phone)

- **The write:**
  - The server writes the session's `sets` through the Document Service, so `updatedAt` moves and
    every phone pulls the row on its next sync (sync.md, cursor on `updatedAt`).
  - It takes the session's arrays lock, the one the app's own `PUT` of `sets` and the heart-rate
    patches take (validate-input `lockedSession`, key `<uid>:arrays:<documentId>`). The lock is held
    across processes and the write runs inside one transaction, so a phone's update and this edit
    never interleave.
- **A phone's own copy:** it is replaced by the pulled row, as for an edit made on another phone. It
  is never merged and never forked.
- **Not covered:** a phone holding its own unsent change of that same session when it pulls.
  - That phone keeps its local copy until the change is sent: unsynced local edits win (sync.md).
  - Its whole-`sets` `PUT` then replaces this edit, so the last write wins. gym.md's weight row says
    the same about offline edits.
  - Heart-rate re-reads send patches keyed by `(exerciseId, setIndex)`, never whole `sets`. After an
    insert shifts indexes, a stale patch can put a heart rate on the neighbouring set; it never
    drops or adds a set.

### The dumbbell halving

The one-time halving (`lib/dumbbell-halving.ts`) has run in production, and its core-store marker
stops it from running again. A set added or edited here is never halved, even in a session from
before the cutoff. A test runs the migration after an edit and checks nothing changes.

## 3. Asking first

- **Unlikely numbers:**
  - `add_past_set` and `update_past_set` use `log_set`'s plausibility check (`implausibleSet`: a
    tenfold slip, 25% or more from the reference weight, reps outside 1–30).
  - The reference weight is the nearest other set of the same kind in that exercise in the same
    session (the set above, else the one below), converted to the sent unit. With none, only the
    reps are checked.
  - **A drop set** (#1033): a working set tagged `drop` (sent, or already stored on an update) is
    lighter by design, so a weight below the reference isn't asked about. A tenfold slip, a 0, a
    "drop" heavier than the reference, and the reps are still checked.
  - **A drop set is never the reference** (QA 3 on #1045): the reference skips drop-tagged sets,
    so the sets after a drop set are still checked against the working weight.
- **Remove:** always asks first.
- **The answer:** `status: "needs_confirmation"`, a `say` that names the set and the numbers, and
  nothing written. Then the caller calls again with `confirm: true` and a new `clientId`.

## 4. Idempotency, change log, caps, audit

- **The change log:**
  - Each edit writes one `mcp-change` row, `type: "workout_set"` (a new enum value), in the same
    transaction as the session:
    - `tool`;
    - `entryDocumentId` = the session's `documentId`;
    - `entryClientId` = the call's `clientId`;
    - `snapshot` = `{ sets, pastSet }` (private, kept 30 days): the sets as they were before, and what
      the edit touched, `{ action: 'add'|'update'|'remove', exerciseId, setIndex, warmup }`. That is
      ids only: `exerciseId` is the stored set's own (the slot, or an added lift's id), and
      `setIndex` the set's own after an add or update, its old one for a remove;
    - `entryUpdatedAt` = the session's `updatedAt` after.
- **"Recent changes by Claude"** (App 1, owner-approved parity with every other Claude change):
  - `GET /api/me/claude-changes?include=workout_sets` lists these rows, and only with that include, so
    older apps never get them. Each item is the usual change item:
    - `type: "workout_set"`;
    - `documentId` = the session's;
    - `clientId` = the call's;
    - `undoable`, `undoneAt`;
    - `pastSet`: the touched set above, or `null` on a row written before this field (from #826).
  - App-config answers `pastSetChanges: true`, so the app asks for the include only when the server
    knows it.
  - **`undoable`**: within the 30 days, not undone, the session live, **and** its sets still the
    ones right after the edit. The snapshot keeps `after`, a fingerprint of the sets with each set's
    `hr` left out (keys sorted, a null field read as absent). So (QA 2 on #842):
    - a later change to the session makes an older row `undoable: false`;
    - undoing that later change makes it undoable again;
    - a heart-rate read never blocks it.

    A row from before `after` existed uses the session's `updatedAt`, as every other type.
- **Undo:** `POST /api/me/claude-changes/:id/undo` on a `workout_set` row.
  - It takes the user's past-set lock and then the session's arrays lock, in one transaction, as the
    edits do.
  - A session that's gone, tombstoned or not the caller's, or a row that isn't theirs: 404
    `not_found`.
  - Undone before: 409 `already_undone`. The session changed since: 409 `changed_since`.
  - Otherwise it writes the sets from before the edit back through the Document Service, so
    `updatedAt` moves and phones pull them, and it sets `undoneAt`. The undo is audited as any other.
  - A heart rate read since the edit is kept on each done set that is in both, by
    `(exerciseId, setIndex)`.
  - The undo, and every past-set edit, moves the session's `setsRev` (gym.md "Stale saves"), so a
    phone's stale save after it is refused, not silently applied.
- **The same `clientId` again:**
  - From the same user and grant: answers `status: "saved"` with the exercise as stored now, and
    writes nothing.
  - From anyone else, or reused for another session: the one text "That clientId was already used.
    Send a new one; nothing was saved." (`conflict`).
  - A `needs_confirmation` answer records nothing, so its `clientId` is still free.
- **Caps and audit:** the ordinary write caps (`caps: 'write'`, mcp-write.md §5). The audit row
  records the status and the `clientId`, never a number or an exercise.

## 5. The answer

```ts
{
  say: string;              // one or two sentences, e.g. "Added set 1 to bench press: 8 at 60 pounds."
  status: 'saved' | 'needs_confirmation';
  sessionId: string;
  date: string;             // the session's localDate
  exercise: { exercise: string | null; userExercise: string | null; slot: string | null;
              sets: Array<{ weight, unit, reps, done, warmup, eased, hr }> };  // as list_workouts
}
```

The exercise is the edited one, as stored after the edit. On `needs_confirmation` it is as stored
now. After a remove that empties it, `sets` is `[]`. The `say` names a library lift by its library
name, and says "this exercise" otherwise, never the user's text.

## 6. Tests (server PR)

- Each tool: add at position 1 (others shift, order kept); add at the end; update reps and weight;
  update reps on an undone set marks it done; remove; a slot's only set refused.
- `date` with one session works; with two it asks for `sessionId`; none is "No such session.".
- Owner scope: another user's `sessionId`, a tombstoned session, one without `endedAt`, and one past
  30 days all give "No such session." and change nothing.
- `gym: read` or `none`: the off answer, nothing changed. The gym connector doesn't list the tools.
- Plausibility: a tenfold weight answers `needs_confirmation` and writes nothing; `confirm: true`
  with a new `clientId` writes it. Remove without `confirm` writes nothing.
- Idempotency: the same `clientId` twice writes once. Another user's `clientId` is refused.
- Sync: `updatedAt` moves, and an app `GET` of the session returns the new sets.
- Halving: the migration run after an add (marker present) leaves the added set unchanged.
- `list_workouts` returns `sessionId`.

## 7. Changing or adding a lift (#1195)

Status: proposed (owner feedback, 2026-12-30: connector parity).

`add_past_set` only adds a set to an exercise the session already has. Two more tools cover the rest:
a session logged under the wrong lift, and a lift done but never logged. They're on the main
connector at `gym: write`, under every rule above unless this section says otherwise:
- a finished session, the caller's own, at most 30 days back ("No such session.");
- `sessionId` or `date`, and a `clientId`;
- the locks, one transaction, the Document Service write, `setsRev`;
- idempotency, the change log, the caps and the audit;
- the shared `WorkoutSet` check of the whole new array.

The gym connector doesn't list them.

| Tool | Does | Asks first (`needs_confirmation`) |
|---|---|---|
| `change_past_lift` | makes one exercise of the session a different lift, every set of it | when the two lifts' loads differ and a set has weight, or the weight factor is unlikely |
| `add_past_lift` | adds a lift the session doesn't have, with its sets | when the numbers look unlikely |

### 7a. `change_past_lift`

**Arguments:**
- `exercise`: as in §1, the lift done, as `list_workouts` shows it.
- `newExercise`: a Nokaru lift id (`isPlanLift`: a main exercise, a swap or a catalogue lift).
  Anything else is a tool error.
- `weightFactor` (optional): a number from 0.1 to 10. Every set's weight is multiplied by it and
  rounded to 0.01, warm-ups included. Left out, the weights are kept as stored. It's there for a
  change of weight basis: say a two-dumbbell lift (one dumbbell's weight) logged as a barbell lift
  (the total with the bar). The tool's description repeats the weight convention of §1.

**Refused (tool error, nothing written):**
- `newExercise` is the same as `exercise`;
- the session already has `newExercise` as a lift done: some set's `swapId`, or its `exerciseId`
  when it has no `swapId`. Its sets would merge, so the error says to change sets with
  `update_past_set` instead. A plan slot whose `exerciseId` is `newExercise` but was done as another
  lift doesn't count: nothing merges;
- a `weightFactor` that would take any set's weight over 2000 (the `WorkoutSet` cap): "With that
  factor a weight would be over 2000. Nothing was saved." It's checked before the question below,
  so nobody confirms a write that can't land;
- the exercise's sets have more than one `exerciseId` (two slots done as one lift): "Change this
  session in the app.";
- an added lift (below) changed to a lift an added entry can't be.

**What is written.** Every set of the exercise, warm-ups too, keeps everything else: `setIndex`,
`reps`, `done`, `doneAt`, `hr`, `eased`, `effort` and `tag`.
- **A plan slot** (the default): `swapId` becomes `newExercise`, as a swap in the app records it.
  When `newExercise` is the slot's own `exerciseId`, `swapId` is removed instead. `exerciseId` and
  the session's `slots` and `supersets` are unchanged: the slot outcome records what happened to the
  planned slot, and groups name the slot's `exerciseId`.
- **An added lift**: its sets have no `swapId` and the session's `slots` has an `added: true` entry
  with their `exerciseId`. It gets a new `exerciseId` on its sets, on that `slots` entry and in any
  superset group (gym.md "Added lifts in `slots`": an added lift's sets carry its own id).
  `newExercise` must then pass the added-entry rules: a catalogue lift (`isCatalogLift`) that isn't
  one of the six plan slot ids (`SLOTS`) and isn't in the session's `slots` yet. Otherwise it's a
  tool error.

**Asking first:**
- The two lifts' loads (`exerciseLoad`) differ and a set has a weight above 0. On an assisted lift
  the weight is help, and on the others it's load (#1125), so the same number means something else.
  The `say` names both lifts and asks whether to keep the weights. A `weightFactor` doesn't skip
  this check.
- A `weightFactor` under 0.4 or over 2.5.
- Then, as in §3, call again with `confirm: true` and a new `clientId`.

**The answer** (§5): `exercise` is `newExercise`, with its sets as stored after the change. The
`say` names both lifts by their library names, for example "Changed assisted pull-up to assisted dip
machine (4 sets).".

### 7b. `add_past_lift`

**Arguments:**
- `exercise`: the lift to add. It must be a catalogue lift (`isCatalogLift`) that isn't one of the
  six plan slot ids (`SLOTS`), as for a lift added in the app. It must not already be in the
  session: as any set's `exerciseId` or `swapId`, or in `slots`. Anything else is a tool error.
- `sets`: 1–20 entries `{ reps, weight?, warmup?, effort?, tag? }`.
  - `reps` is required, an integer from 1 to 50.
  - `weight` is optional, from 0 to 2000, and 0 by default.
  - `effort` and `tag` follow #950, and never go on a warm-up.
  - At least one entry must be a working set (`warmup` absent or false).
- `unit` (optional): `lb` or `kg`, for every sent weight. By default it's the unit of the session's
  last set. A session with no sets needs it sent when a weight is above 0.
- `groupWith` (optional): an exercise of the session, as `list_workouts` shows it. The new lift is
  grouped with it as a superset ([`supersets.md`](supersets.md) §3):
  - it joins that exercise's group when the group has 2 lifts;
  - it makes a new group of the two when that exercise isn't grouped yet;
  - a group of 3, a new group in a session with 11 groups already, or a `groupWith` exercise with no
    done working set is a tool error. Joining a group of 2 adds no group, so the 11 doesn't apply.

  The group names the sets' `exerciseId`s, as every session group does.

**What is written:**
- **The sets:** `{ exerciseId: exercise, setIndex, warmup, weight, unit, reps, done: true, doneAt:
  <session endedAt>, hr: null }`, with no `swapId`.
  - `setIndex` runs from 0: the warm-ups first, then the working sets, each in the order sent.
  - They go at the end of the array.
  - The result is capped at `MAX_SETS` (60).
- **`slots`:** when the session has a `slots` array, it gains `{ exerciseId: exercise, added: true,
  outcome: 'done', order: <the highest order + 1> }`. More than 20 entries, or an order past 20, is
  a tool error. A session without `slots` (null or absent) keeps none.
- **`supersets`:** only with `groupWith`, as above.

**Asking first:** each sent set gets `log_set`'s check (§3). Its reference is the nearest earlier
sent set of its kind that isn't drop-tagged. The first of each kind has none, so only its reps are
checked. On an assisted lift a heavier set is easier (#1125). Then call again with `confirm: true`
and a new `clientId`.

**The answer** (§5): `exercise` is the added lift, with its sets as stored. The `say` names it and
counts the sets, for example "Added assisted dip machine with 3 sets.".

### 7c. The change log, undo and "Recent changes by Claude"

- **The row:** `type: "workout_set"` and the tool's name, as in §4. Its `snapshot`:
  - keeps the sets from before, and the session's `supersets` and `slots` from before when either is
    an array;
  - gets `pastLift = { action: 'change' | 'add', from, to }` in place of `pastSet`. `from` and `to`
    are lift ids: `from` is the old lift (null for an add) and `to` the new one. They're ids only,
    never a number.
- **Undo** (§4): it restores the sets and the groups as today, and now `slots` too when the snapshot
  has them. A lift tool's snapshot always keeps the session's `slots` and `supersets` from before
  when they're arrays, whether or not this edit changed them. That covers a `weightFactor` and an
  added-lift rename.
- **`undoable`** keeps the sets' fingerprint rule. A lift tool's row also keeps `afterArrays`: the
  same kind of fingerprint, taken of the session's `slots` and `supersets` right after the edit.
  The row is undoable only while both still match (Security on #1197). So a later change to
  `slots` or the groups alone (an app `PUT`, another edit) makes it `undoable: false`, and undo
  answers 409 `changed_since`. It never silently reverts that change.
- **The item** (`include=workout_sets`):
  - `pastSet` is `null`, so today's app shows the row as a past-workout change on that day, as for a
    row written before `pastSet` existed.
  - The additive `pastLift` carries `{ action, from, to }`. Each id is re-checked on read against
    `isPlanLift`, and `null` stands in for one that fails (QA 3's stored-ids rule). Older apps drop
    the unknown key.

### 7d. The app

- History › Edit sets has no "change lift" or "add a lift" today. The matching app actions are App's
  work: they follow this section's writes, as Edit sets follows §2.
- So is reading `pastLift` in "Recent changes by Claude".
- The server half ships first. It's additive and needs no app-config switch: the tools are on the
  connector, and the app reads `pastLift` when it ships.

### 7e. Tests (server PR)

- **`change_past_lift`:**
  - a plan slot gets `swapId`; changing back to the slot's own id removes it;
  - a plan slot swapped away whose `exerciseId` is `newExercise` doesn't block the change;
  - `weightFactor` outside 0.1–10 is refused by the schema; 0.4 and 2.5 don't ask, 0.39 and 2.51
    do; a factor that would take a weight over 2000 is a tool error before any question;
  - an added lift renames its sets, its `slots` entry and its group;
  - `weightFactor` scales every set, rounded;
  - effort, tag, eased, hr and `setIndex` are kept;
  - refused: the same lift, a lift already in the session, a non-library id, an added lift changed
    to a plan slot id, sets spanning two slots;
  - `needs_confirmation` on an assisted ↔ external change with weights, and on a factor of 3, with
    nothing written; `confirm` writes it.
- **`add_past_lift`:**
  - the sets in order with warm-ups first, `setIndex` from 0, `done`, `doneAt` = `endedAt`;
  - the `slots` entry appended only when `slots` is an array;
  - `groupWith` creates a group, joins a group of 2, and refuses a group of 3;
  - refused: a plan slot id, a lift already in the session, a non-catalogue id, no working set,
    61 sets, a 21st `slots` entry, a weight above 0 with no `unit` on a session with no sets;
  - a tenfold slip between sent sets asks first, and a drop-tagged set is never the reference.
- **Both:**
  - owner scope, tombstoned, unfinished and 30-days-old sessions give "No such session.";
  - `gym: read` gives the off answer; the gym connector doesn't list them;
  - the same `clientId` twice writes once;
  - undo restores sets, groups and `slots`; the snapshot keeps them from before, through a
    `weightFactor` and an added-lift rename;
  - after a later `slots`-only or groups-only change, the row is `undoable: false` and undo is 409
    `changed_since`, with nothing reverted;
  - `__proto__`, `constructor` and `toString` are refused as `exercise`, `newExercise` and
    `groupWith`;
  - the item has `pastSet: null` and `pastLift` with library ids. A stored row with non-library ids
    in `from` and `to` (a markup string, `constructor`, `__proto__`) reads back with `null` for
    each;
  - `updatedAt` and `setsRev` move.
