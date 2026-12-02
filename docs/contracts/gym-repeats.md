# Repeats and routine sessions (P14 phase 2)

Phase 1 ("Do this again", #472) saves a repeat as an ordinary gym session that reuses the latest
`sequenceNo`. On another device, or after a reinstall, it shows as a second "Session 12". This
contract adds three optional fields to `workout-sessions` ([`gym.md`](gym.md)), so that every device
and the connector can tell a repeat or a routine session from a plan session.

It follows Research's Option A ([`../reference/routines.md`](../reference/routines.md) §4): routine
sessions are ordinary `workout-sessions`. The `routines` type itself (a saved list of exercises, its
50-routine cap and its `myRoutines` flag) is **not** in this contract. It comes with its own
contract and review.

## 1. The fields

All three are optional on `WorkoutSessionInput`:

| Field | Type | Rules |
|---|---|---|
| `repeatOf` | uuid v4, or null/absent | a plain "Do this again": the **`clientId`** of the session it repeats. It may not be the session's own `clientId` |
| `routineId` | uuid v4, or null/absent | a session started from a saved routine: that routine's `clientId`. It's a uuid the app makes, so it works offline (`sync.md`) |
| `routineName` | string 1–60, trimmed, no control characters, or null/absent | a **snapshot** of the routine's name when the session was saved. A later rename doesn't rewrite old sessions, and a deleted routine's sessions keep their name |

**The rules across fields,** checked on the row as it will be stored (on create, and on a `PUT`
against the stored row), each answering **400** with its own `error.details.code`:

| Rule | Code |
|---|---|
| `routineId` and `routineName` come together: both set, or both null | `routine_name_mismatch` |
| A session is a repeat **or** a routine session, never both: `repeatOf` and `routineId` aren't both set | `repeat_and_routine` |
| `repeatOf` isn't the session's own `clientId` | `repeat_of_self` |

The messages name the field, never the value.

**A plan session** is one with neither `repeatOf` nor `routineId`. Every other session is "off the
plan".

## 2. Numbering: the plan never advances

- **An off-plan session takes the current highest plan `sequenceNo`,** and that number's `planWeek`,
  when it starts. It never takes the highest plus one. That's the source session's number only when
  the source was the latest. So the plan doesn't advance, on new apps or old ones.
- **Not unique:** a `sequenceNo` is shared by its plan session and any off-plan sessions that took it
  ([`gym.md`](gym.md)).
- **The next plan number** is the highest **plan** `sequenceNo` plus one. Today that's the same as
  the highest of all sessions, because off-plan sessions reuse the maximum. New code still counts
  plan sessions only, so a future bug can't hide a plan advance in an off-plan row. This rule is
  for the app's `nextSequenceNo`, the plan header, and the connector's `get_next_session`.
- **Before any plan session** there's no number to take, and `sequenceNo` must be at least 1.
  - **A repeat** always has a source, so a plan session exists. If the source was itself off the
    plan, a plan session still exists before it.
  - **A routine** started before the first plan session has no number to take. Research's
    recommendation is to offer routines only after the first plan session. **That's an owner
    question for the routines contract.** It doesn't arise in this one, because no routine can be
    saved without the `routines` type.
- **Progression isn't changed.** Hints and "last used" read every session by exercise id, plan or
  not, so a repeat's sets count toward the next hint.

## 3. Reading `repeatOf`: owner-scoped, never checked on write

- **The server stores `repeatOf` without looking it up.** It doesn't answer 400 for a `clientId`
  it can't find. Here's why:
  - **The order of an offline sync:** a repeat of a session made on the same phone can reach the
    server before its source does.
  - **A source deleted and purged** after 90 days still leaves a valid repeat.
  - **No write ever tells the caller** whether a `clientId` exists, whether their own or anyone
    else's.
- **The app sends `repeatOf` only for a source that is one of the same owner's `workout-sessions`
  rows** (saved locally, synced or still in the outbox). The server can't enforce this under the
  rule above; the app keeps to it, and the read below never trusts it.
- **Every read resolves it among the owner's own live sessions only,** through the owner's reader
  (`lib/owned.ts`, with the `gym` area), never a lookup across users and never a raw query by
  `clientId`. That reader always leaves out tombstones (SEC-031).
  - **Found:** the label is "Repeat of session N", where N is the source's `sequenceNo`.
  - **Not found:** the label is just "Repeat". That covers a source that's deleted (tombstoned or
    purged), one still in another phone's outbox, and a `clientId` that was never the owner's.
