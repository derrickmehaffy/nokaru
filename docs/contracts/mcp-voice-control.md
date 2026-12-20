# More voice control through the connector (one connector, part 2)

**Status: agreed on #778** (Security GO, QA APPROVED). Folded into it there:
- App 1's answers;
- QA 3's races;
- Security's NO-GO conditions and the PM's ruling on them.

Shared and server: the server PR after #778. The app follows (App 1, after #775).

This is the follow-up promised in [`mcp-one-connector.md`](mcp-one-connector.md) §8. Today, by voice, the user can:
- log a set;
- move a lift to later;
- undo the last set.

This contract adds five tools:
- start a workout;
- end it;
- skip a lift;
- change the next weight;
- add a lift from the library.

It also adds one read tool, which finds a library lift by name.

Every rule of [`mcp-live-gym.md`](mcp-live-gym.md) still applies unless a section here says otherwise:
- the phone is the only writer;
- commands are untrusted input;
- the projection;
- idempotent `clientId`;
- the caps, the audit and "Recent changes by Claude".

The same holds for [`mcp-write.md`](mcp-write.md) (M7). The tools are on the main connector under `gym: write`, like the four live tools since 1.9.

## 1. What changes, in one table

| Tool | What it appends | Confirmed first? | What the phone does |
|---|---|---|---|
| `start_workout` | a **start request** (§3), not a command | no | offers Start the next time it's opened |
| `end_workout` | `finish` | **yes**, always; **refused while working sets are left** (§4) | what End workout does (§4) |
| `skip_lift` | `skip_lift` | **yes**, always; `undo_last` reverts it (§5) | what Skip does for the current lift (§5) |
| `set_next_weight` | `set_weight` | only when implausible | sets the weight of the current lift's undone working sets (§6) |
| `add_lift` | `add_lift` | no; **never a gated lift** (§7) | what "Add a lift" does with that id (§7) |
| `find_lift` | nothing (read) | — | — (§7) |

Each new command kind needs an app that applies it, so the snapshot says which kinds it takes (§2).
An app that can't apply a kind never gets one: the tool answers "Update Nokaru to do that by voice",
and writes nothing.

## 2. The snapshot: additions

`LiveSnapshot` (shared) gains these optional fields. An older app omits them, and the server reads that as "none".

