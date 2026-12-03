# "About how much?": asking for an amount on uncertain items (E1, 1.7)

Research's estimate-accuracy check ([`../reference/estimate-accuracy.md`](../reference/estimate-accuracy.md)
§4, #528), option **E1**, which the PM picked: the biggest error in a meal estimate is the portion. So
for an item whose amount the estimator had to guess, the app asks one tap: **"About how much? Small /
Medium / Large / I'll type it"**. The answer refines that item.

This contract covers:
- the estimator marking those items;
- the stored field;
- the shared rule for the answer;
- compatibility.

The sheet's design and copy are App 3's.

## 1. Which items: `amountGuess`

`MealItem` ([`meal-finetune.md`](meal-finetune.md) §B) gains one optional field:

| Field | Type | Rules |
|---|---|---|
| `amountGuess` | `true`, or absent | the estimator **guessed this item's amount**. It's never `false` on the wire: an answered or edited item drops the key |

- **The estimator sets it** on an item when:
  - the amount wasn't given: a typed meal says "rice" with no amount, or a photo shows a bowl whose
    depth or fill it can't judge;
  - or the item is mixed or hidden: a sauce, an oil, a filling, a dish under other food.

  It doesn't set it when the user gave the amount ("200 g rice"), when a label or receipt gave it, or
  on fixed rows (`fixed: "hand"` or `"label"`).
- **What the estimator assumes:** a guessed item's numbers are for a **typical (medium) portion**, and
  its `portion` text says so, for example "1 bowl (about 1½ cups), assumed medium". It's the same
  one call: no extra model call and no new endpoint.
- **The prompt change:** one rule in the meal and photo prompts, plus `amountGuess` in the output
  schema. The golden estimator fixtures gain cases for each trigger above, and for the cases that
  must not set it. That's the server PR's part.
- **At most 3 per meal:** if more than 3 items are guesses, the estimator marks the 3 with the most
  calories. Asking about a garnish isn't worth a tap.

## 2. The answer (shared, no model call)

The app answers on the phone, in one ordinary item edit, **without a model call**: the same path as
an item rescale ([`meal-finetune.md`](meal-finetune.md) §B, `scalePortion`).

| Answer | What happens to the item |
|---|---|
| **Small** | calories and protein × **0.6**; `portion` gets "small"; `amountGuess` dropped |
| **Medium** | numbers unchanged; `amountGuess` dropped |
| **Large** | × **1.5**; `portion` gets "large"; `amountGuess` dropped |
| **I'll type it** | the existing amount edit (`quantity` and `unit`); the row becomes `fixed: "hand"` as any hand edit; `amountGuess` dropped |

- **A shared pure helper,** `answerAmount(item, size)`, does the first three. Calories round half-up
  to a whole number and protein to 0.1 g, as everywhere. Shared vectors pin it.
- **The factors 0.6 and 1.5 are a starting point.** E4's per-band photo results (#549) can tune them
  later, through a change to the helper and its vectors only. The wire doesn't change.
- **The meal's totals** are the sum of its items, as after any item edit. A label-exact meal has no
  guessed items.
- **Not asking again:** an item without `amountGuess` is never asked about. A re-estimate (a
  correction, a restaurant portion) may mark items again, because the model looked again.

## 3. Writes and older apps

- **The server stores `amountGuess`** as it stores the other item fields. On an update it's
  validated as the literal `true` (anything else is 400).
- **Omit keeps, with §E's matching rule:** an item sent without `amountGuess` that matches a stored
  item by name and portion keeps its `amountGuess`. So an older app's edit doesn't clear it. The
  current app clears it by changing `portion` (Small, Large), which makes no match, or by setting
  `fixed: "hand"`.
  - **Medium is the one answer that changes neither,** so the app sends the item with
    `amountGuess: null`, which clears it. That's the only new write rule: `null` clears.
- **Older apps (1.3–1.6)** parse `MealItem` with a plain `z.object`, so they drop the unknown key and
  never ask. Their edits keep the stored flag (above).
- **Older servers** don't know the field: their `MealItem` drops it, so nothing is asked after a
  re-pull. A flag gates it: `GET /api/app-config` answers **`amountQuestions: true`**, and the app asks
  only with it.
- **Saved meals ("usuals")** copy items as they are, so a usual saved before the answer keeps the
  flag. The app doesn't ask on a usual, only on a meal just estimated.

## 4. Not in scope

- **No server-side refinement:** the answer never calls the model.
- **The connector:** `list_meals` doesn't return `amountGuess`.
- **Photo factor changes (E3):** those wait for E4's results.

## 5. Tests

- **Shared:**
  - `answerAmount` vectors: small, medium and large on round and odd numbers, protein rounding, and
    the `portion` suffix;
  - the field's schema: `true`, absent or `null` (clears); `false`, a string or a number is 400.
- **Server:**
  - the estimator's golden fixtures: typed with no amount, typed with an amount, a mixed sauce, a
    label, a fixed row, and more than 3 guesses keeping the 3 with the most calories;
  - storage and omit-keeps: an older app's item edit keeps it, `null` clears it, and a changed
    `portion` or a hand edit drops it;
  - the flag.

## 6. Order

1. This contract, with QA 3, Security and App 3.
2. **Shared:** the field and `answerAmount` with vectors.
3. **Server:** the prompt rule and the output schema with golden fixtures, storage, omit-keeps and
   the flag.
4. **The app** (App 3): the sheet, against step 3.

## 7. Design review

1. **What the server can't tell apart:** an item the user meant to leave at "medium" from one they
   never answered. Medium clears the flag, so an answered item reads the same as an item that was
   never a guess.
2. **Older apps:** they never see the field and never ask, and their item edits keep it.
3. **Offline:** the answer is an ordinary item edit through the outbox, with no model call. The
   estimate itself still needs the server, as today.
4. **Abuse:** one optional literal per item, at most 3 per meal. It adds no model spend (the same
   single call, a few more output tokens).
5. **Privacy:** no new data. A guessed amount is part of the estimate the meal already stores, and
   nothing is logged.
