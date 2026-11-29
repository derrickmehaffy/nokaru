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
    `Cache-Control: private, max-age=86400`, `Vary: Authorization` and an `ETag`. A matching
    `If-None-Match` answers **304**;
  - **another user's entry, or an entry without a photo, answers 404**;
  - there are no `/api/meal-photos` routes.
- **Never carried elsewhere:** no meal-entry read or pull (`populate` included), Content API
  answer, admin listing or MCP tool carries the thumbnail data. The type is hidden from the admin
  content manager, and so from the MCP tools it derives.
- **Lifecycle:** a tombstone (`deletedAt`) or a delete removes the thumbnail and sets
  `hasPhoto: false`.