| Field | Type | Rules |
|---|---|---|
| `accepts` | array of command kinds | the kinds this app applies, beyond the three every app applies (`set_done`, `do_later`, `undo`). The enum is `finish`, `skip_lift`, `set_weight` and `add_lift`. Unknown values are 400. Missing means `[]`. It's **fixed per app build** (App 1): what this app can apply, never per-lift state |
| `added` | integer 0–8 | how many lifts were added this session (the app's `MAX_ADDED_LIFTS` is 8), so `add_lift` can refuse at the cap before queueing |
| `exercises[].added` | `true`, optional | on an added lift's entry, so voice can say "deadlift (added)" |
| `exercises[].skipped` | `true`, optional | skipped today |
| `exercises[].notSetUp` | `true`, optional | a kept lift this gym's equipment can't do: skipped unless the user does it anyway, which clears it. Voice says "not set up at this gym", never the gym's name |

Two existing bounds change, and both changes are backward compatible:
- **`LiveExerciseId` takes catalogue ids too.** Today it takes a plan exercise or a swap; anything else is `"user"`. So a lift added from the library reads as "this exercise" today. With this change, it reads by its library name. An older app keeps sending `"user"` for those lifts, and that stays valid.
- **`LIVE_MAX_EXERCISES` goes from 12 to 14.** That's 6 plan slots plus 8 added lifts. An older app still cuts at 12, which stays valid. The app guarantees an added id is never a plan slot id and never twice in a session (#768), so ids are unique in the snapshot.

Today the snapshot lists only the plan slots. With `accepts` set, the app lists added lifts too, in `exercises` and `queue` (App 1, after #775).

**Training plans** ([`training-plans.md`](training-plans.md) §8, server PR 3, additive):
- `customPlan`: `true`, optional. The session runs a custom plan, so its plan lifts are the day's,
  not the built-in slots. Only an app that saw `trainingPlans` sends it.
- **`LIVE_MAX_EXERCISES` goes from 14 to 22:** a custom plan's largest day (14 lifts) plus 8 added.
  An older app still cuts at 14, which stays valid.
- In a `customPlan` session:
  - `skip_lift` and `end_workout` count the day's lifts as plan lifts: every `exercises[]` entry
    without `added`, as today;
  - `add_lift` refuses a lift already in the session (snapshot or pending), as today, but not a
    built-in slot id that isn't in today's day (server PR 4).

## 3. `start_workout`: a start request

The server has no push channel, and there's no open session to send a command to. So "start" is a request the phone picks up the next time it's opened. A start by voice must never skip the readiness check, the stop signs or the gym choice.

- **The tool:**
  - Input: `{ clientId, repeat? }`. `repeat: true` asks for "repeat last workout". Without it, the request is for the planned session.
  - With a fresh snapshot open, it answers `already_in_workout` and writes nothing.
  - Otherwise it stores the request and answers: "Open Nokaru and tap Start. It'll be ready for you."
- **A new owner-scoped type, `live-start-request`,** in the `gym` area. There's at most one per user (unique on the owner).

  | Field | Type |
  |---|---|
  | `clientId` | uuid |
  | `grantId` | integer |
  | `kind` | `planned` or `repeat` |
  | `at` | ISO datetime, server time |
  | `expiresAt` | `at` + 30 minutes |

  A new request replaces the old one.
- **One per user, by the owner lock** (QA 3). `owner` is a relation, so there's no column for a unique index. So the replace runs under the owner lock, local plus shared in-transaction, as kept lifts do. Two racing calls leave exactly one row.
- **Opening a session clears it** (QA 3). A snapshot `PUT` that opens a session, meaning a new `sessionClientId`, deletes the user's start request in the same transaction, under the same lock. And `start_workout` re-checks for a fresh snapshot under that lock before it stores. So a session opened in between never leaves a stale card behind.
- **A dead or lowered grant's request stops showing** (QA 3). The GET answers 404 when the request's grant is revoked, or its `gym` level is below `write`. That's the same rule as the live commands (`liveWriteGrantIds`).
- **Repeats** (QA 3). The same `clientId` answers its first result from the audit row, and stores nothing. So a retry of an older request never brings it back after a newer one replaced it.
- **Expiry:** a request has expired when `now >= expiresAt`. A GET at that moment, or one racing the cron delete, answers 404 and never throws.
- **The app's endpoints** (an app session only; an MCP token gets 401):
  - `GET /api/me/live-start-request`: the live request, or 404 when there's none or it has expired;
  - `DELETE /api/me/live-start-request?clientId=<id>`: called when the user acts on it, either way. It deletes only that request, so a newer one stored meanwhile stays (QA 3). A missing or different `clientId` deletes nothing and answers 204.
- **The app** asks for it when it comes to the foreground with no session open, and only with `voiceControl: true` (§9). If there's one, the gym tab shows a card: "Claude asked to start your workout. Start?" One button, then the normal Start flow, readiness check included. Dismissing the card deletes the request. Nothing ever starts without that tap.
- **What the agent hears after.** The request isn't a command, so it isn't applied or refused. Once a snapshot opens, the next `workout_status` reports the open workout as usual.
- **Kept:** the row is gone once it's used, dismissed or expired. The daily cron deletes expired rows.

## 4. `end_workout`

- **Input:** `{ clientId, confirm? }`.
- **Refused while working sets are left** (Security and the PM on #778). The agent's second call isn't the user's confirmation, and a voice finish has no one-tap undo on the phone. So with any working set left in the projection, it answers `sets_left` with the count, and writes nothing: "You have 4 sets left. End the workout on your phone, or finish them first." Warm-ups don't count.
  - **Counted from `exercises`, not only `queue`** (App 1 and the PM, on #790). A working set is left when it is undone and not a warm-up. That covers a lift the phone holds out of `queue`, such as an added barbell lift waiting for its tier note on a caution or refer day, which the phone would refuse to finish over. Sets in the projected `queue` count too, so a set put back by an undo counts again. Not counted:
    - a lift flagged `skipped` or `notSetUp` on the phone, unless a voice skip took it out (below);
    - a set a pending `set_done` ticks;
    - an added lift whose latest `add_lift` has an undo, while none of its sets is done. Once a set is ticked (a warm-up too), the phone refuses that undo, so the lift still counts (App 1 on #793). A later add puts the lift back, so it counts again (Security on #793).
  - **Skipped by voice still counts as left** (QA 3). The undone working sets of a lift that a voice `skip_lift` took out are counted. That covers every `skip_lift` in this session, from any grant, pending or applied, and not undone. Once the phone applies a skip of a plan slot, it stops listing the slot in `exercises`. So the server keeps the lift's undone working sets on the `skip_lift` row (`skippedSets`, set when the skip is appended, server-only and never sent to the phone), and counts them until the skip is undone (QA 3 on #793). The rules (Security and the PM):
    - a skip the phone refused never counts its kept sets;
    - a kept set stops counting once the current snapshot shows it done, or a pending `set_done` ticks it, because an Undo on the phone's skip toast never reaches the server;
    - kept sets are whole live set keys from the validated snapshot (0 to 59, the shared SetIndex), at most 20 per lift, never free text, read back the same way, and purged with the row after 7 days;
    - kept sets merge with the snapshot's by lift and set index, so a lift that's back is counted once.
    - kept sets count only while the skip's plan slot isn't listed again in `exercises` without `skipped` under any of its lifts (the slot's exercise or a swap). Once the slot is back, by a swap re-pick, a gym change or a toast Undo, its sets count from the snapshot instead (the PM and App 1 on #799). Otherwise an agent could skip each remaining lift and then end, which is the early end this refusal keeps on the phone, and it would make the skips permanent. After a voice skip, the workout is ended on the phone.
  - This lifts only when the phone can undo a voice finish (Recent changes reopens today's session). That would be its own contract change.
- **With no working set left,** without `confirm: true`, it answers `needs_confirmation`: "You've done every set. End the workout?" With `confirm: true`, it appends `finish`.
- **Under the live lock** (QA 3): the sets-left check, the "finish already pending" check and the append are one step. Every other live tool checks "finish pending" under the same lock. So a `log_set` racing a confirmed `end_workout` is either before `finish`, and applied, or refused up front. It's never answered "Logged" and then refused `session_closed`.
- **The phone applies `finish`** the way End workout works after the user has answered its "sets left" sheet with End (its only ask, App 1):
  - it applies every command pending before the `finish` first, as End workout's own poll does;
  - **a running cardio timer** (warm-up or finisher) is stopped and credited for its elapsed minutes, as the timer's own Stop does. (A tap on End workout drops it today; App 1 changes both to credit it.)
  - an open rest just ends;
  - it saves the session, leaving the remaining sets not done;
  - then it `DELETE`s the snapshot.

  Any command after `finish` is refused `session_closed`. The summary shows the next time the app is opened.
- **Projection:** once `finish` is pending, the projection reads as closed. Every later tool answers "You've ended the workout. Your phone will save it when you open Nokaru." `start_workout` still works.
- **`undo_last` can't undo a `finish`.** Its window covers `set_done`, `skip_lift` and `add_lift` (§5, §7). Once `finish` is pending it answers "You've ended the workout", not `nothing_to_undo` (QA 3). A finished session is edited in the app.

## 5. `skip_lift`

- **Input:** `{ clientId, confirm? }`. It always acts on the projection's current lift; there's no exercise argument. "Not this exercise" stays on the phone.
- **A lift outside the library** (`"user"`) has no closed id to name it by, so `skip_lift` and `set_next_weight` answer `on_phone` for it ("Skip this exercise on your phone") and write nothing (server PR).
- **Without `confirm: true`,** it always answers `needs_confirmation`: "Skip leg press for today? It counts as skipped in your plan." A skip feeds the review and the next plan, so it's never a single word.
- **With it,** it appends `skip_lift` with `expectedExercise`, the current lift's `exerciseId`.
- **The phone** does what Skip does for that lift:
  - a plan slot gets `skipForSession`;
  - an added lift gets `skipAddedLift(on)`.
- **Not after a working set** (App 1: once a set is logged, the phone offers only Wait and Do later). If the projection shows a done working set for the current lift, the tool answers `already_logged` and writes nothing: "You've logged a set of leg press, so it stays in today's workout. I can move it to later." Warm-ups don't count. Before any working set, skip is fine.
- **On the phone,** a `skip_lift` whose lift isn't the current one any more, or now has a done working set, is refused `changed`. The sets not done stay unticked, and End workout counts them as left.
- **Projection:** every queued set of that lift is taken out.
- **Undoable** (Security on #778). `undo_last` reverts this grant's newest `set_done`, `skip_lift` or `add_lift` (§7) that is pending or applied. One the phone refused is skipped, so it falls back to the newest that wasn't refused, as for sets today (QA 3). The rules for a set apply unchanged: same grant, under 10 minutes, open session, one level, and never one the phone refused. The phone un-skips the lift (`skipAddedLift(off)`, or the slot's skip cleared), only if no set of it was ticked since, and only if the lift isn't in the session again under another entry (re-added by `add_lift` or on the phone); otherwise `changed`. So an undone skip never makes two entries (QA 3). On the server, an `add_lift` of a lift that a voice skip took out answers "That's already in today's workout". In the projection, the undo puts the skipped lift's sets back at the front, in their old order, leaving out any already queued. `projectLive` keeps what each skip removed, as it does for ticked sets.

## 6. `set_next_weight`

- **Input:** `{ clientId, weight, unit?, confirm? }`.
- **It changes the current lift's remaining undone working sets** to that weight, like editing the weight on the lift's card. Warm-ups keep their own.
- **The plausibility check** is `log_set`'s, measured against the current planned weight: 25% or more away, or a tenfold slip. When it fails, the answer is `needs_confirmation` with a read-back ("90 pounds, not 9?"). `confirm: true` goes through.
- **The command:** `set_weight`, carrying `expectedExercise`, `weight` and `unit`.
- **The phone** converts and snaps the weight as the lift's card does, to **the lift's own bounds and steps**, not just the schema's (Security): the unit's step, `MAX_WEIGHT`, and plates when the lift has a plate setup. Added lifts have no plate setup today, so for them it's the unit's step only (App 1). It refuses with `changed` if the current lift isn't `expectedExercise`, and `invalid` outside the bounds.
- **Visible** (Security). The lift's card shows "Changed by Claude" next to the weight until its next set is ticked, so a jump nobody asked for is easy to spot before lifting.
- **A `log_set` that took its weight from it** (QA 3). When a `log_set` with no spoken weight uses a pending `set_weight`'s weight, its `set_done` carries `weightOf`, the `set_weight`'s `clientId`. If the phone refuses that `set_weight`, it refuses the `set_done` too (`changed`). So the phone never logs a weight that was never on the card. A spoken weight carries no `weightOf`.
- **Projection:** a pending `set_weight` overrides the planned weight of that lift's undone working sets. So `workout_status` and a following `log_set` with no weight use the new one. `projectLive` gains this as a weight map. The queue order is unchanged.

## 7. `add_lift` and `find_lift`

- **`find_lift { query }`** is read-only, at `gym: read`.
  - It searches the **library catalogue only** by name, case-insensitively.
  - It returns at most 5 `{ exerciseId, name }`.
  - It never returns user data; it doesn't even say whether the lift is a kept lift.
  - The query is at most 60 characters. It isn't stored or logged, and it isn't put into `say`.

  This gives the agent a closed id for `add_lift`, so no free text reaches the phone.
- **`add_lift { clientId, exerciseId }`** needs `gym: write`.
- **Never a gated lift** (Security's NO-GO and the PM on #778). The phone's `addLift` skips two gates that live only in the picker:
  - the rack-safeties question;
  - the caution and refer tier note for the barbell compounds.

  So voice never adds a lift behind either gate. The **server** refuses, writing nothing, any lift that `needsRackSafeties` (the catalogue's rack requirement with `safeties: true`) or that has a `tierNote`. It answers `add_on_phone`: "Add that one on your phone. It has a check to go through first." That check is static, on the catalogue, so the tool never needs the gym's equipment or the user's tier. The **phone** refuses (`changed`) an `add_lift` for a lift where `safetiesGated` is true, or one with a `tierNote`, as defence in depth. App-side tests pin both.
- **Other refusals,** writing nothing:
  - an id outside the catalogue (`unknown_lift`);
  - one of the six plan slot ids;
  - a lift already in the session;
  - a lift already pending in an `add_lift`;
  - an add with `added` at 8. **Pending adds count toward it** (QA 3 on #778), and so do applied ones the phone hasn't published yet: `added` plus those must stay under 8.

  These are checked **under the live lock, in the same step as the append** (QA 3). So two parallel adds of one id give one command and one refusal, and at `added: 7` only one of two different adds queues.

  Each refusal answers "That's already in today's workout" or "That's the most lifts you can add".
- **The phone** does what "Add a lift" does with that id: `addLift(d, id, { last })`. It refuses with `changed` when its own checks refuse (App 1):
  - a plan slot id;
  - a lift already in the session (`inSessionIds`);
  - an id not in the catalogue;
  - a ninth added lift (`MAX_ADDED_LIFTS` is 8);
  - "Add a lift" off on this phone (`canAddLift`, or app-config `liftLibrary` not true). A kept lift that this gym's equipment can't do is added with `notSetUp`, as on the phone.
- **Undoable** (App 1). `undo_last` also reverts this grant's last `add_lift`, under the same rules as a set. The phone removes the lift (`removeAddedLift`) only before any set of it is ticked, the same rule as its ⋯ menu; otherwise it refuses with `changed`.
- **In the projection** (QA 3): an undo of an add takes every queued set of that lift out, so once the phone has published the added lift, the undo drops it at once. Before that, there's nothing to take out.
- **Add, undo, add again** (QA 3): an `add_lift` that has an undo (pending or applied) no longer counts as "already pending", so the lift can be added again.
- **Projection:** an added lift isn't queued until the phone publishes. The answer says: "Added lat pulldown. It's at the end of today's workout once your phone catches up."

## 8. Shared, caps, audit

- **`LiveCommand`:**
  - `kind` gains `finish`, `skip_lift`, `set_weight` and `add_lift`;
  - it gains three nullable fields: `expectedExercise` (`LiveExerciseId`, for `skip_lift` and `set_weight`), `addExercise` (a catalogue id, for `add_lift`), and `weightOf` (a `clientId`, on a `set_done` only, §6);
  - `undoes` may name a `set_done`, a `skip_lift` or an `add_lift`;
  - `weight` and `unit` are now also allowed on `set_weight`.

  **The three newer fields are absent, never null,** unless the kind uses them. An older app parses commands strictly, so an ordinary `set_done` must keep its old keys exactly. The superRefine keeps each kind to its own fields. An older app parsing a new kind fails the shape check and refuses it with `invalid` (§4 of mcp-live-gym), but §1 already keeps new kinds away from it.
- **`LiveRefusal`** is unchanged.
- **Caps:** the live caps (150 a day per grant, 300 per user, 20 a minute, 50 pending) cover every new tool except `find_lift`, which uses M7's read rate. `start_workout` counts even with no open session. "No open session" still refuses the others.
- **Audit and "Recent changes":**
  - one `mcp-audit` row and one `mcp-change` row (`type: "gym"`) per command, as today;
  - the new `tool` values are `end_workout`, `skip_lift`, `set_next_weight` and `add_lift`;
  - `start_workout` writes an audit row only, with **no change row** (QA 3). It changes nothing stored, the phone shows it as its own card, and 1.9's list never meets a null session;
  - no numbers, no exercise and no query in any row.
- **`say`** is built from server templates, with library names only, as in mcp-live-gym §6.

## 9. Compatibility

- **The flag:** app-config gains `voiceControl: true` (a literal), so the app knows the server takes `accepts` and serves start requests. Older servers don't send it, and the app doesn't send `accepts` to them. That's fine either way: the field is optional, and an older server's strict snapshot schema would 400 it. So the app sends `accepts` only with the flag.
- **Older apps** don't send `accepts`, so the new tools answer "Update Nokaru to do that by voice". (App 1 kept `accepts` in the snapshot: a separate PUT could race a snapshot or outlive the session.)
- **`start_workout` isn't gated** (server PR). With no session open, there's no snapshot to read `accepts` from: the finish deletes it. An older app never asks for the request, which expires unread in 30 minutes, and the answer "Open Nokaru and tap Start" is still true for it. Gating would need a stored capability per user for no gain.
- **Export and account:**
  - `live-start-request` is in `OWNED_UIDS`, so it's removed with the account;
  - it's not in the export, because it's transient, like the live types.
- **Privacy page:** the existing line ("can log sets in an open workout and see whether you're working out") becomes "can follow and change an open workout (log sets, change weights, skip or add a lift, end it) and ask the app to start one". Site makes the change before the release.

## 10. Tests (server PR)

- **Shared:**
  - the new kinds' shapes, field by field;
  - `accepts`, `added`, and the widened `LiveExerciseId` and exercise cap;
  - `projectLive` with `skip_lift` (removes the lift's queued sets), `set_weight` (overrides undone working weights; warm-ups unchanged) and `finish` (closed).
- **Each tool:**
  - refused without `accepts` ("Update Nokaru"), with nothing stored;
  - `end_workout` refused `sets_left` while any working set is left, warm-ups aside, counting the sets of voice-skipped lifts (skip each remaining lift, then end: `sets_left`, nothing stored) and of a lift held out of `queue` (an added lift in `exercises` only: `sets_left`); a lift `skipped` or `notSetUp` on the phone, a set a pending `set_done` ticks, and an undone add with nothing ticked don't count (one with a done set, or added again, does); with none left, without `confirm` it's `needs_confirmation`; nothing stored either way;
  - `skip_lift` without `confirm` always `needs_confirmation`, with nothing stored; `undo_last` after a skip reverts it, under the same conditions as a set;
  - `set_next_weight`'s plausibility edges;
  - `add_lift` refusing each case in §7, including `add_on_phone` for every catalogue lift that needs rack safeties or has a tier note;
  - `skip_lift` answering `already_logged` after a done working set, and allowed after warm-ups only;
  - `find_lift` returning only catalogue ids and names, at most 5, with no user data and a 60-character cap;
  - `start_workout`:
    - `already_in_workout`;
    - one request per user under two racing calls, on Postgres with the in-process locks off (`inProcessLocks`), so the database lock is what's proven;
    - a session opening between the check and the store leaves no request;
    - the DELETE by `clientId` leaves a newer request in place;
    - a revoked grant, or one lowered below `gym: write`, makes the GET 404;
    - a retry of a replaced request's `clientId` doesn't bring it back;
    - the expiry at `now >= expiresAt`, and a GET racing the cron delete, both 404 with no throw;
    - the 30-minute expiry;
    - the app endpoints app-only, and owner-scoped (404 for another user);
  - a command after a pending `finish` answers closed; a `log_set` racing a confirmed `end_workout` is applied before it or refused up front, never "Logged" then refused; `undo_last` after `finish` says the workout ended;
  - two parallel `add_lift` calls of one id give one command and one refusal;
  - a `log_set` with no weight after a `set_weight` carries `weightOf`;
  - the caps, the audit (no values) and the change rows for every new tool;
  - account deletion removes start requests;
  - the flag.
- **App (App 1):**
  - each new kind applied through the same draft functions as a tap, refused when it doesn't fit, never crashing;
  - `finish` after the pending commands, with a running cardio timer credited and an open rest ended;
  - `add_lift` refused for a safeties-gated or tier-note lift;
  - a `set_done` refused when the `set_weight` it took its weight from was refused;
  - an undone skip, and its refusal after a tick or after the lift was re-added (never two entries);
  - an undone add, and its refusal after a tick; the projection drops a published added lift on its undo; add, undo, add again is accepted; `undo_last` after a refused add falls back to the newest command that wasn't refused;
  - `add_lift` refused for each of the phone's own checks in §7;
  - "Changed by Claude" on the card until the next tick;
  - the Start card starts nothing without a tap.

## 11. Order

1. This contract, with App 1, Security and QA 3.
2. **Shared:** the shapes, `accepts`, `projectLive`.
3. **Server:** the start request type and endpoints, the tools, the flag.
4. **The app** (App 1): `accepts`, added lifts in the snapshot, applying the new kinds, the Start card.
5. **The privacy line** (Site), live before the release.

## 12. Design review

1. **What the server can't tell apart:** nothing new. The phone applies or refuses each command against its own draft.
2. **Older apps:** they never get a kind they can't apply, so their behaviour is unchanged.
3. **Offline:** as today. Commands wait, and the agent answers from the projection.
4. **Abuse:**
   - nothing starts without a tap;
   - ending is refused while working sets are left; skipping needs a confirmed second call and can be undone;
   - voice never adds a lift behind the rack-safeties or tier-note gates;
   - weights pass the plausibility check;
   - adds take closed ids only;
   - the same caps, audit and change list apply.

   An agent's second call isn't the user's confirmation (Security), so the actions that can't be undone are refused rather than confirmed.
5. **Privacy:**
   - a start request is ids and times only;
   - `find_lift` reads the public library only;
   - no query or value is logged.

## 13. Rating a set: `rate_set` (#950)

Set effort and tags (gym.md "Set effort and tags") come to voice as a new command kind. The phone parses
`LiveCommand` strictly (mcp-live-gym.md §3), so `set_done` never carries a rating: a rating is its own
command, and only a phone that applies it is ever sent one. App 1 agreed the shape (2026-12-20).

- **The kind:** `rate_set`, with
  - `expectedSet`: the set it rates (the same shape as `set_done`'s);
  - `effort`: `easy | ok | hard | null`;
  - `tag`: `drop | failure | null`.

  Each of the last two is **absent** unless sent. Absent keeps the set's value, and `null` clears
  it. It never carries `reps`, a weight or `weightOf`, and at least one of `effort` and `tag` is
  present.
- **Who gets it:**
  - **`accepts`** gains `rate_set`. It's still fixed per app build (§2): a 1.x build that applies it
    lists it.
  - **The new app sends it only with app-config `liveRateSet: true`.** An older server's strict
    snapshot schema would 400 an unknown `accepts` value, as in §9.
  - **The user's choice is the synced preference `rateSets`** ("Rate each set", preferences.md).
    The server reads it and offers rating only when it's `true`, so `accepts` stays per-build and the
    switch stays the user's.
  - **`rateSets` exists before `liveRateSet` is announced** (QA 3 on #1030). `Preferences` is
    strict, so an unknown key is 400. The key lands in `PREFERENCE_VALUES` with App 1's app PR,
    because the app's settings table must cover every shared key, so adding it alone breaks the
    app's typecheck. The server PR (the command, the tools, the gates) ships first, without the
    flag: with no `rateSets` key nothing can turn rating on, so the server answers "Rating sets is
    off" and the app never sends a rating field. **`liveRateSet: true` is a one-line server PR
    after App 1's merges.**
  - **`accepts`'s enum is `LIVE_ACCEPT_KINDS`**, which is `LIVE_ACCEPTS` plus `rate_set`.
    `LIVE_ACCEPTS` stays without it, so a build that spreads it never claims `rate_set` before it
    applies it. App 1 adds `rate_set` to the build's list with the feature.
- **The tools:**
  - **`log_set`** takes optional `effort` and `tag`. When the phone accepts `rate_set` and
    `rateSets` is on, the server appends `set_done` and then `rate_set` for the same `expectedSet`,
    in one call, under the live lock.
    - Otherwise the set is logged as today. The answer adds one sentence: "Rating sets is off in
      Nokaru", or "Update Nokaru to rate sets". Nothing about the rating is stored.
  - **"That was hard":** the voice client calls **`rate_set`** (a new tool, `gym: write` on the main
    connector) with `effort` and/or `tag`.
    - It rates the last set this grant logged in the open session, the same target `undo_last`
      finds (§5 of mcp-live-gym.md). With none: "No set to rate yet."
    - The same gates apply, with the same sentences when one fails.
  - Neither tool rates a warm-up. The projection's current set is never a warm-up, and the phone
    refuses one anyway.
- **The phone applies it** only to the set `expectedSet` names, while it's a **done working set**.
  - A warm-up, an undone set, a stale or mismatched `expectedSet`, or neither field present: refused
    as `invalid_command`, as `set_done` mismatches are today.
  - Effort and tag each replace the set's own value. This is the same rule the sync type keeps
    (gym.md), so the server's set rules see a consistent set when the session syncs.
- **The answer** (option B, as for weights, mcp-live-gym.md §6): the tool answers what was sent ("Rated
  hard"). The phone's next snapshot is the read-back, through the command's `reportedAt`.
  - Once the rated set shows done, the command is marked reported.
  - Claude hears one sentence ("The app shows that set as OK") only when the phone shows another
    rating than the one sent. A refused rating comes back through the refusal news (mcp-live-gym.md
    §5), as for every kind.
  - `current` and `queue` hold only sets that aren't done, so the read-back uses
    **`exercises[].sets`**, where done sets live: the entry at `expectedSet`'s exercise and index
    (App 1 on #1030).
  - Those entries gain `effort` and `tag`, optional, absent when unrated, and absent on older apps.
  - **`LiveSnapshot` is strict down to `sets[]`** (QA 3 on #1030), so the server PR extends the
    shared schema with them. The app sends them **only with `liveRateSet: true`**, as it does `unit`
    and `variant` (mcp-live-gym.md §2a). An older server never sees them.
- **Changes by Claude:** listed as a live command, as `set_done` is (mcp-live-gym.md §8a), with kind
  `rate_set`: ids and the enum only, never a value. Undo: the phone's untick of a rating is its own
  tap. `undo_last` undoes the newest `set_done` as today, not a rating. That untick leaves the set not
  done, so its `effort` goes with it: the phone drops it, and the server's set rule clears effort on a
  set that isn't done at the next sync (gym.md). A `tag` stays, as on any unticked set (QA 3's nit on
  #1030).
- **Drop sets and the hint** (Security on #1027): a set tagged `drop` leaves the working sets
  (gym.md), so a failed set tagged drop can let the next hint rise. The tool descriptions say to tag
  a drop set **only when the user said it was a drop set**. This applies to `rate_set`, `log_set`,
  `add_past_set` and `update_past_set`.
- **Tests (the server PR):**
  - the kind's shape (strict; absent or null; at least one field; no reps or weight);
  - both gates (`accepts`, `rateSets`), each answering its sentence and storing nothing;
  - `log_set` with a rating appending two commands, atomic under the lock;
  - `rate_set`'s target (this grant's last logged set; none; not an undone set; not a warm-up), and
    the read-back;
  - the snapshot schema: `effort` and `tag` on `exercises[].sets` accepted, strict otherwise, and
    `accepts` taking `rate_set` without `LIVE_ACCEPTS` listing it (QA 3 on #1030);
  - `rateSets` in `PREFERENCE_VALUES` and its strict-preferences tests, with App 1's PR (QA 3 on
    #1030), and the `liveRateSet` app-config pin, in the flag PR after it;
  - Changes by Claude ids-only.
- **Design review:**
  - **What the server can't tell apart:** a rating the phone refused from one it never got. Both
    read as "not rated" in the next snapshot.
  - **Older apps:** they never list `rate_set`, so they never get one.
  - **Offline:** a command waits for the phone, as every live command does.
  - **Abuse:** two enums and the live caps.
  - **Privacy:** effort is training data, at `gym: write`.
  - **Security reviews this section on its own** (Security on #1027).

## Open questions

1. **Answered by App 1** (#778): Finish asks only "sets left" (§4: a running timer is now credited); skip after a working set is refused (§5); `accepts` stays in the snapshot, fixed per build (§2).
2. **Settled** (Security and the PM): ending early is refused until a voice finish can be undone on the phone (§4); a skip is undoable (§5); gated lifts are phone-only (§7).
3. **Settled** (QA 3): the races are in §3, §4, §6, §7 and §10.
