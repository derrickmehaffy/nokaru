# Setting the weight goal through Claude (`set_goal`): contract (#1047)

**Status: draft.** Owner: the Server session.
- **Design:** `server-1047-set-goal-design.md` in the shared notes.
- **Security's ruling (2026-12-20):** areas, the eating-disorder setting, medication mode and the
  floor, all below.
- **The app side** is the Claude access row and the changes list.

Claude can switch the user's goal between losing and keeping their weight steady (maintenance.md,
#958), and set the goal weight in lose mode. It follows the same rules as the app's switch, always
asks the user first, and records each change in "Changes by Claude", with Undo.

## 1. The area: `goal`

| | |
|---|---|
| Levels | `none` (default) or `write` |
| Presets | **never:** it joins `HEALTH_AREAS` |
| Legacy grants | **never:** it joins `NOT_IN_LEGACY` |
| Offered | opt-in only (`OPT_IN_AREAS`, `?include=goal`), on its own row in the app's Settings |
| Tools at `none` | hidden (`HIDDEN_AT_NONE`) |

- **Why its own area** (Security): a goal change is weight-loss behaviour and deserves its own
  consent. `targets` stays read-only and is untouched. Reading the goal stays on `targets` (`get_targets`,
  `get_today`, `get_weights`' band), as today.
- **Settings wording** (the app's, with Security): "Weight goal: switch between losing and keeping
  your weight steady, and set your goal weight. Claude asks you first every time."
- **A code switch** (Security on #1090): `GOAL_CONNECTOR`, a constant in `mcp-areas.ts`, never an
  env flag. The build ships it **off**. While it's off, `goal` tops out at `none`: a stored level
  reads as `none`, the app offers no row, and app-config doesn't announce `goalConnector`. It goes
  on in its own PR, with Security's stamp, only after **Site's privacy line** for the Weight goal
  area is live. On since 2026-12-20: the line is live (#1093), and the build was reviewed (#1091).
- **Announced:** with the switch on, app-config answers `goalConnector: true`, so the app offers
  the row only then. The app asks for the row with `?include=goal`.

## 2. The eating-disorder setting

**While `eatingDisorderSafe` is on, `set_goal` behaves exactly as at `none`:**
- the per-user areas filter (mcp-food-profile.md §2) drops `goal` from the grant on every request,
  a confirm included;
- so it's left out of the tool list, and every call gets the same answer, byte for byte, as a grant
  at `none`, whatever else would have been refused;
- nothing names the setting;
- there's no split behaviour (for example, allowing maintain but refusing lose), since a split
  would reveal the setting.

The user can still change their goal in the app. The check-in's own rules (maintenance.md §3b)
are unchanged.

## 3. `set_goal` (write)

**Input:** `{ clientId, goal: 'lose' | 'maintain', goalWeightKg?, confirmToken? }`, strict.

| Field | Rules |
|---|---|
| `goal` | `lose` or `maintain` |
| `goalWeightKg` | `lose` only (sent with `maintain`, it's refused). The profile schema's bounds, and **the floor** below. Left out in `lose`: the maintain centre if there is one, else the stored goal weight (the app's restart rule) |

- **The floor** (Security, connector only): a `lose` goal weight that puts BMI below **18.5** at the
  profile's `heightCm` is refused. With no `heightCm`, any `lose` call is refused. It applies to the
  goal weight that would be stored, a left-out one included. The message is neutral: "That goal
  weight is outside what Claude can set. Change it in the app if you need to." It never mentions
  BMI figures or the user's own numbers.
- **`maintain`:** the centre (`maintainWeightKg`, mirrored into `goalWeightKg`) is the **current
  weight trend**, as the app's switch.
  - With no trend yet: the latest weigh-in.
  - With no weigh-in: refused ("Log a weigh-in first, then try again.").
  - `maintainSince` is server-set (maintenance.md §1).
- **The write path** is the profile `PATCH`'s, with its validation (`maintain_needs_weight`, the
  mirror rule), plus **the app's manual-target rule**: a manual `calorieTarget` is replaced by the
  new mode's target (`computeTargets`), and a null one stays null (auto).
- **Medication mode** (Security): allowed, as the app's Profile switch is. The preview states the
  calorie change.

**Always confirmed,** even the first time, since it changes the calorie target:
- **The first call** answers `{ status: 'needs_confirmation', say, confirmToken, expiresAt }`.
  `say` is server-written: "Switch to keeping your weight steady at 72.4 kg? Your daily calorie
  target goes from 1,850 to 2,350." In lose mode it includes the goal weight. The figures here are
  made up.
- **The token** (mcp-write.md §6a) is single-use, lives 2 minutes, and is stored hashed. It's bound
  to the owner, the grant, the tool, the exact arguments, and the goal fields plus `calorieTarget`
  at the preview.
- **At the confirm,** the server re-checks in this order:
  1. the setting, through the areas filter: the `none` answer;
  2. the level;
  3. the token;
  4. the fields unchanged since the preview (`changed_since`);
  5. the floor and the bounds again.
- **Nothing to change** (the same goal and goal weight, or the same centre): `saved` with "No
  change". There's no token and no change row.

**Answers:** `{ status: 'saved' | 'needs_confirmation', say, goal, goalWeightKg, calorieTarget }`.
`calorieTarget` is the target in effect after the change (computed when auto).
- **The calorie target is part of `goal`** (QA 3 on #1090): the preview and the answer state it
  with `goal: write` alone, with no `targets: read` needed, since the user confirms a change they
  can see (Security: the preview must state the calorie change). It's the before and after of
  this change only. Reading targets otherwise stays on `targets`.
- **`lastTargetChangeDay`:** a switch through Claude doesn't set it, the same as the app's
  Settings switch today (QA 3).

## 4. Changes by Claude, and Undo

- **One change row per saved change:** `type: 'goal'`. Its snapshot holds the five fields before
  (`goal`, `goalWeightKg`, `maintainWeightKg`, `maintainSince`, `calorieTarget`) and a fingerprint
  of what was written.
- **Undo** restores the five while the profile still holds what the change wrote. Otherwise it's
  `changed_since`.
- **Listed** in "Recent changes by Claude" behind `include=goal`, as "Changed your weight goal".
- **The audit row** holds the tool only, never a value. The mcp-write marker is on every write.
- **Limits:** the existing per-grant write rate limit.

## 5. Tests (the server PR)

- **The area:** `GOAL_CONNECTOR` off reads as `none` with no app-config flag (the tests switch it on in both module copies); never in a preset or a legacy grant; hidden at `none`; only with `?include=goal`;
  and the app-config flag and its line in the flag list.
- **The setting:**
  - with it on, `set_goal` is absent and every path (a call, each token error, a changed field,
    the floor, a validation error) gives the same bytes as `none`;
  - turned on between preview and confirm, nothing is saved;
  - no description, answer or error names it.
- **The write:**
  - always the confirm round;
  - "No change" with no token and no row;
  - the token is refused for other arguments, once spent, and once the fields have changed;
  - the manual-target rule, both ways;
  - maintain from the trend, from the latest weigh-in, and refused with none;
  - lose's default goal weight;
  - `goalWeightKg` refused with maintain;
  - the floor: below 18.5 is refused, as are no height and a left-out goal weight below it; 18.5
    is allowed; the message has no figures;
  - medication mode is allowed, and the preview states the calorie change.
- **The confirm re-checks** (QA 3 on #1090):
  - the floor again, when `heightCm` was lowered between preview and confirm (refused, nothing saved);
  - `changed_since` when only `calorieTarget` changed since the preview.
- **The answer:** `calorieTarget` is answered with `goal: write` and `targets: none`.
- **Changes:**
  - one row per change, and the audit row has no value;
  - Undo restores all five fields exactly: a manual `calorieTarget` comes back as its number, and an
    auto one stays null;
  - Undo is `changed_since` once the profile has changed, including after the user's own switch
    in the app.
- **Owner scoping.**

All figures in tests and docs are synthetic.

## 6. Design review

1. **What the server can't tell apart:** a goal the user asked for from one Claude suggested.
   - The tool description forbids suggesting a goal change.
   - Every change needs the user's confirmation, with the calorie change stated.
   - Every change is in "Changes by Claude", with Undo.
2. **Older apps:** they never see the area (opt-in, behind `goalConnector`). The profile fields and
   endpoints are unchanged.
3. **Offline:** a Claude write is a server profile write. The app's pull brings it, and the last
   write wins, as for any device.
4. **Abuse:** one tool, the existing write limit, closed values, the schema bounds and the floor.
5. **Privacy:** the area is off by default, never preset, and hidden while the eating-disorder
   setting is on. No value is logged.
