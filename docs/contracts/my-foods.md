# My foods and label nutrients: contract

**Status: agreed (the PM, 2026-12-01).** Owner: the Server session; the app side is an app session's, and
the label photo read is the photo session's (§5). Additive: a 1.3.0 app that knows none of this
keeps working (§6).

The owner's words, as the PM relayed them:
- "per-serving saved foods … usable as items in meals with a servings multiplier. These are the
  building blocks for usual meals; the same owner rules and caps apply";
- "optional label nutrients, `fatG`, `carbsG`, `sugarG` (plus fibre and sodium if present), on My
  foods and on meal items. **Only from labels, never AI-estimated, no goals.** Store them only when
  known, scale them with the servings multiplier, and include them in export."

## 1. Label nutrients

**`Nutrients`**: an optional object of five optional values, for **one serving** on a food or a
label, and for **the whole row** on a meal item.

| Key | Unit | Per serving, at most | Stored as |
|---|---|---|---|
| `fatG` | g | 500 | 0.1 g |
| `carbsG` | g | 500 | 0.1 g |
| `sugarG` | g | 500 | 0.1 g |
| `fibreG` | g | 200 | 0.1 g |
| `sodiumMg` | mg | 50,000 | whole mg |

- **Bounds:** the table's limits are per serving, on a food and in a label. A meal item's row may
  stand for up to **20 servings** (the most `servingsEaten` and a meal's `servings` allow), so its
  limits are 20 × the table's.
- **Unknown keys are refused:** the object is strict, so any other key is **400** (security).
- **Each value is a number ≥ 0, or absent.** An unknown value is left out, never sent as 0 and
  never null. An empty object is the same as none, and is stored as none.
- **Only from labels.** A label's printed numbers, typed by the user or **transcribed** from a photo
  of the label by the model and **confirmed by the user** before saving, are "from a label". A
  model **estimate** of nutrients (from a meal's description or a photo of food) never is, and is
  never accepted (the PM). Nutrients are accepted only where the numbers come from a label:
  - on a food whose `source` is `label` (§2);
  - in a meal entry's `label` (`LabelValues`, §3);
  - on a meal item with `fixed: "label"` (§3).

  Anywhere else they are **400** (`nutrients_not_from_label`). The estimator never returns them,
  and a re-estimate never adds any.
- **No goals or targets** are kept for them, and nothing on the server totals or compares them.
- **Scaling:** values × servings, rounded as in the table (0.1 g half up; sodium to the whole mg).
  `scaleNutrients()` in `@nokaru/shared` does it on the device and on the server, the same way.

## 2. My foods: the `my-foods` type

A per-user collection type, `GET/POST/PUT /api/my-foods` (Bearer, role **Member**). It follows every
rule in [`sync.md`](sync.md): owner-scoped, idempotent by `clientId`, tombstoned by `deletedAt`,
keyset pulls by `updatedAt`.

| Field | Who sets it | Rules |
|---|---|---|
| `clientId` | client | UUID v4, fixed at create |
| `name` | client | 1–200 characters |
| `brand` | client | optional, at most 100 |
| `servingSize` | client | the label's serving, 1–100 characters (`"1 bar (40 g)"`) |
| `kcalPerServing` | client | 0–5000 |
| `proteinPerServing` | client | 0–500 |
| `nutrients` | client | `Nutrients` per serving, only with `source: "label"` |
| `source` | client | `label` (read or typed from a label) or `manual` (the user's own numbers) |
| `lastUsedAt`, `useCount` | **server** | as saved meals (§3) |
| `deletedAt` | client | the tombstone |

- **Cap:** 300 live foods per user (the PM). Past it, a create or a restore is **400
  `too_many_foods`**, the same shape as the saved-meal cap. A tombstone frees its place.
- **Changing a food changes no meal.** A meal item copies the food's numbers when it is added;
  editing or deleting the food later never touches meals already logged.
- **A manual food has no nutrients**, and turning a label food into `manual` clears them.
- **The connector:** not in v1. No MCP tool reads or writes foods. They have their **own area**,
  `foods`, never `meals` (security):
  - a legacy grant never covers it (`NOT_IN_LEGACY`);
  - the consent screen doesn't offer it, so every grant has it at `none`;
  - a future tool that reads foods comes with its own consent.

## 3. Using a food in a meal

The app builds the meal item from the food. The server checks it and counts the use. Adding a
food is an ordinary meal-entry create or update.

- **The item:** `MealItem` gains two optional fields:
  - `food`: the food's documentId;
  - `nutrients`: `Nutrients` for the whole row.

  Built from a food:
  - `name`: the food's name;
  - `portion`: `"<servings> × <servingSize>"`;
  - `quantity: <servings>`, `unit: "serving"`;
  - `calories`: round(kcalPerServing × servings);
  - `proteinG`: proteinPerServing × servings, to 0.1 g;
  - `fixed`: `"label"` for a label food, `"hand"` for a manual one;
  - `nutrients`: the food's, scaled (label foods only).
- **The server checks a sent `food` reference:**
  - it must be one of the caller's own live foods, checked with one owner-scoped query. Otherwise
    the reference is dropped and the item is kept as sent. Another user's food, a deleted one and
    an unknown id all get exactly the same outcome (security);
  - with a valid reference, `useCount` and `lastUsedAt` count once per meal entry that gains it,
    on create or update.
- **The server doesn't recompute the item from the food.** The app's numbers are the user's (they
  may have changed the servings). The server only checks the bounds and the §1 rule on nutrients.
- **The `label` of a whole-meal label entry** (`LabelValues`, [`photo.md`](photo.md#label-entries))
  gains an optional `nutrients` per serving. The server's one label item then carries them scaled
  by `servingsEaten`, like the totals, and rescales them on a servings change. With nutrients, that
  item is marked `fixed: "label"`, so later edits keep or drop them by the rule below. Without
  nutrients, it is exactly as before.
- **Re-estimates** (meal-finetune.md §C):
  - fixed rows come back exactly as they were, nutrients included;
  - the model's rows never have nutrients;
  - nutrients never go to the model.
- **A hand edit that ends a row's label status drops its nutrients.** When a `PUT` changes a
  `fixed: "label"` row's calories or protein, the row becomes `hand` (§E) and its `nutrients` are
  removed, because they no longer match. Changing only the servings rescales them in the app,
  which sends the new values with `fixed: "label"` kept.
- **Meal entries have no nutrient totals.** The app sums the items it shows. Nothing is summed per
  day, and there are no goals.

## 4. Export and reads

- `nutrients` and `food` come down on every meal-entry read and pull, and foods on their own
  pulls. So the app's account export, which it assembles from its synced data, includes them as
  the user's own data.
- Account deletion deletes foods with every other per-user type.

## 5. Coordination

- **With the photo session:** the label read (`POST /api/estimate/photo` with `mode=label`,
  [`photo.md`](photo.md)) may return `nutrients` per serving alongside kcal and protein. It is a transcription of the label,
  which the user reviews and confirms before saving. Each value only when it is printed and read.
- **The app session:**
  - Settings or the add-meal sheet: "My foods" (add from a label or by hand, edit, delete);
  - adding a food to a meal with a servings stepper;
  - nutrients shown only where known, with no goals and no colours.

## 6. Compatibility

- **Older apps:** a 1.3.0 app ignores `food` and `nutrients` on items it reads. When it sends
  items back on a `PUT` without them, the §E merge keeps the stored values while the row still
  matches by name and portion and its numbers are unchanged, as it does for `quantity` and `unit`.
- **Older servers:** a 1.3.x server ignores neither field. The schemas reject unknown keys, so the
  app sends them only to a server that announces `myFoods` in `GET /api/app-config`.

## 7. Tests (the server)

- **Foods:** the CRUD and sync rules as for every per-user type: owner-only, idempotent create,
  tombstone, keyset pull, the 300 cap. A manual food with nutrients is 400.
- **Nutrients:** bounds; empty means none; scaling and rounding (shared unit tests); 400
  `nutrients_not_from_label` on a non-label item, food or entry.
- **The `food` reference:** a foreign or deleted one is dropped and not counted; an own one counts
  once per entry.
- **Label entries:** the label's nutrients scale with `servingsEaten`, and rescale on a change.
- **Re-estimates:** fixed rows keep their nutrients; model rows never get any; the prompt carries
  none (the golden set is byte-identical).
- **Hand edits:** a calories or protein change on a label row drops its nutrients.
- **§E merge:** a 1.3.0-style `PUT` without the fields keeps them.
- **Reads:** `nutrients` and `food` come down on reads and pulls.

## Decisions (the PM, 2026-12-01)

1. A photo read of a printed label, confirmed by the user, is a transcription: it counts as "from
   labels". A model estimate of nutrients never does.
2. The cap is 300 foods per user.
3. The route is `/api/my-foods`, which keeps `/api/foods` free for a shared database later.
