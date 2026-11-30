# Meal fine-tune contract: label numbers, item amounts, corrections, usuals (v1.3.0)

Status: **agreed, not built yet**. Owner: the PM. The server parts are built by the server
session, and the app parts by the app session. The shared test vectors are in
`server/tests/fixtures/food-units/food-units-vectors.json`.

This is about fixing a meal after it's logged, in four ways:
- type the numbers from a label;
- change an item's amount and have its numbers follow;
- correct the meal in a few words;
- log a saved meal again.

The first two make no model call.

## A. Use the label numbers

**Whole meal: already live.** Sending `PUT /api/meal-entries/:id` with
`label: { servingSize, kcalPerServing, proteinPerServing, servingsEaten }` turns *any* entry into an
exact label entry ([`photo.md`](photo.md#label-entries)):
- it gets one item, with totals = per serving × servings eaten;
- it is marked `source: "label"` and `estimateExact: true`;
- the estimator never runs on it.

How the app uses it:
- **only the totals are known:** the app sends `servingSize: "serving"`, the total as
  `kcalPerServing`, and `servingsEaten: 1`;
- **"Clear label":** sends `label: null`. The entry becomes non-exact and keeps its items.

**One item:** the app computes the item's numbers from the label (per serving × servings, using
the rounding in §B) and sends the row with `fixed: "label"`.

## B. `MealItem` gains an amount and a fixed flag

This applies to meal entries and saved meals, in `@nokaru/shared`.

```ts
MealItem = {
  name: string;      // 1–200
  portion: string;   // ≤ 200, the display text, unchanged
  calories: number;  // integer ≥ 0
  proteinG: number;  // ≥ 0
  // new, all optional, so every stored row stays valid:
  quantity?: number;           // > 0 and ≤ 10000, at most 3 decimals
  unit?: Unit;
  fixed?: 'hand' | 'label';
};
type Unit =
  | 'g' | 'kg' | 'oz' | 'lb'                               // mass
  | 'ml' | 'l' | 'fl_oz' | 'cup' | 'tbsp' | 'tsp'          // volume
  | 'scoop' | 'serving'                                    // label units
  | 'slice' | 'piece';                                     // counts
```

**`quantity` and `unit`**
- They are sent together or not at all; one without the other is **400**.
- The app sets them, either parsed from the portion or typed by the user. The estimator does not
  fill them in v1.3.

**`fixed`** means the user set this row's numbers by hand (`hand`) or from a label (`label`).
- **Every re-estimate keeps fixed rows exactly as they are.** That covers a restaurant portion and
  a correction (§C).
- Fixed rows go to the model as fixed data, and the server puts them back after the call, so the
  model can't change them.
- The totals are still the sum of the items.

**Shared helpers** (pure functions in `@nokaru/shared`):
- `parsePortion(text)` returns `{ quantity, unit }` or `null`;
- `convertQuantity(quantity, from, to)` returns a number or `null`;
- `scalePortion(item, quantity, unit)` returns the item or `null`;
- `formatQuantity(quantity, unit)` returns the display text.

The rules below are what the shared vectors pin. Both the server and app test suites run the same
JSON file.

**Converting units**
- Units convert only mass to mass and volume to volume, never mass to volume.
- The factors are the exact US customary ones:

  | Unit | Equals |
  |---|---|
  | oz | 28.349523125 g |
  | lb | 16 oz |
  | fl oz | 29.5735295625 ml |
  | cup | 8 fl oz |
  | tbsp | ½ fl oz |
  | tsp | ⅓ tbsp |

- `scoop`, `serving`, `slice` and `piece` scale only to themselves. Anything else is `null`.

**Ounces**
- "oz" is a mass unit, so drinks are written "fl oz".
- Rescaling oz to oz on the same item is a plain ratio, so "8 oz" → "12 oz" works whether the item
  is a drink or a solid.
- A plain "oz" is never converted to ml.

**Rounding:** calories round half-up to a whole number, protein to 0.1 g, and the quantity is
stored to 3 decimals.

**The parser is strict.** Anything it can't read stays free text, with no `quantity` or `unit`, and
rescaling is off for that item. Nothing falls back to the estimator automatically.
- **It reads:**
  - "8oz" and "1/2 cup";
  - "1 1/2 cups" and "1½ cup";
  - "a cup of rice";
  - "1 cup (240 ml)", where the first amount wins;
  - counts such as "2 eggs" and "1 large banana", which become `piece`.
- **It returns `null` for:**
  - ranges, a bare number, and a decimal comma;
  - "2 x 100g";
  - gallons, pints, mg, kcal, pinches and handfuls.

**Display:**
- g and ml from 10 upwards are whole numbers;
- cups, tablespoons and counts snap to ⅛, ¼, ⅓, ½, ⅔ or ¾ when within 0.02 ("1/3 cup", "2 slices").

**Confirming:** the app asks the user to confirm a rescale above 10× or below 0.1×.

## C. Correction re-estimate

`PUT /api/meal-entries/:id` accepts **`correction`**, a trimmed string of 1–200 characters.

**Storing it**
- It is stored on the entry as `correction`, visible to the owner only, like `description`.
- It is returned in reads and pulls, and the app shows it as "Fixed: …".
- A new correction replaces the old one. `correction: null` clears it without estimating.

**Re-estimating**
- A non-null `correction` re-estimates the meal through the same ledger path as
  `restaurantPortion`, under the 60-a-day limit and the monthly budget.
- `EstimateInput` gains `correction?` and `items?`: the current items, with fixed rows marked.
- The prompt places both inside data tags, and the correction wins over the description.
- It works offline: the `PUT` waits in the outbox, and the server re-estimates when it arrives.
- A photo meal is corrected from its description and items only, since no image is kept.

**Dedupe:** a correction identical to the stored one, while `estimateStatus` isn't `failed`, is
stored **with no model call**, so a retried `PUT` costs nothing.

**Refused (400):**

| `error.details.code` | When |
|---|---|
| `correction_with_numbers` | the same `PUT` also sends `items`, `calories` or `proteinG` |
| `label_exact` | the entry has a `label`. The same applies to `restaurantPortion: true` on a label entry, which was silently skipped before. The user clears the label first. |

**Failure** (from the model, the daily limit or the budget) behaves as a re-estimate does today:
- `estimateStatus: "failed"` with `estimateError`;
- the stored items and totals are kept;
- the correction stays stored, so "Retry" can send it again.

## D. Saved meals ("My usuals")

- When items are sent, the totals are recomputed from them, as on meal entries.
- There is a cap on saved meals per user.
- `lastUsedAt` and `useCount` are maintained by the server. They count when a meal entry is created
  with `source: "saved"` and a `savedMeal` that the caller owns and that isn't tombstoned. A
  foreign or deleted id is stored as before, but not counted.
- Items accept the new `MealItem` fields from §B.
- The app's "My usuals" list ranks by `useCount`, then `lastUsedAt`.

## E. Not in v1.3

- **Label photo for this flow:** `POST /api/estimate/photo` with `mode=label` already returns the
  numbers that would prefill the §A sheet. It comes after the freeze, with the camera work.
- **The estimator filling `quantity` and `unit`:** that needs a prompt change and a golden-set check.
