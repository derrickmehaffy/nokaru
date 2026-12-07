# One connector, with access set in the app

Status: **agreed (the owner's decision, 2026-12-07; the PM's design with Security's proposals (a),
(b) 1–7 and (c), accepted by the PM), not built.** It replaces the separate "Nokaru gym" connector
([`mcp-live-gym.md`](mcp-live-gym.md) §7) and M7's consented ceiling
([`mcp-write.md`](mcp-write.md) §2.2). Every other M7 rule still applies.

**Why:**
- Every read, write and update tool goes on the single connector.
- Users already pick per-area levels, and that setting belongs in the app at **Settings › Claude
  access**, where it can be changed at any time. Nobody has to disconnect and reconnect Claude to
  change what it can do.
- MCP clients can rescan for new tools.

**Order:**
1. this contract;
2. the server PR;
3. the app PR (Settings › Claude access, App 1);
4. Site's privacy line, live before the app release.

Part 2, more voice control (§8), is a follow-up contract.

## 1. One connector

- **The main connector, `/api/fitness/mcp`, serves every tool.** That includes the live gym tools
  `workout_status`, `log_set`, `do_later` and `undo_last`, and `set_pushup_rung`.
- **`/api/fitness/gym/mcp` keeps working for its existing grants until the cutoff (§7),** unchanged:
  - it serves its four tools to its own grants;
  - their live data stays scoped as today;
  - **no new grant** can be made on it once the server PR is promoted. Its authorize step answers
    `invalid_request`, and the consent screen points to the main connector.
- **Each tool needs its area at the level it uses.** The area table is M7's (§1 of mcp-write.md),
  with these changes:

| Area | Change |
|---|---|
| `gym` | highest level **write** on the main connector. Write covers the live tools (`log_set`, `do_later`, `undo_last`) and `set_pushup_rung`. `workout_status` needs `gym: read` |
| every area | reachable up to its highest level from the app, with step-up (§3). There is no ceiling below it |

## 2. Starting levels for a new connection (Security (a))

- **Read** on `meals`, `weights`, `days_off`, `gym`, `checkins`, `steps`, `water`, `targets` and
  `recipes`.
- **Write** is off everywhere, including the live gym tools and `set_pushup_rung`.
- **The health areas** (`health_connect`, `hurt_reports`, `body`) start at `none`. They're never in
  a preset and are raised one at a time, as today.
- **`foods`** stays `none` until a tool reads it.
- **Voice logging** is one raise of `gym` to write in the app, with step-up.
- **Migration:** existing grants keep exactly the levels they hold today. Migration never raises
  anything. A main grant doesn't inherit a gym-connector grant's write.

## 3. The app is the authority on levels (Security (b))

**The consent screen.** It becomes a plain "Connect Claude to Nokaru":
- what Claude can see and change is set in the app at **Settings › Claude access**;
- it lists the starting levels of §2, in words;
- it has no per-area choices and no presets;
- it gets a new wording version (`draft-G-one-connector-2026-12-07`).

**The token.** A completed consent grants `nokaru.read` and `nokaru.write`. The scope no longer
decides anything per area: **the grant's `areas` decide on every call** (§5). The grant's `ceiling`
is no longer read or enforced. A later PR drops it. `reconsent_required` goes away: no PATCH answers
it.

**What replaces the ceiling.** The ceiling guaranteed that a token held on Claude's side can never
gain more access than the user saw in the browser. These rules keep that guarantee (Security
(b) 1–7, as written):

1. **Only the app's signed-in session can change levels.** No MCP tool and no OAuth access token can
   change connected-apps. A `PATCH /api/me/connected-apps` with an MCP token is 401/403, and a test
   pins it. No "request access" tool grants anything.
2. **Step-up for every raise** (none→read and read→write), with the health areas raised one at a
   time, as `connected-apps.ts` does now. Lowering and revoking are immediate, with no step-up.
3. **Every raise is audited and shown to the user** on their other signed-in devices: a push, or at
   minimum an entry in the app's access history. That way an unwanted raise is visible.
4. **Levels stay per connection** (per `mcp-grant`), never per user. A new connection starts at (a),
   never at another connection's levels.
5. **Levels are read fresh on every tool call.** They're never baked into the token or cached past
   the request, so a lowering applies to the next call. Test: lower a level mid-session, and the
   next call is refused.
6. **First write in an area:** the first time write is turned on for an area, the app shows its
   disclosure and records it per grant, as `healthConnectDisclosureShown` does. The consent screen
   says levels are set in the app and states the starting levels.
7. **Gym connector cutoff:** after the cutoff, gym-connector access and refresh tokens are refused
   and their grants are revoked. Their gym write isn't carried over to the main grant.

**How these apply here:**
- **The step-up** is M7's unchanged: the 10-minute credential window, else the TOTP code or the
  password. It has the same fixed 401, rate limits and no echo.
