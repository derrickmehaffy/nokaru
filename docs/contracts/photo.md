# Photo contract: meal photos, nutrition labels, scale reads (phase 1b)

Status: **live** (server P2 and P4). Confirmed by:
- `server/tests/api/photo-endpoints.test.ts`;
- `meal-photo.test.ts`;
- `tests/shared/photo-schemas.test.ts`;
- `tests/lib/image.test.ts`.

Spec §8.3a is the source. Owner: Server session; changes go through the PM. Schemas are in
`@nokaru/shared`: `PhotoMode`, `PhotoEstimate`, `ScaleReading`, `LabelValues` and `labelTotals`.

## How a photo travels

The image goes **in the request itself**, as `multipart/form-data`. There are no upload ids and
nothing to clean up afterwards.

| Endpoint | Fields | Answer | Stores |
|---|---|---|---|
| `POST /api/estimate/photo` | `image`, `mode` (`auto`, `meal`, `label` or `scale`; default `auto`), `note?` (≤ 500 chars), `unitHint?` (`lb` or `kg`) | **200** `{ data: PhotoEstimate }` | nothing; **counts as one estimate** |
| `POST /api/estimate/scale` | `image`, `unitHint?` | **200** `{ data: ScaleReading }` | nothing; counts as one estimate |
| `POST /api/meal-entries/photo` | `data` (MealEntryInput as JSON text), `image`, `mode` (`meal` or `label`; default `meal`) | **201** `{ data: MealEntry }`, as a JSON create | the entry, plus a thumbnail for **meals only** |
| `GET /api/meal-entries/:documentId/photo` | none | **200** raw `image/jpeg` bytes | none |

All of them need the **Member** role (Bearer). Auth is checked before any work, so a Pending or
anonymous call never reaches the model or the ledger.

### The image

- **The client sends JPEG.** The app resizes on the device to a long edge of at most 1568 px, and
  converts HEIC to JPEG before sending. PNG is accepted too.
- **`Content-Type` must match the bytes.** The server checks the file's magic bytes.
- The server re-encodes every image, stripping **all metadata (EXIF, GPS, XMP, IPTC, ICC)**, before
  it reaches Claude or the database. The full image is never stored.

| Problem | Status | `error.details.code` |
|---|---|---|
| no `image` field, or more than one | 400 | `image_missing` / `image_too_many` |
| not JPEG or PNG (HEIC included), or `Content-Type` doesn't match | 415 | `image_unsupported_type` |
| over **4 MB** (refused while uploading) | 413 | `image_too_large`, or the body parser's own 413 |
| over **24 megapixels** (refused from the header, before decoding) | 413 | `image_too_many_pixels` |
| unreadable or corrupt | 400 | `image_invalid` |

Other errors:

