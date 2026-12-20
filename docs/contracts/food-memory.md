# Food memory: a repeat food uses the user's own numbers

Status: **draft**, for review by Security, QA 3 and App 2. Owner: Server session.

Source: App 2's design (shared notes `app2-food-memory-design.md`) and the PM's decisions of
2026-12-17, which this contract follows where they differ. Owner request: when a food is logged
again, use the calories and protein the user corrected before, not a fresh estimate.

## 1. The rule

After the model returns a meal's items, one **pure, shared** post-pass,
`applyFoodMemory(items, memory)` in `@nokaru/shared`, looks each **model-made** item up in the
user's food memory (§2). On a confident match (§3) it replaces that item's `calories` and
`proteinG` with the remembered numbers, **scaled per unit** to this item's amount. The meal's totals
are then re-summed as today.

- **Per item,** so it works inside a multi-food meal.
- **Only model-made numbers.** A row with `fixed: 'hand' | 'label'`, a label-exact entry, and any
  number the user sent are never touched. Neither is a row with `memoryDeclined: true` (§4).
- **Deterministic:** the model never sees the memory (v1).

## 2. The memory, strongest source first

Built on demand at estimate time from the caller's **own** live rows (owner-scoped first):

1. **My foods** (live): the food's own per-serving numbers. Unit: `serving`, or the parsed
   `servingSize` when `parsePortion` reads it ("1 bar (40 g)" → 40 g).
2. **Hand-corrected items:** meal-entry items with `fixed: 'hand'`.
3. **Label items:** `fixed: 'label'`.
4. **Usuals:** fixed items (`hand` or `label`) of live saved meals of kind `usual`.
5. **"Fix this" items** (weakest): items marked `corrected: true` (§4). The server sets it during a
   correction re-estimate, only on rows whose numbers that re-estimate actually changed.