- **(b)3, shown on other devices:** the server has no push channel, so the minimum applies. The
  raise is an entry in the app's access history (the `mcp-audit` row, ids and levels only), shown
  in Settings › Claude access on every device. A push is a later item.
- **(b)6, the first-write disclosure:**
  - `PATCH /api/me/connected-apps/:id` carries `writeDisclosureShown: [area, …]`.
  - A raise to `write` in an area the grant hasn't recorded is 400 `disclosure_required`, unless
    the PATCH names that area.
  - The grant stores the areas, as it stores `healthConnectDisclosureShown`.
  - **The gym disclosure** includes the presence line: "Claude can see whether you're working out
    right now, the exercise and the set, and log sets in it."
- **Presets** stay in the app: `read_only` and `read_write_all`, never touching the health areas.
  `read_write_all` raises every non-health area to its highest level, so it needs step-up and every
  write disclosure it would turn on.

**Wording-gated types** (`CONSENT_GATED_UIDS`: activity sessions, `live-session`, `live-command`,
push-up rows):
- **`draft-G` is added to every allowlist,** because the app now holds the disclosures.
- **An existing grant on an older wording** reads a gated type once the app records the disclosure
  for it:
  - **the area's write disclosure** for `live-session`, `live-command` and the push-up rows;
  - **a one-time "what Claude can see" sheet** (`accessTermsShown: 'draft-G'` on the PATCH, stored on
    the grant) for activity sessions.
- **Lowering never needs either.** Until a grant records them, its gated types stay unreadable, as
  today.

## 4. Tools are always listed (Security (c))

- **`tools/list` returns every tool, whatever the grant's levels.** A level change then needs no
  rescan.
- **Listing every tool is fine** (Security (c)): tool names and descriptions are public (AGPL), and
  nothing is protected by hiding them.
- **The conditions:**
  - The area check runs first, before validating arguments or touching any data.
  - A refused call gets one fixed message, the same whether or not records exist, with no user data
    in it.
  - The message may say "turn it on in Nokaru › Settings › Claude access". It never links to a
    raise or offers one.
  - Refused calls count against the same rate limits as allowed calls.
- **The fixed messages:**
  - an MCP tool error with `{ say, status: "area_off", area }`;
  - for a write: "{Area} changes are off. Turn them on in Nokaru › Settings › Claude access.";
  - for a read: "{Area} is off for Claude. Turn it on in Nokaru › Settings › Claude access.";
  - `{Area}` is the area's fixed display name, never user text.
- **Partial reads are unchanged** (mcp-write.md §2.4). A tool that reads several areas (`get_today`)
  leaves out the parts of an area that's off, with keys absent, never empty. Only when **every** area
  it reads is off does it answer `area_off`, naming its first area.
- **`notifications/tools/list_changed` is never sent.** The endpoint is stateless, so there's no
  stream to send it on. With every tool listed, the list changes only when a server release adds a
  tool, and clients rescan on reconnect.
- **Tool descriptions** name the area and level each tool needs ("Needs Gym: write in Nokaru"), so
  Claude can tell the user.
- **Unchanged:** M7's write caps, the live caps (mcp-live-gym.md §8) and the audit. A refused call
  writes an `mcp-audit` row with result `area_off`, ids only.

## 5. `gym: write` on the main connector

- **What it covers:**
  - the live tools (mcp-live-gym.md §6), with every limit there: the caps, `confirm`, undo, the
    read-backs and the per-grant audit;
  - and `set_pushup_rung` (profile.md).
- **Unchanged:** `get_gym`, `list_workouts`, `get_next_session` and `workout_status` stay at
  `gym: read`.
- **The live data's scope is unchanged:** one user's open snapshot and commands, per grant. Undo
  stays same-grant, so a main grant can't undo a gym-connector grant's set, or the reverse.
- **"Recent changes by Claude"** lists the main grant's live commands as it lists the gym grant's
  (§8a there).
- **Privacy (Site, Security checks):**
  - the main privacy text gains the presence line: "If you allow it, Claude can see whether you're
    working out right now, the exercise and set, and log sets in that workout."
  - The gym connector's own text is removed at the cutoff.
  - The line goes live before the app release.

## 6. The app (App 1)

- **Settings › Claude access:**
  - it shows every area of each connection with its three-way choice, up to the area's highest
    level;
  - the presets;
  - the access history: raises, lowers and refusals, ids and levels only.
- **A raise** asks for step-up when the server says so, and shows the area's write disclosure (§3)
  the first time.
- **A gym-connector grant** shows "This connection stops on {date}. Claude's main connection can do
  the same once you allow Gym: write." It has no actions besides revoke.
