# Food profile contract: ten questions about the food you like

**Status: proposal (Build: App 3, 2026-12-04)**, for Build: Server, Security and QA 3 to review.
Owner once agreed: the Server session. The app side is Build: App 3's.

This is option A of [`food-ideas.md`](../reference/food-ideas.md) §1, which the owner decided on
2026-12-03 (ideas backlog, "AI taste-profile interview"): **a 10-question form first, no Claude
call, in its own `food_profile` area.** The Claude interview over the connector (option C) comes
later and is sketched in §9.

## 1. What it's for, and what it isn't

- **For:** putting recipes the user is likely to cook first, and leaving out ones built on food
  they avoid. That means less friction, not a promised result: trials that let people choose their
  diet found no extra weight loss (food-ideas.md §1).
- **Not:**
  - **not an allergy or diet-safety tool.** There's no allergy question, and the app never says a
    recipe is "safe for" anyone (§3);
  - not a health record, and it never changes targets;
  - never a gate: it isn't in first-run setup, and every question can be skipped.
- **The eating-disorder setting hides all of it.** With `eatingDisorderSafe` on (profile.md), the
  app shows no entry point, no form, no ranking by the profile and no "Matches what you like"
  line. This is #601's `tasteProfile` kind. The stored answers stay, untouched, until the user
  deletes them or turns the setting off.
- **That setting is app-only in v1.** The server doesn't refuse `GET`, `PATCH` or `DELETE` while
  `eatingDisorderSafe` is on: a user who turns the setting off later still has their answers, and
  "Clear my answers" needs `DELETE` either way. Only the later connector tools (§7) answer as if
  the area were off.
- **The app side ships after #601**, which adds the `tasteProfile` kind. The server side doesn't
  depend on it.

## 2. The `food-profile` type

One per user, stored on the server so every device ranks the same way. **The database enforces
it:** the type has a unique `ownerId`, as `live-session` does ("one per owner"). When two devices'
first `PATCH`es race, the create that loses re-reads and applies its patch to the winner's row, so
there's never a second row.

| Field | Type | Rules |
|---|---|---|
| `cuisines` | `Cuisine[]` or null | Q1. At most 12, no duplicates |
| `proteins` | `{ item: Protein, rating: Rating }[]` or null | Q2. One entry per item, at most 12 |
| `dairy` | `{ item: Dairy, rating: Rating }[]` or null | Q3. One entry per item, at most 6 |
| `avoid` | `{ item: string, scope: AvoidScope }[]` or null | Q4. At most 20. `item` is plain text (below), 1–40 chars, unique (below) |
| `textures` | `Texture[]` or null | Q5. Textures to avoid, at most 6 |
| `spice` | `'none' \| 'mild' \| 'medium' \| 'hot'` or null | Q6 |
| `weeknightMinutes` | `15 \| 30 \| 45 \| 60` or null | Q7. The longest a weeknight dinner should take; 60 means "an hour or more is fine" |
| `equipment` | `Equipment[]` or null | Q8. At most 10 |
| `batchStyle` | `'fresh' \| 'components' \| 'mealPrep' \| 'mix'` or null | Q9 |
| `lunchRepeat` | `'same' \| 'some' \| 'varied'` or null | Q10 |
| `notes` | string or null | "Anything else?", plain text (below) on a single line, at most 300 chars |
| `answeredAt` | ISO datetime or null | Server-set: when the form was last finished. Never sent by the app |
| `updatedAt` | ISO datetime | Server-set |

**Plain text** (`avoid[].item` and `notes`) follows the rule `RoutineName` already uses in
`@nokaru/shared`: trimmed, with no control characters, bidi overrides or line separators, so
`notes` is a single line. The caps count the trimmed text. Two `avoid` items are duplicates when
they're equal after trimming and Unicode lowercasing (`toLocaleLowerCase('und')`), on the app and
the server alike.

**Closed sets** (in `@nokaru/shared`, so the app and the server agree):

- `Rating`: `love`, `like`, `limited` (now and then), `hiddenOnly` (fine mixed in, not on its own),
  `avoid`. An item that isn't listed hasn't been rated.
- `Cuisine`: `american`, `mexican`, `italian`, `chinese`, `japanese`, `korean`, `thai`,
  `vietnamese`, `indian`, `mediterranean`, `middleEastern`, `bbq`. "Other…" goes in `notes`.
- `Protein`: `chicken`, `beef`, `pork`, `turkey`, `fish`, `shellfish`, `eggs`, `tofu`, `beans`,
  `lentils`, `proteinPowder`, `jerky`.
