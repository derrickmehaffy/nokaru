# Profile contract: `/api/me` and the starting targets

Status: **confirmed** by `server/tests/api/me.test.ts`, `tests/api/me-profile-patch.test.ts`,
`tests/shared/targets.test.ts`,
`tests/shared/schemas*.test.ts` and `tests/api/migration-formula-basis.test.ts` (SQLite and
Postgres). Owner: Server session; changes go through the PM. Schemas are in `@nokaru/shared`:
`ProfileInput`, `ProfilePatchInput`, `Profile`, `MeResponse`, `computeTargets`.

## Endpoints

- `GET /api/me` (signed in, any role) answers `{ user, role, profile }`. `profile` is null until
  setup steps 1–2 are saved.
- `PUT /api/me/profile` (Member) takes the whole `ProfileInput`, bare or in `{ data }`, and answers
  the saved `Profile`. A mismatch is 400 with `error.details.issues[]`. It writes every field, so
  it's for setup (steps 1–2).
- **`PATCH /api/me/profile`** (Member) takes **only the fields to change** (`ProfilePatchInput`),
  bare or in `{ data }`, and answers the whole saved `Profile`. **Use it for every edit after
  setup**: a device sends only what the user changed, so it never overwrites a newer edit another
  device made to a different field.
  - Each field is validated as in `PUT`, and `null` clears a nullable field.
  - **Unknown keys are refused** (400), so a typo isn't silently dropped. The deprecated `sex` isn't
    accepted here; send `formulaBasis`.
  - The calorie floor is checked against the stored profile merged with the patch. Changing
    `formulaBasis` can therefore be refused when the stored `calorieTarget` is under the new basis's
    floor: send both.
  - `favoriteRecipes` holds at most 500 recipe ids, in `PUT` and `PATCH` alike (400 beyond).
  - `hiddenRecipes` ("Not for me", REC-04) holds at most 500 recipe ids too, duplicates removed.
    The app hides them from the recipe library and restores them from Settings; the server only
    stores the list. **A `PUT` that leaves it out keeps it** (unlike `favoriteRecipes`), so an older
    app can't wipe it. The profile always answers it, `[]` by default.
  - **`waterGoalMl`** (the daily water goal, 500–6000 ml, or `null` for the app's default) syncs
    the goal across devices. Like `hiddenRecipes`, **a `PUT` that leaves it out keeps it**, so a
    1.3.0 app never clears it. The profile always answers it, `null` until set. The app adopts it
    later; a 1.3.0 app ignores it.
  - `{}` changes nothing and answers the profile.
  - A profile that isn't set up yet → **409** `profile_not_set_up`: use `PUT` first.

## `stepsChangedWeekOf` (server-set, read-only)

`Profile.stepsChangedWeekOf` is the **Monday (`YYYY-MM-DD`, a check-in `weekOf`) of the week the
steps target last changed from one value to another**, in the profile's time zone, or `null`
before the first such change.
- The server sets it on any `PUT` or `PATCH` that changes an existing `stepsTarget` to a different
  value.
- The first target set at setup isn't a change, and neither is resending the same value.
- **Read-only:** `PATCH` refuses it (400, an unknown key), and `PUT` ignores it.
- **For the app:** before applying an **automatic** steps change for check-in week `W`, re-read the
  profile. If `stepsChangedWeekOf === W`, another device already applied this week's change: don't
  apply it again. Then send it with `PATCH { stepsTarget }`.

## `stepRampCap`: the step goal's ceiling (1.7)

The PM's pick of S3 from Research's water and steps check (#522): the user chooses how high the
automatic steps ramp goes. Today it's a fixed 8,000.

| Field | Type | Rules |
|---|---|---|
| `stepRampCap` | integer 6,000–12,000, a multiple of 1,000, or `null` | `null` (and absent) means **8,000**, today's cap. Anything else is 400 |

- **Writes:**
  - a `PUT` that **leaves it out keeps it**, like `waterGoalMl`, so an older app never resets it;
    a `PUT` that sends it, `null` included, sets it;
  - `PATCH` changes it like any field;
  - the profile always answers it, `null` until set;
  - the app sends it only when a change carries it, through its offline profile patch, and its
    `profileInputOf` doesn't copy it from a fetched profile (as for `targetsVersion`).
- **The ramp (shared `stepRamp`):** its input gains an optional `cap`, defaulting to 8,000 and
  clamped to 6,000–12,000. Every rule is unchanged apart from using that cap:
  - a raise is `min(target + 1,000, cap)`;
  - at or above the cap, the ramp holds (`atCap`);
  - **lowering the cap below the current target never lowers the target.** The ramp just holds;
    a lower target is the user's own change, or the existing step-back offer.
- **Unchanged:** the slow-loss check-in's "+3,000 steps" offer keeps its own ceiling of 15,000
  (`stepsOfferMax`). The minimum target and the step-back rules don't change either.
- **Announced:** `GET /api/app-config` answers **`stepRampCap: true`**, a literal `true`. Without
  it, the app doesn't offer the setting or send the field, because an older server's `PATCH`
  refuses an unknown key and its `PUT` drops it silently.
- **No migration:** it's a new nullable column, and existing rows read `null` (8,000).
- **Not on the connector:** the steps target is already readable through `get_targets`, and the cap
  isn't returned.
- **Tests:**
  - shared: the check-in vectors gain ramp cases at caps of 6,000, 10,000 and 12,000, plus a cap
    below the current target holding;
  - server: stored and returned, out-of-range and non-multiple values 400, omit keeps on `PUT`,
    `null` clears, and the flag.
- **Design review:**
  1. **What the server can't tell apart:** an app that never offered the setting from a user who
     kept the default. It doesn't need to, because both read as 8,000.
  2. **Older apps:** they don't send it, so their `PUT` keeps it. Their ramp stays at 8,000, which
     only matters for someone who chose another cap on a newer app: a cap above 8,000 isn't
     reached there, and **a cap below 8,000 can be passed**, because an older app may raise a
     target that meets it (6,000 to 7,000, then 8,000) and write that back (QA 3 on #535). This is
     accepted, since the owner uses the current app.
  3. **Offline:** a profile field, sent with the profile's usual write; the ramp runs on the phone.
  4. **Abuse:** a closed range of seven values, and it can't push a target past 12,000.
  5. **Privacy:** no new data beyond a preference; nothing is logged.

## `formulaBasis` (was `sex`)

`formulaBasis` is `male`, `female` or `average`. It's **the basis of the calorie formula, not an
identity**: it only picks the Mifflin–St Jeor constant and the calorie floor. `average` is the
midpoint, for anyone the other two don't fit.

| Basis | BMR constant | Calorie floor |
|---|---|---|
| `male` | +5 | 1,500 |
| `female` | −161 | 1,200 |
| `average` | **−78**, the midpoint of the other two | **1,350** |

The `average` numbers are named constants in `targets.ts` (`BMR_CONSTANT`, `CALORIE_FLOOR`), from
`docs/research/library/20-inclusive-energy.md`.

- **Never sent to a model.** No estimator prompt, meal estimate or photo estimate carries it, nor
  any other profile field. Tests check the prompts and the request sent.
- **The deprecated alias, for one release:** `sex` is still accepted on write, as the old name of
  `formulaBasis` (`formulaBasis` wins when both are sent). The answer carries `formulaBasis`, plus
  a `sex` mirror for apps that still read it. Both aliases go in a later release, once the app has
  switched.
- **Storage:** the column is `formula_basis`. Existing values were kept by the migration
  `server/database/migrations/2026.11.29T12.00.00.profile-sex-to-formula-basis.js`, which renames
  `sex` in place before the schema sync. It's safe to run twice and does nothing on a fresh
  database.

## Starting targets (`computeTargets`)

These are **version 1**. Version 2 (× 1.4, and 2.0 g protein per kg of goal weight) and the
profile's `targetsVersion` are in [`targets-v2.md`](targets-v2.md).

- **BMR:** `10 × weightKg + 6.25 × heightCm − 5 × age + BMR_CONSTANT[formulaBasis]`.
- **TDEE:** BMR × **1.2, always** (spec §10). The starting target is deliberately conservative,
  and the week-4 adaptive target corrects it. `activityLevel` ("your usual day") is stored as
  context only and doesn't change the target.
- **Calories:** max(TDEE − 500, the basis's floor), rounded to the nearest 10. A manual
  `calorieTarget` is never below the floor (400 otherwise).
- **Protein:** 0.8 g per lb of goal weight, rounded to 5. The "protein day" threshold is 85% of
  that, rounded down to 5.

## `eatingDisorderSafe`: the eating-disorder setting (2026-12-03)

The owner's decision on Q2 of [`food-ideas.md`](../reference/food-ideas.md): a profile setting the
apps use to hide the taste profile, the better-order cards and any fasting line. App 3 builds the
switch later; the server stores it now.

| Field | Type | Rules |
|---|---|---|
| `eatingDisorderSafe` | boolean | `false` until set. `null` or any other type is 400 |

- **Writes:**
  - a `PUT` that **leaves it out keeps it**, like `medicationMode`, so an older app never turns it
    off; a `PUT` that sends it sets it;
  - `PATCH` changes it like any field;
  - the profile always answers it.
- **Announced:** `GET /api/app-config` answers **`eatingDisorderSafe: true`**, a literal `true`.
  Without it, the app doesn't offer the switch or send the field, because an older server's `PATCH`
  refuses an unknown key and its `PUT` drops it silently.
- **No migration:** it's a new boolean column with a default of `false`.
- **The weekly check-in** (#1049, the PM's decision, 2026-12-20): with it on, the check-in never
  offers eating less, moving more to lose, or going back to losing (maintenance.md §3b). **The steps
  ramp never raises the target by itself** either: `stepRamp` holds with reason
  `eatingDisorderSafe` where it would raise. A step back and the user's own changes still work. The
  app passes it to both as an optional input; left out, it's off.
- **Never on the Claude connector** (Security's build notes on #575):
  - no area covers it, and no tool reads or writes it;
  - the connector's profile reader refuses it for every grant (`PROFILE_NEVER_ON_CONNECTOR`);
  - that reader is an **allow-list** (`PROFILE_CONNECTOR_FIELDS`, Security on #579): `timezone` and
    `units` for any grant, plus the targets inputs with `targets`. An empty list, an unknown field or a
    never-field is refused for every grant, so no tool can read the whole profile;
  - a lint rule stops tool code from naming it.
- **What the server does with it:** nothing beyond storing and returning it. Hiding things is the
  apps' job.
- **Account deletion** removes it with the profile.
- **Tests:**
  - stored and returned;
  - non-booleans are 400;
  - omitting it on `PUT` keeps it;
  - the flag;
  - the reader's refusal;
  - no tool answer carries it.

## `pushupRung`: the push-up ladder's surface (proposed, 2026-12-05)

Status: **agreed** (#694). Server: built (#704), and always on since the owner's decision of
2026-12-06: no env var (below, "Server build"). App 1 builds the app side.
Build: Server owns the field and the tools; App 1 builds the app side.

**What it's for:** the desk break's incline push-up sits on a six-rung ladder (#689,
[`gym-extras.md`](../reference/gym-extras.md) §2). Today the rung is device-only (kv
`gym.pushupRung`), so it doesn't follow the user to a new phone, and Claude can't read or change
it. The owner wants everything the user can edit in the app reachable through the connector.

| Field | Type | Rules |
|---|---|---|
| `pushupRung` | `wall` \| `counter` \| `desk` \| `bench` \| `knees` \| `floor`, or `null` | `null` (and absent) means **not chosen**; the app starts at `wall`. Any other value is 400 |

The six ids and their order come from one shared constant, `PUSHUP_RUNGS` in `@nokaru/shared`.
The app's copy (names, where the hands go) stays in the app.

- **Writes:**
  - a `PUT` that **leaves it out keeps it**, like `stepRampCap`, so an older app never resets it;
    a `PUT` that sends it, `null` included, sets it;
  - `PATCH` changes it like any field;
  - the profile always answers it, `null` until set.
- **The app:**
  - **With `pushupRung: true`** (below), the server's value is the rung:
    - a surface pick or a ladder answer sends `{ pushupRung }` through the offline profile patch;
    - the kv value stays as the offline cache;
    - `profileInputOf` doesn't copy it from a fetched profile (as for `targetsVersion`).
  - **The first time the flag is seen:**
    - if the server answers `null` and kv holds a rung, the app sends that rung once, so the owner
      keeps the same rung;
    - if the server already has a rung, it wins and overwrites kv.
  - **Without the flag:** today's kv-only behaviour, unchanged.
- **Announced:** `GET /api/app-config` answers **`pushupRung: true`**, a literal `true` (the app
  reads it as exactly `true`). Without it, the app never sends the field, because an older server's
  `PATCH` refuses an unknown key and its `PUT` drops it silently. **The flag is served only after the
  privacy page's lines below are live** (Security on #694).
- **No migration:** it's a new nullable enum column, and existing rows read `null`.
- **Account deletion** removes it with the profile.

### On the connector

**The main connector only** (QA 3 on #694). `get_pushup_rung` and `set_pushup_rung` are registered on
the main Nokaru connector, never on the gym voice connector (`mcp-live-gym.md`). Every voice grant
already holds `gym: write` (`GYM_CONNECTOR_AREAS`), consented for logging sets
(`draft-C-gym-voice-2026-12-02`), so a rung tool there would be a write its consent screen never
named. Putting either tool on the voice connector would need its own wording version, like
`LIVE_CONSENT_VERSIONS`, and a review.

- **Read (`gym: read`):** a new tool, **`get_pushup_rung`**, answers `{ rung, step, of }`:
  - for example `{ "rung": "counter", "step": 2, "of": 6 }`;
  - `null` when not chosen, with `step` 1 (the app's start);
  - no other profile field;
  - its own tool rather than a key on `get_gym`, which describes the default gym and is unrelated.
  - The connector's profile reader stays an **allow-list** (Security on #579). `pushupRung` is added
    through a **per-area mapping** (`gym` only), **not** to the global `PROFILE_CONNECTOR_FIELDS`,
    so no other grant can read it. A `meals` or `targets` grant asking for it is refused (Security
    on #694).
- **Write (`gym: write`), approved by Security on #694:** **`set_pushup_rung { rung }`**.
  - **Input:** one of the six ids. **No `null`:** clearing is app-only.
  - **Rule:** the rung is set as given; it never checks the ladder rule. The rule needs the
    user's own answer after the sets, and moving a rung by hand in the app ("Change surface")
    doesn't check it either.
  - **The first gym write tool:**
    - **The area's highest level becomes `write`**, so the presets and Advanced offer it.
    - **Existing grants keep `gym: read`**, since a grant stores its levels and a raise above the
      ceiling needs fresh consent (`mcp-write.md` §2). Nothing is widened silently, and a test
      checks it.
    - **Consent wording** gains one line under Gym, naming exactly what write allows: "Change your
      push-up surface".
    - **A new wording version** (QA 3 and the PM on #694): the per-area screen changes, so
      `CONSENT_AREAS_WORDING_VERSION` and `CONSENT_WRITE_WORDING_VERSION` move to a new pair.
      - **Its place in the order:** #650 (recipe writes) and #578 (water tools) take `draft-E` after
        1.8 ships. The rung takes the **next version after that** (`draft-F-areas-…` and
        `draft-F-areas-write-…`), unless Security agrees to fold it into `draft-E` when the three
        ship in the same release.
      - **The new pair is added to `ACTIVITY_CONSENT_VERSIONS`**. That allowlist is by explicit
        version, so a grant made on the new screen would otherwise silently lose activity reads.
    - **Every later gym write tool is its own Security review** with an updated consent line before
      it ships, because it would reach grants that already hold `gym: write`. Anything touching
      live sessions, sets or the gym itself stays on the voice and live-gym path unless reviewed.
  - **Caps:** it counts toward the 50-a-day per grant and 100-a-day per user write caps
    (`mcp-write.md` §5). No model spend.
  - **Undo:** an `mcp-change` row (`mcp-write.md` §6) holds the rung before the call, so Undo in
    Settings › Claude access restores it **exactly, `null` included**.
    - **Stale by the field, not the profile's `updatedAt`** (Server on #694): the profile's
      `updatedAt` moves with any field (a weight goal, a targets change), which would make an
      untouched rung's undo stale. The undo is stale when `pushupRung` no longer equals the value
      `set_pushup_rung` wrote, **or** `pushupRungBy` is no longer `mcp` (any app write of the rung
      clears it). A later change of the rung in the app therefore still makes it stale, as for
      meals. An undo row is also stale when a **newer `pushup_rung` row** exists for the user, so a
      tool write of A → B → A never revives the first row (Security on #694).
    - **The check and the restore run in one transaction under the owner's lock**, and the
      restore **clears `pushupRungBy`** (Security on #694).
    - **Its own change type:** `CHANGE_TYPE` gains **`pushup_rung`** (today meal, weight and
      day_off), and Settings › Claude access shows it as its own row in the history list ("Push-up
      surface: Counter → Desk"). App 1 builds that row.
  - **Marker (kept, Security on #694):** the push-up screen shows a quiet "Changed by Claude" under
    the surface line until the user next picks or answers. The field is `pushupRungBy` (`mcp` or
    null):
    - server-owned: stripped from all app input, as `owner` is. A `PUT` **or** a `PATCH` that sends
      it has it **ignored**, not refused (Server on #694): the rest of the write applies, and the
      marker is unchanged. The profile `PATCH` otherwise refuses unknown keys, so this one key is
      named as an exception;
    - set only by `set_pushup_rung`;
    - cleared by any app write of `pushupRung`;
    - never a connector field.
  - **Annotations:** `readOnlyHint: false`, `destructiveHint: false`, `idempotentHint: true`.
  - **Voice:** the gym voice connector (`mcp-live-gym.md`) is unchanged. The rung is a setting, not
    a live-session command.

### Server build

- **The field is always stored and answered** (`null` until set): an app sends it only after
  app-config announces it. `pushupRungBy` is answered too (`mcp` or `null`).
- **Always on, with no env var** (owner decision, 2026-12-06; until then it was behind
  `NOKARU_PUSHUP_RUNG`, turned on only once draft-E had shipped and the privacy lines were live):
  - app-config answers `pushupRung: true`;
  - both tools are listed and callable (main connector), and the profile reader serves `pushupRung`
    to `gym: read`;
  - `gym`'s highest level on the main connector is `write`: the consent screen offers it, with the
    line "Change your push-up surface" under Gym and after the write wording;
  - a per-area consent is logged on `draft-F-areas-2026-12-05` or `draft-F-areas-write-2026-12-05`
    (draft-E's screen with the gym line). Every earlier version stays in `ACTIVITY_CONSENT_VERSIONS`.
- **Older apps:** an app that doesn't know the surface ignores the app-config key, never sends the
  field and never asks for `include=pushup_rung`, so it gets no rung rows.
- **`set_pushup_rung` answers** `{ rung, step, of, status }`, `status` `updated` or `unchanged`. The
  same rung again writes nothing: no marker, no change row, but it still counts toward the caps.
- **The change list:** a `pushup_rung` item appears only with `?include=pushup_rung` (or
  `gym,pushup_rung`), so an older app never gets a type it doesn't parse. It is the usual item with
  `clientId: null`, `documentId` the profile's, and `pushupRung: { from, to }` (rung ids; `from`
  null when not chosen). Undo answers 409 `changed_since` when stale, as for meals.
- **Undo's restore is a compare-and-set:** it writes only while the profile still holds the rung
  Claude wrote and Claude's marker. The app's own writes of the rung don't take the rung lock, so
  an app write that commits between the undo's check and its restore is kept, and the undo answers
  409 `changed_since`.

### Design review

1. **What the server can't tell apart:** a user who never opened the ladder from one who is on the
   wall and never answered. Both read as the wall in the app, and as `null` with step 1 on the
   connector. It also can't tell a rung moved by the rule from one picked by hand, and it doesn't
   need to.
2. **Older apps:**
   - An app ≤ 1.8 (kv only) never sends the field, and its `PUT` keeps it. On that phone the rung
     stays the kv one, so two phones on different versions can disagree. That's accepted, since the
     owner uses the current app.
   - An older **server** answers no flag, so the newer app stays on kv.
3. **Offline:** the field goes with the profile's usual offline patch, and kv answers meanwhile.
   Last write wins on the field (a `PATCH` sends only this field, so it never overwrites another
   field's newer edit).
   - **Edits on two devices:** the later write wins.
   - **A Claude write while the phone is offline:** the phone's next pull brings it unless the phone
     queued its own change, which then wins, as for meals.
4. **Abuse and caps:**
   - A closed set of six values, with no free text.
   - The write tool is behind `gym: write` and the existing per-grant and per-user daily write caps.
   - It can't touch any other profile field: the allow-list for reads, and a one-key input for the
     write.
   - The worst a hijacked conversation can do is move the surface, which the user sees on the next
     break, can change back with one tap, and can undo.
5. **Privacy:**
   - **New server data:** a preference, one of six surfaces. It isn't health data. It isn't in any
     health-sensitive area and isn't logged; errors name the error kind only.
   - **Privacy page:** under "Body and activity", one clause: "the push-up surface you're on (wall to
     floor), if you use the desk break".
   - **Connector section:** the Gym area's read list gains it, and the "What Claude can change"
     paragraph gains "your push-up surface".
   - **Sign-out:** it's cleared from the phone. On the server it stays with the profile.

**Tests (when built):**
- **Server:**
  - stored and returned; values outside the six are 400;
  - omit keeps on `PUT`, `null` clears, and `PATCH` works;
  - always on: app-config announces it and the old env var changes nothing;
  - `get_pushup_rung` is hidden without `gym: read`, and a `meals` or `targets` grant is refused the
    field;
  - an existing `gym: read` grant isn't widened to write without fresh consent;
  - the gym voice connector's tool list includes neither tool;
  - a grant on the new wording version still reads activity sessions;
  - `set_pushup_rung`: refused below `gym: write`, a bad id writes nothing, it counts toward the
    caps, undo restores the earlier value exactly (`null` included) and clears the marker, a change
    to another profile field leaves the undo live, an app write of the rung makes it stale, and so
    does a newer `pushup_rung` row (A → B → A);
  - a `PUT` and a `PATCH` sending `pushupRungBy` both apply the rest and leave the marker unchanged;
  - `pushupRungBy`: stripped from app `PUT` and `PATCH`, set by the tool, cleared by an app write,
    and absent from every connector answer.
- **App:**
  - the `pushup_rung` row in Settings › Claude access, with Undo;
  - "Changed by Claude" shows when `pushupRungBy` is `mcp`, and goes after a pick or an answer;
  - the first-flag seed in both directions (server `null` with kv set; server set);
  - a pick or an answer sends one `PATCH` with only `pushupRung`;
  - no send without the flag;
  - with the flag, the account guard still clears kv, and the next pull brings the rung back.
