# My recipes (user-created, private): contract

**Status: proposal (Build: App 2, 2026-12-01), revised after review** (Build: App 3, Build: Server, Security), for the Server session to build after the receipt
work, and for QA 3 and Security to review. Owner once agreed: the Server session. The app side is
Build: App 2's (recipes are Build: App 3's area; it has agreed). Scope is 1.5, **private recipes only**.
Community sharing comes later (§9). Claude can add, edit and delete own recipes ([`mcp-recipes.md`](mcp-recipes.md) §4).

The backlog entry ("User recipes, community sharing, and adding recipes through Claude",
`docs/superpowers/ideas-backlog.md`) asks for:
- create, edit and delete your own recipes: title, ingredients with amounts, steps, servings, prep
  time and tags;
- per-serving kcal and protein from the estimator, which the user can edit;
- private recipes shown next to the seed library, working with Fits today, I made this and
  favorites.

## 1. Why a new type, and not `owner` on `recipe`

The seed library (`recipe`) is a **public, anonymous, cacheable** read:
- `GET /api/recipes` sends no token;
- an anonymous 200 is `Cache-Control: public, max-age=300` (sync.md);
- shipped apps (1.2.x–1.4.x) parse the whole list with a **closed** `Recipe` schema.

Putting private recipes on `recipe` would mean:
- every read of `/api/recipes` must filter by caller, with a cache keyed per user;
- a leak in one filter makes a private recipe public and cached;
- any new value an old app can't parse (a tag, a null summary) **fails its whole recipe list**.

So: **a new per-user type, `user-recipe`**, at `/api/user-recipes`. `recipe` and its public read are
untouched, and old apps never see a private recipe.

## 2. The `user-recipe` type

