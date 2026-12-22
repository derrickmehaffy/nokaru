# Live gym logging through the connector (MCP parity, P1)

The owner's goal is to say "done, 8 at 60" to Claude's voice mode when a set is finished, without
looking at the phone. This contract is **phase 1** of MCP parity: logging sets into the workout that's
open on the phone. Later phases (the confirm token, deletes, edits, food lists, health areas) have
their own contracts.

Inputs:
- the one-pager (`2026-12-02-mcp-parity-design.md`, approved in principle by the PM);
- App 1's review;
- Security's requirements and its one-pager review;
- Research's voice brief (`docs/reference/voice-logging.md` §4, #517);
- M7 ([`mcp-write.md`](mcp-write.md)), whose rules all still apply.

## 1. The model: a command inbox, with the phone as the only writer

During a workout the session lives only on the phone, as its draft. The server first sees it when the
user taps Finish (one create, [`gym.md`](gym.md)). So the connector never writes the session:
- **the phone publishes a small live snapshot** while a session is open (§2);
- **the connector appends commands**, such as "this set is done, 8 at 60" (§3);
- **the phone applies the commands** through the same code as a tap, and only when they still fit
  (§4). Then it publishes the new snapshot.

So the draft has one writer, the phone keeps working offline, and the finished session is unchanged.
Older apps (1.6 and before) never publish a snapshot, so the tools answer "Start the workout in the
app first."

## 2. `live-session`: the snapshot (one per user)

A new owner-scoped type in the `gym` area. The app `PUT`s it whole.

