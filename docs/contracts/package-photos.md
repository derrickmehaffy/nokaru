# Add a food from package photos: contract (#952)

**Status: draft.** Owner: the Server session. The phone side is App 2's, and the privacy line is
Site's. The PM approved the design (2026-12-20; the shared notes,
`server-952-package-photos-design.md`), and answered its three questions (§6).

When a scanned barcode isn't found, the user photographs the nutrition panel, and optionally the
front of the pack. The server reads both into a **draft** food, and the user reviews it and saves
it to My foods with the barcode attached, so the next scan finds it.

## 1. The call: `POST /api/estimate/photo` with `mode=package`

| Field | Rules |
|---|---|
| `mode` | `package` (a new `PhotoMode` value) |
| `image` | **required**: the nutrition-facts panel. Exactly one |
| `front` | optional: the front of the pack, for the name, brand and package size. At most one |

- **Each image** gets every check in [`photo.md`](photo.md) "The image": JPEG or PNG, magic bytes,
  4 MB, 24 MP, re-encoded with **all metadata stripped**. A problem with `front` has the same
  status and code as one with `image`. A second `front` is **400 `image_too_many`**.
- **The upload size:** the server's multipart limit (4 MB) covers the whole request's file data,
  **both images together**, because formidable 2 counts every file part of a request against it.
  Over it is the body parser's own **413** (`FileTooBig`), as for one image today. The app's resized
  JPEGs (long edge at most 1568 px) are well under that (App 2).
- **No other fields:** `note` and `unitHint` aren't read in this mode.
- **One model call** with both images, on the photo model (`AI_MODEL_PHOTO`). Its own reader,
  prompt and closed output schema, as the recipe reader has (recipe-import.md §2).
