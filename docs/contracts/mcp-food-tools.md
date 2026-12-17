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
  - **`fromMealId`:** the caller's own live meal's items and totals are copied as they're stored.
  - **`items`:** `[{ name, portion, calories, proteinG }]`, from 1 to 50. The totals are their sum.
  - The kind is always `usual`. Claude never creates a leftover.
  - The cap (200) answers `too_many_saved_meals` as a plain refusal.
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
    Number changes answer "That food's numbers come from its label; change them in the app."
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
same values writes. As in the gym tools, a `needs_confirmation` answer records nothing, so its
`clientId` stays free.

## 5. Confirm, change log and undo

- **Deletes take the confirm token** (`lib/mcp-confirm.ts`), as `delete_recipe` does: the first
  call answers the name and a token, and the second, with the token, deletes.
- **Marker:** `saved-meal` and `my-food` join `MARKED_UIDS` and gain the private `addedBy` field. A
  create by Claude is marked `mcp`.
- **Change log:**
  - Each write records an `mcp-change` row, of type `saved_meal` or `my_food` (new enum values),
    with the snapshot of the fields it changed, in the same transaction.
  - `log_usual` and `log_food` record a `meal` change, as `log_meal` does.
  - Undo, `changed_since` and the 30 days are as for every type: undoing a create tombstones it,
    undoing an update or a delete restores the snapshot.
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
