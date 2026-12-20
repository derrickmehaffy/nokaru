# Planned breaks through Claude (`list_breaks`, `plan_break`): contract (#981)

**Status: draft.** Owner: the Server session.
- **Design:** `server-981-plan-break-design.md` in the shared notes.
- **Security's ruling (2026-12-20):** under `days_off`, a code switch until Site's line is live, and
  the conditions below.
- **Builds on** [`pauses.md`](pauses.md) (the type and its rules). The app side is the changes list.

Claude can list the user's planned breaks, add one, end one early, or cancel one, with the same
rules as the app. It asks first before shortening or removing a break the user set, and every
change is in "Changes by Claude", with Undo.

## 1. The area and the switch

- **The area:** `days_off`. `list_breaks` needs read. `plan_break` needs write for every action,
  with the same area-off answer as `mark_day_off`. There's no new area, and it's not a health area
  (pauses.md §4).
- **A code switch:** `BREAK_WRITES_LIVE`, a constant in `mcp-areas.ts`, never an env flag. The build
  ships it **off**. While it's off, `plan_break` isn't listed, so it isn't served (a call is an
  unknown tool, as for a tool hidden at `none`); `list_breaks` works. It goes on in its own PR, with Security's stamp, only after **Site's privacy
  line** is live: today's text says Claude "can't add or change a planned break", so it changes to
  say Claude can add, end or cancel one when days off are shared at write. On since 2026-12-20: the line is live
  (#1106), and the build was reviewed (#1108).
- **Announced:** with the switch on, app-config answers `breakWrites: true` (in the flag list's
  `switchedFlags`, from the switch). The app asks for `include=pauses` on Claude's changes only then
  (App 2).
- **The eating-disorder setting:** no rule, as for pauses (a break only removes pressure).

## 2. `list_breaks` (read)

**Input:** `{ from?, to? }`, LocalDates. The default is from 14 days back to 365 ahead, and the range
is at most 400 days.

**Answer:** `{ breaks: [{ id, fromDate, toDate, open, byClaude }] }`, live pauses only, oldest
first.
- **`open`:** `toDate` is today or later, in the profile's time zone.
- **`byClaude`:** the pause was added through Claude and nobody has changed it since (`addedBy` and
  `lastEditedBy` are `mcp`). It's a boolean only, never the client.

## 3. `plan_break` (write)

**Input:** `{ clientId, action, id?, fromDate?, toDate?, onDate?, confirmToken? }`, strict.

| Action | Fields | What it does |
|---|---|---|
| `add` | `fromDate`, `toDate` | creates a pause (`clientId` makes a retry safe) |
| `end` | `id`, `onDate` (default today) | sets `toDate = onDate`; only shortens, and only from today on: `max(fromDate, today) ≤ onDate < toDate` |
| `cancel` | `id` | tombstones the pause, **only while it hasn't started** (`fromDate` after today) |

- **Never un-pauses a day already lived** (QA 3 on #1104): ending before today, or cancelling a
  break that's started or over, would make past days count again (they could read as missed, or
  make a `notEnoughLogging` week). So Claude may end a break only today or later. For a running
  break, `end` (today) is the way; a cancel of a started one is refused with "That break has
  started: end it today instead, or change past days in the app." Changing past days stays the
  app's.
- **A retry:** the same `clientId` again answers the stored pause as it is (`status: 'existing'`).
  Different dates sent with it never change it.

- **The rules are the sync's:** every write goes through the Document Service, so
  `document/pause-rules.ts` applies pauses.md §1 (28 days, 14 back, 365 ahead, no overlap, 5 open,
  200 rows). A refusal is answered as a plain sentence with the rule's code.
- **Not in v1:** extending or moving a pause. Claude can cancel one and add another.
- **The confirm** (Security):
  - **`add`:** never. Adding a break only removes offers and nags.
  - **`end` and `cancel`:** needed unless the pause is Claude's own: added through Claude
    (`addedBy` is `mcp`) **and** not edited by the user since (`lastEditedBy` is `mcp`). So a
    user-set pause that Claude has already ended once still needs the confirm (QA 3). The first call answers `needs_confirmation`, with a server-written
    `say` ("End your break on 12 March instead of 18 March?"; the dates here are made up) and a
    token. No confirm is needed for a pause Claude added that nobody has changed since.
  - **The token** (mcp-write.md §6a): single-use, 2 minutes, stored hashed, bound to the owner, the
    grant, the tool, the exact arguments (action, id, date), and the pause's `fromDate`, `toDate`
    and `updatedAt` at the preview.
  - **At the confirm,** in order: the switch and the level; the token; `changed_since`; then the
    rules again.
- **Answers:** `{ status: 'saved' | 'needs_confirmation', say, id?, fromDate?, toDate? }`.

## 4. Marks, Changes by Claude, Undo

- **The schema:** the `pauses` type gains `addedBy` and `lastEditedBy` (the enum `mcp`) and
  `byClient`, as `day-tags` and `day-offs` have.
  - A Claude add sets `addedBy` and `lastEditedBy` to `mcp`.
  - A Claude end or cancel sets `lastEditedBy` to `mcp`.
  - **The app's own write clears `lastEditedBy`**, as for day tags. That's the server's job: the
    marker middleware (`lib/mcp-marker.ts`, `MARKED_UIDS` gains `api::pause.pause`) clears it on
    the app's update and delete. The app sends no markers (App 2). So after a user edit, the pause
    counts as user-set again.
- **One change row per write,** `type: 'pause'`. Its snapshot holds **dates only** (Security): the
  pause's `fromDate`, `toDate` and whether it was tombstoned, before; and a fingerprint of what was
  written. It's listed in "Recent changes by Claude" behind `include=pauses`.
  - **The item's field** (App 2): `pause: { action: 'add' | 'end' | 'cancel', fromDate, toDate }`,
    the pause's dates after the change (an `end`: the new `toDate`; a `cancel`: the dates it had), so
    the app can say "Planned a break · 16 – 22 Mar". Dates only.
- **Undo** works while the pause still holds what the change wrote (else `changed_since`):
  - an `add` is tombstoned;
  - an `end` gets its `toDate` back;
  - a `cancel` is un-tombstoned.
  - **Undoing a Claude add that has already started** is the user's own action in the app, so the
    "never un-pause a lived day" rule (§3, Claude's) doesn't apply: it's tombstoned as any add's
    Undo (QA 3 on #1104).

  Each goes through the Document Service, so the rules re-check, and a refusal changes nothing. It's
  a 409 with the rule's code in `error.details.code` (App 2), beside the usual `changed_since`,
  `already_undone` and `not_found`:
  - an Undo that would now overlap is `pause_overlap`;
  - an Undo of an `end` that re-opens a pause past the 5-open cap is `too_many_pauses`;
  - an Undo of a `cancel` whose days are now more than 14 back is `pause_too_far_back` (an undelete
    is checked as a create, pauses.md §1).
- **The audit row** holds the tool and the action, and the pause's documentId as its entry. It never
  holds a date.

## 5. Limits

- The existing per-grant write rate limit.
- The sync's own caps, in the same middleware.
- No model call.

## 6. Tests (the server PR)

- **The switch:**
  - off: `plan_break` unlisted (not served), and `list_breaks` works;
  - on: listed at `days_off: write`;
  - `read` refuses every action.
- **`list_breaks`:**
  - the default range, live pauses only, and `open`;
  - `byClaude` true only while unchanged since Claude's add.
- **`plan_break`:**
  - add: each pause rule's refusal, and a retry with the same `clientId` (and with different dates)
    leaving the stored pause unchanged;
  - end: shortening only (equal to or past `toDate`, before `fromDate`, and before today are refused);
  - cancel: of a future pause; refused once it has started or is over;
  - the confirm: needed on a user-set pause, a user-edited one, and a user-set one Claude already
    ended; not on Claude's own unchanged one;
  - the token refused for other arguments, once spent, and after the dates or `updatedAt` changed;
    the level lowered between preview and confirm is refused.
- **Marks:** set by Claude's writes, and `lastEditedBy` cleared by the app's update and delete
  (the marker middleware).
- **app-config:** `breakWrites` only with the switch on.
- **The change item:** `pause: { action, fromDate, toDate }`, dates only.
- **Changes and Undo:**
  - one row per write, with dates only;
  - Undo of each action;
  - Undo refused once changed, and when the rules would now refuse it: an overlap, an end's Undo
    past the 5-open cap (`too_many_pauses`), a cancel's Undo past the 14 days (`pause_too_far_back`);
  - the audit row holds no date.
- **Owner scoping:** another user's pause id is not found, and is never listed or changed.

All figures and dates are synthetic.

## 7. Design review

1. **What the server can't tell apart:** a break the user asked for from one Claude suggested. A
   break only removes pressure, so adding needs no confirm. Shortening or removing one the user set
   does need it.
2. **Older apps:** the new marks are optional fields the app ignores. A change row needs
   `include=pauses`.
3. **Offline:** a Claude write is a server write. The app's pull brings it, and the last write wins
   per row.
4. **Abuse:** dates only, the sync's caps, the write rate limit, and no extend or move.
5. **Privacy:** Site's line goes first, behind `BREAK_WRITES_LIVE`.
