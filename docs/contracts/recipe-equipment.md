# Recipe equipment and keeping: contract (#959)

**Status: draft.** Owner: the Server session (schema, connector, seed tagging); the Recipes filters
are App 2's. Approved as a UX follow-up (owner feedback, 2026-12-04): filter recipes by what you
own (air fryer, slow cooker, oven only) and by how well they keep, for cooking once and eating
twice.

## 1. The fields (additive, on `recipe` and `user-recipe`)

| Field | Type | Meaning |
|---|---|---|
| `equipment` | array of `EQUIPMENT` (food-profile.md, the same list: `stovetop`, `oven`, `airFryer`, `microwave`, `slowCooker`, `pressureCooker`, `grill`, `blender`, `riceCooker`, `sheetPan`), distinct, or `null` | what the recipe **needs**. `[]` is no cooking at all; `null` is not known |
| `keepsDays` | integer 0–7, or `null` | how many days it keeps in the fridge once made; 0 is "eat it fresh"; `null` is not known |
| `freezes` | boolean, or `null` | whether it freezes well; `null` is not known |

- **Optional everywhere:** a user recipe without them works as before. A sync PUT that leaves a
  field out keeps it, and `null` clears it.
- **One list:** `equipment` uses the food profile's `EQUIPMENT`, so "what you cook with" (the food
  profile) and "what this needs" (the recipe) match without a mapping.
- **Reads are tolerant:** the shared read schema takes any string in `equipment`, as the food
  profile's read does (food-profile.md §2), so a newer value never fails an older app's parse. The
  app ignores values it doesn't know. Writes take the enum only (400 otherwise).
- **No estimate change:** the fields never reach the model, the estimate or `estimateKey`.

## 2. The connector

- **`find_recipes`** gains three `RecipeFilter` keys, the same code as the app's filters:

  | Key | Meaning |
  |---|---|
  | `equipment` | only recipes whose needs are a subset of these (the equipment the user has). A recipe with `equipment: null` never passes |
  | `minKeepsDays` | 0–7: only recipes known to keep at least this many days |
  | `freezes` | `true`: only recipes known to freeze well |

  Each answer row gains `equipment`, `keepsDays` and `freezes` (null when not known).
- **`get_recipe`** answers the three fields.
- **`create_recipe` / `update_recipe`** take them (`recipes: write`), validated as the sync is.
  Changes by Claude and Undo cover them as every other recipe field (mcp-recipes.md §4).

## 3. The seed library

- **Tagged where it's known, `null` where it isn't.** `data/recipes.json` gains the three fields
  per recipe. They're derived by a script from each recipe's steps and tags, then reviewed:
  - **equipment:** from the methods the steps name ("bake", "roast", "air fry", "slow cooker", "blend"…),
    with `[]` only when no step heats or blends anything;
  - **keepsDays / freezes:** from the `meal-prep` tag and the dish type (soups, stews, curries,
    chilli, grains). Anything doubtful stays `null`.
- **The review:** the PR lists every recipe's derived values (`data/recipes.keeping.md`) for a
  human read before merge. `recipes.sources.md` stays the attribution record; no source text is
  copied.
- **Seeding:** `seed-recipes.ts` writes the fields with the rest of the row, so a deploy updates
  existing library rows.

## 4. Gating and the app

- **Announced:** app-config **`recipeEquipment: true`**.
- **The app (App 2):**
  - Recipes browse gets "Equipment I have" (the food profile's equipment preselected when
    answered), "Keeps 3+ days" and "Freezes well";
  - the recipe form gets the three fields;
  - the detail page shows them.
- **Ranking:** a later item may rank recipes the user can't make (needs equipment they don't have)
  lower when the food profile has equipment. It's not part of this.

## 5. Tests (the server PR)

- the fields on both types: optional, `null` clears, the enum on writes, distinct, the 0–7 bound;
  omit keeps;
- the read schema tolerates an unknown equipment value;
- `RecipeFilter`: the subset rule (a null never passes), `minKeepsDays`, `freezes`, through
  `find_recipes` for both sources;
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
