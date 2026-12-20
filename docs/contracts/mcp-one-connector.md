# One connector, with access set in the app

Status: **agreed (the owner's decision, 2026-12-07, "keep it simple and let the user control the
options in the app"). Server: built in two PRs (#755, the toggles; the second, everything else
here). The cutoff date is `GYM_CONNECTOR_STOPS_AT` in `server/src/lib/mcp-one-connector.ts`:
2027-01-14T00:00:00Z, 30 days after the 1.9 release on 2026-12-15 (the PM's cut, 2026-12-14).** It replaces the separate "Nokaru gym" connector
([`mcp-live-gym.md`](mcp-live-gym.md) §7) and M7's consented ceiling and step-up
([`mcp-write.md`](mcp-write.md) §2). M7's other rules still apply: the areas, caps, undo, confirm
tokens and audit.

**The idea:**
- There's one connector with every tool on it.
- Connecting Claude is a plain OAuth connect with no options.
- What Claude can see and change is a set of toggles in the app at **Settings › Claude access**, one
  per area. They can be changed at any time, with no reconnect.
- A new tool in a release follows its area's toggle. A new area appears in the app, off.

**Order:**
1. this contract;
2. the server PR;
3. the app PR (Settings › Claude access, App 1);
4. Site's privacy line, live before the app release.

More voice control (§8) is a follow-up contract: [`mcp-voice-control.md`](mcp-voice-control.md) (draft).

## 1. One connector

- **The main connector, `/api/fitness/mcp`, serves every tool.** That includes the live gym tools
  (`workout_status`, `log_set`, `do_later`, `undo_last`) and `set_pushup_rung`.
- **`gym` goes up to `write` on the main connector.** Write covers the live tools and
  `set_pushup_rung`, with every limit in mcp-live-gym.md §6 and §8:
  - the caps;
  - `confirm`;
  - same-grant undo;
  - the read-backs;
  - the audit.

  `workout_status` also needs `gym: write`: what's open right now is only useful for voice logging,
  and it's presence data (§5).
- **`/api/fitness/gym/mcp` takes no new grants once the server PR is promoted.** Its authorize step
  answers `invalid_request`. Its existing grants work unchanged until the cutoff (§7).

## 2. Connecting: a plain OAuth connect

- **The consent screen** is "Connect Claude to Nokaru", with no choices. It says:
  - what Claude can see and change is set in the app at Settings › Claude access;
  - Claude starts able to **read** meals, weights, days off, gym (gyms, gym sessions, workouts and
    the push-up surface), check-ins, steps, water, targets and recipes, and **change nothing**;
  - steps and workouts can come from Health Connect, but **Health Connect numbers** (heart rate,
    calories, distances, and workouts imported from it) **stay off** until the user turns on the
    Health Connect toggle in the app (Security on #734, for Play's Health Connect policy).

  It gets a new wording version, `draft-G-one-connector-2026-12-07`.
- **The token covers everything.** A completed consent grants `nokaru.read nokaru.write`. Scopes
  decide nothing per area: **the grant's `areas` decide on every call.**
- **The grant's `ceiling` is no longer read or enforced.** The GET still answers it (§3,
  "The wire") for older apps.
  `reconsent_required` goes away.
- **Starting levels for a new connection:**
  - **read** on every non-health area: `meals`, `weights`, `days_off`, `gym`, `checkins`, `steps`,
    `water`, `targets` and `recipes`;
  - **write** off everywhere;
  - **`health_connect`, `hurt_reports` and `body` at `none`**;
  - `foods` at `none` until a tool reads it.

## 3. Levels: toggles in the app

- **One level per area per connection** (per `mcp-grant`), `none`, `read` or `write`, up to the
  area's highest. Write implies read.
- **A new connection starts at §2's levels,** never at another connection's.
- **Only the signed-in app session can change levels.**
  - `PATCH /api/me/connected-apps/:id { areas?, preset? }` takes an app session only. An MCP access
    token, or any OAuth token, is refused (401/403), and a test pins it.
  - **`areas` is a merge:**
    - an area the PATCH leaves out keeps its level;
    - an area sent at its current level is a no-op, with no audit row;
    - an unknown area, or a level above the area's highest, is 400 `invalid_areas`, and nothing is
      changed;
    - a PATCH applies all its areas or none;
    - the answer is the connection's full levels.
  - No MCP tool can change levels, and there's no "request access" tool.
- **There's no step-up.** The signed-in app session is enough, for raises too. The `stepUp` field is
  ignored if an older app sends it.
- **The Health Connect filter stays** (`owned.ts`, SEC-031):
  - without `health_connect` at `read`, rows imported from Health Connect are left out;
  - so are activity and gym session `enrichment`, each cardio block's, each set's `hr`, and a Health
    Connect `distanceM`.
  - This holds whatever other area is on.
- **Health areas are ordinary toggles** that start at `none`. A PATCH may change several areas at
  once.
- **Raising Gym needs the 1.9 line** (QA 3 and App 1 on #734). Any PATCH that raises `gym`
  (none→read or read→write, through `areas` or a preset) must carry `gymLineShown: true`. Without
  it, the answer is 400 `gym_line_required` and nothing is changed.
  - The 1.9 app sends it when it has shown the Gym line: the read line names imported workouts and
    the push-up surface, and the write line names presence.
  - A 1.8 app never sends it, so it can't raise Gym, and shows its generic error. It can still lower
    Gym and change every other area.
  - So a grant lowered at migration (§7) is only ever raised again under the new line.
  - Lowering never needs it.
- **Presets** (`read_only`, `read_write_all`):
  - they never touch the health areas;
  - they never raise `gym` above `read`. Gym write carries presence, so it's turned on only by its
    own toggle, under its line (QA 3 on #734).
- **Lowering and revoking take effect at once,** for live tokens too.
- **Levels are read fresh on every tool call.** They're never in the token, and never cached past the
  request. Test: lower an area mid-session, and the next call is refused.
- **Every level change writes an audit row:** the grant, the area, and the levels before and after,
  ids and levels only. The app shows them as the connection's **access history** in Settings ›
  Claude access.
- **Each toggle has one short line under it** saying what it lets Claude do: a read line, and a
  write line for areas that have write, the health areas included. For example, Gym write: "Log
  sets in your open workout, and see whether you're working out right now."

**The wire (`GET /api/me/connected-apps`, app session only).** The answer has:
- **`areaTable`** at the top level, in display order:
  `[{ id, label, highest, presetHighest, health, readLine, writeLine }]`.
  - `writeLine` is null where `highest` is `read`.
  - `presetHighest` is the most `read_write_all` sets: `none` for the health areas, `read` for `gym`,
    and `highest` elsewhere. So the app doesn't hard-code the presets' caps.
  - The labels and lines are the server's, so a new area needs no app release.
- **Per connection:**
  - `areas`, the full levels;
  - `connector: 'main' | 'gym'`;
  - `stopsAt`: the cutoff (an ISO date) for a gym-connector grant once the PM sets it, else null;
  - `ceiling`, **kept for 1.8 and older apps**, which show their toggles only when it's present and
    cap every choice by it. It's answered as each area's highest level **on that connector**: the
    main connector's table, and `{ gym: 'write' }` on a gym grant. **One exception** (QA 3 on #734):
    on every main grant, `ceiling.gym` is the grant's **current** `gym` level, capped at `read`.
    - **Why:** 1.8 builds a preset on the phone as min(its own highest, `ceiling`), and its own Gym
      highest is `read`. With this `ceiling` its presets and Custom leave Gym where it is, so a 1.8
      app never sends a Gym raise. It would get `gym_line_required` and fail the whole PATCH.
    - **A grant lowered at migration** shows Gym off and disabled in 1.8.
    - **Once a 1.9 app turns Gym back on** (with `gymLineShown`), the answer follows the new level.
    - `ceiling` is never read on a PATCH. It stays in the answer while those apps are supported.

**Access history:** `GET /api/me/connected-apps/:id/access-history`, app session only, paged like
`claude-changes`.
- **Each row:** `{ at, area, from, to, reason }`, where `reason` is `app`, `migration` or `cutoff`.
- Ids and levels only.
- Another user's connection is 404.
- Stored as the existing `mcp-audit` rows: tool `area:<area>`, status `<from>-><to>`, and the
  reason in the row's `scope` (rows from before have none and read as `app`).
- Only areas the app has a toggle for can be turned on: `foods` and `body` stay `none` until a tool
  reads them (400 `invalid_areas`), and presets skip them.
  - There's no separate disclosure sheet and nothing recorded per area.
  - `healthConnectDisclosureShown` is no longer required: the Health Connect toggle's line carries
    the disclosure.
- **Wording-gated types go away.** Activity sessions, `live-session`, `live-command` and the push-up
  rows follow their area's level like every other type. No per-grant mark is kept.
  - **The live types** are the presence data. They need `gym: write` (§1), which only a toggle in
    the app turns on, under its line.
  - **A grant whose consent didn't name these types** doesn't start reading them. The migration
    lowers its `gym` instead (§7), and the user turns it back on with one toggle, under the Gym read
    line: "See your gyms, gym sessions, workouts and push-up surface. Workouts and numbers from Health
    Connect also need the Health Connect toggle."

## 4. Tools: always listed, refused when off

- **`tools/list` returns every tool, whatever the levels,** so a toggle never needs a rescan. Tool
  names and descriptions are public (AGPL), and nothing is protected by hiding them.
- **A call to an area that's off:**
  - **The area check runs first,** before validating arguments or touching any data.
  - **One fixed message,** the same whether or not records exist, with no user data in it. It's an
    MCP tool error with `{ say, status: "area_off", area }`:
    - for a write: "{Area} changes are off. Turn them on in Nokaru › Settings › Claude access.";
    - for a read: "{Area} is off for Claude. Turn it on in Nokaru › Settings › Claude access.";
    - `{Area}` is the area's fixed display name.
  - **It never links to a raise or offers one.**
  - **It counts against the same rate limits and caps as an allowed call,** and writes an `mcp-audit`
    row with result `area_off`, ids only.
- **Partial reads are unchanged.** A tool that reads several areas (`get_today`) leaves out an
  area that's off, with its keys absent. Only when every area it reads is off does it answer
  `area_off`, naming its first area.
- **Tool descriptions name what they need** ("Needs Gym: write in Nokaru"), so Claude can tell the
  user which toggle to turn on.

**New tools and new areas:**
- **A tool added to an existing area** follows that area's level at once. There's no migration and no
  reconnect.
- **A new area** is added to the area table at `none` for every grant. The app shows its toggle,
  off, from the GET's `areaTable`, so it needs no release.
- **`notifications/tools/list_changed` isn't sent, and `listChanged` isn't declared** (Security on
  #734). The endpoint is stateless, so there's no stream to send it on. Clients pick up a release's
  new tools on their next `tools/list`, which they do on reconnect.

## 5. Privacy and the gym connector's line

- **The main privacy text gains the presence line** (Site writes it, Security checks it): "If you
  turn on Gym changes, Claude can see whether you're working out right now, the exercise and the
  set, and log sets in that workout."
- **The gym connector's own text** is removed at the cutoff.
- **Both go live before the app release.**
- **Nothing new is stored about the user:** levels and audit rows are ids and levels.
- **Nothing new is exported.** The grant goes with the account, as now.

## 6. The app (App 1)

- **Settings › Claude access**, per connection:
  - every area the server lists, with its toggle (none / read / write, up to its highest);
  - the one line under each write toggle;
  - the two presets;
  - the access history (the audit rows: area, from, to, when).
- **A gym-connector grant** shows "This connection stops on {date}. Your main Claude connection can
  log sets once Gym changes are on." It can only be revoked.
- **Older apps (1.8 and before):**
  - they PATCH within their own area table, and a raise is accepted without step-up;
  - their step-up prompt never appears, because the server never answers `step_up_required`;
  - they don't show areas they don't know, which stay at their level;
  - **a 1.8 preset quietly lowers Gym write to read** (QA 3 on #734): 1.8 builds a preset as
    min(its own highest, `ceiling`), and its own Gym highest is `read`. The access history shows
    the change, and the 1.9 app turns Gym write back on.

## 7. Migration and the cutoff

- **Migration never raises anything** (Security (a)). It demotes instead of marking (the PM, keep it
  simple). Main grants keep their `areas`, with two exceptions, each written as an audit row with
  reason `migration` ("lowered at migration" in the access history):
  - **`gym: write` becomes `gym: read`.** Today it agreed only to `set_pushup_rung`. Under this
    contract it would also gain the live tools and presence (Security on #734). The user turns Gym
    changes back on in the app with one toggle, under its line.
  - **`gym` becomes `none`** on a grant whose consent wording didn't name every type the area now
    covers: activity sessions with their Health Connect numbers, and the push-up rows. That's
    wording outside the draft-F pair (`PUSHUP_CONSENT_WORDING`), the latest to name them. The user
    turns Gym back on with one toggle, under its read line. A grant already at `gym: none` is left
    alone.
- **`ceiling` is ignored on writes,** and answered as described in §3.
- **Gym-connector grants keep working until the cutoff,** unchanged. Their `gym: write` is not copied
  to the main grant: the owner turns Gym changes on once in the app.
- **The cutoff: 30 days after the 1.9 app release.** That's the first app that can turn Gym changes
  on for the main connector (App 1 on #734). 1.8 apps keep gym at read.
  - The PM sets the date once the release is out. Until then, `stopsAt` is null and there's no
    cutoff.
  - The app shows the date.
  - After it, gym-connector access and refresh tokens are refused (401 `invalid_token`), and their
    grants are revoked, with an audit row.
  - The resource stays registered until a later release removes it, so clients get an OAuth error,
    not a 404.

## 8. More voice control (a follow-up contract: [`mcp-voice-control.md`](mcp-voice-control.md))

Listed so the server PR leaves room. Each would be a new `live-command` kind under `gym: write`,
with the read-backs, idempotent `clientId`, caps and same-grant undo of mcp-live-gym.md:
- `start_workout` (the planned session, or a repeat);
- `end_workout` (confirmed first);
- `skip_lift`;
- `set_next_weight` (with `log_set`'s plausibility check);
- `add_lift` (catalogue ids only).

**"Start" needs a tap.** The server has no push channel, and the app polls only during an open
session in the foreground. So `start_workout` records a start request (one per user, 30 minutes),
and answers "Open Nokaru and tap Start". The app offers it when next opened. A server push would
be its own decision, because it means new data and its own privacy line.

## 9. The five-minute check

1. **What the server can't tell apart:** nothing new. Only the app session changes levels, and every
   change is audited.
2. **Older apps:** they keep working with their own toggles and lose their step-up prompt. Older
   Claude clients see every tool listed, and an off area gets the fixed message.
3. **Offline:** levels are server-side. The app shows its last copy, and a toggle needs the server.
   The live tools behave as today.
4. **Abuse:**
   - no MCP or OAuth token can change a level;
   - refused calls count against the caps;
   - the fixed message reveals nothing about data;
   - the gym connector's tokens die at the cutoff.
   - **The trade the owner chose:** without step-up, a stolen app session could raise levels. The
     access history shows every change, and revoking is immediate.
5. **Privacy:**
   - new connections start with no health data and no writes;
   - the presence line is in the main privacy text before release;
   - audit rows are ids and levels only.

## 10. Tests (the server PR)

1. **Consent:**
   - a new grant gets exactly §2's levels and both scopes;
   - the consent form's area fields are ignored;
   - a gym-connector authorize after promotion is `invalid_request`.
2. **PATCH:**
   - a raise above an old ceiling is accepted, with no step-up and no `reconsent_required`;
   - an MCP or OAuth token is refused;
   - several areas, health areas included, change in one PATCH;
   - presets never touch the health areas, and `read_write_all` leaves `gym` at `read`;
   - on every main grant, the GET's `ceiling.gym` is its current `gym` level capped at `read`
     (`none` after migration, `read` after a 1.9 raise, `read` at `write`), and `highest` elsewhere;
   - **1.8 presets:** on a `gym: none` grant, a 1.8-style preset PATCH (gym echoed at `none`, other
     areas raised) is accepted;
   - a gym raise (by `areas` or a preset) without `gymLineShown: true` is 400 `gym_line_required`,
     as a 1.8 app sends it, with nothing changed; with it, it's accepted; lowering gym needs nothing;
   - `areaTable` carries `presetHighest`;
   - an absent area keeps its level, an echoed unchanged area writes no audit row, and an invalid
     area is 400 `invalid_areas` with nothing changed;
   - the GET answers `areaTable`, `connector`, `stopsAt`, and `ceiling` as each area's highest on
     that connector, for main and gym grants;
   - the access history lists app, migration and cutoff rows, paged, and is 404 for another user;
   - a lower is immediate;
   - every change writes an audit row, and the history lists it.
3. **Fresh levels:** lower `gym` mid-session, and the next `log_set` is `area_off`.
4. **`tools/list`:**
   - every tool at the starting levels;
   - an off-area call gets the fixed message, identical with and without data, before any argument
     check;
   - it counts against the caps and audits `area_off`.
5. **The Health Connect filter at draft-G defaults:**
   - `enrichment`, `sets[].hr`, cardio enrichment and a Health Connect distance read null;
   - imported rows are absent;
   - with `health_connect: read` they show.
6. **Gym write on main:**
   - with `gym: write`, the live tools and `set_pushup_rung` run;
   - with `gym: read`, `workout_status` is `area_off`;
   - undo across the two connectors is `nothing_to_undo`.
7. **Wording gates gone:**
   - any grant reads activity sessions and push-up rows at `gym: read`, and the live types only at
     `gym: write`;
   - an old-wording grant lowered to `gym: none` can't be raised by a 1.8-style PATCH (no
     `gymLineShown`); raised with it, it reads them like any other grant.
8. **New tools:**
   - a test-only tool registered in an existing area follows its level;
   - a new area defaults to `none` and is listed by `GET /api/me/connected-apps`;
   - `initialize` doesn't declare `tools.listChanged`.
9. **Migration:**
   - main grants' `areas` are unchanged, except for the two `gym` changes below;
   - `gym: write` becomes `gym: read`;
   - `gym` becomes `none` on old-wording grants only (draft-F grants keep `read`);
   - both are audited with reason `migration`;
   - migration run twice changes nothing more;
   - a gym grant's write isn't copied;
   - with `stopsAt` set and passed (a test clock), gym tokens are refused and the grants revoked,
     with a `cutoff` history row; with `stopsAt` null nothing is cut off.
