# Barcode scanning with Open Food Facts: licence, API terms and a server-lookup design

**The question (P9 in the feature-gap study, [#384](https://github.com/derrickmehaffy/nokaru/pull/384)):** can Nokaru look packaged foods up by barcode through Open Food Facts (OFF), via the owner's server with a cache, and what do OFF's licence and API terms require?

**The short answer:** yes, with four conditions.
1. **Attribution in the app:** "Open Food Facts" and "ODbL", both as links, on the scan result and in About.
2. **A cache treated as ODbL data:** keep it as an unmodified mirror of OFF records, separate from users' data, and publish a short data-sources note.
3. **Respect OFF's limits:** 15 product reads a minute per IP. Every Nokaru user on one server shares that budget, so the cache and a per-user limit both matter.
4. **A User-Agent with a contact address:** this must come from the server's environment, never the repository.

Checked 2026-12-01. Labels:
- **vendor-doc:** openfoodfacts.org, or OFF's API documentation on GitHub Pages.
- **licence-text:** the ODbL 1.0 text.
- **observed:** a live API response on 2026-12-01.
- **unverified:** a search excerpt or third-party source.
- **inference:** our own reading.

This is not legal advice; §2 is a reading of the licence text, and the owner may want to confirm it.

**Not collected:** the OFF wiki (attribution guidelines, the ODbL page, the US dashboard) shows a bot check, which wasn't bypassed.

## 1. Licences and attribution

| Layer | Licence | Source |
|---|---|---|
| The database as a whole | **ODbL 1.0** | vendor-doc (terms of use, data page, API docs) |
| Each product's facts | **DbCL 1.0** | vendor-doc (same) |
| Product photos | **CC BY-SA** (3.0 is linked) | vendor-doc (terms of use) |

**What attribution must include** (vendor-doc, terms of use and data page):
- the name **Open Food Facts**;
- the licence, **ODbL**. OFF's example wording reads "Contains data from Open Food Facts, available under the Open Database License";
- **clickable links** to OFF and to the ODbL;
- **prominent placement:** product pages, search screens, and About or Settings.

**OFF's data:**
- **Not guaranteed:** OFF gives no guarantee that its data is accurate or complete, and its terms bind re-users. French law governs. Photos can carry third-party rights, such as packaging designs and trademarks (vendor-doc, terms of use).
- **Proposed for Nokaru:** don't show OFF photos in v1. That avoids the CC BY-SA image terms and the third-party rights in packaging.

## 2. Share-alike and a server cache (our reading)

**What triggers the licence:** the server sends OFF-derived data to app users, who are people other than the licensee. That makes it **public use** under the ODbL. The definitions are in §1, and the relevant clauses are §4.3 to §4.6 (licence-text, ODbL 1.0).

| What we hold | ODbL status | What it requires |
|---|---|---|
| **A cache of unmodified OFF records**, filled one scan at a time | Copying records into our own store is "extracting into a new database". Once it holds a **Substantial** part, it is a **Derivative Database**. The licence sets no threshold, and the cache only grows. **Treat it as one.** | Keep it ODbL (§4.4). Offer it, or the method used to build it (§4.6(b)), free online. For an **unmodified** cache, the cheapest route is a short public statement: an unmodified subset of OFF, fetched by barcode, refreshed on a stated schedule, plus a link to OFF's own exports. The changes file is then empty. |
| **The cache merged with corrections or new products** | A Derivative Database, because it modifies and adds to the contents | The merged product data must be ODbL. Changes must be offered as a file, or sent back to OFF. OFF prefers corrections pushed through its write API (vendor-doc, data page and local-cache tutorial). **Not proposed for v1.** |
| **A user's My foods entry created from a scan** | Our own, separate data: the user's personal copy, never merged back into the cache | Keep it in `my-foods`, not in the cache table. A Collective Database doesn't make our own data ODbL (§4.5(a)). |
| **A meal's or a day's totals** | A **Produced Work** (§4.5(b)) | Needs the §4.3 notice. Through §4.4(c), it also means the cache it came from counts as publicly used, which the first row already covers. |

**OFF's own position:** the FAQ says any database combined with OFF data must also be open (vendor-doc, FAQ). So never put product data from a non-open source, such as a commercial nutrition API, in the same table.

**A single-user server:** under the ODbL's definition of "Publicly" (licence-text), a server used only by its operator arguably isn't public use. Nokaru is multi-user, and self-hosters may share their server, so **design for public use everywhere** (inference).

## 3. OFF's API terms (vendor-doc, OFF API documentation, rechecked 2026-12-01)

- **Versions:**
  - **v3 is current** (v3.6); **v2 is deprecated but still supported**.
  - **v3.5 introduced a new nutrition structure** that OFF calls still under active development, and v3.6 changed tag fields.
  - **Pin a minor version** and keep a fixture test for the fields we read.
- **Observed:** for one US cereal, an unpinned `/api/v3/product/{code}` still returned the classic `nutriments` object with `energy-kcal_100g`, `energy-kcal_serving`, `proteins_100g`, `serving_size` ("39g") and `serving_quantity` (39).
- **Read endpoint:** `GET https://world.openfoodfacts.org/api/v3.x/product/{barcode}`, with `fields=` to keep the response small.
- **Staging:** `world.openfoodfacts.net` (HTTP basic auth `off:off`), for development and tests.
- **User-Agent, required:** `AppName/Version (ContactEmail)`. For reads, it is the only authentication. OFF uses it to reach the operator.
- **Rate limits** (per IP):
  - **15 product reads a minute.**
  - **10 searches a minute.** Never use search for search-as-you-type.
  - Writes are not limited.
  - Separate global limits answer **HTTP 503**.
  - Exceeding the per-IP limits can get the IP **banned**, which OFF can lift by email.
  - When requests come from users directly (a mobile app), the limits apply per user. **Through a server, every user shares the server's one budget.**
- **Use:**
  - The API is welcome in production as long as **one API call = one real scan**; scraping through it will be blocked.
  - Heavy users should import the **nightly dumps** (JSONL, CSV, Parquet) and the **daily 14-day delta files** instead (vendor-doc, data page).
- **Missing products:**
  - **v3 answers 404**, with a structured `status` and `errors` body.
  - `states_tags` (for example `en:nutrition-facts-to-be-completed`) and `completeness` flag gaps.
  - Treat every `_serving` key as **optional**.
- **Contributing back is optional.** OFF asks apps that let users add or edit products to send those back, using one app account and a pseudonymous ID per user. Not proposed for v1.

## 4. Two ways to call OFF

| | **A. The phone calls OFF directly** | **B. The phone calls Nokaru's server, which calls OFF** (recommended) |
|---|---|---|
| **Rate limit** | 15/min per user's IP; fine | 15/min shared by all users of a server; needs the cache and a per-user limit |
| **What OFF sees** | The user's IP address, and the User-Agent's contact address on every phone | Only the server's IP and its User-Agent |
| **The contact address** | Would ship inside the app | Lives in the server's environment |
| **ODbL** | The app shows data, with no cache (the phone keeps only the user's My food) | The cache needs §2's handling |
| **Fits COMMON** | The app talks to a second host | "The phone talks to one host", and Security's note on #384 (an authenticated, rate-limited lookup) |
| **Offline** | No | No, but a cached product answers without OFF |

**Recommendation: B.**
- It keeps users' IP addresses away from a third party. OFF keeps API logs and IP addresses for three years (vendor-doc, privacy policy).
- It keeps the contact address out of the app.
- It matches the one-host rule.

The shared 15/min is ample for scan-by-scan use on a personal or small server (inference). The cache absorbs repeat scans of the same products.

## 5. Proposed design

### 5.1 The endpoint (Server; contract first in `docs/contracts/foods-barcode.md`)

`GET /api/foods/barcode/{code}`, with a Bearer token and the **Member** role. `/api/foods` is the route my-foods.md reserved for a shared database.

**Input:**
- `{code}` is **8, 12, 13 or 14 digits** with a valid GTIN check digit.
- Anything else is **400 `invalid_barcode`**, and OFF is never called.

**Response 200, found:**
```json
{
  "found": true,
  "barcode": "0016000275287",
  "name": "…", "brand": "…",
  "servingSize": "39g", "servingQuantityG": 39,
  "per100g": { "kcal": 359, "proteinG": 7.7, "nutrients": { "fatG": 6.4, "carbsG": 74, "sugarG": 3.6, "fibreG": 10, "sodiumMg": 460 } },
  "perServing": { "kcal": 140, "proteinG": 3, "nutrients": { … } },
  "complete": true,
  "source": { "name": "Open Food Facts", "licence": "ODbL", "url": "https://world.openfoodfacts.org/product/0016000275287" },
  "fetchedAt": "2026-12-01T12:00:00Z"
}
```

**Field rules:**
- `perServing` is `null` when OFF has no serving size.
- `complete` is false when `states_tags` says the nutrition facts are incomplete. The app then asks the user to check the label.
- Numbers keep their OFF units, converted into the existing `Nutrients` keys. Sodium is in mg, and salt is never converted silently.

**Other responses:**
- **Not found:** **200** with `{ "found": false, "barcode": "…" }`. The app offers the label photo.
- **OFF unavailable** (429, 503, or a timeout of 4 s): **503 `lookup_unavailable`** with `Retry-After`. The app offers the label photo.
- **Per-user limit:** **429 `too_many_lookups`**.

### 5.2 The cache

**Table:** `food-product-cache`, a server-only content type with no REST route.
- **Fields:** `barcode` (unique), `payload` (only the fields in §5.1, never the whole OFF record), `fetchedAt`, `notFoundUntil`.
- **No owner and no user id.** Nothing in it links a product to a person.

**Behaviour:**
- **Fresh:** a hit younger than **30 days** answers without calling OFF.
- **Stale:** an older hit is served at once and refreshed in the background, one at a time.
- **Not found:** a miss is remembered for **24 hours** (`notFoundUntil`), so repeat scans of an unknown code don't spend the budget.
- **Unmodified:** no user edits ever go into it, which keeps it a pure OFF subset (§2).

### 5.3 Limits

- **A server-wide token bucket of 12/min** toward OFF, below OFF's 15 to leave headroom. When it's empty, answer 503 `lookup_unavailable` rather than queue.
- **Per user: 10 lookups a minute and 200 a day.** Use the existing rate-limit storage with **hashed keys** (SEC-065), and **never log a barcode with a user id**. Cache hits count toward the per-user limit too, so the endpoint can't be used to enumerate the cache.
- **Requests to OFF:**
  - pin the API version;
  - send `fields=` with only what §5.1 needs;
  - send a User-Agent of `Nokaru/<server version> (<NOKARU_OFF_CONTACT>)`;
  - cap the response size (256 KB) and time out after 4 s;
  - only ever call `world.openfoodfacts.org`, with a fixed host, the code validated as digits, and no redirects followed to other hosts.

### 5.4 The User-Agent contact

- **No address in the repository:** COMMON §7 forbids the owner's email there. The address comes from **`NOKARU_OFF_CONTACT`** in the server's environment.
- **The feature stays off without it:** if the variable is unset, the endpoint answers 503 `lookup_unavailable`, and app-config doesn't announce the feature (§5.6). Self-hosters set their own address.
- **Owner decision:** which address to use for the default server, such as a project alias.

### 5.5 The app (App 3)

- **Scanning:**
  - A **barcode** button sits next to the label camera.
  - Scanning runs on the device: CameraX with ML Kit's barcode scanner, or `expo-camera`'s barcode support. It uses the existing camera permission, and images never leave the phone.
  - The app sends only the digits.
- **The result screen:**
  - The name, brand, the serving with a stepper, and kcal and protein per serving.
  - A **"Check against the label"** note when `complete` is false.
  - The attribution line, linked: "Data from Open Food Facts (ODbL)".
- **Saving:** **Save to My foods**, and **Log it now**. The new My food is the user's own copy, so editing it later never touches the cache.
- **Fallbacks:** not found, unavailable or rate-limited all offer **Read the label instead**, which is the existing label photo.
- **About › Data sources:** the same attribution with both links.

### 5.6 Compatibility

- **Capability flag:** app-config announces `barcodeLookup: true`, as a literal `true` (COMMON §3). Older apps don't show the button. A server without `NOKARU_OFF_CONTACT` doesn't announce it.
- **My foods source (decided, the PM, 2026-12-01):** a scanned food is saved with **`source: "label"`**. OFF values are transcribed labels, and the user confirms them, which fits my-foods.md's decision 1. **No new enum value**, because 1.3 and 1.4 apps parse pulled foods with `z.enum(['label', 'manual'])` (`server/src/shared/schemas.ts`), and a new value would break their sync. The contract (a shared-schema PR first, then a `my-foods.md` addition):

  | New field on `my-foods` | Who sets it | Rules |
  |---|---|---|
  | `barcode` | client | optional; 8, 12, 13 or 14 digits with a valid GTIN check digit; only with `source: "label"` |
  | `dataSource` | client | optional; `"openfoodfacts"` is the only value; only with a `barcode` |

  - **Older apps** strip both fields on pull. The **server keeps both** when a later PUT omits them, so an older app's edit can't erase them. A PUT that sends them as `null` clears them.
  - **Turning the food into `manual`** clears `barcode` and `dataSource` along with the nutrients, as the existing rule says for nutrients.
  - **The meal item** copies the numbers as today; neither field is copied into meals.
- **The connector:** foods have their own `foods` area, which stays at `none` in v1 (my-foods.md §2). Barcode foods change nothing there.

### 5.7 Privacy and the site

- **A privacy-page line** (Site): scanning a barcode sends the number, never a photo, to your Nokaru server. The server looks it up at Open Food Facts using the server's own address. OFF keeps request logs (vendor-doc, OFF privacy policy).
- **A data-sources note** on the site: the ODbL notice, plus the §2 statement that the cache is an unmodified subset of OFF fetched by barcode and refreshed every 30 days, with links to OFF and its exports.
- **Security's notes on #384:** an authenticated, rate-limited lookup with no per-user logging. §5.1 and §5.3 cover them.

### 5.8 Size and owners

| Piece | Owner | Size |
|---|---|---|
| Contract `foods-barcode.md` | Server | S |
| Endpoint, cache, limits, OFF client with fixture tests (staging for live tests) | Server | M |
| Shared schema: optional `barcode` and `dataSource` on My foods | Server (shared, first) | S |
| Scan button, result screen, attribution, fallbacks | App 3 | M |
| Privacy line and data-sources note | Site | S |

**Overall: M**, with the server ahead of the app.

## 6. Open questions for the PM or the owner

1. **The contact address** for `NOKARU_OFF_CONTACT` on the default server (§5.4). The owner decides this, together with the email routing for nokaru.app. It doesn't block the build: the feature stays off until the address is set.
2. ~~`source: "label"` vs a new enum~~: **decided**, `source: "label"` with optional `barcode` and `dataSource` (§5.6).
3. **Contributing back to OFF** (photos or values for missing products) is out of v1. It would need an OFF app account, a consent screen, and Security's review.
4. **Other countries' barcodes** work the same way. OFF's US coverage figures couldn't be checked: the wiki dashboard is behind a bot check, and the counts page answered 503. Unverified search excerpts suggest several hundred thousand US products.

## Sources (read 2026-12-01)

| Kind | Source |
|---|---|
| vendor-doc | OFF API documentation (versions, staging, User-Agent, rate limits, auth, bulk use): https://openfoodfacts.github.io/openfoodfacts-server/api/ (the rate-limit section was rechecked by direct fetch) |
| vendor-doc | API schema change log (v3.1–v3.6, 404 for missing products): https://openfoodfacts.github.io/openfoodfacts-server/api/ref-api-and-product-schema-change-log/ |
| vendor-doc | Local-cache tutorial (ODbL applies to caches; share changes back; refresh after a write): https://openfoodfacts.github.io/openfoodfacts-server/api/tutorials/creating-a-local-cache-of-open-food-facts-data/ |
| vendor-doc | Nutrition data fields (`_100g`, `_serving`, `serving_quantity`): https://openfoodfacts.github.io/openfoodfacts-server/dev/explain-nutrition-data/ |
| vendor-doc | Terms of use (licences, attribution, third-party rights, governing law): https://world.openfoodfacts.org/terms-of-use |
| vendor-doc | Data page (attribution wording and placement, share-alike in practice, one call = one scan, dumps, deltas): https://world.openfoodfacts.org/data |
| vendor-doc | FAQ (combined databases must be open): https://world.openfoodfacts.org/faq |
| vendor-doc | Privacy policy (log and IP retention): https://world.openfoodfacts.org/privacy |
| licence-text | ODbL 1.0 (definitions; §4.2–4.6): https://opendatacommons.org/licenses/odbl/1-0/ |
| observed | `GET /api/v2/product/016000275287` and `/api/v3/product/016000275287` (field shapes, `completeness`, `states_tags`) |
| not collected | OFF wiki (ODbL page, attribution guidelines, non-compliance list, US dashboard): bot check |
