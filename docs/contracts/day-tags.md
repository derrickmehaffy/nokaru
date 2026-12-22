# Day tags: contract

**Status: draft.** Owner: the Server session. The app (data, Today, History, check-in line) is
App 2's; the privacy line is Site's. The design and its sources are in
[context-and-goals.md §1](../reference/context-and-goals.md#1-day-tags-linked-to-the-trend-p15-with-context-tags-on-weigh-ins)
(P15), option A as the owner decided on 2026-12-03 (#572): preset tags, the offer hold for
water-shift tags, and one fixed check-in line. Nothing statistical (option B stays out).
Security's positions on #572 are kept: the tags are split on the connector, the Period tag is
phone-only, and a tag never suppresses a safety message. Security's ruling of 2026-12-19 (via the
PM) allows neutral writes under five conditions, each mapped in §4 ("Security's conditions").

This PR is the contract, the shared keys and schemas, and the check-in rule with its vectors. The
server type and the connector tools (§2, §4) follow as their own PR against it.

## 1. The keys

Preset keys only. **There is no free text**: a note field invites medicine names and diagnoses,
which the app doesn't need. In `@nokaru/shared` (`shared/day-tags.ts`), in the app's display order:

| Key | Synced | Connector | Water shift (§3) |
|---|---|---|---|
| `creatine` | yes | `day_tags`, read and write | `since` |
| `period` | **never** | **never** | `recent` |
| `travel` | yes | `day_tags`, read and write | `recent` |
| `saltyMeal` | yes | `day_tags`, read and write | `recent` |
| `newMedicine` | yes | `sensitive_tags`, **read only** | `since` |
| `lateMeal` | yes | `day_tags`, read and write | — |
| `alcohol` | yes | `sensitive_tags`, **read only** | — |
| `shortNight` | yes | `day_tags`, read and write | — |
| `sore` | yes | `day_tags`, read and write | — |

- The groups are exported: `DAY_TAGS` (all 9), `DEVICE_ONLY_DAY_TAGS` (`period`),
  `SYNCED_DAY_TAGS` (the other 8), `NEUTRAL_DAY_TAGS` (6), `SENSITIVE_DAY_TAGS` (`newMedicine`,
  `alcohol`) and `WATER_SHIFT_TAGS` (5, with their kind).
- **Creatine is neutral** (PM, 2026-12-19): it's a supplement. The decision named medicine, alcohol
  and period as the sensitive ones.
- **Period never leaves the phone** (owner, Q4 on #572). It's a device-only entry:
  - never synced: the server's `tag` enum has no `period`, so a row with it is a 400;
  - never on the connector, never in an export from the server, never in check-in `stats`;
  - cleared on sign-out and on wipe, with the other device-only data.
- **Adding a key later** is additive (a new enum value), but an older app drops a row whose key it
  doesn't know. A new key ships with an app-config flag of its own.

## 2. The `day-tags` type

A per-user collection type, `GET/POST/PUT /api/day-tags` (Bearer, role **Member**). It follows
every rule in [`sync.md`](sync.md): owner-scoped, idempotent by `clientId`, tombstoned by
`deletedAt`, keyset pulls by `updatedAt`, unknown keys dropped.

| Field | Who sets it | Rules |
|---|---|---|
| `clientId` | client | UUID v4, fixed at create |
| `localDate` | client | `YYYY-MM-DD`, the user's own date the tag is on, inside sync.md's "Dates are bounded" window when set (400 `date_out_of_range` otherwise) |
| `tag` | client | one of `SYNCED_DAY_TAGS` |
| `documentId`, `updatedAt`, `deletedAt` | server | as on every per-user type |
| `addedBy`, `lastEditedBy`, `byClient` | server | the connector markers ([`mcp-write.md`](mcp-write.md) "Marked rows") |

- **One live row per owner, `localDate` and `tag`.** This is the `day-offs` rule (sync.md "One
  live row per owner and key") with a two-field key:
  - a second live row for the same date and tag is **409** with `error.details`
    `{ code: "already_exists", field: "tag", documentId, clientId }`, for the app to adopt;
  - a tombstone frees the pair.
- **`localDate` and `tag` are fixed at create.** A `PUT` that changes either is
  **400 `day_tag_fixed`**. Untagging is a tombstone (`deletedAt`), and re-tagging after it is a new
  row or the same row brought back (`deletedAt: null`, checked like a create).
- **Bad shape:** 400 `ValidationError` with `error.details.issues[]`. Messages name the field, never
  the value.
- **Shared schemas:** `DayTagInput` and `DayTag` in `shared/schemas.ts`.

### Privacy (all tags)
- **Never logged**, in any field, by the app or the server. Validation messages name the field only.
- **Export:** included, as every per-user type. **Account deletion:** hard-deleted at once,
  tombstones included.
- **How long an untagged row is kept:** an untag is a tombstone (`deletedAt`, the key and date
  kept so other devices learn of it on sync). The daily purge (`purgeTombstones`,
  config/cron-tasks.ts) **hard-deletes it 90 days after the untag**, as for every per-user type.
  A "Changes by Claude" row (ids only, never the key) is kept **30 days** (`purgeClaudeChanges`).
- **Never in check-in `stats`**: not the tags, not the held reason. The hold is worked out on the
  phone when the check-in is shown (§3).
- **Site** adds a "Day tags" line to the privacy page under "What the app stores", and to the
  Claude section (both areas off unless their own toggle is turned on; Claude can add or remove
  only the neutral tags, never medicine, alcohol or period). It's live before the app build that
  collects tags (health-copy.md checklist), and before the server's writes go on (§4, condition 5).

## 3. The check-in hold (`contextTag`)

Pure, in `shared/checkin/context-tag.ts` and `decision.ts`, run on the phone (the app's
`features/checkin/model.ts`), so the Period hold never leaves the device.

### Which tag holds: `contextTagFor({ tags, completeWeeks })`
- `tags` are `{ tag, day }`, with `day` the **tracking day** (day 1 is the start date; a tag dated
  before it is day 0 or less). The app passes every tag it has, synced and device-only.
- The rate window's last day is **`7 × completeWeeks`** (rate.ts, A3). A tag after it never holds:
  the weigh-ins it could move aren't in the window.
- **`since` tags** (`creatine`, `newMedicine`): the shift builds over 3–4 weeks. The tag holds
  while the window's last day is **0–27 days after it** (`DAY_TAG_SINCE_DAYS = 28`).
- **`recent` tags** (`period`, `travel`, `saltyMeal`): a short shift. The tag holds when it's on
  one of the window's **last 7 days** (`DAY_TAG_RECENT_DAYS = 7`).
- Other keys never hold.
- Of several that hold, the **latest day** wins; on one day, the `DAY_TAGS` order. The answer is
  `{ tag, day }` or `null`, and the app names that tag and its date in the check-in line.

### Where it sits in the decision
`CheckInDecisionInput` takes an optional **`contextTag`** (the result above). A new
`noOfferReason`, **`contextTag`**, comes **last**: after `atGoal` and `noOptionLeft`, just before
the offer would be made.
- **A tag only ever replaces an offer that would have been made.** Every earlier reason wins:
  `tooEarly`, `notEnoughData`, `safetyFirst`, `notEnoughLogging`, `changeTooRecent`,
  `declinedRecently`, `onTrack`, `atGoal`, `noOptionLeft`.
- **The safety messages always run and are never held** (Security on #572), the fast-loss
  "eat more" offer included.
- Left out or `null`, nothing changes: older callers behave as before.
- **Why last, not before `onTrack`** (App 2's plan said "after `safetyFirst`, before `onTrack`"):
  the line says Nokaru "isn't suggesting a change this week". That's only true when a change was
  about to be suggested. An on-track or at-goal week keeps its own line, and a logging gap keeps its
  nudge.

### Vectors
`server/tests/fixtures/checkin/context-tag-vectors.json` (v1.1): 22 `contextTagFor` cases (every
boundary: day 0, 27 and 28 after; the window's last day; the check-in day; 3 and 4 complete
weeks; ties, with the winner listed first and second; non-water-shift keys) and 13 `checkInDecision` cases (the hold, and each reason and
safety message that wins over it). The server runs them in `tests/shared/context-tag.test.ts`; the
app runs the same file. `checkin-vectors.json` is unchanged (v1.6).

### The line (App 2's copy, signed off on the app PR)
One fixed line under the check-in's numbers when `noOfferReason` is `contextTag`, for example:
"You tagged Creatine on 12 Nov. Creatine often adds some water weight for a few weeks, so Nokaru
isn't suggesting a change this week." Plus a "How this works" sheet. No statistics, no
"this tag goes with that change".

## 4. The connector

Two new areas in `lib/mcp-areas.ts` (Security on #572, Q2: split the tags). **Both are health
areas** (Security, 2026-12-19): none by default, never in a preset, set only by their own switch in
the app's Settings › Claude access, and never offered or granted at consent (the plain consent
screen grants no areas, mcp-one-connector.md §2).

| Area | Keys | Highest | Health | Default for a new connection | Presets |
|---|---|---|---|---|---|
| `day_tags` | the 6 neutral keys | write (read until writes go on, condition 5) | **yes** | none | **never** |
| `sensitive_tags` | `newMedicine`, `alcohol` | **read** | **yes** | none | **never** |

- Both are in **`NOT_IN_LEGACY`**: a legacy grant never reads a tag.
- Both start at `none` on every existing grant (mcp-one-connector.md §4, "A new area"). The app
  shows their toggles from the GET's `areaTable`, with no release.
- **`sensitive_tags` is never write.** A write needs the health-write conditions and its own review.
- **The area table rows** (display text; Site may tune the wording):
  - `day_tags`: "Day tags", "See your day tags, like travel or a short night.", "Tag or untag a day
    for you (not medicine or alcohol)."
  - `sensitive_tags`: "Medicine and alcohol tags", "See your New medicine and Alcohol day tags.",
    no write line.

### Security's conditions (2026-12-19) and where each is met
1. **A health area, off by default, its own switch only:** the table above (`HEALTH_AREAS`,
   `startingLevels`, `presetHighestOn`); no consent screen registers it.
2. **A closed server-side list of writable keys:** `NEUTRAL_DAY_TAGS` (creatine, travel, saltyMeal,
   lateMeal, shortNight, sore), checked by the tool's input enum **and again in the writer**.
   `newMedicine` and `alcohol` are refused at every level and grant combination: Claude can't add,
   remove or change them (a test runs every combination). `period` has no server field at all.
3. **Bounded writes:** the last 30 days, never the future (the `mark_day_off` rule); each write
   counts toward the connector's daily write limit like every write tool; every write is in
   "Changes by Claude" with Undo.
4. **Stored keys only:** answers carry the stored keys, never an inferred label; no tag value in
   logs, crash reports, audit rows (ids only) or change snapshots (`deletedAt` and markers only).
5. **Writes stay off until Site's reworded privacy line is live.** A code switch, not an env
   flag: `DAY_TAG_WRITES_LIVE` in `lib/mcp-areas.ts`, `false` in the server PR (#941) and `true`
   since Site's line went live (#938, 2026-12-19). While off,
   `day_tags`' highest level is `read` (a stored `write` reads as `read`, the app shows no write
   option, and `tag_day`/`untag_day` answer `area_off`). A one-line follow-up PR turns it on once
   Site's line is live; tests switch it on in both module copies, as `inProcessLocks` does.

### The row filter (one place: `lib/owned.ts`)
The `day-tag` type is readable with **either** area at `read`. Every read adds a filter on `tag`
to the keys of the areas the grant reads, so no tool can forget it:
- `day_tags` only: the neutral keys;
- `sensitive_tags` only: the sensitive keys;
- both: all 8; neither: `area_off` (mcp-one-connector.md §4), naming `day_tags`.
- **A filtered-out tag is absent, never hinted at** ("2 more tags" would say a sensitive one
  exists).

### Tools
| Tool | Needs | Input | Does |
|---|---|---|---|
| `get_day_tags` | `day_tags` or `sensitive_tags`: read | `{ from, to }`, user-local dates, at most 31 days | `{ days: [{ date, tags: [key…] }] }`: only days with a readable tag, keys in `DAY_TAGS` order |
| `tag_day` | `day_tags`: write | `{ clientId, localDate, tag }`, `tag` one of the 6 neutral keys | Adds the tag. `status: "created"`, or `"existing"` with the live row when the date already has it (no second row). Marked `addedBy: mcp` |
| `untag_day` | `day_tags`: write | `{ localDate, tag }`, `tag` one of the 6 neutral keys | Tombstones the live row. `status: "removed"`, or `"absent"` when there was none. Marked `lastEditedBy: mcp` |
| `get_today` | (adds) | — | `dayTags: [key…]`, today's readable tags, when either area is read; absent otherwise |

- **The input enum is the gate for sensitive keys.** `tag_day` and `untag_day` take only the 6
  neutral keys, so `newMedicine`, `alcohol` and `period` are refused as bad arguments (`-32602`)
  before any data is touched. `untag_day` can't remove a sensitive tag the user set in the app.
- **Dates:** `tag_day` and `untag_day` take a `localDate` at most 30 days back and never in the
  future, in the user's time zone, the `mark_day_off` rule (mcp-write.md "Dates").
- **Annotations:**
  - `get_day_tags`: read-only;
  - `tag_day`: `readOnlyHint: false`, `destructiveHint: false`, `idempotentHint: true`;
  - `untag_day`: `destructiveHint: true`, `idempotentHint: true`.
- **Changes and undo:** both writes show in the app's "Changes by Claude" list with type `day_tag`
  and can be undone there, as for a day off ([`mcp-write.md`](mcp-write.md) "Changes"):
  - undoing a `tag_day` tombstones the row;
  - undoing an `untag_day` brings it back; while the pair is live again (re-tagged since), the
    undo is refused by the live-key rule (409 `already_exists`), and nothing changes.
- **Descriptions** name the keys in plain words, say "Needs Day tags: write in Nokaru", and say the
  tags are the user's own notes, not a diagnosis. Answers use the stored keys only, never an
  inferred label (health-copy.md).
- **Tool annotations, rate limits, audit rows** (ids only, never a key): as every connector tool.

## 5. Compatibility and gating

- **Announced:** `GET /api/app-config` answers **`dayTags: true`** on a server that has §2 and §4's
  reads (a literal `true`, COMMON §3). Writes going on later (condition 5) need no app change: the
  area table's `highest` and `writeLine` change with it. Without it the app keeps every tag on the phone, holds the offer
  from them as usual, and syncs nothing. No env flag.
- **Additive:** a new type, two new areas, one optional decision input and one new reason. Apps
  that don't know `contextTag` never pass it, so never see the reason.
- **Older apps** never call `/api/day-tags`. They draw the two new area rows from the GET's
  `areaTable`, as any new area.

## 6. Tests (the server PR)

1. The type: create, the two-field live key (409 with details; a tombstone frees it; another user
   or another tag on the same date is fine), `localDate`/`tag` fixed (400), `period` refused (400),
   out-of-range dates, no value in any error message.
2. The areas: the area table (both health), `NOT_IN_LEGACY`, presets never raise either,
   `startingLevels` (both none), `sensitive_tags` can't be set to write (`invalid_areas`), and with
   writes off `day_tags` can't either.
3. The row filter: each of the four grant combinations through `listOwned` and `getOwned`, and
   `get_day_tags` / `get_today` answers with no trace of a filtered tag.
4. `tag_day` / `untag_day`: each sensitive key and `period` refused before any read, under every
   grant combination, with no row added, removed or changed; `existing` and `absent`; the date
   window; the markers; the daily write limit; undo both ways; `area_off` with the write off and
   with `DAY_TAG_WRITES_LIVE` off.
5. App-config pins `dayTags: true` (and the notices tests' pin).

## 7. Design review

1. **What the server can't tell apart:** a tag the user set in the app from one Claude set, except
   by the markers. Both count the same in the hold.
2. **Abuse:** a connector with `day_tags: write` could add a `creatine` tag to hold the slow offer
   for 4 weeks. The offer is only an offer, the change shows in "Changes by Claude" with undo, and
   safety messages are never held. Accepted.
3. **Sensitive inference:** a grant with only `day_tags` sees no sensitive key, and no count or gap
   hints at one. The held reason is never stored, so `checkins` reveals nothing either.
4. **Period:** no server field exists to leak it.
