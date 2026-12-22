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