- `Dairy`: `milk`, `cheese`, `greekYogurt`, `yogurt`, `cottageCheese`, `butter`.
- `AvoidScope`: `any` (none at all), `visible` (fine blended or powdered), `plain` (fine cooked
  into something). Each name says **when the item is avoided**: `any` always; `visible` only when
  you can see it; `plain` only on its own.
- `Texture`: `mushy`, `slimy`, `chewy`, `crunchy`, `creamy`, `gritty`.
- `Equipment`: `stovetop`, `oven`, `airFryer`, `microwave`, `slowCooker`, `pressureCooker`,
  `grill`, `blender`, `riceCooker`, `sheetPan`.

**An example** (made up, and unlike any real user's answers):

```json
{
  "cuisines": ["korean", "indian"],
  "proteins": [{ "item": "tofu", "rating": "love" }, { "item": "lentils", "rating": "like" }, { "item": "beef", "rating": "limited" }],
  "dairy": [{ "item": "cottageCheese", "rating": "hiddenOnly" }],
  "avoid": [{ "item": "Okra", "scope": "any" }, { "item": "Celery", "scope": "visible" }],
  "textures": ["slimy"],
  "spice": "mild",
  "weeknightMinutes": 45,
  "equipment": ["pressureCooker", "riceCooker"],
  "batchStyle": "fresh",
  "lunchRepeat": "varied",
  "notes": "Packed lunches for the train.",
  "answeredAt": "2026-12-10T09:00:00.000Z",
  "updatedAt": "2026-12-10T09:00:00.000Z"
}
```

**Adding a value is backward compatible.** The closed sets will grow (the owner may extend them).
So, from the first app that reads the type:
- the app **ignores a value it doesn't know** when it shows or ranks, and never treats it as an error;
- when it changes a field, it **sends back the values it didn't know**, as it read them, alongside its own changes, so an older app never drops a newer app's answer;
- the server accepts a value once its shared set has it, and an older server refuses it (400). So a new value ships with its own app-config flag, and the app offers it only when the server announces that flag.

**Skip versus none:** `null` means the question was skipped or never asked, while `[]` means "none
of these". The app shows the two differently ("Skipped" or "None"), and ranking ignores `null`.

## 3. The ten questions (the app's form)

One question per screen, at least 48 dp rows, with **Skip** the same size as **Next**, and a
"Picked" word on picked rows, never colour alone (food-ideas.md §1, "What the user sees").

1. Which cuisines do you like? (pick any)
2. Which proteins do you eat? (each: love, like, now and then, only mixed in, avoid)
3. Dairy: same scale, for the six items.
4. Anything you avoid? Free entries, each with "None at all", "Fine blended or powdered" or "Fine
   cooked into something".
5. Any textures you don't like?
6. How spicy?
7. How long can a weeknight dinner take?
8. What do you cook with?
9. How do you like to cook: fresh each time, batch the parts, full meal prep, or a mix?
10. Is the same lunch most days fine?

Then "Anything else?", free text, optional.

**Left out on purpose, compared with food-ideas.md §1:** eating out (nothing in v1 ranks by it,
since recipes are home cooking) and the **form** of each protein (deferred to §9). The privacy line
in §8.5 leaves both out too. The app copy follows health-copy.md: no "healthy",
"good" or "bad" food, no "eat better". "We'll show recipes that suit you first" is fine.

**No allergy question.** A free-text avoid list can't promise anything about ingredients, traces
or cross-contact, and the library's ingredient lists aren't written for that. A user can still
enter an allergen as an avoided item; the app treats it like any other avoided item and never
calls a recipe safe.

## 4. Endpoints

- **`GET /api/me/food-profile`** (Member) answers the profile, or `{ data: null }` before the
  first save.
- **`PATCH /api/me/food-profile`** (Member) takes **only the fields to change**, bare or in
  `{ data }`, and answers the whole saved profile. It creates the profile on the first call.
  - Each field is validated as in §2; `null` clears a field (back to "skipped").
  - **Unknown keys are refused** (400), as on the profile PATCH. `answeredAt` and `updatedAt`
    are refused too.
  - **An array field is replaced whole**, never merged item by item: a `PATCH` with `proteins`
    replaces the whole `proteins` list. The last write wins per field.
  - The server applies a patch in **one transaction**: read the row, merge the patch, validate the
    merged row, write. So two patches to different fields from two devices both land.
  - `finished: true` (optional, not stored) sets `answeredAt` from the server's own clock: the app
    sends it when the user reaches the end of the form. An offline patch carrying it stamps the
    time it reaches the server, not the time the user finished; nothing ranks by it.
    `{ "finished": true }` on its own is valid and only sets `answeredAt`. Only the literal `true`
    is accepted: `finished: false` is a 400.
  - `{}` changes nothing. With no profile yet, it creates nothing and answers `{ data: null }`.
- **`DELETE /api/me/food-profile`** (Member) removes it ("Clear my answers"). It's a **hard delete**
  of the row, not a tombstone; nothing syncs on it. It answers 204, and 204 again if there's
  nothing to delete.
- Errors are as for the profile: 400 `ValidationError` with `error.details.issues[]`, 401, and
  403 for a non-Member.
- **No rate limit of its own**, like the profile `PATCH`: it overwrites one capped row and makes
  no model call. The form sends one PATCH per finished question at most, and offline it sends one
  merged PATCH.

## 5. Ranking (the app's job)

The server only stores and returns the profile. The app ranks, so every rule is local and
testable, and nothing more about the user goes to the server:

- **Left out:** a recipe with a **full** match (below) for a protein or dairy item rated `avoid`,
  or for an `avoid` item with scope `any`.
- **Lower:** a **minor** match for an item rated `avoid` or an `avoid` item with scope `any`; any
  match for scope `visible` or `plain`; any match for an item rated `hiddenOnly`. The app can't
  tell how an ingredient is used, so it doesn't drop those, only sorts them after the rest.

**Matching an ingredient line.** The closed item names (`fish`, `butter`) mostly don't appear in
ingredient lines ("light tuna in water", "peanut butter"), so each `Protein` and `Dairy` item has a
word table in `@nokaru/shared` (`PROTEIN_WORDS`, `DAIRY_WORDS`), shared by the app's ranking and
its tests:

- **`include`:** phrases that mean the item (`fish` → fish, tuna, salmon, cod, tilapia, halibut,
  trout, sardine, anchovy).
- **`exclude`:** phrases removed from the line before matching, because they mean something else
  (`butter` excludes peanut, almond, nut, apple and cocoa butter; `cheese` excludes cottage cheese
  and cream cheese; `yogurt` excludes Greek yogurt; `beans` excludes green beans).
- **`minor`:** phrases where the item is only a small part (`beef` → beef broth; `eggs` → egg
  noodles, mayo; `fish` → fish sauce). A minor match sorts lower and never leaves a recipe out.
- Phrases match as **whole words**, ignoring case, with an optional plural `s`/`es` on each word.
  A line is lowercased and folded (`toLocaleLowerCase('und')`) first.
- **The order is fixed: `exclude`, then `minor`, then `include`.** Excluded phrases are removed
  from the line first, then minor phrases are found and removed, then include phrases are matched
  on what's left. "Dry egg noodles" is a minor `eggs` match and "low-sodium beef broth" a minor
  `beef` match only because `minor` runs before `include` (QA 3 on #669).
- The first table, checked against today's library (150 recipes):

| Item | include | exclude | minor |
|---|---|---|---|
| `chicken` | chicken | | chicken broth, chicken stock |
| `beef` | beef, steak, sirloin, ribeye, filet mignon, brisket, chuck roast | salmon steak, tuna steak, cauliflower steak | beef broth, beef stock |
| `pork` | pork, ham, bacon, prosciutto, chorizo | turkey bacon, turkey ham | |
| `turkey` | turkey | | |
| `fish` | fish, tuna, salmon, cod, tilapia, halibut, trout, sardine, anchovy, anchovies | shellfish | fish sauce |
| `shellfish` | shellfish, shrimp, prawn, crab, lobster, scallop, mussel, clam, oyster | | oyster sauce |
| `eggs` | egg, egg white, egg yolk | | egg noodles, mayo, mayonnaise |
| `tofu` | tofu | | |
| `beans` | bean, black beans, kidney beans, pinto beans, white beans, cannellini, chickpea, garbanzo, edamame | green beans, vanilla bean, coffee beans, jelly beans | |
| `lentils` | lentil | | |
| `proteinPowder` | protein powder, whey protein, casein protein, plant protein | | |
| `jerky` | jerky | | |
| `milk` | milk, buttermilk | almond, oat, soy, coconut and rice milk | |
| `cheese` | cheese, cheddar, mozzarella, parmesan, feta, ricotta, pepper jack | cottage cheese, cream cheese | |
| `greekYogurt` | greek yogurt, skyr | | |
| `yogurt` | yogurt | greek yogurt | |
| `cottageCheese` | cottage cheese | | |
| `butter` | butter, ghee | peanut, almond, nut, apple, cocoa and sunflower seed butter | |

- Sour cream, cream and kefir are in no Dairy item, so no dairy answer touches them.
- **Tests (in the build, against `server/data/recipes.json`):**
  - every recipe has at least one full match for some `Protein` or `Dairy` item (today, all 150
    do; the 7 without a `Protein` match are cottage cheese and Greek yogurt recipes);
  - QA 3's cases: "peanut butter" matches no `butter`; "2% cottage cheese" matches `cottageCheese`
    and not `cheese`; "nonfat Greek yogurt" matches `greekYogurt` and not `yogurt`; "dry egg
    noodles" is only a minor `eggs` match; tuna and salmon lines match `fish`;
  - a watch-list of protein words the table doesn't cover yet (lamb, bison, venison, duck, goat,
    seitan, tempeh) fails if a library recipe uses one, so a new recipe batch can't add an
    unmapped protein quietly. Recipes is told when it lands.
- The table can grow like a closed set (§2): a new phrase changes ranking only, not the stored data,
  so it needs no flag.

**Free-text `avoid` items** use plain token matching (§8a): the item's words, whole-word, ignoring
case and a plural `s`/`es` on either side (a typed "Tomatoes" catches "1 tomato", and "tomato" catches
"2 tomatoes"), with no exclusions. One exception: when the folded item equals a table item's name or
one of its `include` phrases, the app uses that table row instead. So "fish" typed as an avoided item
catches tuna, and "butter" doesn't catch peanut butter. Otherwise a typed item **matches as
written**: "peppers" also catches "salt and pepper" and "black pepper" (95 of 165 library recipes
today); "bell peppers" is narrower. Whether the form helps the user narrow a broad item is the app's
call.
- **Higher:** proteins rated `love` or `like`, and `prepMinutes` within `weeknightMinutes`.
- **Not used yet:** `cuisines`, `equipment`, `spice` and `textures`. Recipes have no such tags
  today; the 1.9 recipe fields (equipment, keeps N days) and later tagging will use them. They're
  stored now so nobody has to answer twice.
- **"Not for me" stays as it is.** Hidden recipes stay hidden whatever the profile says.
- Ranking is a sort option on Recipes ("Suits you", the default while there's a profile), plus a
  small "Matches what you like" line on recipe rows, never a score or a percentage.

## 6. App-config and older apps

- `GET /api/app-config` answers **`foodProfile: true`** (literal `true`) on a server with the
  type **and the feature switched on** (`FOOD_PROFILE_LIVE`, a code constant in `server/src/lib/food-profile.ts`, never an env flag: owner rule, 2026-12-06). It's
  **on since 2026-12-20**, when Site's privacy line (#674) went live (§8.5). While it's off, the flag is absent and the three
  endpoints answer 404, as on a server without the type. Without the flag, the app shows no entry
  point and never calls the endpoints. On a self-hosted or
  older server, nothing changes. The pinned app-config tests (notices, admin notices) are updated
  in the build PR.
- **Older apps** never call the new endpoints, and no existing request or response changes.
- **No change to the profile type**, so the profile's connector allow-list is untouched.

## 7. The Claude connector

- **v1: not on the connector at all.** No area includes the type, and no tool reads or writes it.
- **The connector area is specified in [`mcp-food-profile.md`](mcp-food-profile.md)** (#984):
  `food_profile`, a health area, with Security's conditions (a)–(f). It stays off until Site's line
  below is live.
- **Later (§9):** a new `food_profile` area, outside every preset, ticked on its own.
  - `get_food_profile` at read;
  - `update_food_profile` at write: a partial patch with the same rules as §4 and the mcp-write
    marker and Undo.
- **The eating-disorder setting applies there too:** while it's on, the tools answer as if the
  area were off, so a Claude interview can't run behind the app's back.

## 8. Design review (playbook)

1. **What can't the server tell apart?** A skipped question from one never asked: both are
   `null`. It doesn't need to; `answeredAt` says whether the form was ever finished. "None of
   these" is `[]`, which isn't the same as skipped.
2. **Older apps:** §6. No old request changes shape, and no old response gains anything.
3. **Offline:** the app keeps the answers on the phone and a pending patch, like the profile patch.
   Answers apply to ranking at once, offline too. The patch carries only changed fields, and an
   array field is replaced whole (§4), so a second device's change to a different field isn't
   overwritten. For the same field, the last write wins.
   **After "Clear my answers":** `DELETE` is a hard delete and a `PATCH` creates the profile, so
   another device's pending patch would bring back a partial profile. To stop that, before sending
   a pending patch the app reads `GET`. If it answers `{ data: null }` while this device holds a
   profile it once synced from the server, the profile was cleared elsewhere: the app drops the
   pending patch and its local copy. A device that never synced one sends its patch as usual. A
   clear landing between that `GET` and the `PATCH` can still recreate a partial profile; that
   narrow race is accepted in v1. "Clear my answers" itself needs the network, since it waits for
   `DELETE`.
4. **Abuse:**
   - one profile per user, owner-scoped, never public;
   - one row per user, enforced by a unique `ownerId` (§2);
   - every array capped and every string capped and plain text (§2);
   - closed sets wherever possible, and free text only in `avoid[].item` (40 chars) and `notes`
     (300);
   - no Claude call, so there's no cost to run up.
5. **Privacy:**
   - **New data stored:** food preferences, including avoided foods, which can hint at
     religion, ethics or a health reason. Treat it as private user text: never logged (counts
     only), never cached outside the user's own phone, never sent to the model provider in v1.
   - **Deletion:** the type joins `OWNED_UIDS` in `server/src/lib/account-data.ts` and is
     hard-deleted with the account.
   - **Export:** the server-built export ([export.md](export.md), #953) has `json/food-profile.json`,
     exactly what `GET /api/me/food-profile` answers (null when there's none). That meets the third
     of Security's three conditions for turning `foodProfile: true` on before an export existed:
     1. no privacy text says the food profile is exported until it is (Site's export line, live
        before the app row, is the first that does);
     2. the form shows the user every stored answer, including avoided items, their scope, notes
        and values the app doesn't know;
     3. the export includes the food profile from `GET`, and §8a's export test lives in the export
        tests (export.md §5).
   - **Site privacy page:** this line, under what's stored, **live before the app release that
     shows the form** (as #595 is for #601). Site words it; the facts it must keep are:

     > **Food preferences.** If you answer the food questions: the cuisines, foods and textures you
     > like or avoid, how spicy, how long you cook and with what, and any note you add. Nokaru uses
     > them only to put recipes that suit you first. They aren't sent to the AI model, aren't shared
     > with Claude, and you can clear them in Settings at any time.

     When §7's connector area ships, the "aren't shared with Claude" part changes to "shared with
     Claude only if you allow food preferences in Claude access", in the same release.
   - **Eating-disorder setting:** hides everything (§1), on the app and later on the connector.

## 8a. Build conditions (Security, on #669)

- **Owner-scoped** and on the account-deletion list (`OWNED_UIDS`), with tests for both. The
  export, and its test, are the server-built export's (export.md, §8.5).
- **Every stored answer is shown** on the form's summary (§8.5, condition 2).
- **Ranking matches on tokens, or escapes any RegExp it builds from an `avoid` item**, so a user's
  text is never a pattern.
- **No control characters in `avoid[].item` or `notes`.** Per Server, the server refuses them
  (400) with `RoutineName`'s rule (§2) rather than stripping them, and the caps count the trimmed
  text. The app strips them from what the user types before sending, so a user never meets the 400.
- **A later `food_profile` connector area** (§7) is its own PR, and only if it:
  - is its own area, outside every preset, with sensitive-data consent wording;
  - is refused on the server while `eatingDisorderSafe` is on;
  - puts `update_food_profile` behind the confirm token, the mcp-write marker and Undo;
  - marks `avoid[].item` and `notes` as `TEXT_NOTE` (free text from the user);
  - has its privacy-page line live first (§8.5's "shared with Claude only if you allow it").

## 9. Later (not this contract)

- **Option C:** the `food_profile` connector area (§7), so a user can ask their own Claude to
  interview them, at no cost to Nokaru's estimator budget.
- **Follow-up questions** from food-interview-lessons: "in what form?" for each protein, and
  re-asking a short version after about 8 weeks, or after several "Not for me" taps.
- **Better-order cards** (food-ideas.md §3) may read the profile once they're built.
- **Tagging** recipes with cuisine, equipment and spice, so §5 can use those answers.

## Errors at a glance

| Case | Answer |
|---|---|
| No profile yet, `GET` | 200 `{ data: null }` |
| An unknown key, `answeredAt` or `updatedAt` in a `PATCH` | 400 |
| A value outside a closed set, an over-long string or array, a control character, bidi override or line separator, or a duplicate | 400, with `issues[]` |
| `finished` that isn't the literal `true` | 400 |
| `{}` with no profile yet | 200 `{ data: null }`, nothing created |
| Not a Member | 403 |
| `DELETE` with nothing stored | 204 |
| A server without the type | 404; the app never calls it without `foodProfile: true` |