- **The consent screen copy** (server-rendered) follows §3. Site and Security check the wording.
- **Older apps (1.8 and before):**
  - they PATCH within what they know;
  - a raise they send above the old ceiling no longer gets `reconsent_required`; it's accepted with
    step-up, and they show the result;
  - they never send `writeDisclosureShown`, so a raise to write from an older app is 400
    `disclosure_required`, and they show their generic error. Write can only be turned on from a
    1.9 app, which shows the disclosure. That's safe, and documented in the release notes.

## 7. Migration and the cutoff

- **Main grants keep their `areas` exactly.** Nothing is raised. Their `ceiling` is no longer
  enforced.
- **Gym-connector grants keep working until the cutoff,** unchanged. Their `gym: write` is **not**
  copied to the main grant (Security (b)7, the PM 2026-12-07): the owner raises gym to write once in
  the app, with step-up.
- **The cutoff: 30 days after the server PR is promoted.** The PM sets the date at promotion, and the
  app's banner (§6) shows it.
  - After it, gym-connector access and refresh tokens are refused (401 `invalid_token`), and their
    grants are revoked. The revoke is audited.
  - The resource stays registered, so a client gets a clean OAuth error, not a 404, until a later
    release removes it.

## 8. Part 2: more voice and live control (a follow-up contract)

Listed here so the server PR leaves room for them. Each is a new `live-command` kind, under `gym:
write`, with the read-backs, idempotent `clientId`, caps and same-grant undo of mcp-live-gym.md.

| Tool | Does | Notes |
|---|---|---|
| `start_workout` | `{ clientId, kind: "planned" \| "repeat", repeatOf? }` | **Start needs a tap** (below) |
| `end_workout` | the app's "End workout" | `needs_confirmation` first, then `confirm: true` |
| `skip_lift` | skips the projection's current lift, with a reason | skip reasons as slot outcomes |
| `set_next_weight` | changes the next set's planned weight | the `confirm` plausibility check of `log_set` |
| `add_lift` | appends a catalogue lift to the open session | catalogue ids only, as `slots` added entries |

**How "start" reaches a phone in a pocket: it needs a tap.**
- The server has no push channel, and the app polls only while a session is open and the app is in
  the foreground.
- So `start_workout` records a pending start request (one per user, 30 minutes). It answers "Open
  Nokaru and tap Start. Your session is ready."
- When the app next comes to the foreground, it offers that session with one tap.
- A server push (a new user token, new data, its own privacy line) is a separate decision. A
  foreground service only helps once a session is open.

## 9. The five-minute check

1. **What the server can't tell apart:** a raise made in the app from one made any other way. That
   can't happen: only an app session can PATCH (§3 (b)1), with step-up and an audit row.
2. **Older apps:**
   - 1.8 apps keep working: they lose `reconsent_required`, and can't turn write on (they get
     `disclosure_required`).
   - Older Claude clients see more tools listed, and a call to an off area gets the fixed message.
3. **Offline:**
   - levels are server-side, and the app shows its last pulled copy;
   - a raise needs the server, because of step-up;
   - the live tools behave as today (the phone applies commands).
4. **Abuse:**
   - no token can raise anything (§3 (b)1);
   - every raise needs step-up and is audited and shown;
   - refused calls count against the caps;
   - the fixed message reveals nothing;
   - the gym connector's tokens die at the cutoff.
5. **Privacy:**
   - the starting levels hold no health data;
   - the presence line moves to the main privacy text before release;
   - audit rows hold ids and levels only;
   - nothing new is exported. The disclosure records on the grant go with the grant.

## 10. Tests (the server PR)

1. **Consent:**
   - a new main grant gets exactly §2's levels and both scopes;
   - the consent form's area fields are ignored;
   - a gym-connector authorize after promotion is `invalid_request`.
2. **PATCH:**
   - a raise above an old ceiling is accepted with step-up, with no `reconsent_required`;
   - without step-up it's 401 `step_up_required`;
   - an MCP token is refused, 401/403;
   - a health area is raised one at a time;
   - a raise to write without its disclosure is 400 `disclosure_required`;
   - a lower is immediate with no step-up;
   - every change is audited.
3. **Levels on every call:** lower `gym` mid-session, and the next `log_set` is refused `area_off`.
4. **`tools/list`:**
   - every tool for a grant at the starting levels;
   - a call to an off area gets the fixed message, identical with and without data, before any
     argument check;
   - it counts against the caps and writes an `area_off` audit row.
5. **Gym write on main:**
   - a main grant at `gym: write` (with the disclosure recorded) runs `log_set`, `do_later`,
     `undo_last` and `set_pushup_rung`;
   - undo across the two connectors is `nothing_to_undo`.
6. **Wording-gated types:**
   - an old-wording grant reads `live-session` only after the gym write disclosure is recorded;
   - it reads activity sessions only after `accessTermsShown`.
7. **Migration:**
   - main grants' `areas` are unchanged;
   - a gym grant's write isn't copied;
   - after the cutoff (a test clock), gym tokens are refused and grants revoked.
