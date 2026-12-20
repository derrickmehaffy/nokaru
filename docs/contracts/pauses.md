# Planned pauses ("a planned break"): contract (#981)

**Status: draft.** Owner: the Server session.
- **The plan:** App 2's (`app2-973-981-plans.md` in the shared notes). The PM's decisions
  (2026-12-20): at most 28 days, up to 14 days back, no reason field, a connector read now and a
  write later.
- **Reviewers:** App 2, QA 3, Security, and Site for the privacy line.

A user can mark a stretch of days as a planned break: travel, illness, a holiday. During it,
Nokaru doesn't nag, the check-in makes no offer, the steps ramp holds, and the weekly counts leave
those days out. A pause needs no explanation, so there's no reason field and nothing to blame.

## 1. The type: `pauses` (synced, per user)

| Field | Type | Rules |
|---|---|---|
| `clientId` | UUID | the app's id, as every synced type |
| `fromDate` | LocalDate | the first paused day |
| `toDate` | LocalDate | the last paused day, inclusive; `toDate ≥ fromDate` |

- **The length:** at most **28 days**, inclusive (`toDate − fromDate ≤ 27`). Longer is a 400 at
  `toDate`, `pause_too_long`.
- **How far back:** on a create, `fromDate` is at most **14 days** before today, in the profile's
  `timezone` (UTC when unset), so an unplanned illness can be marked after the fact. Earlier is a
  400 at `fromDate`, `pause_too_far_back`.
  - **On an update,** every **newly paused day**, whether from an earlier `fromDate` or a later
    `toDate`, must be within the same 14 days, so an old pause can't be stretched back over days long
    past (QA 3). Shrinking a pause (a later `fromDate`, an earlier `toDate`) is always fine, so ending
    a long-running pause early works.
  - **The future:** `fromDate` at most 365 days ahead; later is a 400, `pause_too_far_ahead`.
- **No overlap:** two of the owner's live pauses never share a day (a 409, `pause_overlap`), checked
  under the owner's lock, as the plans' and day tags' rules are. A tombstoned pause never blocks one.
- **How many:** at most **5 live pauses not yet over** (`toDate` today or later); a sixth is a 409,
  `too_many_pauses`. At most **200 live rows** in all, the rest being history; the 201st is a 409,
  `pause_history_full`.
- **An undelete** (a sync write clearing `deletedAt`) is checked as a create: the dates, overlap and
  both caps again (QA 3).
- **No other field:** a sent `reason`, note or any other key is a 400, as on every strict type. There
  is never free text.
- **Sync, tombstones and the rest** are as every per-user type (sync.md): `deletedAt` tombstones,
  the keyset pull with its cursor index, owner scoping, the 404 for another user's row, and
  `localDate`-style indexes on `from_date` and `to_date`.
- **Announced:** app-config `pauses: true` (one line in the flag list), so an older app never meets
  the type.

## 2. The shared helpers (`@nokaru/shared`, `pauses.ts`)

