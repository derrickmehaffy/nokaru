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
