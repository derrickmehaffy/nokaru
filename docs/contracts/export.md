# Export everything you've logged: contract (#953)

**Status: draft.** Owner: the Server session. The Settings row is App 2's; the privacy line is
Site's. The PM's decisions (2026-12-20): the export is **server-built**; photos are opt-in. Security
ruled on the design the same day (§6).

A free export of everything the user logged, made by the server for the signed-in user only, as one
zip of JSON and CSV files. It replaces the earlier plan of an app-assembled export (my-foods.md §4,
food-profile.md §8.5, both rewritten in this PR).

## 1. The endpoint

`POST /api/me/export` or `POST /api/me/export?photos=1` (role **Member**), and since #1039 the same
as a **`GET`**: `GET /api/me/export` or `GET /api/me/export?photos=1`. These are the only forms:
`photos` is either absent or `1`. Any other value, or any other query key, is 400 `ValidationError`
with `error.details.code: "invalid_query"`. Any other method is refused, as today.

- **The GET** (#1039) is for the app's native file download (expo-file-system's
  `File.downloadFileAsync`, which only makes GETs), so a large export streams to a file instead of JS
  memory.
  - It's the POST's handler, so everything in this section applies to both: the auth, the limits, the
    caps, the abort, the 5-minute cut and the audit row.
  - **The limits count both methods together:** 2 POSTs and 1 GET are the day's 3.
  - **Auth is the `Authorization: Bearer` header only,** as for every call. There's no token in a URL
    and no cookie, so a link, a prefetch or a crawler is refused as unauthenticated and nothing is
    recorded. That's why a
    GET with side effects (an audit row, and counting toward the limits) is safe here (Security on
    #1039).
  - **No `Content-Length`:** the zip is built in one streamed pass and the server keeps no copy, so
    the answer is chunked. The native download reports an unknown total, and the app's
    indeterminate spinner stays.
  - **Security's conditions (#1039),** each tested:
    1. **HEAD never runs the handler.** koa-router answers HEAD for a GET route by default, so the
       route refuses it: 404 or 405, with no export row and no limit counted.
    2. **No credential in the query string:** `?access_token`, `?token` or `?jwt` is a 400
       `invalid_query`, as any other key is. It never authenticates (only the header does) and
       leaves no export row. Without the header, a query credential gets exactly the answer a
       request with no credential gets (the end-users policy's refusal, `AUTHENTICATION_REQUIRED`),
       and so does a GET with only a cookie (QA 3 on #1103).
    3. **The web-session guard** refuses `GET /api/me/export` too (pinned in `web-session.test`).
    4. **CORS is unchanged:** no new origin, method or header is allowed for this route.
    5. **Headers:** `Vary: Authorization` with `private, no-store` (below).
    6. **The limits count both methods together** (above), and so does "one at a time": a GET while
       a POST is running, or the other way round, is 409 `export_in_progress` (QA 3).
  - **An aborted GET** (a client gone, the 5-minute cut, a mid-stream overrun) is counted and audited
    exactly as an aborted POST: the row is `failed` or `too_large`, it counts toward the 10 attempts,
    and it doesn't use one of the 3.
  - **No automatic retry:** the app never retries the native download by itself. Each retry is a new
    export, and a finished one uses up one of the day's 3 (QA 3).
  - **Announced:** app-config `exportStream: true` (one line in the flag list), sent once the GET is
    served. The app uses the GET only then, and the POST otherwise, so an app on the new path never
    calls a server without it (App 2).

- **The app's end-user JWT only.** Every other credential is refused, each with a test:
  - an MCP access token: 401 or 403 (the end-users auth layer's answer; nothing is recorded);
  - any later token kind (a home-screen widget's, if one is added): 401;
  - a web session (web-session.md already lists "Data export, once it exists" as refused).
- **Limits:**
  - 3 exports a day per user (UTC), counting those that finished or are running: a failed or
    cut-off export doesn't use one up, so "Try again" is true (App 2 on #1032). Every attempt,
    whatever its outcome, counts toward a cap of 10 a day, so failures can't be repeated without
    end. Over either limit it's 429 with `error.details.code:
    "export_rate_limited"` and `error.details.retryAfter` in seconds (also the `Retry-After`
    header).
  - One at a time per user (a per-user lock). A second export while one is running is 409 with
    `error.details.code: "export_in_progress"`.
  - Every refusal uses the usual error body (`error.status`, `error.name`, `error.message`,
    `error.details.code`), as the other `/api/me` answers do.
- **The answer:** `200 application/zip`.
  - Headers: `Content-Disposition: attachment; filename="nokaru-export-YYYY-MM-DD.zip"` (the
    server's UTC date), `Cache-Control: private, no-store` and `Vary: Authorization`, so no shared
    cache can store or serve it.
  - It's built in one pass, streamed, reading 500 rows at a time. The server writes it to no disk
    and keeps no copy.
- **Size limit:** 100 MB uncompressed.
  - **Before the first byte:** the server counts the live rows it will read (and the photos, with
    `?photos=1`). Past 250,000 rows (`EXPORT_MAX_ROWS`, an estimate of the byte cap) it's 413 with
    `error.details.code: "export_too_large"`.
  - **While streaming:** no status can follow bytes already sent. A write that would pass the limit,
    or any failure partway through (a database error, the lock lost), **aborts the connection**
    without the zip's central directory.
  - **The app treats a body with no valid end-of-central-directory record as failed** (App 2 checks
    it before sharing), and says "The export didn't finish. Try again."
  - Real accounts are far below the limit: several years of meals with items is about 10–30 MB
    before compression.
- **A client that goes away** stops the build at its next write, and the row is marked `failed`. An
  export still running after 5 minutes is cut the same way, so no export holds rows or the lock.
- **How long it takes:** a typical account is under 10 s. The worst case allowed (100 MB, photos
  on) should be under 120 s. The app sets its own timeout for this call to 180 s, not its 20 s
  default, and shows progress as an indeterminate spinner.
- **The audit row:** one `data-export` row per export (owner-only, in `OWNED_UIDS` so it goes with
  the account, never in the Content API), holding the time, `status` (`running`, `done`, `failed`,
  `too_large`), `photos`, the bytes, the row count of each file and `finishedAt`. It never holds
  contents, and nothing about an export is logged besides counts. The daily limits count these rows
  (UTC day): `done` and `running` for the 3, all of them for the 10. "One at a time" is a `running` row under 15 minutes old, checked under a per-user
  shared lock, so it holds across server instances.
- **The caps in tests:** `api.export.maxBytes` and `api.export.maxRows` (Strapi config) lower them.
  Unset, they're the contract's.
- **The zip writer:** the server's own, on Node's `zlib` (deflate-raw, CRC-32). There is no new
  dependency, and it has its own tests (§5).
  - **No ZIP64:** at most 65,535 entries and 4 GB, well past the 100 MB cap. An export with more
    entries (tens of thousands of photos) is `too_large` the same way.
  - **Memory:** the per-user rows are read 500 at a time but held until the CSVs are written, which
    the 100 MB cap bounds. Photos, the bulk, are written a page at a time and never all held.
  - **Entry names** are only fixed names plus documentIds (`json/meal-entries.json`,
    `photos/meals/<documentId>.jpg`). No user text is ever part of a path.

## 2. What's in it (`exportVersion: 1`)

| Path | What |
|---|---|
| `manifest.json` | `exportVersion`, `createdAt`, the server version, each file with its row count, and `excluded` (§3) |
| `README.txt` | Plain words: what each file is, the units, what's left out and where it lives, and that **the file holds your health data, so share it with care** |
| `json/<type>.json` | One per per-user type (`PER_USER_UIDS`): every **live** row (no tombstones), in the sync API's shape (the shared entity schemas, `documentId`, timestamps, Claude's markers). Strapi-private attributes, server bookkeeping the API never returns, are left out (Security and QA 3 on #1032), as are the internal `id` and `deletedAt` (only live rows are in it): a test pins each file's keys to the sync GET's |
| `json/profile.json` | Exactly `PROFILE_READ_FIELDS` (lib/profile.ts), described below; a test pins the key list |
| `json/food-profile.json` | Exactly what `GET /api/me/food-profile` answers, or `null` when there's none |
| `json/claude.json` | The connections and Claude's changes, described below |
| `csv/*.csv` | For spreadsheets, described below |
| `photos/meals/<documentId>.jpg` | Only with `?photos=1`: the owner's own 512 px meal thumbnails (`meal-photo`, the only photos the server keeps) |

### `json/profile.json`
It holds:
- the targets, preferences and `preferencesUpdatedAt`;
- favourite and hidden recipes;
- the start and goal weights;
- the eating-disorder setting (Security: it's the user's own data, even though it's never on the
  connector). In the file its key is the neutral **`hideSomeFoodFeatures`**, and the README labels
  it as the privacy page does ("the setting that hides some food features") and says it's the
  API's `eatingDisorderSafe` (Security's nit on #1029). It's the only renamed key.

### `json/claude.json`
- **Connections:** client host, connector, areas and levels, created and revoked.
- **Changes by Claude:** tool, type, time, undone and the ids, as the app's list shows them.
- **Never** tokens, codes or snapshots (the prior values are already in the rows).

### `csv/*.csv`
- **Files:**
  - `meals.csv`, one row per meal, and `meal-items.csv`, one row per item with its meal's documentId;
  - `weights.csv`, `water.csv`, `steps.csv`, `sleep.csv`, `body-measurements.csv`, `activities.csv`;
  - `gym-sets.csv`, one row per set, with the session's date and documentId.
- **Format:** UTF-8, a header row, and units in the column names (`weight_kg`, `amount_ml`, the
  set's own `weight` with its `unit`).
- **Formula injection:** a **text** cell starting with `=`, `+`, `-`, `@`, a tab or a CR is prefixed
  with `'`. Numbers stay numbers (Security).

## 3. What isn't in it (`manifest.json` → `excluded`)

Each entry has a key and a plain reason:
- **`live_gym`:** the open-workout summary, Claude's pending requests and a request to start a
  workout (`live-session`, `live-command`, `live-start-request`). They're temporary: the summary
  closes within hours and requests go after 7 days (mcp-live-gym.md §9, mcp-voice-control.md). The
  finished workout is in the export.
- **`phone_only`:** data that lives only on the phone, so the server never has it:
  - the Period day tag (day-tags.md §1);
  - progress photos;
  - recovery nights;
  - the phone's own settings.

  The reason says "kept only on your phone". An app-side extras file is the follow-up #1028.
- **`meal_photos`:** the meal thumbnails (`meal-photo`), when the export wasn't asked for with
  `?photos=1`. The reason says "only when you ask for them".
- **`not_yours`:** the shared recipe library and the food cache. These aren't the user's records.
- **`service_records`:** records of the service, not of what the user logged:
  - the AI usage ledger;
  - the sign-in and session rows;
  - rate limits and audit rows;
  - Claude's two-minute confirm tokens (`mcp-confirm`, hashes only).

## 4. Gating, the app and privacy

- **Announced:** `GET /api/app-config` answers **`dataExport: true`** on a server that has this.
  The app shows the row only then.
- **The app (App 2):**
  - Settings › "Export my data", with a "Include meal photos" switch that's off by default;
  - it downloads to the app's cache and opens the share sheet. No cloud link, no email.
- **Privacy page (Site):** live **before** the app build that shows the row (the health-copy
  checklist). It says:
  - you can export everything you've logged as a zip from Settings;
  - meal photos only if you ask;
  - progress photos and other phone-only data aren't in it;
  - the open-workout summary and Claude's pending requests aren't in it, because they're temporary;
  - the file holds your health data.

  Site words it. It must match §3.

## 5. Tests (the server PR)

1. **Coverage:** every `OWNED_UIDS` type is placed, so a new one fails the test until it is:
   - the per-user types, in `json/`;
   - `food-profile`, in `json/food-profile.json`;
   - `mcp-change`, in `json/claude.json`;
   - `meal-photo`, in `photos/` with `?photos=1` and `excluded.meal_photos` without;
   - the live types, in `excluded.live_gym`;
   - `mcp-confirm`, in `excluded.service_records`.
2. **The right rows:**
   - another user's rows are never present;
   - tombstones are left out;
   - the live types are absent;
   - `food-profile.json` equals `GET /api/me/food-profile` (food-profile.md §8a's export test moves
     here);
   - `profile.json` has the eating-disorder setting;
   - `claude.json` has no token, code or snapshot.
3. **CSV:**
   - formula injection is escaped on text cells only;
   - units are in the headers;
   - a synthetic account's files parse back to the same counts as its JSON.
4. **Limits:**
   - the end-user JWT only (an MCP token and a web session each refused, and any other token kind);
   - 3 a day, one at a time;
   - 413 before the first byte past the cap, and **a mid-stream overrun aborts with no central
     directory** (a test forces a small cap and checks the body has no valid end record);
   - `?photos=` with any value but `1`, or another query key, is 400 `invalid_query`;
   - `no-store` and `Vary: Authorization`;
   - an audit row with counts only;
   - **the GET (#1039):**
     - each case above holds for the GET too: the auth refusals, `invalid_query`, 409, 413, a valid
       zip, and the headers;
     - the limits are shared (2 POSTs and 1 GET, then either method is 429);
     - a GET with only a cookie, and no Bearer header, gets the no-credential answer, with no audit
       row;
     - `?access_token=`, `?token=` and `?jwt=` are 400 `invalid_query` with the header; without it,
       each gets the same status, error name and code as a request with no credential; and none
       leaves an export row;
     - **HEAD** is 404 or 405, with no export row and no limit counted;
     - the web-session guard refuses the GET (`web-session.test`);
     - the CORS answer for the route is unchanged;
     - another method (`PUT`, `DELETE`) is still refused.
     - app-config answers `exportStream: true`.
     - the 409 is shared: a GET while a POST runs, and a POST while a GET runs;
     - an aborted GET leaves a `failed` row counted as an aborted POST's is.
5. **The zip:**
   - it opens with a standard unzip (CRC and sizes right);
   - entry names are fixed names and documentIds only;
   - photos are present only with `?photos=1`, and only the owner's.

## 6. Security's ruling (2026-12-20)

- **No password step-up.** The export gives nothing that the signed-in app, or a stolen Bearer token
  through the sync pulls, couldn't already read.
- **Kept:** the daily limit, one at a time, the counts-only audit row, `no-store` and the web-session
  refusal.
- **Condition:** the app's end-user JWT only (§1).
- **Also:** the eating-disorder setting in `profile.json`, labelled neutrally; the README's "health
  data" line; entry names from fixed names and documentIds only; CSV escaping on text cells only;
  photos only the owner's thumbnails; `claude.json` without tokens or snapshots.

## 7. The export claims this makes true

Each of these contracts says its data is "in the export". This contract is that export:
- [activity.md](activity.md) (the type, its Health Connect enrichment, its heart-rate patches);
- [body-measurements.md](body-measurements.md) §2;
- [foods-barcode.md](foods-barcode.md) (My foods and label nutrients; the cache is never exported);
- [gym.md](gym.md) (sessions, kept lifts, training plans' sessions, gyms with plates and setup notes,
  set effort and tags);
- [gym-repeats.md](gym-repeats.md) (repeat fields);
- [warmup-templates.md](warmup-templates.md) (saved warm-up ramps per lift);
- [eased-sets.md](eased-sets.md) (`eased`, `sore` skips);
- [mcp-live-gym.md](mcp-live-gym.md) §9 (**not** exported: transient, §3 above);
- [training-plans.md](training-plans.md) §2 (the "app-export contract list" there is this contract);
- [my-foods.md](my-foods.md) §4 (rewritten: server-built);
- [food-profile.md](food-profile.md) §8.5 (rewritten: included, from `GET`).

The same holds, by the per-user registry, for day-tags.md, sleep.md, training-plans.md,
session-effort.md, recipe-import.md, user-recipes.md, photo.md, meal-finetune.md and
targets-v2.md.

## 8. Design review

1. **What the server can't tell apart:** a row the phone hasn't synced yet. It isn't in the export,
   as with every read. The README says to sync first ("Sync now").
2. **Older apps:** they never see the row (no `dataExport`). Nothing else changes.
3. **Offline:** the export needs the server. The row is disabled offline.
4. **Abuse:** the daily limit, one at a time, the size cap, the end-user JWT only, and the audit row.
5. **Privacy:** health data end to end. The file goes only to the signed-in user's phone, the server
   keeps no copy and logs only counts, and photos are opt-in.