- **`routineId` isn't checked either,** for the same offline reason. The routines contract decides
  how it resolves.

## 4. Writes and older apps

- **Omit keeps:** a `PUT` that leaves out `repeatOf`, `routineId` or `routineName` keeps the stored
  value, and `null` clears it. That way an app ≤ 1.6 that edits a session doesn't erase them, for
  example with the heart-rate patch or a review edit. **The server tests this.**
- **Older apps** never send the fields and don't pull them. They see an off-plan session as an
  ordinary session numbered like the latest plan session, which is a cosmetic second "Session N".
  Their plan doesn't advance and progression stays continuous. They can't create a repeat.
- **Older servers** drop unknown keys. So the app sends the fields only when the server announces
  them (§6), and keeps them out of the push body and `fields[]` otherwise (the plates pattern).
- **Indexes:** none are needed. The fields are read with the session's own row, and `repeatOf`
  resolves through the existing unique `client_id`.

## 5. The connector

- **`list_workouts`:** each session gains `kind`, which is one of `plan`, `repeat` or `routine`.
  - **A repeat** also gets `repeatOfSession`: the source's `sequenceNo`, or null when it isn't found.
  - **A routine session** also gets `routineName`, passed through `userText`: control and bidi
    characters stripped, at most 60 characters.

  Claude then reads a repeat as a repeat, not as a second plan session with the same number.
- **`get_next_session`:** the next number is the highest **plan** `sequenceNo` plus one (§2).
  Progression hints still read every session.
- **`get_today`:** a session's summary carries the same `kind` and label.
- **The area:** these are the user's own entries in the gym log, under the existing `gym` area.
  They aren't health data.

## 6. Compatibility

- **Announced:** `GET /api/app-config` answers **`gymRepeats: true`** on a server that has these
  fields. It's a literal `true` (COMMON §3). Without it the app sends none of them.
- **Additive:** three optional fields on an existing type. Export and deletion include them with the
  session.

## 7. The tests the server PR includes

- Each field's bounds, including a `routineName` of 61 characters or with a control character.
- Each rule in §1, on create and on a `PUT` checked against the stored row.
- **Omit keeps:** a `PUT` without the fields keeps them, and `null` clears them.
- **`repeatOf` is never looked up on write:** a `clientId` that doesn't exist, and one that belongs
  to **another user**, are both stored with 201. Neither answer reveals anything.
- **Reading:** on the connector, a live source of the user's own resolves to "Repeat of session N".
  Another user's session, a tombstoned source of the user's own, and an unknown `clientId` all give
  "Repeat".
- **Numbering:** a repeat with the highest number doesn't move `get_next_session`. A plan session
  stored after an off-plan one advances it as usual.
- `gymRepeats: true` in `/api/app-config`.

## 8. Order

1. This contract, with QA 3 and Security.
2. **Shared schemas first** (COMMON §3): the three fields on `WorkoutSessionInput`, the
   `routineName` rules, the rules across fields in §1, and a shared "plan session" helper for the
   numbering in §2.
3. **The server:**
   - the fields, with omit-keeps;
   - the rules on the stored row;
   - the connector's `kind` and label, and `get_next_session` counting plan sessions;
   - the `gymRepeats` flag;
   - the tests in §7.
4. **The app** (App 1), against step 3: it sends the fields only when `gymRepeats` is set.

## 9. Design review

1. **What the server can't tell apart:** a real repeat from a session the app mislabelled. The labels
   are the app's word; the server checks shape and the rules in §1, and never trusts `repeatOf` to
   reach another user's row.
2. **Older apps:** unaffected (§4). They see a cosmetic second "Session N", as in phase 1 today.
3. **Offline:** every field is the app's own uuid or text, so nothing waits on the server. A repeat
   that reaches the server before its source is accepted (§3).
4. **Abuse:** two uuids and 60 characters per session, under the existing session caps. No lookup on
   write means no way to probe other users' `clientId`s.
5. **Privacy:** the user's own gym log, under the `gym` area. Nothing is logged. `routineName` is
   user text, so the connector passes it through `userText`. Export and deletion include the fields.