- **Window:** meal-entry and usual sources from the last **180 days** (by the row's `updatedAt`).
  My foods have no window while they're live.
- **Within one level, the most recent wins:** the later `updatedAt`, then the later item index in
  its row, then the higher row id (PM, 2026-12-17). Across levels, the order above. So the result is
  the same whatever order the rows come in.
- **Not a source:** plain model estimates (remembering the model's own guess would freeze its
  mistakes), tombstoned rows, other users' rows, leftovers. **A row whose numbers came from the
  memory** (`memory` set) is not a source either unless the user later fixed it by hand, so the
  memory never feeds on itself (App 2).
- **Per-unit numbers come from the source item** (its numbers over its own amount). No other
  entry's free text (description, `correction`, portion text) is ever carried over.

## 3. "The same food"

- **The name key:**
  - lowercase, with accents and punctuation folded;
  - amount words and fillers dropped ("a", "of", "the", "some", "about", units). **Numbers stay
    tokens** (PM): "7 grain bread" doesn't match "grain bread". The amount comes only from the item's
    portion and `quantity`/`unit`, never from its name;
  - **one key for a singular and its plural** (PM on #867), on both sides of the match. The key
    needn't be good English, only the same for both forms:
    - no-touch words stay as they are: "hummus", "couscous", "asparagus", "swiss";
    - irregulars: "loaves" → "loaf", "leaves" → "leaf";
    - "-ies" → "-y" ("berries" → "berry"); "-oes", "-ches", "-shes", "-sses", "-xes" lose "-es"
      ("tomatoes" → "tomato", "peaches" → "peach");
    - a plain "-s" is dropped, except after "ss" or "us" ("glass" and "hummus" stay; "kiwis" →
      "kiwi", QA 3 on #867);
    - the singular side of the same pairs: "-ie" → "-y" ("cookie" and "cookies" are both "cooky"),
      and "-che", "-she" lose the "-e" ("quiche" and "quiches" are both "quich");
  - then the **sorted token set**.
- **A match is strict (v1):** the item's set **equals** the source's, or differs only by a small
  fixed descriptor list (`plain`, `regular`, `original`). No fuzzy or partial matching.
- **The amount:**
  - both sides parse (`quantity`/`unit`) and `convertQuantity` converts between them
    (mass↔mass, volume↔volume, the same count unit): scale per unit;
  - the item has no amount: the source's own amount as is, but only if the source is one
    serving or one piece;
  - units that don't convert (grams against cups): **no match**. Density is never guessed.
  - **Guard:** a scale factor from 0.1× to 10×, both ends included, matches; anything outside is no
    match (PM).
  - **Rounding:** as `scalePortion` (kcal half-up, protein to 0.1 g).
- **Near-misses** (the same key apart from one token, or a unit that didn't convert) are counted in
  the server log as **counts only**, never food text, so loosening can be judged later.

Synthetic examples: a remembered "greek yogurt cup", 150 g = 120 kcal / 15 g, and a new "200g greek
yogurt cup" gives 160 kcal / 20 g. A remembered "rice", 1 cup, and a new "100g rice": no match.

## 4. The item fields

`MealItem` (`server/src/shared/schemas.ts`) gains three optional fields. Older apps that strip them
keep correct numbers with no note.

**Which stored row a sent row is** (PM, QA 3 on #857): the row at the **same index with the same name
key**. Anything else (a moved, added or renamed row) has no stored row, so a sent `corrected` or
`memory` on it is dropped.

**Who sets what** (App 2 on #857):
- `corrected` is **server-only** (Security): whatever a request sends, the server keeps the stored
  row's value, as it keeps `removedItems`. No request can give an item `corrected: true`.
- `memory` is **server-owned** and **strictly validated** on input: exactly the §4 shape, `from` from
  the list, a real date, numbers in the item bounds, and an optional `proof` (43 characters);
  anything else is a **400**. On an update, the
  stored row's note stands: an echo keeps it, **leaving it out keeps it** (as `corrected`, so an
  older app's save doesn't lose it), and a changed one is dropped. `memory` is never a source (§2).
- **A create with no stored row** (the photo save, any JSON create): an echoed note is never trusted
  as sent (PM). Re-running the match can check `from`, `date` and the numbers, but not `estimate`
  (the model's guess isn't stored anywhere), so the server **signs the notes it issues** instead:
  - the photo preview's answer gives each note a `proof`, an HMAC over the user, the row's food key
    and numbers, and the note;
  - a create keeps a note only with a valid `proof` for that user and those numbers, then stores it
    **without** the proof; anything else (a changed field, other numbers, no proof, another user's
    proof) is dropped and the row stays as sent;
  - an offline photo meal is estimated at the save, so its notes are the server's own.

  The app echoes the preview's rows as it received them, `proof` included (App 2).
- **`proof` on each write** (QA 3):
  - **a create** accepts it, checks it, and removes it: a valid one keeps the note (without it), and
    any other drops the note;
  - **an update** ignores it: the stored row's note stands or goes by the echo rule above, and a
    proof is never stored or used to add a note to a row.
- **The signature** (Security): HMAC-SHA256 with a key of its own, derived from the end-users secret
  (`HMAC(secret, 'nokaru/food-memory-proof/v1')`), over a canonical, versioned JSON array:
  `['food-memory', 1, ownerId, foodKey, calories, proteinG, from, date, estimate.calories,
  estimate.proteinG]`. Compared in constant time, and never logged.
- **A proof doesn't expire.** It's bound to the user, the row's food and its exact numbers, and the
  note it signs, so it can only ever keep the same note on the same numbers for the same user. A
  note's `date` is its source's, not the preview's.
- `memoryDeclined` is the only one a client sets.
- **A hand edit of a memory row** (its numbers changed by the user, not by "Use estimate") becomes
  `fixed: 'hand'` as usual and **drops its `memory` note**.
- **"Use estimate"** is a row sent with `memoryDeclined: true` and numbers equal to its stored
  `memory.estimate`. The server clears `memory`, and does **not** mark the row `fixed: 'hand'`:
  otherwise the model's guess would become a hand correction and a source.
- `memoryDeclined: true` with **other** numbers is a hand edit: `fixed: 'hand'`, `memory` dropped
  (PM). Once set on a row that had a note, `memoryDeclined` sticks. Sent on a row that never had
  one, it's dropped.

| Field | Set by | Meaning |
|---|---|---|
| `memory` | server, at a match | `{ from: 'food' \| 'edit' \| 'label' \| 'usual' \| 'fix', date: 'YYYY-MM-DD', estimate: { calories, proteinG } }`: where the numbers came from, the source's date, and **the model's own numbers** for "Use estimate". Nothing else is stored. A photo preview's answer adds `proof` (43 characters), never stored. |
| `memoryDeclined` | the client, with "Use estimate" | `true` only. The row keeps the model's numbers (from `memory.estimate`) and `memory: null`. It only means the app shows no "Use estimate" on that row again. |
| `corrected` | server, in a correction re-estimate | `true` only, on a row whose `calories` or `proteinG` that re-estimate changed. Source 5 of §2. |

`from`: `food` is My foods, `edit` a hand-fixed item, `label` a label row, `usual` a usual's fixed
item, and `fix` a "Fix this" row. `date` is the day of the source row's `updatedAt` **in the owner's
profile time zone** (UTC if the profile has none), for My foods their own (QA 2 on #877: a fix made in
the evening west of UTC read as the next day). Not the meal's `localDate`, which is the meal's day,
not the fix's. The photo preview and the save compute it the same way, so the signed `proof` holds.

**How the note may change** (QA 2 on #883, PM): shipped apps parse `memory` with the shared strict
schema, so its keys are **frozen** for them. Never a new key inside `memory`, a changed type or a
renamed field. New information goes in a **new optional field beside `memory` on the item** (`MealItem`
drops unknown item fields, so older apps ignore it), sent only to apps that announce they read it.
Any change to the signed array (§4's `proof`) bumps its version (`1` → `2`). The server's input check
stays strict (Security). App 1 (the food-memory app side) may read **received** notes with a lenient
schema from now on, so a later release can widen them.

## 5. Where it runs

Every place the server turns model output into a **new** meal's items:
- `meal-estimate.ts`: typed, voice and offline text, on create;
- `POST /api/estimate/photo`, meal and receipt modes, after calibration, so the review screen
  already shows the user's numbers before saving. The photo save (`POST /api/meal-entries/photo`)
  keeps the `memory` the review echoes back (the §4 echo rule), and an offline photo meal estimated
  at sync runs the memory as well;
- the connector's `log_meal` (it goes through the same estimator).

**Not on a re-estimate** (Server, while building): a "Fix this" correction and turning on the
restaurant portion are the user asking the model to change the numbers. Putting remembered numbers
back over them would undo the request. A correction re-estimate only marks the rows it changed
`corrected` (§4), so the next meal of that food remembers the corrected numbers.

Exact paths (label, barcode, recipe, usual, copy, My foods rows) don't estimate, so they don't
change.

## 6. The connector

- **Each source follows the grant's area for its data** (Security): My foods only with `foods` at
  `read` or above; usuals only with `meals` at `read` or above (the area saved meals belong to;
  `log_meal` needs `meals` write, so it always holds there, and the check stays explicit). A source
  the grant can't read is skipped, with **no hint that it exists**: no `from: 'food'` or
  `from: 'usual'`, and no different wording.
- `log_meal`'s answer names the items that used the user's numbers, with `from` and `date` (never
  another entry's text), so Claude can say so. `update_meal` can change them as any edit.
- **Meal items logged from a My food** (with a `food` id) are meal data (Security on #867): they're
  `edit` or `label` sources under `meals`, whatever `foods` is. They report `from` `'edit'` or
  `'label'`, never `'food'`, and the connector never returns their `food` id.
- **`update_meal` on a one-item entry** that changes `calories` or `proteinG` marks that item
  `fixed: 'hand'` with the new numbers, as the app's edit does. So a correction made through Claude
  feeds the memory too. **Undoing that change** restores the items as they were, the item's previous
  `fixed` included (the change's snapshot keeps `items`).

## 7. Privacy

- **Bounded:** one estimate reads at most 2,000 meal entries and usuals (counted as rows, the newest
  first, in the window). **My foods are read apart** (at most 300, the cap they already have) and
  don't count toward it, so a heavy logger never loses the strongest source (PM). The memory never
  makes an extra model call.
- Only the caller's own rows, read owner-first. Nothing is stored apart from the item fields of §4
  (v1 computes the memory on demand: no new type, nothing new to export or delete).
- Food names and descriptions are never logged, only counts.
- Tests and docs use synthetic foods only.

## 8. Tests (with the server PR)

- the shared vectors (synthetic):
  - name keys;
  - strict matches, including the descriptor list, and non-matches;
  - per-unit scaling, the no-amount rule, units that don't convert, the 0.1–10× guard;
  - rounding;
- the source order and "latest wins within a level", the 180-day window, tombstones and other users
  ignored, leftovers not a source;
- fixed rows, label-exact entries, rows with numbers the user sent, and `memoryDeclined` rows never
  replaced;
- the §4 rules: an echoed `memory` or `corrected` is kept, and a new or changed one is dropped; a
  hand edit of a memory row drops `memory` and is `fixed: 'hand'`; "Use estimate" clears `memory`,
  sets `memoryDeclined` and is **not** `fixed: 'hand'`; a memory row is no source until fixed by hand;
- the photo save keeps the echoed `memory`, and an offline photo meal at sync gets the memory;
- the three paths: a typed meal, a photo meal and a receipt, and `log_meal` each use a hand-fixed
  number from an earlier meal; a correction re-estimate marks `corrected` only on changed rows;
- `memory` carries only `from`, `date` and the model's numbers; no other entry's text in any answer;
- the connector: My foods used only with `foods` at `read` or above, and with `foods` at `none` the
  answer and the numbers are as if no My food existed; `update_meal` on a one-item entry sets
  `fixed: 'hand'`, and on a two-item entry doesn't;
- the near-miss log line holds counts only;
- the note's `date`: a source updated at 2026-12-18T02:52Z for an owner in `America/Chicago` reads
  2026-12-17; with no profile zone, 2026-12-18 (UTC);
- vectors (QA 3, PM): each pair is one key: cookie(s), brownie(s), smoothie(s), veggie(s), quiche(s),
  brioche(s), loaf/loaves, leaf/leaves, peach(es), dish(es), berry/berries, tomato(es), egg(s),
  pie(s), oat(s), kiwi(s), salami(s), panini(s), chili(s), sushi(s), pepperoni(s); "Eggs" (quantity 2) and "Egg" (quantity 1) are one food and scale;
  "hummus", "couscous", "asparagus", "swiss" and "glass" stay as they are; "7 grain bread"
  doesn't match "grain bread"; "jalapeño" matches "jalapeno"; exactly 0.1× and 10× match, 10.01×
  doesn't; the tie-break (later `updatedAt`, then later index, then higher id) in both orders;
- row identity: two rows reordered, one `corrected` and one with `memory`, each drops its value;
- the photo save: the note its own preview signed is kept, stored without `proof`; a changed
  `from` or `estimate`, other numbers, no `proof`, or another user's preview's note is dropped; a
  JSON create's unsigned note is dropped;
- `proof` on a create is removed after the check (never stored); on an update it's ignored and adds
  no note; a malformed `proof` is a 400;
- `memoryDeclined`: with other numbers it's a hand edit; it sticks on a row that had a note; it's
  dropped on a row that never had one; an update that leaves out `memory` keeps the stored note;
- the cap: a My food older than 2,000 newer meal entries still wins;
- a "Fix this" correction and the restaurant-portion toggle apply no memory, even with a matching
  hand-fixed source;
- `update_meal` on a one-item memory row drops `memory` and makes the row `fixed: 'hand'`;
- a request sending `corrected: true` on any row never stores it; a malformed `memory` (a wrong
  shape, an unknown key, a bad date or bounds) is a 400;
- usuals as a source on the connector follow the `meals` area; the undo of a Claude `update_meal`
  restores the item's `fixed`;
- the read cap: with more rows than the cap in the window, only the newest are read, and no extra
  model call is made.
