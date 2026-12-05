# Recipe tools on the Claude connector

Status: **read tools confirmed** by `server/tests/api/mcp-recipes.test.ts` and
`server/tests/lib/recipe-filter.test.ts`. The write tools come later (§4).
Owner: Server session. Decision: owner on #575 (a new `recipes` area). Conditions: Security on #575 and #598.

## 1. The `recipes` area

- **Covers** the user's own recipes (`api::user-recipe`, [`user-recipes.md`](user-recipes.md)) and
  read access to the shared library (`api::recipe`) through the connector. The library is public in
  the app, but the connector reads it only with this area, so one switch covers "recipes".
- **Highest level:** `read` until the write tools exist (§4).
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

## 4. Later

- **Write tools** for the user's own recipes: `create_recipe`, `update_recipe`, `delete_recipe`,
  after Security's cost review, with the marker, Changes by Claude and Undo (mcp-write.md §6).
  Updates and deletes use the shared confirm step (preview, then a single-use token). Claude's kcal
  and protein are stored when it gives them; otherwise the estimate goes through the ledger.
- **Never** a share or approve tool.
- `favorite_recipe` / `hide_recipe`: later.
