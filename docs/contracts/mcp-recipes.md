# Recipe tools on the Claude connector

Status: **read tools confirmed** by `server/tests/api/mcp-recipes.test.ts` and
`server/tests/lib/recipe-filter.test.ts`; **write tools** (§4) by `server/tests/api/mcp-recipes-write.test.ts`.
Owner: Server session. Decision: owner on #575 (a new `recipes` area). Conditions: Security on #575 and #598.

## 1. The `recipes` area

- **Covers** the user's own recipes (`api::user-recipe`, [`user-recipes.md`](user-recipes.md)) and
  read access to the shared library (`api::recipe`) through the connector. The library is public in
  the app, but the connector reads it only with this area, so one switch covers "recipes".
- **Highest level:** `write` (§4). At `read` only the read tools are listed.
- **Not in the legacy grant** (`NOT_IN_LEGACY`): a grant from before areas, or one consented on
  the read-only screen, never has it. An existing per-area grant has it only after a fresh consent
  that showed it (its `ceiling`). It is never health-sensitive, so the presets include it.
- **Consent screen:** a row "recipes (your own and the recipe library)". The screen's wording
  version is now `draft-C-areas-2026-12-04` (`draft-C-areas-write-2026-12-04` with a write level).
  Both still name activities, so they're in `ACTIVITY_CONSENT_VERSIONS` with the `draft-B` ones.
- **The app:** `GET /api/app-config` answers **`mcpRecipesArea: true`** on a server with this
  area. The app shows a Recipes row (levels key `recipes`) only when it's literally `true`: a server
  without the area refuses `recipes` in a levels `PUT` (`invalid_areas`). Until the app has the row
  it doesn't show it; a preset still sets it within the ceiling.

## 2. Read tools

Both are `nokaru.read`, `readOnlyHint`, listed only when `recipes` is granted at `read`.

### `find_recipes`

Searches the library, the user's own recipes, or both (`from`: `library`, `mine`, `all`; default
`all`). The filters are `@nokaru/shared` `RecipeFilter`, the same code the app's Recipes screen
uses ([`ux-audit-rubric.md`](../reference/ux-audit-rubric.md), "Recipe browsing"):

| Key | Meaning |
|---|---|
| `search` | every word (≤ 80 characters in all) in the title or an ingredient name, any case; plain text, no patterns |
| `meal` | any of `breakfast`, `lunch`, `dinner`, `snack` |
| `tags` | all of these `RecipeTag`s |
| `maxPrepMinutes`, `minKcal`, `maxKcal`, `minProteinG` | per serving |
| `highProtein` | at least 8 g protein per 100 kcal |
| `includes` / `leaveOut` | up to 5 ingredient words each: every `includes` word in some ingredient; no `leaveOut` word in any |
| `sort` | `title` (default), `most_protein`, `protein_per_100_kcal`, `quickest`, `fewest_kcal`; unknown numbers sort last |
| `madeBefore` | only recipes the user has logged (needs `meals`, below) |
| `limit` | 1–25, default 10 |

- Unknown keys are refused. A recipe whose number is unknown (an own recipe without kcal) never
  passes a filter on that number.
- **Answer:** `{ recipes, total, truncated }`. Each recipe: `documentId`, `source`, the title
  (`title` for the library, **`userTitle`** for the user's own: their text, marked by
  `TEXT_NOTE`), `tags`, `prepMinutes`, `servings`, kcal and protein per serving,
  `proteinPer100Kcal`, and for the user's own `estimateStatus`.