| Problem | Status | `error.details.code` |
|---|---|---|
| `note` over 500 characters | 400 | `note_too_long` |
| `mode` or `unitHint` not one of its values | 400 | `invalid_mode` / `invalid_unit_hint` |
| `data` not JSON, or not a valid `MealEntryInput` | 400 | `invalid_data` (with `issues[]`) |
| a preview at the daily limit, or the month's budget spent | 429 | `daily_limit` / `budget` |
| a preview the model couldn't answer | 502 | `model` / `model_output_invalid` |
| `estimate/scale` with no scale display in the photo | 422 | `not_scale` |
| a create whose `clientId` exists (anyone's) | 409 | `conflict` (no image is read, no model call, no thumbnail) |

### Auto mode, with an online preview

1. `POST /api/estimate/photo` with `mode=auto`. The answer's `kind` says what the photo shows:
   `meal`, `label`, `scale` or `unknown`.
2. The app shows the kind as a chip ("Looks like a nutrition label · change"):
   - **change:** the app asks again with `mode=<kind>`. That's a new call, and it counts;
   - **`scale`:** the app switches to the weight flow;
   - **`unknown`:** "Couldn't see any food". The app offers manual entry.
3. **Save:** `POST /api/meal-entries/photo` with the preview's numbers in `data`:
   - **meal:** `items`, `calories` and `proteinG`, with `source: "photo"`;
   - **label:** `label` (the values read plus `servingsEaten`), with `source: "label"`.

   Calories are set, so **the save never calls the model**: one meal is never billed twice. The
   image is uploaded twice (preview, then save); that's accepted.

### Offline, or no preview

The outbox queues `POST /api/meal-entries/photo` with `calories: null` and `mode=meal` or
`mode=label`. The server estimates when it syncs, as it does for typed food, with the entry's
`description` as the note:
- for a label, `servingsEaten` is the entry's `servings` (default 1), and the values read are
  stored in `label`;
- a meal keeps its thumbnail even when the estimate fails, so the user can see what they logged.
- A failure saves the entry with `estimateStatus: "failed"`.
- If the photo shows no food (the model read it as `unknown`, or as a label or scale on a meal
  create), the entry is saved with `estimateError: "not_food"`, and **no thumbnail is kept**.
- A retry is the same request: the same `clientId` answers **409** with no second estimate and no
  second thumbnail, as JSON creates do ([`sync.md`](sync.md)).

## `PhotoEstimate`

The answer is discriminated on `kind`. Text in the image is read as data, never as instructions,
and the user's `note` wins over what the image suggests ("half of it", "8 oz").

```jsonc
{ "kind": "meal", "items": [{ "name": "…", "portion": "…", "calories": 205, "proteinG": 4.3 }],
  "calories": 205, "proteinG": 4.3, "confidence": "medium", "notes": null }
{ "kind": "label", "servingSize": "1 bar (40 g)", "kcalPerServing": 190, "proteinPerServing": 20,
  "confidence": "high", "notes": null }
{ "kind": "scale", "value": 200.4, "unit": "lb", "weightKg": 90.9, "confidence": "high", "notes": null }
{ "kind": "unknown", "reason": "A photo of a keyboard" }
```

- For a meal, `calories` and `proteinG` are the sums of the items.
- `confidence: "low"` means "check this". On a saved meal, it becomes `estimateStatus: "low"`.

### Limits

These are the same limits as typed food:
- **60 estimates per user per UTC day**, counting every photo call, previews included;
- the monthly AI budget;
- the output caps:
  - at most 50 items, each 0–5000 kcal and 0–500 g protein;
  - a label reads 0–5000 kcal and 0–500 g protein per serving;
  - a scale reading is a weight the weight log can store (over 20 and under 400 kg).

When a limit is hit, a preview or scale call answers **429** (`daily_limit` or `budget`), and a
save keeps the entry with `estimateStatus: "failed"`. A reading outside the caps is
`model_output_invalid`.

## `ScaleReading` (`POST /api/estimate/scale`)

`{ value, unit: "lb" | "kg", weightKg, confidence, notes }`.
- `value` is exactly what the display shows, never rounded.
- `weightKg` is `value` converted, to 3 decimal places.

The server **stores nothing**: no entry, no image, no thumbnail. The app shows the value for
confirmation and saves a weight entry itself (`source: "photo"`), as it would a typed one.

## Label entries

On a meal entry, `label` is
`{ servingSize, kcalPerServing, proteinPerServing, servingsEaten }` (`LabelValues`).

- **Exact:** the server sets one item with:
  - `calories = round(kcalPerServing × servingsEaten)`;
  - `proteinG` = `proteinPerServing × servingsEaten`, to 0.1 g;
  - `portion` = `"<servingsEaten> × <servingSize>"`.

  It also sets `source: "label"`, `estimateStatus: "done"` and `estimateExact: true`, and the
  app shows "Exact from label". Totals the client sent are replaced. A label entry is never
  estimated.
- **Servings:** a `PUT` with the whole `label` and a new `servingsEaten` rescales it, with no model
  call. `labelTotals()` in `@nokaru/shared` computes the same numbers on the device.
- A `PUT` that edits `calories`, `proteinG` or `items` by hand, or sends `label: null`, makes the
  entry `estimateExact: false`.
- `source: "label"` without a `label` is **400**.
- A label photo keeps **no thumbnail**.

## New meal-entry fields

| Field | Who sets it | Meaning |
|---|---|---|
| `source` | client | gains `photo` (estimated from a meal photo) and `label` |
| `label` | client | `LabelValues` or null |
| `hasPhoto` | **server** | a thumbnail exists: fetch it from `GET /api/meal-entries/:documentId/photo` |
| `estimateExact` | **server** | the totals came from a label |
| `estimateError` | **server** | gains `not_food` |

Server-owned fields sent by a client are ignored, not refused.

## Thumbnails (meal photos only)

- **Size:** 512 px on the long edge, JPEG, no metadata, about 30–50 KB. It's written after the entry
  is saved; if writing it fails, the entry is kept with `hasPhoto: false`.
- **Storage:** a private table (`meal-photo`, base64), **not** the media library, which serves
  public URLs. A private bucket may replace it later; this endpoint wouldn't change.
- **Access:**
  - only `GET /api/meal-entries/:documentId/photo`, for the entry's owner, with
    `Cache-Control: private, no-store` (a health photo is never kept in any cache, so not after a
    sign-out on a shared device either), `Vary: Authorization` and an `ETag`. A matching
    `If-None-Match` still answers **304**;
  - **another user's entry, or an entry without a photo, answers 404**;
  - there are no `/api/meal-photos` routes.
- **Never carried elsewhere:** no meal-entry read or pull (`populate` included), Content API
  answer, admin listing or MCP tool carries the thumbnail data. The type is hidden from the admin
  content manager, and so from the MCP tools it derives.
- **Lifecycle:** a tombstone (`deletedAt`) or a delete removes the thumbnail and sets
  `hasPhoto: false`.

## Camera logging, step 2 (post-release)

Status: **agreed (the PM and the owner, 2026-12-01); being built in slices** (the server doesn't
freeze; each slice is additive):
- **S1:** #287;
- **S2:** next;
- **S3:** #283.

Built after v1.3.0 is cut. Sources: the photo session's plan, §4, §5, §7 and §8, S1–S3. Every
change is additive. Nothing else in the answers above changes:
- label prefill uses the existing `mode=label` answer;
- only the 512 px meal thumbnail is kept;
- scale readings stay app-side;
- offline saves use `POST /api/meal-entries/photo`, with the existing 409 on `clientId` as the
  idempotency;
- HEIC is converted on the device.

### S1. A per-user monthly AI cap

- **`AI_USER_MONTHLY_BUDGET_USD`**, a config value, never hard-coded, with the default **3**
  (USD), approved by the owner. It is a cap on one user's spend this UTC month,
  over **every** AI call on the ledger: typed meals, photos, previews, labels, scales and
  re-estimates.
- **Where it's checked:** in `reserve()`, under the same per-owner lock, with one more SUM of
  `cost_usd` on `month` filtered by owner. The order is the daily limit, then this cap, then the
  all-users budget.
- **A refusal, without breaking 1.2.x:**
  - **429** with `error.details.code: "user_budget"` on `estimate/photo` and `estimate/scale`;
  - on a save or a re-estimate, the entry keeps what was sent, with `estimateStatus: "failed"` and
    **`estimateError: "budget"`**. That's an existing value, because 1.2.x parses `estimateError`
    with a strict enum. `EstimateError` is unchanged.
- **Account deletion** removes the user's `meal-photo` rows (the SEC-016 cascade). A test pins it.

### S2. Meal-photo calibration and a range

- **`AI_PHOTO_MEAL_FACTOR`**, default **1.20**, between 1 and 2.
- **Where it applies:** to the items of a **meal** photo estimate, on a preview (`estimate/photo`,
  meal kind) and on a save (`meal-entries/photo`, `mode=meal`), including an offline save that
  estimates on sync.
- **Where it never applies:** to labels, scales, typed food, a correction or restaurant
  re-estimate (those run the text estimator), or fixed rows.
- **How it's applied:** item **calories only** are multiplied, rounded half up. Protein is
  unchanged for now. The totals stay the sums of the items.
- **Follow-up, before protein is ever scaled:** measure the protein bias offline, on the existing
  golden-set results, with no new paid calls.
  - **Result (2026-12-01), from the owner-approved re-run:**
    - **Method:** 10 Nutrition5k dishes × 3 runs, median per dish, Sonnet 5.5 at effort low,
      $0.2312.
    - **Protein:** MAPE **45.9 %** (95 % t-CI 17.1–74.8 %; bootstrap 25.9–71.8 %). Mean signed bias
      **−10.4 %** (t-CI −54.8 … +34.0 %), which is noisy at n = 10: one low-protein dish (13.1 g
      reference) was read at 32 g (+144 %).
    - **Totals over the set:** 304 g against 443 g, **−31 %**, about the same under-read as kcal.
      Without the hidden-oil dish: MAPE 41.7 %, bias −2.3 %.
    - **kcal in the same run:** MAPE 31.5 %, bias −25.9 %, matching run 1.
    - The per-dish table is in the photo session's results note.
  - **Decision:** the factor stays on **kcal only**. Protein's per-dish error is too wide to
    calibrate from 10 dishes. The summed −31 % is a **known limit**: the app shows photo protein as
    "check this" (or a range), and protein is revisited with more dishes before any scaling.
- **When it's skipped:** when the `note` states an amount, meaning the shared `parsePortion`
  finds a quantity in it, **or** it contains a digit. It's one tested parser, with no word list.
- **What the meal `PhotoEstimate` gains:**
  - `adjustment`: the factor applied, or `1` when skipped;
  - `rawCalories`: the total before the factor;
  - `range: { low, high }`: the adjusted total × [0.8, 1.25], or × [0.7, 1.4] when `confidence`
    is `low`, rounded to whole kcal. The range is for display only; the logged value stays the
    point estimate.
- **What a saved meal entry gains:** **`estimateAdjustment`**, server-owned, a number, or null when
  none applied (every non-photo entry and every row from before). The review shows "Photo
  estimates run low · adjusted +20 %" while it is above 1, for transparency.
  - A hand edit of the items or totals sets it to null, and so does a later correction or
    restaurant re-estimate. The numbers are no longer the adjusted ones.
  - **A pure rescale keeps it** (meal-finetune.md §H's "Amount eaten", QA on #291). That's an
    update that changes `servings`, where every number sent is the stored one × new servings ÷ old
    servings, within ±1 kcal and ±0.1 g protein (the my-foods.md §3 tolerance), with the items'
    names and order unchanged. Anything else with numbers clears it.
  - **A save with the preview's numbers** (`meal-entries/photo`, `mode=meal`, `calories` set, so
    no model call) can't calibrate. The app passes the preview's `adjustment` as a form field
    **beside** `data` (never inside it, where it's stripped). The server stores it as
    `estimateAdjustment` only when all of these hold:
    - it's above 1 and at most 2;
    - the items add up to the sent `calories`;
    - the description doesn't state an amount (then no factor would have applied).

    Otherwise it stores null. A bad hint can only mislabel the note on the owner's own meal (the
    photo session's option (a)).
- **"Remove the +20 %":** the app sends the raw item numbers as a hand edit, which sets
  `estimateAdjustment: null`.

### S3. A fake estimator for local runs and e2e

- **`AI_FAKE=1`** replaces both estimators (text and photo) at bootstrap.
- **It can never take effect in production.** The server **refuses to start** with `AI_FAKE` set
  when `NODE_ENV=production`, **or** it runs on Strapi Cloud (`CLOUD_APP_URL` set, which Cloud
  always sets), **or** its public URL is https on a host other than localhost, 127.0.0.1, ::1 or
  the emulator's 10.0.2.2 (security, on #283). It is a startup error that names the variable, not a silent ignore, so a
  misconfigured deploy fails loudly instead of answering canned estimates. In every other
  environment it logs a warning at startup.
- **`X-Fake-Kind` is inert unless the fake is installed:** the header is read only by the fake
  estimator. With `AI_FAKE` off (and so always in production), it's ignored and never reaches the
  real estimator or the prompt.
- **The text estimator** returns one canned meal for any description, except that a description
  containing **`[fake:fail]`** returns `{ status: 'failed', error: 'model' }`, so QA seeds
  (`app/scripts/qa-seed/`) can make a "Couldn't estimate" meal on demand.
- **Photo answers are keyed by `mode`**, not by the image: the app resizes and re-encodes every
  photo on the device, so the uploaded bytes' hash can't be predicted from a seed file (the photo
  session's catch).
  - `mode=meal`, `label` and `scale` (and `estimate/scale`) each return one canned answer of that
    kind.
  - `mode=auto` returns `kind: "unknown"`, unless the request carries **`X-Fake-Kind: meal | label
    | scale | receipt | unknown`**. The header is read **only when `AI_FAKE=1`**, and ignored
    otherwise. In auto mode, `receipt` needs `allowReceipt=1`, as for the real estimator.
  - With any other mode, an `X-Fake-Kind` that doesn't match the mode answers `unknown`, with
    `wanted: "receipt"` for `mode=receipt`. So QA can show "That doesn't look like a receipt" on a
    device.
  - **Not built (not needed yet): an optional override for server tests that upload exact bytes**, a fixture map,
    `server/tests/fixtures/fake-estimator/answers.json` (`{ "<sha256>": PhotoEstimate }`), checked
    first. The e2e seed images will be open-licence ones from #22's `photos/open-set.json`, which
    already records each image's sha256. No owner photos are involved.
- **Text answers:** one fixed answer for any description.
- **The ledger still runs**, so the limits and caps stay testable: each fake call reserves and
  settles a row at **zero cost**.

### Tests (server)

1. **S1:**
   - the cap refuses with 429 `user_budget` on a preview and with `failed`/`budget` on a save, so
     a 1.2.x parse of the entry still succeeds;
   - another user is unaffected;
   - the daily limit and the all-users budget still refuse first, in order;
   - concurrent calls can't pass the cap (Postgres-meaningful);
   - account deletion leaves no `meal-photo` row.
2. **S2:**
   - the factor applies per item on meal previews and saves, and never on labels, scales, typed
     food or re-estimates;
   - a note where `parsePortion` finds a quantity skips it, and so does one with only a digit;
     a note with neither doesn't;
   - `adjustment`, `rawCalories` and `range` are right, including the low-confidence range;
   - `estimateAdjustment` is stored, then cleared by a hand edit and by a re-estimate;
   - the environment variable is bounded, and an invalid value falls back to 1.20 with a warning.
3. **S3:**
   - startup is refused with `AI_FAKE=1` under `NODE_ENV=production`, and under `CLOUD_APP_URL`
     with any `NODE_ENV`;
   - with `AI_FAKE` unset, `X-Fake-Kind` changes nothing (the fake client is never called, and the
     real one receives the usual prompt);
   - each `mode` gets its canned answer, and `auto` gets `unknown`;
   - `X-Fake-Kind` steers `auto`, and is ignored when `AI_FAKE` is off;
   - a fixture hash overrides the mode answer;
   - ledger rows are written at zero cost;
   - no network client is constructed.

All of them use the fake client; no test makes a paid call.

## Recipe photos (v1.6)

`mode=recipe` reads a printed recipe for the user to review and save as their own: see
[`recipe-import.md`](recipe-import.md) §2. Announced by `recipeImportPhoto`.

## Receipt photos (v1.5)

Status: **draft**, for QA 3, security and Build: App 3. It's the owner's request: log a meal from a
photo of the order receipt (a sandwich shop's paper receipt, with the note "removed the onions and
mayo"). Today the meal estimator refuses a receipt as "not food".

### Asking for one

- **`POST /api/estimate/photo` with `mode=receipt`.** The app's Food | Receipt toggle sends it.
  Everything about the image is unchanged: the same fields, size and type checks, metadata stripped,
  the same `note` (at most 500, and **the note wins**: "removed the onions and mayo" lowers those
  items).
- **`mode=auto`** answers `kind: "receipt"` **only when the request also sends `allowReceipt=1`**.
  Without it, auto behaves as today and a receipt reads as `unknown`, because an older app's parser
  doesn't know the new kind.
- **`POST /api/meal-entries/photo` refuses `mode=receipt`** with 400 `invalid_mode`. A receipt is
  never uploaded to be stored (see "Saving").
- **Announced:** `GET /api/app-config` answers **`receiptPhoto: true`** on a server that has this.
  The app reads it like `myFoods` (only a literal `true`), and without it offers no Receipt toggle.

### The answer: `kind: "receipt"`

The same shape as `kind: "meal"`, so the review screen is reused, plus `place`:

```jsonc
{ "kind": "receipt", "place": "a sandwich shop",
  "items": [{ "name": "#9 Italian club, no onion, no mayo", "portion": "8 in", "calories": 640, "proteinG": 31 }],
  "calories": 640, "proteinG": 31, "confidence": "medium", "notes": "Mayo and onion taken off",
  "range": { "low": 512, "high": 800 } }
```

- **`items`:** one per ordered food or drink line (at most 50, each 0–5000 kcal, 0–500 g protein).
  Price, tax, tip, bag, fee and payment lines are never items. A line ordered twice is one item
  with its count in `portion` ("2 ×").
- **How the model estimates each item:**
  - from the chain's **published nutrition** when it knows the restaurant;
  - otherwise from a typical version of the dish;
  - then it applies the printed **modifiers** ("no onion", "add bacon", "light mayo") and the
    user's note.
- **`calories` and `proteinG`** are the items' sums.
- **`confidence`:** `low` when the receipt is hard to read or the dish is unknown.
- **`range`** (display only) is `calories × [0.8, 1.25]`, or `× [0.7, 1.4]` when confidence is
  low, the same as a meal photo.
- **No calibration factor.** The meal-photo factor (S2, ×1.20 for portions eyeballed from a photo)
  **isn't applied**: a receipt names the dish. `adjustment` is absent, or 1.
- **`place`:** the restaurant's name as printed, or null. At most 80 characters. The app uses it in
  the description.
- **Not a receipt:** with `mode=receipt`, an image that isn't a receipt answers
  `{ "kind": "unknown", "reason": "…", "wanted": "receipt" }`, so the app can say "That doesn't
  look like a receipt" and offer Food. `wanted` is a new optional key, and older parsers drop it.
  A food photo sent as a receipt is `unknown` too. The app offers Food, which is a new call that
  counts.

### Privacy: the receipt is never kept

A receipt carries card digits, a loyalty or member number, the address, the time, and names.
- **The image is never stored:** no entry from an upload, no thumbnail, no `hasPhoto`. It lives only
  for the request, re-encoded with all metadata stripped, as every photo is.
- **The model is told** to use only the ordered items, modifiers and restaurant name, and to ignore
  and never repeat card numbers, loyalty or member ids, phone numbers, addresses, order or
  transaction numbers, and people's names.
- **The server strips anyway.** In `place`, every item's `name` and `portion`, and `notes`, it
  removes any run of 4 or more digits (a space, dash, dot or slash inside counts, as in
  `1234 5678`, `555.123.4567` or `12/01/2026`) and masked card patterns (`****1234`, `xx1234`). It
  does this before any length cap. Shorter numbers, such as `#9` or `8 in`, stay, and so does a
  plain amount before a nutrition unit (`1000 kcal`, `1200 mg`): at most one decimal, nothing
  inside it, and no more digits than a food amount has for that unit (5 for kcal and mg, 4 for g and
  ml, 3 for oz, 2 for lb and kg). A unit word never shields an identifier (security on #396). It also strips the `reason` of an `unknown`
  answered in receipt or auto mode.
- **Never logged:** none of the receipt's text or the answer, and validation messages name the
  field, never the value.

### Saving

**The reviewed numbers only.** The app saves with the usual JSON create:
`POST /api/meal-entries` with `items`, `calories` and `proteinG` from the review, `source: "photo"`
and **`photoKind: "receipt"`**. Calories are set, so the save never calls the model.

- **`photoKind`** is a new optional `MealEntryInput` field, `"receipt"` or null/absent, valid only
  with `source: "photo"` (400 `photo_kind_without_photo` otherwise, checked on the row as it will be
  stored). It's stored and returned. A `PUT` that omits it keeps it, and `null` clears it. Moving
  `source` off `photo` needs `photoKind: null` in the same `PUT`.
- **An older server** (no `receiptPhoto`) drops `photoKind` on a write like any unknown key, and
  answers 400 to a `fields[]` that names it. The app gates both on `receiptPhoto`. It goes in the shared schemas
  first, as its own PR (COMMON §3).
- **Why not a new `source: "receipt"`** (the PM's spec said so; flagged): `MealSource` is a strict
  enum in 1.2–1.4, so an older app pulling a meal whose `source` it doesn't know would fail to parse
  it. `source: "photo"` with an optional `photoKind` is read by every app as a photo meal with no
  thumbnail.
- **Offline:** a receipt needs the preview, so it isn't queued. Without a connection, the app says
  so and offers typed entry. The image never sits in the outbox.

### Limits

These are the same as meal photos: **60 estimates per user per UTC day** (a receipt preview is one),
the monthly AI budget and the per-user cap (S1), and the output caps above. Errors are the same:
429 `daily_limit` or `budget`, and 502 `model` or `model_output_invalid`.

### Design review (playbook)

1. **What can't the server tell apart?**
   - **A receipt and a meal photo of food in a bag:** the app's explicit mode decides, and with
     `mode=receipt` a food photo is `unknown` (`wanted: "receipt"`).
   - **A modifier the receipt printed and one the user's note adds:** both apply, and if they
     conflict the note wins.
   - **The same meal saved twice:** as any create, by `clientId`.
2. **Older apps (1.2.x–1.4.x):**
   - they never send `mode=receipt` or `allowReceipt`, so their auto and meal calls are unchanged;
   - a pulled receipt meal is `source: "photo"`, with `photoKind` dropped by their parser and
     `hasPhoto` false, so it shows as a photo meal with no thumbnail;
   - `receiptPhoto` in app-config is ignored.
3. **Offline:** the preview needs the server, and the app offers typed entry instead. Nothing about
   the receipt is queued.
4. **Abuse:**
   - the same daily, monthly and per-user caps as any photo;
   - the output caps;
   - text in the image is data, never instructions (as for every photo);
   - `place` and the item text are length-capped and digit-stripped.
5. **Privacy:**
   - the image is never stored;
   - card, loyalty and order numbers are ignored by the prompt and stripped by the server;
   - nothing is logged;
   - the saved entry holds only the items, numbers, `place` (in the app-written description) and
     `photoKind`, and is in the export and account deletion as any meal.
   - The privacy page needs a line (Site) before 1.5 ships: receipt photos are read to estimate and
     never kept.
