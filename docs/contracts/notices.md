# Notices and app config contract: `/api/notices`, `/api/app-config`

Status: **agreed, not built yet.** The server implements it in the admin plugin work (N1 and N5),
and the app builds against this file. Owner: Server session; changes go through the PM.

**The design** (the owner's decision, research memo 25):
- notices are **pulled** by the app; there's **no push**, no FCM and no real-time channel;
- they show as **in-app banners**, and an `important` one also as a background local notification;
- a minimum app version is a **calm prompt, never forced**, and lives in `app-config`, not on a
  notice;
- **release notes stay on GitHub Releases** and aren't repeated as notices.

**Nothing is tracked per user:** the server stores no reads, dismissals or deliveries, and both
answers are the same for every caller. The app keeps its own seen and dismissed state locally.

## `GET /api/notices`

- **Who:** any signed-in user (Bearer), Pending included. A maintenance notice matters before
  approval too. Signed out → 403 (as `/api/me`, EU-016).
- **Query:**
  - `since` (optional, ISO 8601 with offset): only notices **created or edited after** that time;
  - without it, every active notice.
  - A malformed `since` → 400.
- **Answer** `200`:
  ```json
  {
    "data": [
      {
        "id": "k3x0…",
        "title": "Planned maintenance",
        "body": "Sync pauses for about 10 minutes on Sunday at 07:00 UTC.",
        "kind": "maintenance",
        "important": true,
        "startsAt": "2026-12-06T06:30:00.000Z",
        "endsAt": "2026-12-06T07:30:00.000Z",
        "minVersionCode": null,
        "maxVersionCode": 10299,
        "link": null
      }
    ],
    "serverTime": "2026-12-05T10:00:00.000Z"
  }
  ```
  - **Active** means `startsAt <= now` and (`endsAt` is null or `now < endsAt`). Notices not
    started yet, and ended ones, are never returned.
  - Newest `startsAt` first, **at most 20**.
  - `serverTime` is the value to send as `since` next time.
- **Fields:**

  | Field | Type | Notes |
  |---|---|---|
  | `id` | string | stable (a documentId) |
  | `title` | string | 1–80 characters, plain text |
  | `body` | string | 1–1,000 characters, plain text (line breaks kept; no markup or HTML) |
  | `kind` | `announcement` \| `maintenance` \| `compat` | `compat`: something about this app version (pair it with `minVersionCode` or `maxVersionCode`) |
  | `important` | boolean | `true`: also a background local notification, once per notice |
  | `startsAt` | ISO datetime | required |
  | `endsAt` | ISO datetime \| null | null = until someone ends it |
  | `minVersionCode` | integer \| null | shown only to app builds with `versionCode >= minVersionCode` |
  | `maxVersionCode` | integer \| null | shown only to app builds with `versionCode <= maxVersionCode` |
  | `link` | string \| null | **https only**, at most 512 characters; the app opens it in the browser |

  - The **version targeting is applied by the app**, against its own `versionCode`
    (`MAJOR*10000 + MINOR*100 + PATCH`, docs/release-github.md). The server returns every active
    notice.
- **The app:**
  - re-reads on start and on resume, at most once every 15 minutes;
  - keeps dismissed ids locally;
  - when a notice disappears from the answer (ended, or deleted), it stops showing it.
- **Caching:** `Cache-Control: private, max-age=300`, plus an `ETag`; `If-None-Match` → 304. It's
  `private` because the request carries a Bearer token, so no shared cache stores it.
- **Limits:**
  - the server keeps at most 50 notices that haven't ended, and the admin page refuses more;
  - the answer has at most 20;
  - the usual per-user API rate limits apply.

## `GET /api/app-config`

- **Who:** anyone, with **no auth** (the app reads it before sign-in too).
- **Answer** `200`:
  ```json
  { "minVersionCode": 10200 }
  ```
  - `minVersionCode` (integer, or `null` for no minimum): an app build with a lower `versionCode`
    shows a calm "Update available" prompt with a link to the latest GitHub Release. It never
    blocks the app.
  - Other keys may be added later; the app ignores keys it doesn't know.
- **Caching:** `Cache-Control: public, max-age=300`, with no `Set-Cookie`. It's the same for
  everyone.

## Writing notices (admin only)

Notices and `minVersionCode` are written **only in the Strapi admin** (the Nokaru plugin, Super
Admin). There are no Content API write routes. Every change is audited, and the admin page checks
the limits above, plus `startsAt < endsAt` and `minVersionCode <= maxVersionCode`.