| Field | Type | Rules |
|---|---|---|
| `sessionClientId` | uuid | the open draft's `clientId` |
| `openedAt` | ISO datetime | when the session started |
| `version` | integer ≥ 0 | +1 on every publish, **per `sessionClientId`**: the app keeps it in the draft, so it survives a restart. A new draft (or a reinstall) starts again at 0 with a new `sessionClientId`. The server refuses a lower one for the same session (409 `stale_snapshot`); an **equal** one is accepted (200), so a retried `PUT` whose answer was lost succeeds |
| `units` | `lb` or `kg` | the user's |
| `current` | object or null | the set to do next (below); null when every set is done |
| `next` | object or null | the next exercise: `{ exerciseId, sets, reps, weight }` |
| `restEndsAt` | ISO datetime or null | when the running rest ends |
| `queue` | array, at most 60 | the **remaining undone sets in the order the app will offer them**: `{ exerciseId, setIndex }` each, warm-up rows included. The app works out the order (slots, Do later, warm-ups, swaps, a repeat's lifts); nothing else does |
| `exercises` | array, at most 12 | each `{ exerciseId, sets: [{ setIndex, warmup, reps, weight, done }] }`, at most 20 sets each, warm-up rows included: the planned values, and what's done, for answers like "what did I do?" |

- **`current`** is the first entry of `queue`, with its details: `{ exerciseId, setIndex, warmup, setNo, setsInExercise, reps, weight }`:
  - the planned values in the user's unit, as the app shows them;
  - `setNo` counts working sets only ("set 2 of 3"), and a warm-up reads as "warm-up 1".
- **Only ids and numbers.** There's no gym name, no location, no notes and no free text.
  `exerciseId` is a **closed set**: a library id, or `"user"` for an exercise outside the library,
  which the tools call "this exercise". Anything else is 400.
- **`variant`** (optional, since 1.9.1; App 2's #817) on `current`, `next` and each `exercises[]`
  entry: the variant of the slot's lift the user is actually doing, e.g. lying rather than seated
  leg curl. Sent only when it differs from `exerciseId`; the same closed set but never `"user"`
  (400 otherwise). The tools **say its name in place of `exerciseId`'s** wherever they name the lift
  ("Next: …", "Moved … to later", the `set_done` and other answers, and the `exercise` field of
  `current` and `next`, which also carry `variant`). Every key, ref, match and count stays
  `exerciseId`. An older app never sends it. An older server refuses a snapshot carrying it
  (the strict schema), so app-config announces `liveVariant: true` (a literal) and the app sends
  `variant` only when the last app-config it read says so, as it gates `accepts` on `voiceControl`.
- **The shapes are shared** (`LiveSnapshot` in `@nokaru/shared`), with the bounds of `WorkoutSet`:
  reps 0–50, weight 0–2000, the unit enum, `setIndex` below 60.
- **`setIndex` is a stable per-exercise key chosen by the app** (App 1), not the saved set's index.
  It stays the same for a set while the session is open, so a command made against an older
  snapshot never ticks a different set when warm-ups come and go (#466). App 1's key is 0, 1… for
  warm-ups and 9 + n for working set n. The server only compares keys for equality and sorts by
  them within an exercise, so they must:
  - be below 60;
  - be unique within an exercise;
  - sort in the order the sets are done, warm-ups first.

  They don't have to be contiguous. `setNo` and `warmup` carry what the agent says.
- **Endpoints:** for the app only (an app session; an MCP token is 401):
  - `PUT /api/me/live-session`: creates or replaces it;
  - `DELETE /api/me/live-session`: called at Finish, at discard and at sign-out.
- **The PUT answers `{ voice: true | false }`:** true when the user holds a live grant with
  `gym: write`. The app polls (§4) only then. The app handles each answer:
  - `200 { voice }`;
  - 409 `stale_snapshot`: a newer one is already there, so nothing to do. Its `details.heldVersion` is the version the server holds, so the app can resume at `heldVersion + 1` (App 1 on #803);
  - 409 `held_by_other_session`: a newer session took over (below). This phone stops publishing
    and polling for this session, and says "Voice logging is on your other session".
- **Stale:** a snapshot not updated for **3 hours** reads as closed, everywhere.
- **The newest session takes over** (QA 3 on #520: an abandoned session must never swallow
  sets). A `PUT` with another `sessionClientId`:
  - **with a later `openedAt`** replaces the held snapshot. The old session's pending commands are
    marked `refused` with `not_this_session` in the same transaction, so the next tool answer
    reports them ("Your phone didn't get the last 2 sets. Log them in the app.");
  - **with an earlier or equal `openedAt`** is 409 `held_by_other_session`, so the old phone stops.

  A phone that opened no session never publishes.
- **Publishing goes through the outbox** as one coalesced update, so an offline phone sends only
  the newest snapshot. Coalescing never reorders, so the version check holds.

### 2a. Each lift's own unit (preferences.md §5, PM option A, 2026-12-18)

A spoken lift weight is in the lift's stored unit, what's on the bar, whatever the user's system.
Today the snapshot has one `units`, and the app converts every planned weight into it, so a lift
logged in lb reads as kg for a metric user. With this change, each lift can say its own unit.

**The field.** `unit` (`lb` or `kg`), optional, on each `exercises[]` entry, on `current` and on
`next`:
- **It's the lift's card unit** (the draft exercise's `unit`, App 1). When present, **all of that
  lift's weights are in it, unconverted**: its `exercises[].sets`, and `current` or `next` when they
  are that lift. A lift's entries never disagree: `current.unit` and `next.unit` equal the `unit` of
  their lift's `exercises[]` entry when both are sent (400 `invalid_snapshot` otherwise).
- **Absent, the lift's weights are in `units`**, as today. A snapshot may mix: lifts with `unit`
  and lifts without are both accepted, each read by its own rule (QA 3).
- `units` stays the user's system, for everything that isn't a lift weight.

**The gate.** The snapshot schema is strict, so an older server refuses a snapshot with `unit`.
App-config announces `liveLiftUnit: true` (a literal), and the app sends `unit` only when the last
app-config it read says so, as it gates `variant` on `liveVariant`.

**What the tools say:**
- Each lift's weights in its own `unit` ("8 at 45 pounds"), never both units, never converted.
- **A spoken weight** (`log_set`'s or `set_next_weight`'s `weight`, with or without `unit`):
  - **No `unit`** means the lift's unit (today: `units`).
  - **The same unit as the lift's:** said and sent as today.
  - **Another unit:** the command carries the weight and unit as said, and the phone converts and
    snaps it to the lift's unit and its plates or steps, as the card does (`applySetDone`,
    `snapToLift`), so a lift's sets stay in one unit (App 1). The answer says both figures once:
    "20 kilograms, that's about 44 pounds" (PM). It never says "logged as" here: the server answers
    before the phone snaps, so it can't know the stored figure yet. Its figure is the plain conversion
    rounded to a whole number (20 kg is 44.09 lb, so "about 44"), not to the lift's step, and the
    exact figure follows once applied (below). The phone's echo rule is unchanged: a weight
    equal to the shown one converted back is logged as shown.
  - **The exact figure, once applied** (App 1, Security): a plate-loaded lift snaps to totals its
    plates can make, which no single step describes, so only the phone knows the saved weight. Once
    the phone has applied the command (it shows in the next snapshot, in the lift's `unit`), the next
    answer starts with the stored figure once: "Logged as 45 pounds." So what's heard last is what's
    saved. A command the phone refuses is said as refused, as today.
  - **Bounds:** the spoken weight and its unit are checked as any set's are (the unit enum, weight
    0–2000), both in the tool's input and in the queued command (Security).
  - **The plausibility check** (25% or a tenfold slip) compares in the lift's unit, after
    converting the spoken weight. **Across units, its question names the spoken figure once, with
    its conversion, and the plan in the lift's unit**, never converting the plan into the spoken
    unit (PM, QA 3): "You said 20 kilograms, about 44 pounds. That's well above the planned 25
    pounds. Log it?" (today it says "90 kilograms, not 20.41 kilograms?"). When the units match,
    it's as today: "90 pounds, not 9?".
- **Projection:** a pending `set_weight` is held in the unit it was sent; `workout_status` and a
  later `log_set` with no weight convert it to the lift's unit for their answer, as the phone will.

**Compatibility.** An older app sends no `unit`, so answers are as today. An older server never sees
it (the gate). Nothing stored changes: the finished session's sets already carry their own `unit`.

**Tests (server PR):**
- A snapshot with `unit` on a lift: answers say that lift in its unit, another lift in `units`.
- `current.unit` or `next.unit` disagreeing with its lift's entry: 400 `invalid_snapshot`.
- No `unit` anywhere: every answer is unchanged (pinned against today's templates).
- A spoken `log_set` in the other unit: the command carries it as said, and `say` has both figures
  once; the same unit says one figure.
- `set_next_weight` in the other unit: the same; the plausibility check runs in the lift's unit
  (90 kg against a 45 lb lift is caught; 20 kg against 45 lb isn't).
- The other-unit plausibility question reads "You said 20 kilograms, about 44 pounds. That's well
  above the planned 25 pounds. Log it?" for a spoken 20 kg on a lift planned at 25 lb, for `log_set`
  and `set_next_weight`; a same-unit one is unchanged ("90 pounds, not 9?").
- The first answer to an other-unit weight says "20 kilograms, that's about 44 pounds" (a whole
  number, never "logged as").
- A snapshot mixing lifts with and without `unit` is accepted.
- After the phone applies an other-unit `log_set`, the next answer starts with "Logged as" and the
  stored figure, once; a later answer doesn't repeat it; a same-unit set never gets it.
- A command or input with a unit outside the enum is refused.
- app-config answers `liveLiftUnit: true`.

## 3. `live-command`: what the connector appends

A new owner-scoped, append-only type in the `gym` area. **Only the connector creates one;** only the
app marks one.

| Field | Type | Rules |
|---|---|---|
| `clientId` | uuid | from the tool call. A repeat answers the first result |
| `grantId` | integer | the grant that wrote it |
| `sessionClientId` | uuid | the live session's, at the time |
| `kind` | `set_done`, `do_later`, or `undo` | an enum |
| `expectedSet` | `{ exerciseId, setIndex }` or null | for `set_done`: the set the server's projection (§5) said was next |
| `reps`, `weight`, `unit` | the `WorkoutSet` bounds | for `set_done` |
| `undoes` | the `clientId` of a command, or null | for `undo` |
| `at` | ISO datetime | **the server's time** when the command was received, never a client value. The app uses it as the set's `doneAt` and the rest's start, clamped to between the session's start and now |
| `status` | `pending`, `applied`, or `refused` | set by the app |
| `refusal` | `already_done`, `changed`, `session_closed`, `not_this_session`, `invalid`, or null | set by the app |

- **No free text anywhere.** It's validated with the shared schema before it's stored.
- **Kept 7 days,** then purged by the daily cron.
- **The app's endpoints** (an app session only):
  - `GET /api/me/live-commands?session=<sessionClientId>&status=pending`: the pending ones, oldest
    first, at most 50;
  - `POST /api/me/live-commands/:clientId/result { status, refusal? }`: marks one. It takes only
    the enums (any other key or value is 400), and the **first write wins**: a command that's
    already marked keeps its first result.
- **A revoked or downgraded grant's commands are never applied.** When a grant is revoked, or its
  `gym` level drops below `write`, its pending commands are marked `refused` with `invalid` on the
  server, so the pending list never returns them.

## 4. The app (App 1)

- **The flag:** the app publishes and polls only when `GET /api/app-config` answers
  **`liveCommands: true`**.
- **When it polls:** while a session is open, the app is in the foreground, and the last `PUT`
  answered `voice: true`:
  - every 5 seconds on the gym day screen;
  - once on every return to the foreground;
  - once before Finish.

  There's no push in P1: at the gym the phone is usually in a pocket, so "applied at the next
  foreground" is the normal case, and §5 covers what the agent hears meanwhile.
- **Every command is untrusted input.** Before applying one, the app checks:
  - its shape and bounds;
  - that `sessionClientId` is the open draft's;
  - that `expectedSet` exists and is still undone.

  Anything else is `refused` with a code. A bad command never crashes the app or blocks the others.
- **Applying:** in order, through the same draft functions as a tap.
  - **`set_done`:** ticks `expectedSet` with the given reps and weight. The weight is that set's own
    (#509). Without a weight, it's the set's planned weight. A weight in the other unit is converted
    and **may be snapped** to the lift's steps or plates, so "60 kg" on a pound plan is valid; it's
    `invalid` only outside the bounds. `doneAt` is the command's `at`, and the rest starts at `at`;
    if that rest is already over, it's skipped.
  - **`do_later`:** what "Do later" does: the current lift's remaining sets move to the end of the
    queue, still to do. (The gym day has no "Next". Skipping the rest of a lift stays a choice on the
    phone, because "skipped" feeds the review and the next plan.)
  - **`undo`:** unticks the set that the named command ticked, only if that set is unchanged since.
    Otherwise it's refused (`changed`). If both are still pending, they're applied in order, so the
    set ends up undone.
  - **Refusals:**
    - a set already done is `already_done`, so a set ticked on the phone is never counted twice;
    - a set swapped, removed or skipped since is `changed`.
- **Finish** polls once, applies, then saves and `DELETE`s the snapshot. Commands still pending
  after that are `refused` with `session_closed`. **Discard** refuses every pending command and
  `DELETE`s the snapshot too.
- **Sign-out** `DELETE`s the snapshot and refuses the session's pending commands. A different
  account signing in on the same phone never sees them, because the endpoints are owner-scoped
  and the draft is per account.
- **The phone's own Undo** (on the "added by voice" toast) unticks locally and republishes. The
  commands stay `applied`, and the projection then shows those sets as to do again.
- **What the user sees:**
  - a toast, "2 sets added by voice", with Undo;
  - a mic glyph on those set rows until the session ends;
  - ", logged by voice" in the row's spoken label.

  The tag is **on the device only** in P1 and isn't saved with the session.
- **Nothing safety-related is written by voice.** A command can't start a session, so the readiness
  gate and stop signs stay on the phone. A hurt report isn't a tool in P1: "my knee hurts" gets
  the readiness flow's own wording, pointing to the app ("You can note that in Nokaru."), checked
  against the health copy guide (#491 §10) in the server PR.

## 5. What the server answers: the projection

The phone may be in a pocket, so the tools never wait for it. The server works out a
**projection**: the latest fresh snapshot, with the still-`pending` commands applied in order by
a small pure function (`projectLive` in `@nokaru/shared`). Commands the phone **applied after that
snapshot was received** are replayed too: the phone's next `PUT` may have been refused as stale (409),
so the stored snapshot doesn't show them yet, and "next" would otherwise go back to a set the phone
already ticked (QA 1 on #803). The server records when each result was reported (`resultAt`), and
a snapshot received after it supersedes the replay. It works only on the snapshot's
`queue`, and never re-derives the gym day's order:
- `set_done` removes the first entry;
- `do_later` moves every entry of the first entry's exercise to the end;
- `undo` puts its set back at the front, **unless it's already in the queue** (the phone's own Undo
  may have unticked it first), so a set is never queued twice.
- `expectedSet` for a new `set_done` comes from the projection. So "done" twice in a row logs set 2
  and then set 3, even before the phone has caught up.
- A tool's answer says whether the phone has caught up. If it hasn't: "Saved. Your phone will show
  it when you open Nokaru."
- Refusals the app has made since the grant's last call are reported once, in the next answer:
  "Your phone already had set 3, so I didn't add another."

## 6. The tools

They're on a **separate connector** (§7; on the main connector from 1.9, [`mcp-one-connector.md`](mcp-one-connector.md)), and each needs `gym: write` (`workout_status`: `gym: read` on the gym connector; `gym: write` on the main connector, as presence data).

| Tool | Input | Does | Annotations |
|---|---|---|---|
| `workout_status` | `{}` | what's now and what's next, from the projection | read-only |
| `log_set` | `{ clientId, reps, weight?, unit?, confirm? }` | appends `set_done` for the projection's current set. A missing `weight` is the planned weight, and a missing `unit` is the user's | `readOnlyHint: false`, `destructiveHint: false`, `idempotentHint: true` |
| `do_later` | `{ clientId }` | appends `do_later`: "Moved leg press to later." | `readOnlyHint: false`, `destructiveHint: false`, `idempotentHint: true` |
| `undo_last` | `{ clientId }` | appends `undo` for this grant's last `set_done` (§8) | `readOnlyHint: false`, `destructiveHint: false`, `idempotentHint: true` |

- **There's no `sessionId` and no exercise argument.** A command goes only to the open live session's
  projected set (Security on #517). "Not this exercise" is done in the app.
- **A plausibility check, `confirm`** (Research §4; Security: a usability check, not a security
  control):
  - `log_set` answers **`needs_confirmation`**, and writes nothing, when:
    - the weight is 25% or more away from the planned weight, except below it on a set sent with
      `tag: drop` (#1033, mcp-voice-control.md §13);
    - the reps are outside 1–30;
    - the weight is a tenfold slip of the plan, such as 9 for 90.
  - Its `say` reads the values back ("90 pounds, not 9?"). Calling again with `confirm: true` logs
    it.
- **Repeats:** the same `clientId` answers the first result. A voice client may also retry with a
  fresh id, so a `log_set` with the same reps and weight as this grant's last `set_done`, within
  60 seconds, **writes nothing and answers `needs_confirmation`**: "You logged 8 at 60 pounds a
  moment ago. Log another set?" Calling again with `confirm: true` logs it. So a retry never
  doubles a set, and a real second set with the same numbers is never swallowed (QA 3 on #517).
- **Every answer** has `say`, one or two sentences in the user's units with no tables, built from
  **server templates**, plus structured fields: `{ say, status, current, next, pendingOnPhone }`.
  For example:
  - "Goblet squat, set 2 of 3: 8 at 60 pounds. Rest 90 seconds. Next: set 3."
  - "That was the last set of goblet squat. Next: dumbbell row, 3 sets of 10 at 25 pounds.";
  - "Moved goblet squat to later. Next: dumbbell row, 3 sets of 10 at 25 pounds."
  - "You're not in a workout. Start it in the app first."
- **"Next: <lift>, N sets of R at W"** counts the lift's working sets and takes R and W from its first
  queued working set, with any `set_next_weight`. It never names a warm-up, and only a lift with no
  working set left falls back to the set in hand (QA 1 on #792).
- **`all_done`** says "Every set is done…" only when no working set is left (mcp-voice-control.md §4).
  When nothing is queued but working sets are still open on the phone, skipped or held there, it
  says so with the count instead: "There's nothing left for me to log, but 18 sets are still open in
  the app (skipped or waiting there). Finish them or end the workout on your phone." (QA 1 on #792)
- **Exercise names** come from the library's own names. A user exercise is "this exercise". No user
  text is ever put into `say`.
- **Server time:** each tool is one indexed read of the snapshot plus the pending commands, and at
  most one insert. The target is well under 300 ms.

## 7. A separate grant for voice

> **Superseded in 1.9 ([`mcp-one-connector.md`](mcp-one-connector.md)):**
> - The four tools move to the main connector under `gym: write`, with every limit in §6 and §8.
> - This connector takes no new grants. Its existing grants work until the cutoff (30 days after
>   the 1.9 app release), and their write isn't carried over.

- **A second connector**, "Nokaru gym" at `/api/fitness/gym/mcp`. It's its own OAuth resource, so a
  token for one connector is refused at the other (tokens are already bound to their resource).
  - It serves only the four tools in §6.
  - The user adds it to Claude separately, and its grant appears in the app's list on its own and
    is revoked there on its own.
  - The main connector doesn't get these tools.
- **Its consent screen:**
  - **names it:** "Nokaru gym: log sets by voice during a workout";
  - **lists what it can do:** "see the workout you have open now (whether you're working out, the
    exercise and set), and log sets in it, move a lift to later, or undo the last set it logged";
  - **says what it can't do:** "It can't see or change anything else: meals, weights, health data
    or your account."
- **Its areas: only `gym`, enforced by the server.** A grant on this resource holds only `gym`,
  whatever the consent form or a later `PATCH` posts. Any other area is dropped, and a test checks
  it. Each connector serves only its own tools: the main connector never lists or runs the gym
  tools, and the gym connector never lists or runs the others.
- **M7's rules apply unchanged:** the consented ceiling, downgrades in the app, and step-up for a
  raise.
- **`gym: write` exists only on the gym resource** (QA 3 on #520):
  - the highest level is **per resource**: `gym` is `write` on the gym connector and stays `read` on
    the main connector, so the main connector's Advanced screen never offers gym write and its
    "Read & write all" preset never grants it;
  - `NOT_IN_LEGACY` (a list of areas) is **unchanged**: a legacy grant keeps reading gym, and a
    test checks it. Legacy grants only ever get `read`;
  - it defaults to none on the gym connector;
  - it needs this new consent wording version (`draft-C-gym-voice-…`), so no existing grant widens;
  - `live-session` and `live-command` are in `CONSENT_GATED_UIDS`, readable only on that wording.

## 8. Limits and undo

- **`undo_last`** (Security's conditions):
  - it reverts only a `set_done` from **the same grant**, under 10 minutes old, in the **open** live
    session;
  - it never reverts a set ticked on the phone, a finished session, or an `undo` (one level only:
    `nothing_to_undo`);
  - it targets this grant's last `set_done` that's **pending or applied**. One the phone refused
    (`already_done`, `changed`) is skipped, and if none is left in the window it answers
    `nothing_to_undo`. So it never queues an undo the phone can only refuse;
  - the app refuses it (`changed`) if that set changed since;
  - it's idempotent by `clientId` and counts against the cap below;
  - its audit row names the command it reverted.
- **Caps** for live commands, separate from M7's general write caps (refusals count, as in M7):
  - **150 a day** per grant, and **300 a day** per user across grants;
  - **20 a minute** per grant;
  - **50 pending** per session;
  - **none without an open, fresh snapshot**: "You're not in a workout…", which still counts.

  Every attempt that passes the area check counts, as in M7, **including a `needs_confirmation`
  answer**: it writes nothing, but it's an attempt, so a confirmed set counts twice. 150 a day leaves
  room for that (a long session is about 30 sets).

  Each answer is a sayable error, never a value: "That's the limit for now. Log the rest in the
  app."
- **The audit:** every command writes an `mcp-audit` row: grant, tool, `live_command` and its
  `clientId`, the result, and the time. **No numbers and no exercise.**
- **"Recent changes by Claude"** (§8a) lists them: a release condition (Security on #545).

## 8a. Live commands in "Recent changes by Claude"

Security's condition on #545, which must land before the app release that publishes snapshots ships:
the user sees what the voice connector did, in the same list as Claude's other changes
([`mcp-write.md`](mcp-write.md) requirement 22).

- **One row per command.** Every live command the server stores also writes an `mcp-change` row:
  - `type: "gym"` (a new value);
  - `tool`: `log_set`, `do_later` or `undo_last`;
  - the grant and the time;
  - `entryDocumentId`: the command's `clientId`.

  There's **no snapshot**: a live command never changes a stored record, so there's nothing to
  restore. The 30-day purge covers these rows like the others.
- **The row keeps the command's last status** (QA 3 on #547). Commands are purged at 7 days, but
  change rows live 30, so the row carries a `liveStatus` copy:
  - it's set to `pending` when the row is written;
  - it's updated in the same write whenever the command's status changes: the phone's result, or
    the server refusing it (takeover, `session_closed`, a dead grant);
  - so on days 8–30 the list still shows `applied` or `refused`;
  - a command purged while still `pending`, so never settled, has its row's `liveStatus` set to
    `null` at the purge: unknown.
- **The list:** `GET /api/me/claude-changes` returns gym items **only when the app asks** with
  `?include=gym`. Older apps parse `type` as `meal`, `weight` or `day_off` only, so an unrequested
  gym item would break their list.
  - `include` accepts only the literal `gym` (Security on #547): any other value is 400.
  - **Without it, gym rows are left out in the query itself, before the page of 50 is cut**
    (QA 3), so an older app never gets a short or empty page after a long voice session. A gym item has the usual shape, `{ id, at, tool, type,
  documentId, clientId, byClient, undoable, undoneAt }`:
  - `type: "gym"`;
  - `documentId: null`;
  - `clientId`: the command's `clientId`;
  - `undoable: false` and `undoneAt: null`, always;
  - plus **`live: { sessionClientId, status }`**, where `status` is the command's `pending`,
    `applied` or `refused` (from the row's `liveStatus`, so it survives the command's purge), or
    `null` when it was purged unsettled. So the app can show "logged by voice" next to the set, or
    "your phone already had it".

  There are still no numbers, no exercise and no text. The paging is unchanged (`?before`, at most
  50), and gym items page with the rest.
- **Undo:** never through `POST /api/me/claude-changes/:id/undo` (a gym item answers 404 there). The
  app undoes a voice-logged set by unticking it while the session is open, the toast's Undo (§4).
  After Finish, the session is an ordinary saved session, edited in the app.
- **Tests:**
  - a gym item appears only with `?include=gym`, with the fields above and no values;
  - `include` with any other value is 400;
  - it pages with meal items;
  - without `include`, 60 gym rows newer than 5 meal rows still give a first page with the 5 meals
    (filtered in the query);
  - the status survives the command's purge (`applied` on day 10), and a purged `pending` reads
    `null`;
  - undo on it is 404;
  - the purge;
  - an older-app request (no `include`) never sees one.

## 9. Compatibility, export and privacy

- **The flag:** `liveCommands: true` in app-config (a literal `true`, COMMON §3).
- **Older apps:** they don't publish, so the tools answer "Start the workout in the app first." The
  finished session's shape is unchanged.
- **Older servers:** without the flag, the app never publishes or polls.
- **The account:**
  - both types are in `OWNED_UIDS`, so they're removed with the account;
  - they're **not in the export** ([export.md](export.md) §3, `excluded.live_gym`), because
    they're transient (a snapshot closes within hours, and commands go after 7 days). The export
    already has the finished session.
- **Privacy page (Site, before P1 ships):** a line saying a connected assistant, if allowed, can log
  sets in an open workout and can see whether you're working out right now.

## 10. Tests

- **Shared:**
  - `LiveSnapshot` and the command shapes, with their bounds;
  - `projectLive` on the queue: `set_done` pops, `do_later` moves a lift's entries to the end, `undo` puts a set back at the front, in order;
  - the plausibility check, including its edges (25%, a tenfold slip, reps 0 and 31).
- **Server:**
  - the endpoints are app-only: an MCP token gets 401, and another user's rows are never returned;
  - `version` going backwards is 409, and an equal one is 200;
  - the newest session takes over: a later `openedAt` replaces the snapshot and refuses the old
    session's pending commands with `not_this_session` (reported in the next answer); an earlier
    or equal one is 409;
  - `undo_last` skips a refused `set_done`, and `projectLive` never queues a set twice;
  - a legacy grant still reads gym; the main connector never offers or grants gym write;
  - the 3-hour staleness;
  - the tools: the projection with commands pending, idempotent `clientId`, the 60-second repeat
    rule asking for confirmation (never merging), `needs_confirmation` and `confirm`, and `undo_last` under every one of its conditions;
  - every cap, including "no open session" and 50 pending;
  - a token for the main connector refused at the gym connector, and the reverse;
  - `gym: write` absent from every existing grant, and both types readable only on the new wording;
  - no user text in `say`, and no values in an audit row;
  - the purge, the account deletion, and their absence from the export;
  - the flag.
- **Server, from Security's review:**
  - a grant on the gym resource holds only `gym`, whatever is posted; each connector lists and runs
    only its own tools;
  - a revoked or downgraded grant's pending commands are never returned or applied;
  - `at` is the server's time; an `exerciseId` outside the closed set is 400;
  - the result endpoint takes only the enums, and the first write wins;
  - `version` is per session: a new `sessionClientId` starting at 0 is accepted.
- **Concurrency, on Postgres** (QA 3 runs these against the server PR):
  - one live-session per owner (unique);
  - two racing `PUT`s: the version and takeover checks are one conditional update, so one wins;
  - first-write-wins on a result is `UPDATE … WHERE status = 'pending'`;
  - the 50-pending, 20-a-minute and daily caps hold under parallel calls.
- **App (App 1):**
  - a malformed command, the wrong session, an already-done set and an out-of-range number are each
    refused without a crash;
  - sign-out, and a different account on the same phone;
  - `at` clamped to the session;
  - `doneAt` and the rest from `at`;
  - Finish and discard;
  - polling only with `voice: true`.

## 11. Order

1. This contract, with QA 3, Security and App 1.
2. **Shared:** the shapes, `projectLive` and the plausibility check.
3. **Server:**
   - the two types and their endpoints;
   - the gym connector with its consent wording and the area level;
   - the tools, caps and audit;
   - the flag.
4. **The app** (App 1): publishing, polling, applying, the toast and the glyph.
5. **The privacy page** (Site), live before the release.

## 12. Design review

1. **What the server can't tell apart:** a set the user ticked on the phone from one the agent asked
   for, while the phone is offline. It doesn't need to: the phone is the only writer and refuses a
   command for a set that's already done, and the agent hears about it on its next call.
2. **Older apps:** they never publish, so voice logging is off for them, with a clear answer. Nothing
   about their sessions changes.
3. **Offline:** commands wait on the server, and the phone applies them when it's next in the
   foreground. The agent answers from the projection meanwhile. The phone's own logging never waits
   on the server.
4. **Abuse:**
   - the separate grant;
   - creates only;
   - an undo limited to the same grant, 10 minutes and one level;
   - per-grant, per-user and per-minute caps, plus 50 pending;
   - no free text;
   - commands are untrusted input on the phone.
5. **Privacy:**
   - the snapshot is ids and numbers only, but "whether you're working out now" is presence data,
     and the gym connector's consent screen and the privacy page say so. Only that connector's
     grants can read it;
   - nothing is logged with values;
   - both types go with the account, and they're not in the export because they're transient.
