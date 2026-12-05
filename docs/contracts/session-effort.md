# Session effort: contract

**Status: draft (v1.6).** Owner: the Server session. The gym review prompt is Build: App 1's; the
activity prompt, the Progress weekly view and the History line are Build: App 2's. The design and its
sources are in [`docs/reference/session-effort.md`](../reference/session-effort.md) (#427): one
session-RPE rating per session. Additive, and announced by a flag (§3).

## 1. The `effort` field

On **workout sessions** (`/api/workout-sessions`, [gym.md](gym.md)) and **activity sessions**
(`/api/activity-sessions`, [activity.md](activity.md)):

| Field | Who sets it | Rules |
|---|---|---|
| `effort` | client | whole number **0–10** (Foster's CR-10, "how hard was today's session overall?"), or null/absent: not rated |

- **Optional:** a session saves with or without it. Older rows stay null.
- **A `PUT` that omits it keeps it; `null` clears it**, the rule `doneAt` and a set's `hr` follow,
  so an older app's edit never erases a rating.
- **Not derived:** an activity's `feel` (easy / ok / hard) stays as it is. The app may *show* 3 / 5 / 7
  for an unrated activity ("from how it felt"); the server never writes that into `effort`.
- **No server computation:** weekly totals (rating × minutes) and the comparison with the user's own
  last four weeks are worked out on the device from synced sessions.
- **Shared schemas first** (COMMON §3): `effort: Nullable(z.int().min(0).max(10))` on
  `WorkoutSessionInput` and `ActivitySessionInput`.

## 2. The connector

`list_workouts` sessions and activities gain **`effort`** (read-only), in the `gym` area like the rest
of a session. It's the user's own rating of their workout, not Health Connect data, so it needs no
`health_connect` area (security to confirm in review).

## 3. Compatibility

- **Announced:** `GET /api/app-config` answers **`sessionEffort: true`** (a literal `true`). Apps ask
  for the rating only when it's announced.
- **Older apps** (≤ 1.5): they never send `effort`, keep it through their edits (§1), and their pull
  parsers drop the key.
- **Older servers** drop `effort` as an unknown key and don't announce the flag.

## 4. Design review

1. **What the server can't tell apart:** a session rated 0 from one rated "barely anything"; both
   are the user's own number. Unrated is null, never 0.
2. **Older apps:** they keep a rating through their edits and never see it (§3).
3. **Offline:** part of the session row; the outbox as usual. Editing a rating is a normal `PUT`.
4. **Abuse:** one bounded integer per row; nothing free-form.
5. **Privacy:** a workout entry like the others: in export and deletion, on the connector only with
   the `gym` area, never logged.

## 5. What the app never says (reference §4)

No injury risk, "overtraining", strain or recovery scores, ratios or targets. The weekly line only
compares the user with their own recent weeks. This is app copy; the server stores the number only.
