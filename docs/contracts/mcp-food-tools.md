# Connector food tools: usuals and My foods

Status: **draft**, for review by Security, QA 3 and App 2 (who builds the app side). Owner: Server session.

Owner request (2026-12-17): food-logging parity on the connector. Claude already creates, edits and
deletes recipes, and logs, edits and deletes meals. It can't read or change the user's **usuals**
(saved meals) or **My foods**, or log from them. MCP parity rule: everything the user can edit is
on the one connector, at the levels the user sets in the app's Settings.

Everything here follows `mcp-write.md`:
- the writers are bound to the grant;
- `clientId` makes a write idempotent (§1);
- the write caps apply;
- every write is audited (status and `clientId`, never a number or a name);
- the user's text comes back labelled as user data (SEC-036);
- ids are owner-scoped: another user's id, or a made-up one, reads as "no such usual" alike;
- writes go through the Document Service, so the phone's sync pulls them like any edit.

## 1. Areas and levels

| Data | Area | Read tools | Write tools |
|---|---|---|---|
| Usuals and leftovers (`saved-meal`) | `meals` (as today: `UID_AREA`) | `list_usuals` | `save_usual`, `update_usual`, `delete_usual`, `log_usual` |
| My foods (`my-food`) | `foods` | `list_foods` | `create_food`, `update_food`, `delete_food` |
| Logging a My food | `meals` write **and** `foods` read | none | `log_food` |

- **`foods` becomes a settable area** (`my-foods.md` §2 kept it unoffered). It's `none` by default,
  is set only in the app's Settings (never at consent), and joins no preset until the PM says so.
  `AREA_TABLE`, `offeredOn` and the app's Claude-access screen gain it (App 2).
- At `none`, the foods tools aren't listed, and nothing in any answer says My foods exist. That
  includes food memory (`food-memory.md` §6).