A per-user collection type: `GET/POST/PUT /api/user-recipes` and `GET /api/user-recipes/:documentId`
(Bearer, role **Member**). It follows **every rule in [`sync.md`](sync.md)**:
- owner-scoped (the owner is the caller; another user's row is 404);
- idempotent by `clientId` (a duplicate is 409, resolved as in sync.md);
- tombstoned by `deletedAt` (`DELETE` answers 403);
- keyset pulls by `updatedAt`;
- Pending and anonymous callers get 403;
- it's in account export and deletion.

| Field | Who sets it | Rules |
|---|---|---|
| `clientId` | client | UUID v4, fixed at create |
| `title` | client | trimmed, 1–120 characters |
| `summary` | client | trimmed, at most 500, or null |
| `source` | client | v1.6: where the recipe came from, trimmed, at most 120, or null ([`recipe-import.md`](recipe-import.md) §1). A `PUT` that omits it keeps it |
| `ingredients` | client | 1–60 items of `{ qty, name }`: `qty` trimmed, at most 40 characters, may be empty ("to taste"); `name` trimmed, 1–120 |
| `steps` | client | 0–40 strings, each trimmed, 1–1,000 |
| `servings` | client | number, > 0 and ≤ 50, at most 2 decimals |
| `prepMinutes` | client | whole minutes, 0–1,440 |
| `tags` | client | at most 7 distinct values of the shared `RecipeTag` (the same closed set as the library) |
| `caloriesPerServing` | client or estimator | whole kcal, 1–5,000, or null (not known yet) |
| `proteinPerServing` | client or estimator | 0–500 g, at most 1 decimal, or null |
| `estimate` | server | `{ status: 'done' \| 'low' \| 'failed', at }` from the last estimate, or null. Read-only: sent values are dropped |
| `documentId`, `updatedAt`, `deletedAt` | server | as on every per-user type |

- **Bad shape or a cap:** 400 `ValidationError` with `error.details.issues[]`. Messages name the
  field, never the value.
- **Unknown keys are dropped**, as on every per-user input (sync.md), so a newer app's extra field
  never makes an older server answer 400. Values stay strict: the `RecipeTag` set and every cap.
- **Text is plain text.** No HTML or markdown is rendered anywhere. The server stores it as sent,
  trimmed, after the caps.
- **At most 200 live recipes per owner.** The next create, or a `PUT` that brings back a tombstone,
  is 400 `too_many_user_recipes`. Tombstones don't count. A create at the cap is never estimated.
- **The values are per serving.** A `PUT` that changes `servings` rescales each of
  `caloriesPerServing` and `proteinPerServing` it doesn't send by old ÷ new, rounded as stored, so
  the recipe's total stays (2 → 4 servings halves them). Null values stay null. A value sent with it
  is the user's and is stored as sent; the other one still rescales. The app needn't rescale itself.
- **Indexes:** `(updated_at, document_id)` for the pull, the unique `client_id`, and the owner link.
- **Shared schemas** in `@nokaru/shared`, landing first as their own small PR (COMMON §3):
  `UserRecipeInput`, `UserRecipe`, `MAX_USER_RECIPES`, and the caps above as constants.

## 3. Calories and protein: the estimator

The same estimator and ledger as meals ([`estimator-notes.md`](estimator-notes.md)), run inline on
the write, as `meal-estimate` does for meals. There's no new endpoint.

- **On create, when `caloriesPerServing` is null:**
  - **What it reads:** the title, the ingredients (as "qty name" lines) and `servings`. The steps
    are left out of the prompt (they rarely change the totals, and keep it short).
  - **What it stores:** the result divided by `servings`, rounded (kcal whole, protein 0.1 g), with
    `estimate` set.
  - **The answer** is the stored recipe.
  - **A retried create** whose `clientId` already has an estimate but no saved recipe (its save
    failed, or the first request is still running) is saved without one, as on failure below. It's
    never a 409 for a recipe that doesn't exist, and never billed twice.
  - **On failure** (`failed`, the daily limit, or the monthly budget) the recipe is still saved
    with null values and `estimate.status = 'failed'`. The app shows "Add calories yourself", and
    the save never fails because of the estimator.
- **On create or `PUT` with values:** the values are taken as the user's, and no estimate runs.
- **Re-estimate:** a `PUT` with `reestimate: true` (write-only, like a meal's `correction`)
  estimates again from the stored row merged with the `PUT`, replacing both values. The app sends it
  from an "Estimate again" button, never on its own.
- **Limits and cost:**
  - An estimate counts against the owner's **daily estimate limit** (60, shared with meals), each
    a ledger row, dedupe by `clientId`.
  - Re-estimates of one recipe take the per-row lock meals use, and count too.
  - Over the limit: a create saves with nulls and `failed`. A re-estimate is 429 with the codes the
    app already handles for estimates: `daily_limit`, or `budget` for the monthly or per-user cap.
  - **Ledger keys:** the create's estimate is keyed by the recipe's `clientId`, and a retried create
    of a saved recipe never estimates. A re-estimate is keyed by **what it estimates**: the server
    keeps a hash of the title, ingredients and servings of the last good estimate (a private
    `estimateKey`, never returned). A `reestimate` with the same inputs (a retried `PUT`, or "Estimate
    again" with nothing changed) reuses that estimate, so it's billed once. One after an edit, or
    after a failed estimate, runs. This is the same rule as a meal's `correction`: resending the
    stored one estimates again only after a failure.
  - **The prompt:** the title, `qty` and `name` are data, never instructions. They're escaped and
    delimited the same way meal descriptions are (SEC-007).
  - **`estimate` is server-owned:** a client value is dropped. `reestimate` is write-only and never
    stored. A re-estimate checks the row is the caller's before it takes the per-row lock.
- **Health data:** none. A recipe is the user's own text and two numbers. It's never sent anywhere
  but the model provider for an estimate (as meal descriptions are), and never logged.

## 4. Unknown calories (null values) in the app

A recipe without `caloriesPerServing` or `proteinPerServing` yet (offline, or the estimate failed):
- **Fits today:** it's left out of the filter. It neither fits nor is over.
- **The list:** it shows "Calories when online" while it isn't synced, or "Add calories" once
  synced, in place of its numbers.
- **I made this:** offered only once it has both numbers. Before that, the detail screen offers
  "Add calories" (the edit form) or "Estimate again".
- **Today chips:** a favorite without numbers isn't shown as a chip.

## 5. Where a recipe id is used (no change to those contracts)

A user recipe's `documentId` goes wherever a library recipe's does today. Those fields are plain id
strings, not relations, so **nothing changes on the server**:
- **`meal-entry.recipe`** with `source: 'recipe'` (sync.md: a plain id; a dangling one is kept).
  "I made this" on a user recipe logs the exact meal the same way, in the time-of-day slot with
  the picker (#346), with the recipe's per-serving values × servings.
- **Profile `favoriteRecipes` and `hiddenRecipes`** (profile.md: at most 500 ids each). A user
  recipe can be a favorite (and a Today chip). "Not for me" isn't offered on your own recipes:
  you delete them instead.
- **A deleted user recipe:**
  - its id stays in meals (dangling, as sync.md allows);
  - it's dropped from `favoriteRecipes` **in the same action**: the app queues the delete and the
    profile patch together, so no Today chip points at nothing;
  - meals logged from it keep their own description and values, since nothing is read through.
- **Ids are opaque to the app:** it looks an id up in its user recipes, then in the library. Strapi
  documentIds are unique across types in practice (random, 24 characters), so they never collide.
- **Before the recipe syncs** (offline): "I made this" and favoriting wait for its `documentId`.
  Until then the detail screen says "Saving your recipe…" and the actions come once it's synced
  (usually seconds after the phone is back online).
- **Hidden:** "Not for me" isn't offered on your own recipes. If a user recipe's id ever lands in
  `hiddenRecipes` (another device, an old app), Settings › Hidden recipes already lists an unknown
  id ("A recipe no longer in the library"), so it can be restored.

## 6. Caching and privacy

- **Never public, never cached:** `/api/user-recipes` answers `Cache-Control: private, no-store`
  (the per-user default; it must **not** match the public `RECIPE_READ` rule).
- **Never mixed in:** private recipes are never mixed into `/api/recipes`, and that endpoint is
  never given a token.
- **On the phone:** the app keeps them in an owner-wiped local table (account wipe, server switch,
  deletion), never in the public `recipes.cache` kv.
- **The connector (MCP):** `user-recipe` is in its own **`recipes`** area (owner decision on
  #575), not `meals`. `find_recipes` and `get_recipe` read the caller's own recipes, never
  another user's or a tombstone; the area is outside the legacy grant and needs the `draft-C`
  consent wording. At `write`, `create_recipe`, `update_recipe` and `delete_recipe` change the
  caller's own recipes, with the marker (`addedBy`, `lastEditedBy`, `byClient`, server-owned as on
  meals) and Undo. See [`mcp-recipes.md`](mcp-recipes.md) §4.

## 7. App-config and older apps

- **App-config:** `GET /api/app-config` answers **`userRecipes: true`** once the server has the
  type. The app offers "New recipe" and lists your recipes only when it's literally `true`. When
  absent (an older or self-hosted server) the Recipes tab is the library alone, exactly as today.
- **Older apps (1.2.x–1.4.x)** never call `/api/user-recipes`. What they see:
  - **favorites:** a user recipe id in their favorites resolves to nothing in the library, so its
    chip simply doesn't show (`useFavoriteRecipes` resolves only library ids);
  - **meals:** a meal with a user recipe id shows as a plain meal;
  - **profile writes:** a 1.4 app's favorite toggle prepends or removes one id on the existing
    list and keeps ids it can't resolve (prefs.ts, #350). So favoriting on an old app keeps your
    user-recipe favorites. They'd only fall off at the 500-id cap.

## 8. Design review (playbook)

1. **What can't the server tell apart?** A user recipe id and a library recipe id in a meal or a
   favorite. It doesn't need to: both are opaque ids, and the app resolves them.
2. **Older apps:** §7. No old request changes shape, and no old response gains anything.
3. **Offline:** create, edit and delete work offline through the outbox. The estimate runs when
   the create reaches the server. Until then the recipe follows §4 (no numbers yet, unless the user
   typed them), and "I made this" and favorites wait for the `documentId` (§5).
4. **Abuse:**
   - 200 recipes per owner, with capped text and arrays.
   - Estimates count against the existing daily limit and the monthly budget.
   - Owner-scoped like every per-user type, never public, plain text only.
5. **Privacy:**
   - A recipe is the user's own text. It's in export and deletion, never public, never cached,
     never logged.
   - For an estimate, only the title, the ingredients and `servings` go to the model provider (as
     for a meal description). The privacy page's "meal descriptions are sent to the AI model to
     estimate calories" line covers recipes too. QA 3 adds "and your recipes' ingredients" in the
     same release.

## 9. Later (not 1.5)

- **Community sharing:**
  - `visibility: private | pending | community` with an admin review queue, as the backlog
    describes, **as a separate public type or read path**, never by opening `/api/user-recipes`.
  - It needs its own contract, its own caching rules and moderation.
- **Claude `create_recipe` / `update_recipe` / `delete_recipe`:** built (§6, [`mcp-recipes.md`](mcp-recipes.md) §4).
  Never a share or approve tool.

## Errors at a glance

| Status | When |
|---|---|
| 400 | validation (§2), `too_many_user_recipes` |
| 403 | no token, a Pending user, `DELETE` |
| 404 | not the caller's row |
| 409 | duplicate `clientId` |
| 429 | `daily_limit` or `budget` on a re-estimate |
