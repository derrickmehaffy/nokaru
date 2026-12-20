# Export everything you've logged: contract (#953)

**Status: draft.** Owner: the Server session. The Settings row is App 2's; the privacy line is
Site's. The PM's decisions (2026-12-20): the export is **server-built**; photos are opt-in. Security
ruled on the design the same day (§6).

A free export of everything the user logged, made by the server for the signed-in user only, as one
zip of JSON and CSV files. It replaces the earlier plan of an app-assembled export (my-foods.md §4,
food-profile.md §8.5, both rewritten in this PR).

## 1. The endpoint

`POST /api/me/export[?photos=1]` (role **Member**).

- **The app's end-user JWT only.** Every other credential is refused, each with a test:
  - an MCP access token: 401;
  - any later token kind (a home-screen widget's, if one is added): 401;
  - a web session (web-session.md already lists "Data export, once it exists" as refused).
- **Limits:**
  - 3 exports a day per user (UTC). Over the limit it's 429 `export_rate_limited` with `retryAfter`
    in seconds.
  - One at a time per user (a per-user lock). A second export while one is running is 409
    `export_in_progress`.
- **The answer:** `200 application/zip`.
  - Headers: `Content-Disposition: attachment; filename="nokaru-export-YYYY-MM-DD.zip"` (the
    server's UTC date) and `Cache-Control: private, no-store`.
  - It's built in one pass, streamed, reading 500 rows at a time. The server writes it to no disk
    and keeps no copy.
- **Size limit:** 100 MB uncompressed. Past it the stream stops with a 413 `export_too_large`, sent
  before any byte when the counts already show the export would be over.
  - Real accounts are far below this: several years of meals with items is about 10–30 MB before
    compression.
- **The audit row:** one per export, holding the user, the time, the row count of each file, the
  total bytes and the status. It never holds contents, and nothing about an export is logged
  besides counts.
- **The zip writer:** the server's own, on Node's `zlib` (deflate-raw, CRC-32). There is no new
  dependency, and it has its own tests (§5).
  - **Entry names** are only fixed names plus documentIds (`json/meal-entries.json`,
    `photos/meals/<documentId>.jpg`). No user text is ever part of a path.

## 2. What's in it (`exportVersion: 1`)

| Path | What |
|---|---|
| `manifest.json` | `exportVersion`, `createdAt`, the server version, each file with its row count, and `excluded` (§3) |
| `README.txt` | Plain words: what each file is, the units, what's left out and where it lives, and that **the file holds your health data, so share it with care** |
| `json/<type>.json` | One per per-user type (`PER_USER_UIDS`): every **live** row (no tombstones), in the sync API's shape (the shared entity schemas, `documentId`, timestamps, Claude's markers) |
| `json/profile.json` | Every profile field the app reads (`PROFILE_READ_FIELDS`), described below |
| `json/food-profile.json` | Exactly what `GET /api/me/food-profile` answers, or `null` when there's none |
| `json/claude.json` | The connections and Claude's changes, described below |
| `csv/*.csv` | For spreadsheets, described below |
| `photos/meals/<documentId>.jpg` | Only with `?photos=1`: the owner's own 512 px meal thumbnails |

### `json/profile.json`
It holds:
- the targets, preferences and `preferencesUpdatedAt`;
- favourite and hidden recipes;
- the start and goal weights;
- the eating-disorder setting (Security: it's the user's own data, even though it's never on the
  connector). The README labels it neutrally, as the privacy page does: "the setting that hides
  some food features".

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
- **`not_yours`:** the shared recipe library and the food cache. These aren't the user's records.
- **`service_records`:** the AI usage ledger, the sign-in and session rows, rate limits and audit
  rows. These are records of the service, not of what the user logged.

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

1. **Coverage:** every `PER_USER_UIDS` type is in the export list or in §3's exclusion list, so a new
   type fails the test until it's placed. The same holds for `OWNED_UIDS` beyond the per-user
   types.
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
   - 413 past the cap;
   - `no-store`;
   - an audit row with counts only.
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
- [eased-sets.md](eased-sets.md) (`eased`, `sore` skips);
- [mcp-live-gym.md](mcp-live-gym.md) §9 (**not** exported: transient, §3 above);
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
