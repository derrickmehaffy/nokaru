# Barcode lookup (Open Food Facts): contract

**Status: draft (v1.6).** Owner: the Server session. The app side is Build: App 3's; the privacy line
and the data-sources note are Site's. The design and its sources are in
[`docs/reference/barcode-lookup.md`](../reference/barcode-lookup.md) (#385): option B, where the phone
asks Nokaru's server and the server asks Open Food Facts (OFF). Additive, and announced by a flag (§5).

## 1. The lookup: `POST /api/foods/barcode`

Bearer token, role **Member** (anonymous and Pending are 403, as on every member route). Answers
`Cache-Control: private, no-store`. Body: `{ "data": { "code": "0016000275287" } }`.

- **A POST, not a GET** (security on #404): the code stays out of the URL, so the request log and the
  proxy's access log, which record paths beside the client IP, never hold a barcode.
- **`code`:** a string of 8, 12, 13 or 14 digits with a valid GTIN check digit. Anything else, or any
  other key, is **400 `invalid_barcode`**, before any limit is counted or any lookup made. The app
  sends only the digits it decoded on the phone; no image ever leaves it.

**200, found:**

```json
{
  "found": true,
  "barcode": "0016000275287",
  "name": "Cheerios",
  "brand": "General Mills",
  "servingSize": "39 g",
  "servingQuantityG": 39,
  "per100g": { "kcal": 359, "proteinG": 7.7, "nutrients": { "fatG": 6.4, "carbsG": 74, "sugarG": 3.6, "fibreG": 10, "sodiumMg": 460 } },
  "perServing": { "kcal": 140, "proteinG": 3, "nutrients": { "fatG": 2.5, "carbsG": 29, "sodiumMg": 180 } },
  "complete": true,
  "source": { "name": "Open Food Facts", "licence": "ODbL", "url": "https://world.openfoodfacts.org/product/0016000275287" },
  "fetchedOn": "2026-12-01"
}
```

| Field | Rules |
|---|---|
| `barcode` | the code as sent |
| `name` | 1–200 characters, plain text; a product with no name answers `found: false` |
| `brand` | at most 100, or null |
| `servingSize` | 1–100 characters, or null when OFF has none |
| `servingQuantityG` | > 0 and ≤ 5,000, or null |
| `per100g` | `{ kcal, proteinG, nutrients }`; `kcal` 0–900 and `proteinG` 0–100, either may be null; `nutrients` as my-foods' `Nutrients` (its keys and bounds), only the keys OFF has |
| `perServing` | the same shape per serving within my-foods' per-serving bounds (`kcal` 0–5,000, `proteinG` 0–500), or **null** when OFF has no serving values |
| `complete` | false when OFF marks the nutrition facts incomplete, or a value had to be dropped (below) |
| `source` | always these three values; `url` is built from the validated digits (the OFF product page), never taken from OFF's answer |
| `fetchedOn` | the UTC **day** the server read it from OFF: a day, not a time, so it can't show when someone scanned (security on #404) |

- **Units:** kcal from OFF's `energy-kcal`; when only kJ is given, kcal = kJ ÷ 4.184, rounded. Sodium
  is converted from OFF's grams to mg. Salt is never turned into sodium: without a sodium value,
  `sodiumMg` is absent.
- **Out of bounds:** a value outside its bound is dropped (absent, or null for kcal and protein) and
  `complete` is false. A value is never clamped.
- **Text** is stored and answered as plain text: trimmed, with control, bidirectional-override and
  zero-width characters removed, then cut to its length. The app renders it as text, never markup.
- **OFF's answer is parsed strictly:** a body that isn't the expected shape is unreadable (503
  below), never passed through.
- **No photos** in v1 (image licences and packaging rights, reference §1).

**200, not found:** `{ "found": false, "barcode": "…" }`, also for a product without a name. The app
offers the label photo.

**Errors:**

| Status | `error.details.code` | When |
|---|---|---|
| 400 | `invalid_barcode` | not 8, 12, 13 or 14 digits, or a bad check digit |
| 429 | `too_many_lookups` | the caller's limit (§3), with `Retry-After` |
| 503 | `lookup_unavailable` | OFF answered 429, 503 or 5xx, timed out, sent something unreadable, the server-wide budget is spent (§3), or the feature is off (no `NOKARU_OFF_CONTACT`); with `Retry-After` |

The app answers each with **Read the label instead** (the existing label photo).

## 2. The cache

A server-only content type, `food-product-cache`, with **no REST route**, never exported, and no
admin editing.

| Field | Rules |
|---|---|
| `barcode` | unique, the code as a **GTIN-14** (left-padded with zeros), so one product has one row whether it was scanned as 8, 12, 13 or 14 digits |
| `payload` | the §1 answer's product fields only, never the whole OFF record; null for a miss |
| `fetchedAt` | when OFF was read (server-only; the answer carries only its day) |
| `notFoundUntil` | for a miss: 24 hours after the read |

- **No owner and no user id.** Nothing in it links a product to a person, and no log line names a
  barcode with a user.
- **Fresh:** a hit younger than **30 days** answers without calling OFF. **Stale:** an older hit
  answers at once, and the server refreshes it in the background, one refresh per barcode at a time.
  **A miss** (OFF says the product doesn't exist) is remembered until `notFoundUntil`.
- **Errors are never cached:** an OFF 429, 503, 5xx, timeout or unreadable answer leaves the cache
  as it was.
- **Unmodified:** nothing a user edits is ever written to it, so it stays a plain subset of OFF
  (reference §2). A user's food made from a scan is their own `my-foods` row (§4).

## 3. Limits

- **Per user:** **10 lookups a minute and 200 a day**, cache hits included, so the cache can't be
  enumerated. Counted in the shared attempts store on HMAC-hashed keys (SEC-065), on every instance.
  Over either: **429 `too_many_lookups`**.
- **Server-wide toward OFF:** **12 reads a minute** (OFF allows 15 per IP), shared by every instance.
  When it's spent, a miss answers **503 `lookup_unavailable`** rather than waiting; a cache hit
  still answers. A stale entry's background refresh spends from the same budget, and is skipped
  when it's spent.
- **Each call to OFF:**
  - only `https://world.openfoodfacts.org`, a fixed host, with the validated digits in the path and
    no redirect followed;
  - a pinned v3 API minor version and `fields=` naming only what §1 needs (the server PR's fixture
    test pins both);
  - `User-Agent: Nokaru/<server version> (<NOKARU_OFF_CONTACT>)`;
  - a 4 s timeout and a 256 KB cap on the answer.
- **One call per scan:** the endpoint never searches, never prefetches, and never walks codes.

## 4. My foods from a scan

A scanned food is saved as the user's own My food with **`source: "label"`** (decided, the PM,
2026-12-01) and two new optional fields, in [`my-foods.md`](my-foods.md) §2:

| Field | Who sets it | Rules |
|---|---|---|
| `barcode` | client | 8, 12, 13 or 14 digits with a valid GTIN check digit; only with `source: "label"` (400 `barcode_without_label`) |
| `dataSource` | client | `"openfoodfacts"`, the only value; only with a `barcode` (400 `data_source_without_barcode`) |

- Checked on the row as it will be stored (an update merges with the stored row).
- **A `PUT` that omits them keeps them**, so an older app's edit can't erase them; `null` clears.
  **Turning the food `manual`** clears both, with its nutrients.
- **Stored as scanned** (QA on #404): the digits the app sent, not normalised. The app compares its
  own scans, and the cache's GTIN-14 key (§2) is the server's alone.
- Not unique: a user may keep two foods with one barcode.
- **The app keeps them server-side only** (Build: App 3): it sends both on a scanned food's create,
  only while `barcodeLookup` is announced, never in a `PUT`, and doesn't pull them (no local column).
  The keep-on-omit rule above is what preserves them.
- **Showing either on the device later** (say, "from Open Food Facts" on a food) needs local columns
  and an app migration first.
- **Meals** copy a food's numbers as today; neither field is copied into a meal item.
- **Export** includes both; deleting the account deletes the foods. The cache has nothing to delete.
- **The connector:** foods stay in their own `foods` area, at `none` in v1 (my-foods.md §2).

## 5. Compatibility

- **Announced:** `GET /api/app-config` answers **`barcodeLookup: true`** only when the server has this
  **and** `NOKARU_OFF_CONTACT` is set. Without it, the app shows no barcode button and sends neither
  field.
- **`NOKARU_OFF_CONTACT`** comes from the server's environment, never the repository (COMMON §7).
  Self-hosters set their own address; the default server's address is the owner's decision. Unset,
  the endpoint answers 503 `lookup_unavailable`. Set, it must be **one email address** (no spaces,
  commas or line breaks, so nothing can be injected into the User-Agent): checked at boot, and the
  server refuses to start with anything else.
- **`OFF_FAKE=1`** (local runs and device tests only): a fixed set of test products in place of OFF,
  with no outside call, announced without a contact. The codes are in `server/.env.example` (GS1's
  in-store `20` prefix, so none is a real product). Refused at startup like `AI_FAKE`: under
  `NODE_ENV=production`, on Strapi Cloud, or behind a public https address.
- **Older apps** (≤ 1.5): no button; their pull parsers drop `barcode` and `dataSource`; their edits
  keep them (§4).
- **Older servers:** drop both fields as unknown keys, and don't announce the flag.

## 6. Design review

1. **What the server can't tell:** whether OFF's numbers are right. `complete` flags what OFF marks
   unfinished or what had to be dropped, the app asks the user to check against the label, and the
   user confirms every food before it's saved.
2. **Older apps:** they never see the feature, and they keep a scanned food's `barcode` and
   `dataSource` through their edits (§4, §5).
3. **Offline:** a lookup needs the network; offline, the app offers the label photo. A My food made
   from a scan syncs through the outbox like any other.
4. **Abuse:** Member only; per-user limits on hashed keys, cache hits included; a server-wide budget
   below OFF's limit; a fixed host, validated digits, no redirects, a timeout and a size cap; no
   search; text bounded and plain.
5. **Privacy:** only the digits leave the phone. OFF sees the server's IP and contact, never a user.
   The code travels in a POST body, so no request or proxy log records it beside an IP. The cache
   has no user link, and nothing logs a barcode with a user. The answer's date is a day. The privacy page (Site, 1.6)
   says what's sent where; the data-sources note carries the ODbL notice and the cache statement
   (reference §5.7).

## 7. Attribution (App 3, Site)

"Data from Open Food Facts (ODbL)", with both linked, on the scan result and in About › Data sources
(reference §1). The answer's `source` carries the names and the product link.

## 8. Order

1. This contract, with QA 3 and Security.
2. **Shared schemas first** (COMMON §3): the GTIN check, the lookup answer, and `barcode` and
   `dataSource` on `MyFoodInput`; the server drops the two fields until step 3.
3. **The server:** the endpoint, the cache, the limits, the OFF client with fixture tests, the
   my-foods rules, and the flag.
4. **The app** (App 3) and **the site** (Site), against step 3.
