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

## 2. The `food-profile` type

One per user (owner-scoped, a singleton like the profile), stored on the server so every device
ranks the same way.

| Field | Type | Rules |
|---|---|---|
| `cuisines` | `Cuisine[]` or null | Q1. At most 12, no duplicates |
| `proteins` | `{ item: Protein, rating: Rating }[]` or null | Q2. One entry per item, at most 12 |
| `dairy` | `{ item: Dairy, rating: Rating }[]` or null | Q3. One entry per item, at most 6 |
| `avoid` | `{ item: string, scope: AvoidScope }[]` or null | Q4. At most 20. `item` is plain text, 1–40 chars, trimmed, unique ignoring case |
| `textures` | `Texture[]` or null | Q5. Textures to avoid, at most 6 |
| `spice` | `'none' \| 'mild' \| 'medium' \| 'hot'` or null | Q6 |
| `weeknightMinutes` | `15 \| 30 \| 45 \| 60` or null | Q7. The longest a weeknight dinner should take; 60 means "an hour or more is fine" |
| `equipment` | `Equipment[]` or null | Q8. At most 10 |
| `batchStyle` | `'fresh' \| 'components' \| 'mealPrep' \| 'mix'` or null | Q9 |
| `lunchRepeat` | `'same' \| 'some' \| 'varied'` or null | Q10 |
| `notes` | string or null | "Anything else?", plain text, at most 300 chars |
| `answeredAt` | ISO datetime or null | Server-set: when the form was last finished. Never sent by the app |
| `updatedAt` | ISO datetime | Server-set |

**Closed sets** (in `@nokaru/shared`, so the app and the server agree):

- `Rating`: `love`, `like`, `limited` (now and then), `hiddenOnly` (fine mixed in, not on its own),
  `avoid`. An item that isn't listed hasn't been rated.
- `Cuisine`: `american`, `mexican`, `italian`, `chinese`, `japanese`, `korean`, `thai`,
  `vietnamese`, `indian`, `mediterranean`, `middleEastern`, `bbq`. "Other…" goes in `notes`.
- `Protein`: `chicken`, `beef`, `pork`, `turkey`, `fish`, `shellfish`, `eggs`, `tofu`, `beans`,
  `lentils`, `proteinPowder`, `jerky`.
- `Dairy`: `milk`, `cheese`, `greekYogurt`, `yogurt`, `cottageCheese`, `butter`.
- `AvoidScope`: `any` (none at all), `visible` (fine blended or powdered), `plain` (fine cooked
  into something).
- `Texture`: `mushy`, `slimy`, `chewy`, `crunchy`, `creamy`, `gritty`.
- `Equipment`: `stovetop`, `oven`, `airFryer`, `microwave`, `slowCooker`, `pressureCooker`,
  `grill`, `blender`, `riceCooker`, `sheetPan`.

**An example** (made up, and unlike any real user's answers):

```json
{
  "cuisines": ["korean", "indian"],
  "proteins": [{ "item": "tofu", "rating": "love" }, { "item": "lentils", "rating": "like" }, { "item": "shellfish", "rating": "avoid" }],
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

Then "Anything else?", free text, optional. The app copy follows health-copy.md: no "healthy",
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
  - `finished: true` (optional, not stored) sets `answeredAt` to now: the app sends it when the
    user reaches the end of the form.
  - `{}` changes nothing.
- **`DELETE /api/me/food-profile`** (Member) removes it ("Clear my answers"). It answers 204, and
  204 again if there's nothing to delete.
- Errors are as for the profile: 400 `ValidationError` with `error.details.issues[]`, 401, and
  403 for a non-Member.
- **Rate:** the standard per-user write limit. The form sends one PATCH per finished question at
  most, and offline it sends one merged PATCH.

## 5. Ranking (the app's job)

The server only stores and returns the profile. The app ranks, so every rule is local and
testable, and nothing more about the user goes to the server:

- **Left out:** a recipe with an ingredient matching an `avoid` item with scope `any`, or a
  protein or dairy item rated `avoid`. Matching is whole-word and ignores case and plurals.
- **Lower:** a match with scope `visible` or `plain`, or `hiddenOnly`. The app can't tell how an
  ingredient is used, so it doesn't drop those, only sorts them after the rest.
- **Higher:** proteins rated `love` or `like`, and `prepMinutes` within `weeknightMinutes`.
- **Not used yet:** `cuisines`, `equipment`, `spice` and `textures`. Recipes have no such tags
  today; the 1.9 recipe fields (equipment, keeps N days) and later tagging will use them. They're
  stored now so nobody has to answer twice.
- **"Not for me" stays as it is.** Hidden recipes stay hidden whatever the profile says.
- Ranking is a sort option on Recipes ("Suits you", the default while there's a profile), plus a
  small "Matches what you like" line on recipe rows, never a score or a percentage.

## 6. App-config and older apps

- `GET /api/app-config` answers **`foodProfile: true`** (literal `true`) on a server with the
  type. Without it, the app shows no entry point and never calls the endpoints. On a self-hosted or
  older server, nothing changes.
- **Older apps** never call the new endpoints, and no existing request or response changes.
- **No change to the profile type**, so the profile's connector allow-list is untouched.

## 7. The Claude connector

- **v1: not on the connector at all.** No area includes the type, and no tool reads or writes it.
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
   Answers apply to ranking at once, offline too. The patch merges field by field, and a second
   device's change to a different field isn't overwritten. For the same field, the last write wins.
4. **Abuse:**
   - one profile per user, owner-scoped, never public;
   - every array capped and every string capped and plain text;
   - closed sets wherever possible, and free text only in `avoid[].item` (40 chars) and `notes`
     (300);
   - the standard write limit;
   - no Claude call, so there's no cost to run up.
5. **Privacy:**
   - **New data stored:** food preferences, including avoided foods, which can hint at
     religion, ethics or a health reason. Treat it as private user text: in account export and
     deletion, never logged (counts only), never cached outside the user's own phone, never sent to
     the model provider in v1.
   - **Site privacy page:** this line, under what's stored, **live before the app release that
     shows the form** (as #595 is for #601). Site words it; the facts it must keep are:

     > **Food preferences.** If you answer the food questions: the cuisines, foods and textures you
     > like or avoid, how spicy, how long you cook and with what, and any note you add. Nokaru uses
     > them only to put recipes that suit you first. They aren't sent to the AI model, aren't shared
     > with Claude, and you can clear them in Settings at any time.

     When §7's connector area ships, the "aren't shared with Claude" part changes to "shared with
     Claude only if you allow food preferences in Claude access", in the same release.
   - **Eating-disorder setting:** hides everything (§1), on the app and later on the connector.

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
| A value outside a closed set, an over-long string or array, or a duplicate | 400, with `issues[]` |
| Not a Member | 403 |
| `DELETE` with nothing stored | 204 |
| A server without the type | 404; the app never calls it without `foodProfile: true` |