- **`pausedOn(pauses, localDate)`:** whether the day is in a live pause.
- **`pausedDaysIn(pauses, from, to)`:** how many days of a range are paused.
- **`overlapsPause(pauses, from, to)`:** whether any day of the range is paused.
- **`insidePause(pauses, from, to)`:** whether every day of the range is paused.
- **`PauseInput`:** the zod schema (§1's shape and length; the date-relative rules are the
  server's, which knows today).
- **Constants:** `PAUSE_MAX_DAYS = 28`, `PAUSE_BACKDATE_DAYS = 14`, `PAUSE_AHEAD_DAYS = 365`,
  `MAX_OPEN_PAUSES = 5`.

The app and the server both read these, so the check-in, the counts and the connector never
disagree about which days are paused.

## 3. What a pause does

### 3a. The check-in: a new hold, `paused`

- **A new optional input** on both check-in functions: `paused?: boolean`, true when the check-in's
  rate window overlaps a pause (`overlapsPause` over the window). Left out, it's off: an older
  caller is unchanged.
- **The rule:** with `paused`, the check-in **makes no offer of any kind**: no `offer.slow`,
  `offer.maintain` or `offer.steady`. A break distorts both the rate and the trend.
  - **The order:** after `tooEarly`/`notEnoughData` and `safetyFirst`, before every other reason.
    So the reason is `paused` whenever a pause overlaps and no safety rule already won.
  - **The safety messages** (fast loss, the doctor messages, a low week, low intake) still run and
    show, as with day tags and the eating-disorder setting.
- **The types:** `GoalNoOfferReason` gains `paused`. `checkInDecision`'s older types report it as
  `noOptionLeft`, as they do `eatingDisorderSafe`, so a screen on the older types never meets a new
  reason.
- **How long it holds** (App 2; the PM's call, (a) for now): `paused` is "the rate window
  overlaps a pause", so a one-week break holds offers for up to 3 check-ins after it, while the
  3-week window still covers it. The app shows a calm line ("Back from your break: Nokaru waits for a
  few normal weeks before suggesting changes"). The alternative, (b), holds only while the window's
  last 7 days overlap; the vectors below cover both readings, so a switch is a one-line change.
- **Not due:** a check-in week **entirely inside a pause** (`insidePause` over its 7 days) isn't
  due, so nothing asks during the break. The app's due logic uses the helper; the next week after
  the break is due as usual.
- **Logged days:** a paused day counts as logged in `loggedDaysPerWeek`, as a day off does (A15), so
  a week around a pause is never `notEnoughLogging`.
- **Vectors:** `tests/fixtures/checkin/` gains cases for `paused`:
  - lose, maintain, and at goal;
  - with a fast-loss message (the message shows, the reason is `safetyFirst`);
  - with each offer that would otherwise be made;
  - a pause 1, 2 and 3 weeks back in the window (held), and 4 weeks back (out of the window, not held);
  - "not due": a week fully inside a pause, the first week after it (due), and a week only partly
    inside (due).

  A test runs every existing case with `paused` left out and proves nothing changes.

### 3b. The steps ramp

- **A new optional input** on `stepRamp`: `paused?: boolean`, true when either of the last 2
  complete weeks overlaps a pause.
- **The rule:** with it on, the ramp **holds**, reason `paused`. It doesn't raise and doesn't offer a
  step back, so a quiet travel week never asks for less. The user's own target changes still work.
- **The averages:** the caller leaves paused days out of `lastTwoWeeks` (neither the sum nor the
  day count). `stepsBaseline` likewise skips them.
- **The week counts** (App 2): a week entirely inside a pause doesn't count toward
  `weeksAtCurrentTarget`, or toward the baseline's 2 complete weeks.
- `StepHoldReason` gains `paused`, with vectors.

### 3c. Counts and the rest (the app's, with the shared helpers)

- **The consistency calendar and its week totals** leave paused days out of both the numerator and
  the denominator. They're shown as a soft "Break" band, never as gaps.
- **Welcome-back** ("coming back") doesn't fire after a planned break; a calm "Welcome back from
  your break" shows instead (coming-back.md wording, with the PM).
- **Reminders:** meal, water and weigh-in reminders are quiet on paused days, and are re-planned
  whenever a pause is added, changed or deleted (App 2).
- **Streaks and milestones:** a paused day neither counts nor breaks one (`pausedOn`).

### 3d. The eating-disorder setting

There's no extra rule. A pause only removes pressure: no offers, no nags, and nothing about food or
weight. All copy is neutral ("a planned break"), never "you missed".

## 4. The connector: read now, write later

- **The area:** `days_off`, which already covers days the user steps back. It's not a health area,
  and a pause holds only dates, never a reason.
- **`get_days`** gains `paused: true` on each day inside a live pause (absent otherwise). Only live
  pauses count; a tombstoned one never does (QA 3). With
  `days_off` not granted, it's left out, as the day-off field is.
- **`get_today`** gains `paused: true` on a paused today, under the same rule.
- **No pause tool yet:** writing a pause through Claude (`plan_break`) is a later contract.
- Pauses are dates the user chose, so no `userText` labelling is needed.

## 5. Privacy and export

- **Site:** the privacy page's list of what Nokaru stores gains planned breaks (dates only), and
  the connector line gains them under days off. This goes live before the app shows the feature
  (app-config `pauses` is the app's gate; the server can store pauses before the app offers them).
- **Export:** `json/pauses.json` (`fromDate`, `toDate`, `createdAt`), as every per-user type.
- **Delete account:** pauses go with the rest (sync.md's per-user cleanup).

## 6. Tests (the server PR)

- **The type:**
  - create, update and delete through sync;
  - 28 days allowed and 29 refused;
  - 14 days back allowed and 15 refused, and 365 days ahead allowed and 366 refused, each at the
    time-zone edge (a profile far from UTC, just before and after its midnight);
  - an update: ending early or starting later allowed; a `toDate` extended over days more than 14
    back refused, and an earlier `fromDate` likewise;
  - an undelete re-checking the dates, overlap and both caps;
  - a tombstoned pause never blocking an overlap;
  - the 201st live row refused, `pause_history_full`;
  - overlap refused (and touching days are not an overlap: one pause's `toDate + 1` may be another's
    `fromDate`);
  - the sixth open pause refused;
  - a `reason` key refused;
  - owner scoping, and the tombstone pull.
- **The helpers:** each against edges (the first and last day, a range touching a pause, tombstoned
  rows ignored).
- **The check-in vectors** (§3a), with "left out, exactly as today" against the existing vectors.
- **The steps ramp vectors** (§3b), with the same check.
- **The connector:** `paused` on `get_days` and `get_today` with `days_off`, from live pauses only,
  and left out without the area.
- **Export:** `pauses.json`.
- **The flag list** gains `pauses`.

All figures are synthetic.

## 7. Design review

1. **What the server can't tell apart:** a planned break from one used to skip a hard week. That's
   fine: a pause only removes offers and nags. It never changes a target, and the safety messages
   still run.
2. **Older apps:** they never see the type (behind app-config `pauses`). The check-in and ramp
   inputs are optional, so older callers are unchanged.
3. **Offline:** a pause is a synced row; the app applies it locally at once, and the last write wins
   per row. Overlap is re-checked on the server, and a refused row comes back as the app's sync
   error (the plans' pattern).
4. **Abuse:** dates only, no text, 28 days, 5 open, 200 in all, and the existing write limits.
   Chained back to back, 5 open pauses cover at most about 140 days ahead (QA 3). That's fine: a
   pause removes offers and nags only, never a target or a safety message.
5. **Privacy:** dates only, behind the days-off area on the connector, in the export, and named on
   the privacy page.
