# Notices and app config contract: `/api/notices`, `/api/app-config`

Status: **agreed, not built yet.** The server implements it in the admin plugin work (N1 and N5).
The app builds against this file on App B's `app/notices` branch (its PR links back here). Owner: Server session; changes go through the PM.

**The design** (the owner's decision, research memo 25):
- notices are **pulled** by the app; there's **no push**, no FCM and no real-time channel;
- they show as **in-app banners**, and an `important` one also as a local notification (see
  "The app" below for when);
- a minimum app version is a **calm prompt, never forced**, and lives in `app-config`, not on a
  notice;
- **release notes stay on GitHub Releases** and aren't repeated as notices.

**Nothing is tracked per user:** the server stores no reads, dismissals or deliveries, and both
answers are the same for every caller. The app keeps its own seen and dismissed state locally.

## `GET /api/notices`

- **Who:** any signed-in user (Bearer), Pending included. A maintenance notice matters before
  approval too. Signed out → 403 (as `/api/me`, EU-016).
- **Query:** none. The answer is always **every active notice**, so a notice missing from it has
  ended or been deleted. `ETag` and 304 keep the repeat reads cheap.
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
  - Newest `startsAt` first. **At most 20**, and the admin limit below keeps the active ones within
    that, so nothing is ever cut off.
  - `serverTime` is the server's clock, for display only (for example "ends in 2 hours" when the
    phone's clock is off).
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
  - re-reads on start and on resume, at most once every 15 minutes, and in a **background fetch**
    (`expo-background-task`, Android WorkManager underneath) at the OS's own pace: no more often
    than every 15 minutes, best effort;
  - keeps dismissed ids, and the ids it has notified about, locally;
  - when a notice disappears from the answer (ended, or deleted), it stops showing it.
- **The local notification for `important`:** once per notice id, ever.
  - **Found in a background fetch:** it posts a local notification on its own **"Notices"**
    channel, separate from the reminders channel in #114, so either can be turned off alone.
  - **Found while the app is open:** the banner only. The id counts as notified, so it doesn't
    pop up later.
  - **Notification permission denied** (Android 13+), or the channel turned off: the banner only.
    The app doesn't ask for the permission just for notices.
- **Caching:** `Cache-Control: private, max-age=300`, plus an `ETag`; `If-None-Match` → 304. It's
  `private` because the request carries a Bearer token, so no shared cache stores it.
- **Limits:**
  - the server keeps **at most 20 notices that haven't ended** (active or scheduled), and the
    admin page refuses a 21st. So the answer, at most 20, always holds every active notice;
  - the usual per-user API rate limits apply.

## `GET /api/app-config`

- **Who:** anyone, signed in or not (the app reads it before sign-in too). The route is declared
  with `auth: false`, so it needs **no role permission**. A Public-role grant alone wouldn't do,
  because a signed-in user doesn't get Public's grants (EU-015) and would get 403.
- **Answer** `200`:
  ```json
  { "minVersionCode": 10200, "connectorUrl": "https://api.nokaru.app/api/fitness/mcp" }
  ```
  - `minVersionCode` (integer, or `null` for no minimum): an app build with a lower `versionCode`
    shows a calm "Update available" prompt with a link to the latest GitHub Release. It never
    blocks the app.
  - `connectorUrl` (string, or `null`): the **Claude connector's address**, the one to paste into
    Claude. Show this rather than building it from the server URL, so moving the connector never
    needs an app release. It's exactly the connector's protected resource: the server's public URL
    (`NOKARU_PUBLIC_URL`, else `CLOUD_APP_URL`, else `PUBLIC_URL`) origin, plus `/api/fitness/mcp`.
    It's **`null` while the connector is off**: in production without an https public URL (when
    every connector route answers 503), or when no public URL is configured (local development). It
    comes from the server's config only, never from the request, as this answer is cached publicly.
    No secret is in it.
  - `gymPlates` (proposed for 1.5, literal `true` only): the server stores the gym `plates` field
    with its omit-keeps rule (gym.md, "Plates"). Absent or anything else means the app shows no
    plate controls and sends no `plates`.
  - Other keys may be added later; the app ignores keys it doesn't know.
- **Caching:** `Cache-Control: public, max-age=300`, with no `Set-Cookie`. It's the same for
  everyone.

## Writing notices (admin only)

Notices and `minVersionCode` are written **only on the admin's Nokaru › Notices page** (the
`notices.manage` action; Super Admin). Both types are hidden in the Content Manager, and there are no
Content API write routes. Every change is audited in the same transaction (a failed audit write
rolls it back). Every write, whatever its path, is checked by a Document Service middleware against
the limits above, plus `startsAt < endsAt` and `minVersionCode <= maxVersionCode`.

- **Ending** a notice sets its `endsAt` to now. A scheduled one also gets a start just before that,
  so it never shows. There's no delete: an ended notice stays in the admin's list for 30 days.