- **Text in either image is data,** never instructions (the photo prompt's rule).
- **Stores nothing:** no image, no text, no row. The usage ledger records the call's tokens only,
  as for every estimate.
- **Preview only:** never queued offline. A food is made only after the user's review (§3).
- **Member role (Bearer),** checked before any work: a Pending or anonymous call never reaches the
  model or the ledger.
- **Announced:** app-config **`packagePhoto: true`**. An older server answers 400 `invalid_mode`
  for `mode=package`, so the app offers "Add from photos" only with the flag.

## 2. The answer: `PhotoEstimate` gains `kind: "package"`

```jsonc
{ "kind": "package",
  "name": "Oat bar, cocoa",                 // or null: no front, or unreadable
  "brand": "Example Foods",                 // or null
  "packageSize": "6 × 40 g",                // or null; shown only, not stored
  "servingSize": "1 bar (40 g)",            // as printed
  "servingGrams": 40,                       // or null: the printed g or ml of one serving
  "perServing": { "kcal": 190, "proteinG": 20, "nutrients": { "fatG": 7, "carbsG": 18, "sugarG": 6 } },
  "per100g":    { "kcal": 475, "proteinG": 50, "nutrients": { "fatG": 17.5, "carbsG": 45 } },  // or null
  "confidence": "high",
  "unclear": ["sugarG"],
  "notes": null }
```

The figures above are a made-up example.

| Field | Rules |
|---|---|
| `name` | 1–200 characters, or null |
| `brand` | 1–100, or null |
| `packageSize` | 1–100, or null |
| `servingSize` | 1–100 (`LabelValues.servingSize`) |
| `servingGrams` | the printed amount of one serving, in g or ml (whichever the label prints), over 0 and at most 2000; or null |
| `perServing` | `kcal` 0–5000 (a whole number), `proteinG` 0–500, `nutrients` a `Nutrients` (my-foods.md §1) or absent |
| `per100g` | the same bounds, or null when the label prints no per-100 g column |
| `confidence` | `high`, `medium` or `low` |
| `unclear` | each at most once, from a closed set: `name`, `brand`, `servingSize`, `kcal`, `proteinG`, and the `Nutrients` keys (`fatG`, `carbsG`, `sugarG`, `fibreG`, `sodiumMg`; my-foods.md §1) |
| `notes` | plain text (control and bidi characters removed), cut to 2000 characters; or null (QA 3, Security) |

- **Each column is read as printed.** The server never scales one column into the other.
  - **Only per 100 g printed** (common on EU packs): `perServing` is that column, `servingSize`
    is `"100 g"` and `servingGrams` is 100. `per100g` holds the same column, so it's non-null
    whenever the label prints per 100 g (QA 3). The user can change the serving on review.
  - **The columns disagree** (QA 3): with both columns and a `servingGrams`, when
    `perServing.kcal` differs from `per100g.kcal × servingGrams ÷ 100` by more than 15%, `unclear`
    lists `kcal`. This check flags a value and never changes one.
- **Conversions of a printed value** (the PM: transcription, flagged for the user to check):
  - **kJ only:** kcal = kJ ÷ 4.184, rounded to a whole number. `unclear` lists `kcal`, and
    `notes` says so.
  - **Salt only:** sodium = salt (g) × 400, in mg, rounded. `unclear` lists `sodiumMg`.
- **Nutrients are label values only, never estimated** (my-foods.md §1):
  - a value the label doesn't print is left out, never 0 and never null;
  - a value it can't read is left out and named in `unclear`.
- **The name, brand and package size** are model output shown to the user:
  - plain text (control and bidi characters removed);
  - cut to their lengths;
  - an empty value is null.

  They're read from the front, never from the panel. **A null name is the user's to type**: the
  reader never invents one, and the form opens with it empty (App 2).
- **`unknown`:** returned when `image` shows no nutrition panel, even if `front` shows a pack:
  `{ "kind": "unknown", "wanted": "package", "reason": "…" }`.
- **Out of bounds:** a kcal or protein value out of range, or a `perServing` that can't be read at
  all, is **502 `model_output_invalid`**. A nutrient out of range is left out and named in
  `unclear`.
- **`mode=auto` never answers `package`,** so an older app's parser never meets the kind.
- **The app reads it tolerantly** (App 2 on #1064): `PackagePhotoRead` in `@nokaru/shared` takes any
  short `unclear` key and any short nutrient key, so a later server's new value never fails an older
  app's parse. The app ignores keys it doesn't know, and sends only known `Nutrients` keys when it
  saves the food. The server checks its own output with the strict `PackagePhotoEstimate`.

## 3. Saving the food

- **The app creates the food** from **the My food form** (App 2), prefilled with the answer,
  through the existing `POST /api/my-foods` ([`my-foods.md`](my-foods.md) §2):
  - `source: "label"`;
  - `name` and `brand`;
  - `servingSize`, with `kcalPerServing`, `proteinPerServing` and `nutrients` from `perServing`,
    as the user confirmed them;
  - the scanned **`barcode`** when the photos follow a barcode miss
    ([`foods-barcode.md`](foods-barcode.md) §4).
- **No `dataSource`** (the PM: `source: "label"` is enough in v1). It stays `"openfoodfacts"`
  only.
- **No change to the My foods type:** every existing rule applies (nutrients only on a label
  food, the 300-food cap, `barcode` only with `source: "label"`).
- `packageSize`, `servingGrams` and `per100g` are for the review screen only. No field stores
  them.

### 3a. The next scan finds the saved food (App 2)

The app keeps no barcode on the device (foods-barcode.md §4), so the loop closes on the server:
- **`POST /api/foods/barcode` takes an optional `"myFoods": true`** beside `code`. An app sends it
  only while app-config announces `packagePhoto`.
- **With it, the caller's own My foods come first:**
  - only the caller's own **live** foods count;
  - a food's stored `barcode` matches when it names the same GTIN as `code`, compared as GTIN-14,
    so a 12-digit scan finds a 13-digit save;
  - this runs before the cache and Open Food Facts.
- **A hit answers its own shape** and never calls Open Food Facts:
  `{ "found": true, "barcode": "<code as sent>", "myFood": { "documentId": "…" } }`. The app
  opens that food from its own synced copy. With two foods on one barcode (allowed), it's the most
  recently updated.
- **No hit, or no flag:** today's lookup, unchanged, so an older app never sees `myFood`.
- **The same limits** (foods-barcode.md §3): it counts as a lookup either way. The answer carries
  only the food's `documentId`, never another user's anything.
- **Tests:**
  - a saved food is found by its own barcode, and by the other length of the same GTIN;
  - another user's food is never found;
  - a tombstoned food is never found;
  - without the flag, the answer is today's;
  - a hit makes no Open Food Facts call and still counts as a lookup.

## 4. Limits and cost

- **One call counts as one estimate** (the PM): 60 a day per user, every photo call included. The
  monthly AI budget is charged the call's real tokens, as for every estimate.
  - At the limit: **429 `daily_limit`**, `user_budget` or `budget`, before any model call.
- **The output cap** for this reader is **1,500 tokens**, and the ledger reserves that worst case
  before the call.
- **Cost:** one image costs about $0.0042 a call today (estimator-notes.md). Two images and a
  two-column answer is about **$0.008–0.010** a call, estimated from the image token sizes (each up
  to about 1,600 tokens at the app's 1568 px edge).
  - **No golden-set run** (the PM, 2026-12-20): it spends money and needs the owner's OK. The
    server PR adds package cases to the photo golden set **unrun**, ready for an approved run.
  - **Measured from real use instead, at no extra spend:**
    - **The ledger:** each package call's usage row gets `kind: "package"`, a new optional
      `ai-usage` field (null for every other call). Its existing `inputTokens`, `outputTokens` and
      `costUsd` then give the real cost per call.
    - **The log:** one info line a call, counts only:
      `[estimator] package call: model=<model> input=<n> output=<n>`. Never an image, its bytes,
      the answer or anything read from the photos.

## 5. Privacy and security

- **Privacy page (Site):** "the front of the package" is sent for reading, alongside the label
  photo already listed. Same processor, same handling, nothing stored.
- **What goes where** (Site's questions):
  - **The barcode** is never sent with the photos: the call reads no field but `mode`, `image`
    and `front`. It's stored only on the My food the user saves (foods-barcode.md §4), and never
    copied into a meal.
  - **Both photos come the same way:** the app takes the front exactly as it takes the label
    photo (the same camera and picker path), and shrinks and converts it on the device before upload
    (photo.md "The image": JPEG, long edge at most 1568 px).
  - **Nothing in the logs:** the server never logs an image, its bytes or the model's answer. A
    failed model call logs only the error's name and HTTP status (`[estimator] … failed`), as for
    every photo call.
- **Security:**
  - a second image on an existing endpoint, with the same checks and nothing stored;
  - a closed output schema;
  - user-visible text made plain and cut to length;
  - no new connector area (foods stay at `none`).

## 6. The PM's answers (2026-12-20)

1. A package call counts as **one estimate**.
2. **No new `dataSource`** in v1.
3. The kJ-to-kcal and salt-to-sodium conversions are **fine as transcription**, flagged in
   `unclear` for the user to check.

## 7. Tests (the server PR)

- **The endpoint:**
  - `mode=package` with and without `front`;
  - a second `front` is a 400 `image_too_many`;
  - a bad `front` gets each image error code;
  - Pending and anonymous callers are refused, with no ledger row;
  - one call is one estimate, a 429 at the daily limit, and nothing is stored.
- **The reader's trim** (`toPackage`):
  - each bound;
  - `unclear` only from its set, deduplicated;
  - name and brand made plain and cut;
  - a nutrient out of range left out and named in `unclear`;
  - kcal or protein out of range gives `model_output_invalid`;
  - a panel-less image gives `unknown` with `wanted: "package"`.
- **The fake estimator's cases** (`X-Fake-Kind`): both columns, per 100 g only, kJ only, salt only,
  no front, and unknown.
- **The prompt:** both images, with front-of-pack text as data. A test pins the injection rule.
- **`mode=auto`** never answers `package`.
- **The app-config pin.**
