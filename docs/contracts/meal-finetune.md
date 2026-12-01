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
- **"Clear label":** sends `label: null`. The entry becomes non-exact and keeps its items and
  totals. On a label entry it also becomes **`source: "manual"`**: the numbers are the user's now,
  and a row with `source: "label"` but no label is one a client could never write. Sending
  `source: "label"` together with `label: null` is **400**. Re-sending a label makes it
  `source: "label"` and exact again.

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
- On an update, `null` clears them: `{ quantity: null }` or `{ unit: null }` alone clears **both**.
  `null` for one with a value for the other is **400**. Leaving both out follows §E.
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
| `label_exact` | the entry is **label-exact** (`estimateExact: true`). The same applies to `restaurantPortion: true`, which was silently skipped on a label entry before. |

**What "label-exact" means.** The refusal depends on `estimateExact: true`, not on whether
`label` is set:
- a hand edit of `calories`, `proteinG` or `items` already sets `estimateExact: false` and keeps
  the `label` ([`photo.md`](photo.md#label-entries)). That entry is now an ordinary hand edit, so it
  **accepts** a correction and a restaurant portion;
- the re-estimate replaces the items as usual. The stored `label` stays as the record of what was
  read, and a later `PUT` with a `label` makes the entry exact again;
- the existing restaurant-portion check (`current.label` in `meal-estimate`) moves to
  `estimateExact` too;
- the user can still clear the label with `label: null`, which also makes the entry non-exact.
- when the server re-estimates such an entry (a correction or a restaurant portion), it sets
  `source: "ai"` and keeps `estimateExact: false`. The `label` stays stored.
- **The app shows "From label" only while `estimateExact` is true**, never from `label` or `source`
  alone.

**Failure** (from the model, the daily limit or the budget) behaves as a re-estimate does today:
- `estimateStatus: "failed"` with `estimateError`;
- the stored items and totals are kept;
- the correction stays stored, so "Retry" can send it again.

**Never logged in full.** The correction text is food and health text the user typed, so neither
the server nor the app ever writes it in full outside the entry itself. That covers:
- logs;
- error messages and `error.details`;
- the AI usage ledger;
- crash reports and the console.

At most they record its **length**, never a hash or a prefix: an unsalted hash of a short phrase
can be reversed by guessing. The same rule applies to `description`.

**Tests:**
- the server's correction tests spy on `strapi.log` and on the ledger row, and assert that the text
  never appears, including on a model failure and on a 400;
- the app's outbox and sync tests assert the same for the console when the op fails.

### C addendum: a removed item stays removed

A food the user removed from a meal never comes back through a re-estimate (the PM: "a fixed or
corrected item's removal sticks").
- **Recorded on the server.** A meal-entry `PUT` that sends `items` compares the item names
  (trimmed, case-insensitive) with the stored items. A name that was there and isn't now is added
  to the meal's server-owned `removedItems`. The app sends nothing new; per-item Remove is an
  ordinary `items` edit.
- **Brought back by hand only.** A later `PUT` whose items include that name again takes it off
  the list.
- **A rename counts as a removal.** Names are compared, not rows, so renaming a row by hand
  ("Chips" to "Crisps") records the old name as removed. A re-estimate then won't bring back a
  "Chips" row, which is what the user's edit implies (QA 1).
- **Cleared by a label.** A label (§A) replaces the items and clears the list.
- **Limits.** At most 50 names, the newest kept, each at most 200 characters.
- **On any re-estimate** (a correction or a restaurant portion):
  - the names go to the model inside a `<removed>` data block, encoded like any user text, with
    the instruction to leave them out even where the description mentions them;
  - any row the model returns with one of those names is dropped after the call, the same
    backstop as for fixed rows.
- **Server-owned.** A client can't set `removedItems` (it is stripped from every create and
  update), and it is never returned in reads or pulls.
- **What still brings a food back.** A correction that names a removed food doesn't: the removal
  wins until the row is added again.
- **The golden set is unchanged.** With no removed names, the prompt is byte-identical to before.

## D. Saved meals ("My usuals")

- When items are sent, the totals are recomputed from them, as on meal entries.
- There is a cap on saved meals per user.
- `lastUsedAt` and `useCount` are maintained by the server. They count when a meal entry is created
  with `source: "saved"` and a `savedMeal` that the caller owns and that isn't tombstoned. A
  foreign or deleted id is stored as before, but not counted.
- Items accept the new `MealItem` fields from §B.
- The app's "My usuals" list ranks by `useCount`, then `lastUsedAt`.

## E. Compatibility with the 1.2.x app

The change is additive on the wire. 1.2.x parses `MealItem` with a plain `z.object`, which drops
unknown keys, so it reads entries that carry `quantity`, `unit`, `fixed` and `correction` without
error. 1.2.x never sends `correction`.

**Item edits that leave out the new fields.** A 1.2.x device, or any client, can send `items`
without `quantity`, `unit` or `fixed`. On a `PUT` to a meal entry or a saved meal, the server
merges each sent item with a stored one:
- **Matching:** a sent item matches the first stored item, not already matched, with the **same
  `name` and `portion`** (trimmed, exact).
- **`quantity` and `unit`:**
  - when the sent item leaves them out, they are kept from the match;
  - with no match (a new row, or a changed name or portion), they are cleared, because a changed
    portion makes the old quantity a wrong base;
  - when the sent item includes them (or `null` to clear), what was sent wins.
- **`fixed`:**
  - when the sent item leaves it out and its `calories` and `proteinG` equal the match's, the
    match's `fixed` is kept, so a label row stays `label`;
  - when they differ, the row becomes `fixed: "hand"`, an ordinary hand edit;
  - with no match it stays unset;
  - when the sent item includes `fixed` (or `null`), what was sent wins.

**`restaurantPortion: true` on a label-exact entry.** This is now **400 `label_exact`**, where before it
was a silent no-op. A 1.2.x device with a stale copy can still send it; this is accepted.
1.2.1's sync treats a 400 as invalid, marks the op failed and moves on, so nothing stalls, and
1.3.0 replaces 1.2.x.

**Tests (server, with FS1/FS2):**
1. A `PUT` with items that leave out `quantity` and `unit`, with the same name and portion, keeps
   them.
2. The same with a changed portion clears them.
3. The same with a changed name clears them.
4. A reordered list matches by name and portion, not by position.
5. A duplicate name and portion matches in order, each stored item at most once.
6. A `fixed: "label"` row sent with the same numbers stays `label`.
7. The same row sent with a changed calories or protein becomes `fixed: "hand"`.
8. Explicit `quantity: null` / `unit: null` / `fixed: null` clears them.
9. The same rules apply on a saved-meal `PUT`.
10. `restaurantPortion: true` on a label-exact entry is 400 `label_exact`, with no model call and
    no ledger row.
11. A hand-edited label entry (`estimateExact: false`, `label` still set) accepts a correction and
    a restaurant portion, and re-estimates.
12. `{ quantity: null }` alone clears both `quantity` and `unit`; `{ quantity: null, unit: "g" }` is
    400.

## F. Not in v1.3

- **Label photo for this flow:** `POST /api/estimate/photo` with `mode=label` already returns the
  numbers that would prefill the §A sheet. It comes after the freeze, with the camera work.
- **The estimator filling `quantity` and `unit`:** that needs a prompt change and a golden-set check.

## G. Leftovers (v1.3.0, additive)

Status: **agreed (the PM, 2026-12-01), not built yet**.

A leftover is the uneaten part of a meal, saved to log later with one tap. It is offered for 3
days. It is a saved meal with two new optional fields, so it syncs, exports and deletes like one.

| Field | Type | Rules |
|---|---|---|
| `kind` | `usual` or `leftover`, or null/absent | absent or null means `usual`, which covers every row from before. **Fixed at create:** ignored on update, like `clientId` |
| `expiresAt` | ISO datetime, or null | a leftover only (with `usual` it is **400**). On create it defaults to the server's time + 72 h, and a later value is lowered to that. An earlier value, even one already past (an offline create synced late), is kept. **Fixed at create**, ignored on update |
| `fromLeftover` | documentId, or absent | **create only, not stored.** The leftover this one is the rest of (see "Logging one"). When it names one of the caller's own leftovers (live or already used up), the new `expiresAt` is lowered to that one's. Any other id (unknown, another user's, a usual) is ignored, and nothing about it is read back. With `usual` it is **400** |

Everything else is as for a saved meal: `name`, `description`, `items` (with §B's fields), the
totals rule and the §E merge.

**Caps**
- The 200 cap (`MAX_SAVED_MEALS`) counts **usual** saved meals only.
- Leftovers have their own cap: **20 leftovers created in the last 72 h**, whatever their state now
  (live, expired, used up or deleted) (`MAX_LEFTOVERS`). The next create is **400
  `too_many_leftovers`**. Counting creations, not live rows, means a leftover sent already expired,
  or used up at once, can't be repeated without limit (security, Low on #230). Restoring a deleted
  leftover creates nothing and is never refused.

**Expiry.** A leftover past its `expiresAt` is **tombstoned**: `deletedAt` is set and `updatedAt`
moves, so the next pull carries it. Two things do it:
- the owner's own reads of `/api/saved-meals` (the list and a single row) sweep that owner's expired
  leftovers first, so a pull never returns a live expired one;
- a daily job at 03:37 UTC sweeps every owner's (in `config/cron-tasks.ts`).

The app also hides a leftover once `expiresAt` has passed, even offline.

**Logging one.** A meal entry created with `source: "saved"` that names the caller's own live
leftover:
- **does not** count a use: no `useCount` or `lastUsedAt` change, so "My usuals" ranks usuals
  only;
- **uses it up:** the leftover is tombstoned in the same transaction.

When only part is eaten, the app's "How much did you eat?" plus "Save the rest" logs the eaten part
(which uses the leftover up) and creates a new leftover from the rest, with `fromLeftover` naming
the original. The new one's `expiresAt` is never later than the original's, so a chain of leftovers
can't run past 72 h from the first meal.

A 409 duplicate, another user's id and a tombstoned id change nothing, as in §D.

**Undo of a logged leftover** (QA 2 on #263). The meal that used a leftover up keeps a link to it,
`fromLeftoverId`:
- the link is **server-owned**: never client-writable (stripped like `owner`) and never returned in
  reads;
- when that meal is **tombstoned** (the app's delete, or Undo right after logging), the leftover
  comes back in the same transaction: untombstoned, with `updatedAt` moved so the next pull carries
  it;
- **only** if it is still the meal owner's, still a leftover, and **not expired**. An expired one
  stays used up;
- the link is then cleared, so a second delete of the same meal restores nothing. Logging the
  leftover again with a new meal links that meal instead;
- restoring creates nothing, so it never counts against the 20-leftover cap.

So the app's Undo just deletes the meal and pulls. If "Save the rest" created a new leftover
alongside, Undo deletes that one too: the restored original covers the whole rest again.

**"My usuals"** lists `kind` usual (or null) only. Leftovers get their own short list, soonest
`expiresAt` first.

**1.2.x** doesn't know `kind`. It shows a leftover as an ordinary saved meal until it expires and
is tombstoned. This is accepted, since 1.3.0 replaces 1.2.x.

**Tests (server):**
1. Creating a leftover defaults `expiresAt` to +72 h and lowers a later one. A past one is kept
   and swept on the next read.
2. `expiresAt` with `usual` is 400. `kind` and `expiresAt` are ignored on update.
3. A pre-existing row (no `kind`) reads as a usual, and the shared schema parses it.
4. Caps: the 21st leftover created within 72 h is 400 `too_many_leftovers`, counting expired,
   used-up and deleted ones too, and one sent already expired. One created more than 72 h ago no
   longer counts. Leftovers don't count toward 200, and usuals don't count toward 20.
5. A read sweeps only the caller's expired leftovers (never another user's, never a usual). The
   pull then carries the tombstone.
6. The daily job sweeps every owner's expired leftovers and nothing else.
7. Logging a leftover doesn't count a use, and uses it up. A 409 duplicate, a foreign id or a
   tombstoned id changes nothing.
8. "Save the rest": a leftover created with `fromLeftover` naming the caller's used-up leftover gets
   that one's `expiresAt` (or an earlier one sent), never later. A chain of three stays within the
   first one's expiry. A foreign or unknown `fromLeftover` is ignored, giving the default +72 h.
   `fromLeftover` with `usual` is 400.
9. Undo: a logged leftover's meal, tombstoned, brings the leftover back (the pull carries it), once.
   An expired one isn't restored. Another owner's is never touched. A client can't set
   `fromLeftoverId`, and reads never return it.

## H. Amount eaten (app only, no server change)

"Amount eaten" sets the meal entry's existing **`servings`** to the amount eaten, as a multiple of the
meal:
- the choices are ¼, ½, ¾, All, 1½ and 2× (0.25, 0.5, 0.75, 1, 1.5, 2);
- Other is any multiplier from **0.1 to 10**, the same range as an item rescale's confirm (U4);
- before this, the app always sent 1.

**On the device, in one update, with no model call:**
- **With items:** every item is scaled from the whole meal. Calories round half-up to a whole
  number, protein to 0.1 g. The update is `{ servings, items, calories, proteinG }`, an ordinary
  hand edit.
- **With totals only:** `{ servings, calories, proteinG }`.
- **A label-exact meal:** `{ servings, label }`, where the label's `servingsEaten` is scaled. The
  server recomputes the exact numbers, so the meal stays label-exact. `servingsEaten` is capped at
  20 (LabelValues): an amount that would pass 20 is refused in the app, with a message, and nothing
  is sent.
- **A meal still being estimated:** `{ servings }` only. The server's estimate multiplies by
  `servings`, as it always has.

**Never compounding:** a new choice always scales from the whole meal. The app keeps the whole
meal's numbers on the device, and when it has none it divides the meal by its current `servings`.
So ½ then 2× gives 2×, and All gives back the whole meal.

**Re-estimates keep the amount eaten:** the estimator multiplies every re-estimate by `servings`
(0 < s ≤ 20), and fixed rows go back unscaled. That covers a restaurant portion and a correction.

**The meal row** shows "½ eaten", "¾ eaten", "¼ eaten" or "60% eaten" below the meal, and "1½×",
"2×" or "1.25×" above it.
