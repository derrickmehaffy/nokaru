# Recipe equipment and keeping: contract (#959)

**Status: draft.** Owner: the Server session (schema, connector, seed tagging); the Recipes filters
are App 2's. Approved as a UX follow-up (owner feedback, 2026-12-04): filter recipes by what you
own (air fryer, slow cooker, oven only) and by how well they keep, for cooking once and eating
twice.

## 1. The fields (additive, on `recipe` and `user-recipe`)

| Field | Type | Meaning |
|---|---|---|
| `equipment` | array of `EQUIPMENT` (food-profile.md, the same list: `stovetop`, `oven`, `airFryer`, `microwave`, `slowCooker`, `pressureCooker`, `grill`, `blender`, `riceCooker`, `sheetPan`), distinct, or `null` | what the recipe **needs**. `[]` is no cooking at all; `null` is not known |
| `keepsDays` | integer 0–7, or `null` | how many days it keeps in the fridge once made; 0 is "eat it fresh"; **7 is "a week or more"** (QA 3 on #1046); `null` is not known |
| `freezes` | boolean, or `null` | whether it freezes well; `null` is not known |

- **Optional everywhere:** a user recipe without them works as before. A sync PUT that leaves a
  field out keeps it, and `null` clears it.
- **One list:** `equipment` uses the food profile's `EQUIPMENT`, so "what you cook with" (the food
  profile) and "what this needs" (the recipe) match without a mapping.
- **Reads are tolerant:** the shared read schema takes any string in `equipment`, as the food
  profile's read does (food-profile.md §2), so a newer value never fails an older app's parse. All
  three fields are `.nullish()` in the read schema, so a library row cached before them still
  parses (App 2 on #1046).
  - "Ignore what it doesn't know" is for **showing** only. An unknown need still counts in the
    filter (§2): a recipe needing something the app can't name never fits (App 2).
  - The app's form sends an unknown value back **unchanged**. The server that sent it knows it, so
    the round trip is accepted.
- **Writes** take the server's enum only (400 otherwise).
- **Connector answers echo only `EQUIPMENT` values** (Security on #1046, the closed-set rule from
  #1021): `find_recipes` and `get_recipe` drop any stored value off the list, and the array is
  capped at `EQUIPMENT.length`. Tested both ways.
- **No estimate change:** the fields never reach the model, the estimate or `estimateKey`.

## 2. The connector

- **One rule, shared** (App 2 on #1046): `@nokaru/shared` exports **`equipmentFits(needs, have)`**,
  **`keepsAtLeast(recipe, days)`** and **`freezesWell(recipe)`**. `RecipeFilter`'s matcher and
  the app's browse filters both call them, and a test pins them with vectors.
  - `equipmentFits`: `needs` is null → false; every need is in `have` → true, so `[]` (no cooking)
    always fits. Strings are compared as they are, so an unknown need fits only if `have` has the
    same string.
  - **An empty `have` turns the filter off** (App 2 and Server agree): picking nothing in "Equipment
    I have" shows every recipe, and `find_recipes` with `equipment: []` is the same as leaving it
    out. "Only no-cook recipes" isn't a filter in v1.
- **`find_recipes`** gains three `RecipeFilter` keys:

  | Key | Meaning |
  |---|---|
  | `equipment` | the `EQUIPMENT` enum, distinct (an unknown value is a bad argument, `-32602`): only recipes whose needs are a subset of these. A recipe with `equipment: null` never passes |
  | `minKeepsDays` | an integer 0–7: only recipes known to keep at least this many days |
  | `freezes` | `true`: only recipes known to freeze well |

  Each answer row gains `equipment`, `keepsDays` and `freezes` (null when not known).
- **`get_recipe`** answers the three fields.
- **`create_recipe` / `update_recipe`** take them (`recipes: write`), validated as the sync is.
  Changes by Claude and Undo cover them as every other recipe field (mcp-recipes.md §4): they join
  `RECIPE_EDITABLE` (lib/mcp-recipe-write.ts, the snapshot) and the user recipe's `RESTORED` list
  (lib/mcp-changes.ts), so an undo puts them back (QA 3 on #1046).

## 3. The seed library

- **Tagged where it's known, `null` where it isn't.** `data/recipes.json` gains the three fields
  per recipe. They're derived by a script from each recipe's steps and tags, then reviewed:
  - **equipment:** from the methods the steps name ("bake", "roast", "air fry", "slow cooker", "blend"…),
    with `[]` only when no step heats or blends anything;
  - **keepsDays / freezes:** from the `meal-prep` tag and the dish type (soups, stews, curries,
    chilli, grains). Anything doubtful stays `null`.
- **The review:** the PR lists every recipe's derived values (`data/recipes.keeping.md`). Research
  reads it before merge, checking fridge and freezer days against public food-safety guidance and
  erring short (PM). The PR merges only after Research's review comment, QA 3 and Security. `recipes.sources.md` stays the attribution record; no source text is
  copied.
- **Seeding:** a new recipe is created with the fields. Rows seeded before them are filled once
  by `backfillRecipeKeeping`, by title and only while all three are still null, so an
  administrator's own values are never overwritten.

## 4. Gating and the app

- **Announced:** app-config **`recipeEquipment: true`**.
- **The app (App 2):**
  - Recipes browse gets "Equipment I have" (the food profile's equipment preselected when
    answered), "Keeps 3+ days" and "Freezes well";
  - the recipe form gets the three fields;
  - the detail page shows them. **Fridge days read as a guide, never a guarantee** (PM): "Keeps
    about N days in the fridge", and for 7 "about a week or more".
- **"Meal prep" overlap:** the `meal-prep` tag stays a tag (what the recipe is for). `keepsDays`
  and `freezes` are facts about the dish. The seed sets `keepsDays` on meal-prep recipes where
  it's known, and the chips sit side by side.
- **Ranking:** a later item may rank recipes the user can't make (needs equipment they don't have)
  lower when the food profile has equipment. It's not part of this.

## 5. Tests (the server PR)

- the fields on both types: optional, `null` clears, the enum on writes, distinct, the 0–7 bound;
  omit keeps;
- the read schema tolerates an unknown equipment value;
- the shared helpers' vectors: the subset rule (a null never fits, `[]` always fits, an unknown
  need fits only by the same string, an empty `have` is off), `keepsAtLeast` and `freezesWell`;
  `RecipeFilter` through `find_recipes` for both sources;
- the answers echo only `EQUIPMENT` values, capped (a stored off-list value dropped);
- `get_recipe`, `create_recipe` and `update_recipe` with the fields, and their undo;
- the seed: every row has the three keys, `equipment` values are on the list, and a row with
  `keepsDays` or `freezes` is one the review list names;
- the `recipeEquipment` app-config pin.

## 6. Design review

1. **What the server can't tell apart:** a recipe that needs nothing from one whose needs weren't
   filled in. That's why `[]` and `null` differ, and why a null never passes the equipment filter.
2. **Older apps:** they never see the flag, and their PUTs keep the fields.
3. **Offline:** the filters run on the synced recipes, as the others do.
4. **Abuse:** three bounded fields on rows the user already owns. The library's are seeded only.
5. **Privacy:** no new personal data. The food profile's equipment stays where it is, and the
   connector's filter takes what the caller sends.