- **No preset raises it, from any app** (App 1 on #858): a shipped app's "Read only" preset raises
  every area the server lists. So the server lists `foods` in the access table only to an app that
  asks for it (`GET /api/me/connected-apps?include=foods`), and refuses a change to `foods` from a
  request that didn't ask. The new app caps its presets at `min(level, presetHighest)`, with `foods`
  at `presetHighest: 'none'` (App 2).
- **The change log follows the levels** (PM, QA 3): with `foods` at `none`, `my_food` changes are
  absent from the change list, `changed_since` and undo, including those made earlier at a higher
  level, and an undo of one answers as for an unknown change. The same holds for `saved_meal`
  changes while `meals` is below `read`.

## 2. Usuals

A usual is a `saved-meal` of kind `usual`, or of null kind. A leftover is kind `leftover`, with
`expiresAt`.

- **`list_usuals`** `{ kind?: 'usual' | 'leftover' }` returns the caller's live usuals, and their
  unexpired leftovers, newest use first, at most 200. For each:
  - `id`;
  - `kind`;
  - `name` and `description`, as user text;
  - `items` (`name`, `portion`, `calories`, `proteinG`; the name and portion are user text);
  - `calories`, `proteinG`;
  - `useCount`, `lastUsedAt`;
  - for a leftover, `expiresAt`.
- **`save_usual`** `{ clientId, name, description?, fromMealId?, items? }`: exactly one of
  `fromMealId` or `items`.
  - **`fromMealId`:** the caller's own live meal's items and totals are copied as they're stored,
    with each item's `fixed`, `food`, `nutrients` and `amountGuess`, so the user's own fixes carry
    over. Food memory's `memory`, `memoryDeclined` and `corrected` are not copied (PM). A tombstoned
    meal, another user's, or a made-up id gets the same "No such meal." answer.
  - **`items`:** `[{ name, portion, calories, proteinG }]`, from 1 to 50. The totals are their sum.
    **Claude's items come in unfixed** (PM), in `save_usual` and `update_usual` alike, so Claude's
    numbers never count as the user's corrections in food memory.
  - Both `fromMealId` and `items`, or neither, is refused.
  - The kind is always `usual`. Claude never creates a leftover.
  - The cap (200) counts live usuals only (leftovers have their own, 20) and answers
    `too_many_saved_meals` as a plain refusal.
- **`update_usual`** `{ id, name?, description?, items? }`: sent items replace the list, and the
  totals are re-summed. A leftover gets "That's a leftover; it can't be edited here."
- **`delete_usual`** `{ id }`: tombstones it, through the confirm step (§5), as `delete_recipe`
  does. A leftover can be deleted the same way.
- **`log_usual`** `{ clientId, id, localDate?, slot?, servings?: 0.25–10 (default 1) }` logs a
  meal the way the app does:
  - `source: 'saved'`, `savedMeal: <id>`;
  - the items and totals scaled by `servings`;
  - the usual's `description` or `name` as the meal's description.

  The create runs the existing use counter. A usual's `useCount` and `lastUsedAt` move. A leftover
  is used up: it's tombstoned, and comes back if that meal is deleted before it expires. An expired
  leftover answers "That leftover has expired."
  - `servings` scales each item as `scalePortion` does: kcal half-up, protein to 0.1 g, and the
    totals re-summed. The same in `log_food`.
  - **Undoing a `log_usual`** of a leftover brings the leftover back, as deleting the meal does;
    after its `expiresAt` the undo is refused: "That leftover has expired, so this can't be undone."

- Leftover rules stay with the app: Claude can't create a leftover, change its `kind` or
  `expiresAt`, or edit one.

## 3. My foods

- **`list_foods`** returns the caller's live foods, most used first, at most 300. For each:
  - `id`;
  - `name`, `brand`, `servingSize`, as user text;
  - `kcalPerServing`, `proteinPerServing`;
  - `source`;
  - `useCount`, `lastUsedAt`.

  It never returns label `nutrients`, `barcode` or `dataSource`.
- **`create_food`** `{ clientId, name, brand?, servingSize, kcalPerServing, proteinPerServing }`
  saves a `source: 'manual'` food. Claude never makes a label food. The cap (300) answers
  `too_many_foods`.
- **`update_food`** `{ id, name?, brand?, servingSize?, kcalPerServing?, proteinPerServing? }`.
  - **A label food** (`source: 'label'`) can only be renamed: its numbers came from the package.
    A change to its numbers, `brand` or `servingSize` (which says what the numbers are per) answers
    "That food's numbers come from its label; change them in the app."
- **`delete_food`** `{ id }`: tombstones it, through the confirm step (§5). Meals that used it keep
  their items, as in the app.
- **`log_food`** `{ clientId, id, servings: 0.25–20, localDate?, slot? }` logs a one-item meal, with
  the item built as the app builds it (`my-foods.md` §3):
  - `portion: "<servings> × <servingSize>"`, with `quantity` and `unit: 'serving'`;
  - the numbers per serving times `servings`;
  - `fixed: 'label'` for a label food and `'hand'` for a manual one;
  - `food: <id>`.

  The food's `useCount` and `lastUsedAt` move, through the existing middleware.

## 4. Unlikely numbers

`save_usual`, `update_usual`, `create_food` and `update_food` answer `status: "needs_confirmation"`
and write nothing when a number is unlikely:
- an item over 3,000 kcal or 300 g protein;
- a usual's total over 5,000 kcal;
- a food over 2,000 kcal or 200 g protein per serving;
- protein × 4 above the calories by more than 20%.

The answer repeats the numbers, and Claude asks the user. A repeat call with `confirm: true` and the
same values writes. With **other** values, they're checked again: still unlikely, and it's
`needs_confirmation` again; otherwise it writes. The bounds are inclusive (exactly 3,000 kcal passes,
and so does protein × 4 exactly 20% over the calories). A `needs_confirmation` answer writes no entry, so its
`clientId` stays free; it records only the ask (a confirmation token for those values), which the
repeat call with `confirmed: true` claims (QA 3 on #887).

## 5. Confirm, change log and undo

- **Deletes take the confirm token** (`lib/mcp-confirm.ts`), as `delete_recipe` does: the first
  call answers the name and a token, and the second, with the token, deletes.
- **Marker:** `saved-meal` and `my-food` join `MARKED_UIDS` and gain the private `addedBy` field. A
  create by Claude is marked `mcp`.
- **Change log:**
  - Each write records an `mcp-change` row, of type `saved_meal` or `my_food` (new enum values),
    with the snapshot of the fields it changed, in the same transaction.
  - `log_usual` and `log_food` record a `meal` change, as `log_meal` does.
  - Undo, `changed_since` and the 30 days are as for every type: undoing a create tombstones it
    (so a food Claude made leaves food memory at once), undoing an update or a delete restores the
    snapshot. Undoing a delete while the cap is full is refused with the cap's error (PM).
- **"Recent changes by Claude":**
  - `GET /api/me/claude-changes?include=saved_meals,my_foods` lists the new types, only on request.
  - App-config answers `claudeFoodChanges: true`, so the app asks only a server that has them.
  - The app's list adds the two types (App 2, `claudeAccess/api.ts` and `ChangesScreen`).

## 6. What else the app can edit that the connector can't

A sweep of the app's food features. None of these is in this contract; each is listed for the PM to
order:

| App action | Status |
|---|---|
| Edit a meal's **items** (rows, amounts), "Fix this" re-estimate, restaurant portion, amount eaten | not on the connector (`update_meal` changes totals, slot, time, description) |
| Log from a **recipe** (`source: 'recipe'`, servings) | not on the connector; small: `log_recipe` like `log_usual` |
| **Water**: edit or delete a drink; the daily goal | only `log_water` and `list_water` exist |
| Recipe **favourites and hidden** (profile) | not on the connector |
| Leftovers: save the rest of a meal as a leftover | app-only by design (§2) |
| Barcode lookup, recipe import from a link | app flows with camera or network fetches; not planned |
| Targets | read-only on the connector by `mcp-write.md` ("never"); unchanged |
| Check-ins | area exists, no tools |
| **Food profile** | out: private user text with its own rules (`food-profile.md` §7, §8.5); Security's call before any tool |

**The order, after this contract's tools** (PM, 2026-12-17; the PM may trim):
1. `log_recipe`: log a recipe as a meal (`source: 'recipe'`, servings), like `log_usual`;
2. water: edit and delete a drink;
3. meal items: edit a meal's rows and amounts, and the "Fix this" re-estimate;
4. recipe favourites and hidden;
5. the water goal;
6. check-ins.

Leftover creation, barcode lookup, recipe import and targets stay off the connector. Food profile
waits for Security.

## 7. Tests (with the server PR)

- **Each tool, through the connector:** read, write and refusals by level. That includes `foods` at
  `none`, where nothing about My foods shows in any answer.
- **Ownership:** another user's id, or a made-up one, is the same "no such" answer, and nothing is
  read or written.
- **`clientId`:** a repeat answers what's stored, and a clash with another type or user is refused.
- **`log_usual`:**
  - a usual's `useCount` and `lastUsedAt` move;
  - a leftover is tombstoned, and comes back when its meal is deleted;
  - an expired leftover is refused;
  - `servings` scales the items and totals.
- **`log_food`:** the item is built as in §3, with `fixed` set by the food's source, and the food's
  use moves.
- **Unlikely numbers (§4):** `needs_confirmation` writes nothing, and `confirm: true` writes.
- **Deletes:** they need the confirm token.
- **Change log and undo:** each type's change row, its undo, and `changed_since`. The rows are
  listed only with `include`.
- **Caps:** past 200 usuals or 300 foods, refused.
- **Label foods and leftovers:** a label food's numbers can't change, and a leftover can't be
  edited.
- **SEC-036:** names, descriptions, brands, portions and serving sizes come back labelled as user
  data.
- The pinned tool and area lists, and app-config, updated.
- **Levels (QA 3):** `log_food` with `foods` at `read` and `meals` at `read` is refused; with `foods` at
  `none` and `meals` at `write` it isn't listed. With `foods` set to `none` after Claude made a food,
  the change list and `changed_since` don't mention it and its undo answers as unknown; the same for
  a `saved_meal` change with `meals` below `read`.
- **Presets (App 1):** without `include=foods`, the access table has no `foods` and a change to it is
  refused; a shipped app's "Read only" never raises it.
- **`save_usual`:** `fromMealId` of a tombstoned or another user's meal is "No such meal."; both or
  neither of `fromMealId` and `items` is refused; Claude's items are stored unfixed; `fromMealId`
  copies `fixed`, `food`, `nutrients` and `amountGuess` and none of the food-memory fields.
- **Undo:** a `log_usual` of a leftover brings it back, and is refused after its `expiresAt`; a
  `delete_usual` or `delete_food` comes back, and is refused with the cap's error once the cap is
  full; undoing a `create_food` tombstones it and food memory no longer uses it (Security).
- **§4 boundaries:** exactly 3,000 kcal / 300 g on an item, 5,000 kcal on a usual's total and
  2,000 kcal / 200 g per serving pass, one over asks; protein × 4 at exactly 20% over passes, just
  past asks; `update_usual` and `update_food` ask too; `confirm: true` with other unlikely values
  asks again.
- **A label food:** `brand` and `servingSize` can't change; a `log_food` of it shows no more
  nutrients in `list_meals` or its answer than an app-logged label meal (Security).
- The 200 cap ignores leftovers; `servings` rounds as `scalePortion`.
