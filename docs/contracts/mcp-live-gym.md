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
| `version` | integer ≥ 0 | +1 on every publish. The server refuses a lower one (409 `stale_snapshot`) |
| `units` | `lb` or `kg` | the user's |
| `current` | object or null | the set to do next (below); null when every set is done |
| `next` | object or null | the next exercise: `{ exerciseId, sets, reps, weight }` |
| `restEndsAt` | ISO datetime or null | when the running rest ends |
| `exercises` | array, at most 12 | each `{ exerciseId, sets: [{ setIndex, warmup, reps, weight, done }] }`, at most 20 sets each, warm-up rows included |

- **`current`** is `{ exerciseId, setIndex, warmup, setNo, setsInExercise, reps, weight }`:
  - the planned values in the user's unit, as the app shows them;
  - `setNo` counts working sets only ("set 2 of 3"), and a warm-up reads as "warm-up 1".
- **Only ids and numbers.** There's no gym name, no location, no notes and no free text. An
  exercise outside the library is `exerciseId: "user"`, and the tools call it "this exercise".
- **The shapes are shared** (`LiveSnapshot` in `@nokaru/shared`), with the bounds of `WorkoutSet`:
  reps 0–50, weight 0–2000, the unit enum, `setIndex` below 60.
- **Endpoints:** for the app only (an app session; an MCP token is 401):
  - `PUT /api/me/live-session`: creates or replaces it;
  - `DELETE /api/me/live-session`: called at Finish, at discard and at sign-out.
- **The PUT answers `{ voice: true | false }`:** true when the user holds a live grant with
  `gym: write`. The app polls (§4) only then.
- **Stale:** a snapshot not updated for **3 hours** reads as closed, everywhere.
- **Only one phone publishes:** a `PUT` with another `sessionClientId`, while a fresh snapshot is
  held, is 409 `held_by_other_session`. A phone that opened no session never publishes.

## 3. `live-command`: what the connector appends

A new owner-scoped, append-only type in the `gym` area. **Only the connector creates one;** only the
app marks one.

| Field | Type | Rules |
|---|---|---|
| `clientId` | uuid | from the tool call. A repeat answers the first result |
| `grantId` | integer | the grant that wrote it |
| `sessionClientId` | uuid | the live session's, at the time |
| `kind` | `set_done`, `next_exercise`, or `undo` | an enum |
| `expectedSet` | `{ exerciseId, setIndex }` or null | for `set_done`: the set the server's projection (§5) said was next |
| `reps`, `weight`, `unit` | the `WorkoutSet` bounds | for `set_done` |
| `undoes` | the `clientId` of a command, or null | for `undo` |
| `at` | ISO datetime | when the connector received it. The app uses it as the set's `doneAt` and the rest's start |
| `status` | `pending`, `applied`, or `refused` | set by the app |
| `refusal` | `already_done`, `changed`, `session_closed`, `not_this_session`, `invalid`, or null | set by the app |