- **Made before** (Security on #598): `timesMade` and `lastMadeOn` come from the user's meal log
  (`recipe` on a meal entry), so they're added **only when the grant also has `meals`**; without it
  the keys are absent and `madeBefore: true` is refused ("needs access to the food log").
- **Hidden recipes** (Security on #627): a recipe the user hid in the app (the profile's
  `hiddenRecipes`, library or own) is left out of every `find_recipes` answer and of `total`, as
  in the app's lists. The hidden list itself is never in an answer. `get_recipe` by id still
  answers, as the app's detail screen does.
- **Never an estimate:** the tools read stored numbers only and import nothing that can call the
  model.

### `get_recipe`

`{ documentId, source }`, from `find_recipes`. The library's text comes as `title`, `summary`,
`ingredients`, `steps`; the user's own as `userTitle`, `userSummary`, `userSource`,
`userIngredients`, `userSteps`. Another user's recipe, a tombstone, a wrong `source` and an
unknown id all get the same answer, "No recipe with that id." (mcp-write.md req. 9).

## 3. How it's enforced

- Own recipes go through the owned readers (`lib/owned.ts`): the owner, tombstones and the area are
  applied there, never in tool code.
- The library goes through `library()` / `libraryRecipe()` on the same readers: refused without
  `recipes`, and only `LIBRARY_RECIPE_FIELDS` (nothing private).
- Hidden recipes go through `hiddenRecipes()` on the same readers: refused without `recipes`, and
  it answers a test (`isHidden(documentId)`), never the list, so no tool can return it. The
  profile reader's allow-list doesn't include `hiddenRecipes`.
- Text is cleaned and capped as all user text is (`userText`).

## 4. Write tools

All three are `nokaru.write` tools, listed only with `recipes` at `write`. They work on **the
user's own recipes only**: the library is never written, and there is never a share or approve
tool. Each change carries the marker (mcp-write.md §6) and a change row of type `recipe`, so the
app lists it under Changes by Claude with Undo. Each counts against the write caps (mcp-write.md
§5). Text is cleaned as the app's own create cleans it.

### `create_recipe`

- **Arguments:** `clientId` (required, idempotent: the same one again answers `status: "existing"`
  and writes nothing), `title`, `summary`, `source`, `ingredients` (`{ qty, name }`), `steps`,
  `servings`, `prepMinutes`, `tags`, and optionally `caloriesPerServing` and `proteinPerServing`.
  The same `UserRecipeInput` schema and `USER_RECIPE_LIMITS` as the app; the 200-recipe cap.
  Always private to the user.
- **Numbers** (PM): when Claude gives `caloriesPerServing`, both values are stored exactly as sent
  (protein may be null) and no estimate runs. The recipe's `addedBy: "mcp"` marks them, with the
  rest of the recipe, as Claude's. Otherwise the recipe is estimated as the app's create estimates
  it (title and ingredients, the whole recipe as one serving), through `services/ledger.ts` with the
  connector's own limits (mcp-write.md req. 16). Past a limit the recipe is still saved, with
  `estimate.status: "failed"` and no numbers.
- **Not confirmed:** a create can be undone and is idempotent (mcp-write.md §6a).
- **Answer:** `{ documentId, clientId, status: "created" | "existing", caloriesPerServing,
  proteinPerServing, estimateStatus }`.

### `update_recipe` (confirmed)

- **Arguments:** `documentId`, then any of `title`, `summary`, `source`, `ingredients`, `steps`,
  `servings`, `prepMinutes`, `tags`, `caloriesPerServing`, `proteinPerServing`; `confirmToken`
  on the second call. Anything else is refused. At least one field.
- The merged recipe must pass `UserRecipeInput`. A new `servings` without new numbers rescales the
  stored per-serving numbers, so the recipe's total stays, as the app's edit does. Nothing is
  re-estimated: Claude can send numbers, and the app has "Estimate again".
- **Preview** (no token): `{ preview: { userTitle, changes: [{ field, before, after }] },
  confirmToken, expiresAt }`. Written by the server from stored values; text is the user's
  (`TEXT_NOTE`), each value cut to 200 characters and a list to its first 5 lines and its length.
- **Confirmed:** the edit, with `lastEditedBy: "mcp"`. Answer `{ documentId, clientId, status:
  "updated", caloriesPerServing, proteinPerServing, estimateStatus }`.

### `delete_recipe` (confirmed)

- **Arguments:** `documentId`; `confirmToken` on the second call.
- **Preview:** `{ preview: { userTitle, action: "delete" }, confirmToken, expiresAt }`.
- **Confirmed:** a tombstone, as the app's delete. Meals that were logged from it keep their
  numbers. Answer `{ documentId, clientId, status: "deleted" }`.

**Both confirmed tools** follow mcp-write.md §6a: a token works once, for 2 minutes, for the same
arguments, and the call is refused with `changed_since` when the recipe changed after the preview.
Another user's recipe, a tombstone and an unknown id are all "No recipe with that id." (on the
preview, so a token is never issued for them).

### Changes by Claude and Undo

- The change type is **`recipe`**. `GET /api/me/claude-changes` lists recipe changes only with
  **`include=recipes`** (or combined, `include=gym,water,recipes`), so an app that parses only the older types
  never gets one. `GET /api/app-config` answers **`mcpRecipes: true`** on a server with them.
- Undo of a create tombstones the recipe. Undo of an edit or a delete restores the snapshot: the
  user-editable fields, the estimate, `deletedAt` and the marker.

### Consent

The write wording names recipes: "{client} can log meals, weigh-ins and days off, add recipes, and
change or delete meals and your own recipes." It ships with water's line on one screen at the 1.8
cut, `draft-E-areas-2026-12-05` / `draft-E-areas-write-2026-12-05` ([`mcp-write.md`](mcp-write.md)
§7); the recipes-only `draft-D-areas-write-2026-12-05` was never served. All of them still name
activities, so they're in `ACTIVITY_CONSENT_VERSIONS`.

## 4a. Favourites and "Not for me" (#960)

The app's star and "Not for me" through the connector (MCP parity), one recipe at a time, at
`recipes: write`:

| Tool | Input | Does |
|---|---|---|
| `set_recipe_favorite` | `{ documentId, favorite }` | adds the recipe to the profile's `favoriteRecipes`, or takes it out |
| `set_recipe_hidden` | `{ documentId, hidden }` | the same for `hiddenRecipes`; `find_recipes` already leaves a hidden recipe out |

- **Which recipes:** a library recipe or one of the user's own live ones, by the `documentId` that
  `find_recipes` or `get_recipe` gave. Anything else (unknown, another user's, tombstoned) gets the one
  "No recipe with that id" answer and nothing is written.
- **The same state again** answers `status: "unchanged"` and writes nothing. A list is capped at 500
  ids, as the app's schema caps it.
- **Locking:** a change reads, edits and writes the list under `profile-recipe-lists:<user>`. The
  app's profile PATCH that sends either list, every profile PUT, and the undo take the same lock, so
  no change is lost in between.
- **Changes by Claude:** type `recipe_list`, listed only with `?include=recipe_lists`, as
  `recipeList: { list, recipeId, on }` (ids only, never a title). The snapshot is
  `{ list, recipeId, before, written }`. Undo restores the membership before, while it's the newest
  change for that recipe and list and the list still holds what Claude wrote; otherwise
  `changed_since`.
- **Annotations:** `readOnlyHint: false`, `destructiveHint: false`, `idempotentHint: true`.

## 5. Later

- `favorite_recipe` / `hide_recipe`.
- Re-estimating from `update_recipe`.