- **No free text anywhere.** It's validated with the shared schema before it's stored.
- **Kept 7 days,** then purged by the daily cron.
- **The app's endpoints** (an app session only):
  - `GET /api/me/live-commands?session=<sessionClientId>&status=pending`: the pending ones, oldest
    first, at most 50;
  - `POST /api/me/live-commands/:clientId/result { status, refusal? }`: marks one. A command that's
    already marked keeps its first result.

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
    (#509). `doneAt` is the command's `at`, and the rest starts at `at`; if that rest is already
    over, it's skipped.
  - **`next_exercise`:** what "Next" does.
  - **`undo`:** unticks the set that the named command ticked, only if that set is unchanged since.
    Otherwise it's refused (`changed`).
  - **Refusals:**
    - a set already done is `already_done`, so a set ticked on the phone is never counted twice;
    - a set swapped, removed or skipped since is `changed`.
- **Finish** polls once, applies, then saves and `DELETE`s the snapshot. Commands still pending
  after that are `refused` with `session_closed`. **Discard** refuses every pending command.
- **What the user sees:**
  - a toast, "2 sets added by voice", with Undo;
  - a mic glyph on those set rows until the session ends;
  - ", logged by voice" in the row's spoken label.

  The tag is **on the device only** in P1 and isn't saved with the session.
- **Nothing safety-related is written by voice.** A command can't start a session, so the readiness
  gate and stop signs stay on the phone. A hurt report isn't a tool in P1: "my knee hurts" gets
  "Open Nokaru to log that. If it's sharp or doesn't ease, stop."

## 5. What the server answers: the projection

The phone may be in a pocket, so the tools never wait for it. The server works out a
**projection**: the latest fresh snapshot, with the still-`pending` commands applied in order by
the same pure function as the app (`projectLive` in `@nokaru/shared`).
- `expectedSet` for a new `set_done` comes from the projection. So "done" twice in a row logs set 2
  and then set 3, even before the phone has caught up.
- A tool's answer says whether the phone has caught up. If it hasn't: "Saved. Your phone will show
  it when you open Nokaru."
- Refusals the app has made since the grant's last call are reported once, in the next answer:
  "Your phone already had set 3, so I didn't add another."

## 6. The tools

They're on a **separate connector** (§7), and each needs `gym: write` (`workout_status`: `gym: read`).

| Tool | Input | Does | Annotations |
|---|---|---|---|
| `workout_status` | `{}` | what's now and what's next, from the projection | read-only |
| `log_set` | `{ clientId, reps, weight?, unit?, confirm? }` | appends `set_done` for the projection's current set. A missing `weight` is the planned weight, and a missing `unit` is the user's | `destructiveHint: false`, `idempotentHint: true` |
| `next_exercise` | `{ clientId }` | appends `next_exercise` | `destructiveHint: false`, `idempotentHint: true` |
| `undo_last` | `{ clientId }` | appends `undo` for this grant's last `set_done` (§8) | `destructiveHint: false`, `idempotentHint: true` |

- **There's no `sessionId` and no exercise argument.** A command goes only to the open live session's
  projected set (Security on #517). "Not this exercise" is done in the app.
- **A plausibility check, `confirm`** (Research §4; Security: a usability check, not a security
  control):
  - `log_set` answers **`needs_confirmation`**, and writes nothing, when:
    - the weight is 25% or more away from the planned weight;
    - the reps are outside 1–30;
    - the weight is a tenfold slip of the plan, such as 9 for 90.
  - Its `say` reads the values back ("90 pounds, not 9?"). Calling again with `confirm: true` logs
    it.
- **Repeats:** the same `clientId` answers the first result. A `log_set` with the same reps and
  weight as this grant's last command, within 60 seconds, answers that command as well, because a
  voice client may retry with a fresh id.
- **Every answer** has `say`, one or two sentences in the user's units with no tables, built from
  **server templates**, plus structured fields: `{ say, status, current, next, pendingOnPhone }`.
  For example:
  - "Goblet squat, set 2 of 3: 8 at 60 pounds. Rest 90 seconds. Next: set 3."
  - "That was the last set of goblet squat. Next: dumbbell row, 3 sets of 10 at 25 pounds."
  - "You're not in a workout. Start it in the app first."
- **Exercise names** come from the library's own names. A user exercise is "this exercise". No user
  text is ever put into `say`.
- **Server time:** each tool is one indexed read of the snapshot plus the pending commands, and at
  most one insert. The target is well under 300 ms.

## 7. A separate grant for voice

- **A second connector**, "Nokaru gym" at `/api/fitness/gym/mcp`. It's its own OAuth resource, so a
  token for one connector is refused at the other (tokens are already bound to their resource).
  - It serves only the four tools in §6.
  - The user adds it to Claude separately, and its grant appears in the app's list on its own and
    is revoked there on its own.
  - The main connector doesn't get these tools.
- **Its consent screen:**
  - **names it:** "Nokaru gym: log sets by voice during a workout";
  - **lists what it can do:** "see the workout you have open now (whether you're working out, the
    exercise and set), and log sets in it, move to the next exercise, or undo the last set it
    logged";
  - **says what it can't do:** "It can't see or change anything else: meals, weights, health data
    or your account."
- **Its areas:** only `gym`, at `read` or `write`. `gym: write` is a new level:
  - it's in `NOT_IN_LEGACY` and defaults to none;
  - it needs this new consent wording version (`draft-C-gym-voice-…`), so no existing grant widens;
  - `live-session` and `live-command` are in `CONSENT_GATED_UIDS`, readable only on that wording.

## 8. Limits and undo

- **`undo_last`** (Security's conditions):
  - it reverts only a `set_done` from **the same grant**, under 10 minutes old, in the **open** live
    session;
  - it never reverts a set ticked on the phone, a finished session, or an `undo` (one level only:
    `nothing_to_undo`);
  - the app refuses it (`changed`) if that set changed since;
  - it's idempotent by `clientId` and counts against the cap below;
  - its audit row names the command it reverted.
- **Caps** for live commands, separate from M7's general write caps (refusals count, as in M7):
  - **150 a day** per grant, and **300 a day** per user across grants;
  - **20 a minute** per grant;
  - **50 pending** per session;
  - **none without an open, fresh snapshot**: "You're not in a workout…", which still counts.

  Each answer is a sayable error, never a value: "That's the limit for now. Log the rest in the
  app."
- **The audit:** every command writes an `mcp-audit` row: grant, tool, `live_command` and its
  `clientId`, the result, and the time. **No numbers and no exercise.** "Recent changes by Claude"
  lists them as "Logged a set by voice", undone in the app by unticking.

## 9. Compatibility, export and privacy

- **The flag:** `liveCommands: true` in app-config (a literal `true`, COMMON §3).
- **Older apps:** they don't publish, so the tools answer "Start the workout in the app first." The
  finished session's shape is unchanged.
- **Older servers:** without the flag, the app never publishes or polls.
- **The account:**
  - both types are in `OWNED_UIDS`, so they're removed with the account;
  - they're **not in the export**, because they're transient (a snapshot closes within hours, and
    commands go after 7 days). The export already has the finished session.
- **Privacy page (Site, before P1 ships):** a line saying a connected assistant, if allowed, can log
  sets in an open workout and can see whether you're working out right now.

## 10. Tests

- **Shared:**
  - `LiveSnapshot` and the command shapes, with their bounds;
  - `projectLive` applies `set_done`, `next_exercise` and `undo` in order;
  - the plausibility check, including its edges (25%, a tenfold slip, reps 0 and 31).
- **Server:**
  - the endpoints are app-only: an MCP token gets 401, and another user's rows are never returned;
  - `version` going backwards is 409, and so is a `PUT` from another session while the held one is
    fresh;
  - the 3-hour staleness;
  - the tools: the projection with commands pending, idempotent `clientId`, the 60-second repeat
    rule, `needs_confirmation` and `confirm`, and `undo_last` under every one of its conditions;
  - every cap, including "no open session" and 50 pending;
  - a token for the main connector refused at the gym connector, and the reverse;
  - `gym: write` absent from every existing grant, and both types readable only on the new wording;
  - no user text in `say`, and no values in an audit row;
  - the purge, the account deletion, and their absence from the export;
  - the flag.
- **App (App 1):**
  - a malformed command, the wrong session, an already-done set and an out-of-range number are each
    refused without a crash;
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
