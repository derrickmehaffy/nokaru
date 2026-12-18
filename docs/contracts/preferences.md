# Preferences contract: one synced place for the user's settings

Owner request (2026-12-17), with the PM's calls on QA 1's settings audit
(`docs/superpowers/settings-audit-2026-12-17.md`): one global measurement setting with an option to
show both systems, and the gym-day preferences synced to the account instead of kept per phone.
Display and input only: **no stored value changes unit or meaning.**

App 2 builds the app side (Settings and display), Site the web. Security and QA 3 review.

## 1. What syncs, and where

| Setting | Field | Values | Default | Notes |
|---|---|---|---|---|
| Measurement system | profile **`units`** (exists) | `imperial` \| `metric` | `imperial` | The one system for everything shown (§3). Not renamed: every app and the web already read it |
| Show both | `preferences.showBothUnits` | boolean | `false` | Adds the other system in brackets (§3) |
| Theme | profile **`theme`** (exists) | `dark` \| `light` \| `system` | `dark` | Unchanged. #864 made the app write it; this contract only records that it's the synced value |
| Gym-day layout | `preferences.gymDayLayout` | `list` \| `one-at-a-time` \| `swipe` | not set (§2) | Replaces the device's Workout layout and One exercise at a time (§4) |
| Warm-up sets | `preferences.warmupSets` | `auto` \| `off` | not set (§2) | Device `gym.warmupSets` |
| Vibrate on a ticked set | `preferences.tickVibrate` | boolean | not set (§2) | Device `gym.tickVibrate` |
| Music buttons | `preferences.musicButtons` | boolean | not set (§2) | Device `gym.musicButtons` |
| Check-in line | `preferences.checkInLine` | boolean | not set (§2) | Device `gym.checkInReminder`. The check-in method stays per gym |
| Steps target | profile `stepsTarget` (exists) | as today | as today | Editable in the app too (§6) |
| Time zone | profile `timezone` (exists) | as today | as today | Editable in the app too (§6) |

**Stays on the device (PM):** reminders, notice alerts, water containers, the body figure, progress
photos and everything Health Connect. They aren't in `preferences`, and the server refuses them
there (§2).

**Stays contextual (unchanged):** a gym's plates and their unit, a plan's start-weight unit, a set's
`unit`, added lifts, GPS per workout type, per-app Claude levels and the recipes sort.

## 2. `preferences` on the profile

- **Shape:** a strict object, every key optional. A key that's left out is **not set**: the app keeps
  that preference's device value. `{}` is the default, and the profile always answers the object.
- **`PATCH /api/me/profile { preferences: { … } }` merges by key.** A device sends only the keys the
  user changed, so it never overwrites another device's newer change to a different key. `null` for
  a key clears it back to not set. An unknown key, a wrong type or a value outside the list is a
  **400** (as for every profile field). Sending `preferences: null` is a 400; clear keys one by one.
- **`PUT` that leaves `preferences` out keeps it**, like `waterGoalMl`, so an older app never wipes
  it. A `PUT` that sends it replaces the object.
- **No migration.** Existing rows read `{}`. **The first app to sync uploads its device values once:**
  on its first profile read with `preferences` present, for each key that is not set on the server
  and that the user has a device value for, the app sends that value in one `PATCH`. A key the
  server already has wins over the device, and the app adopts it. So nobody's settings change, and a
  second phone takes the first phone's choices.
- **Offline:** a preference change rides the app's existing offline profile patch; last write wins
  per key.
- **Stored** as a JSON column of at most these keys (well under 1 KB); never logged.

## 3. Units: one system, and "Show both"

**The rule (QA 1 §3.4):** the system is profile `units`; with no profile loaded yet, `imperial`, the
server's default. Every fallback in the app and the web uses this one rule.

**Shared formatting (`shared/units.ts`).** The phone and the web format from one module, so the
two can't drift (as with `moveUpLabel`). It exports `formatMeasure(kind, value, { units, showBoth })`
with the kinds below, and the existing converters. Pure, with no Node or RN imports.

| Kind | Stored as | Shown, imperial | Shown, metric | Show both adds |
|---|---|---|---|---|
| Body weight, goal | kg | lb, 1 decimal | kg, 1 decimal | the other, 1 decimal: "150.0 lb (68.0 kg)" |
| Height | cm | ft and in, whole inches | cm, whole | "5 ft 6 in (168 cm)" |
| Water | ml | fl oz, whole | ml under 1 L, then L to 1 decimal | "64 fl oz (1.9 L)" |
| Distance | m | mi, 2 decimals | km, 2 decimals | "3.10 mi (4.99 km)" |
| Food amount with a `unit` of g, oz, ml or fl oz | as logged | as logged | as logged | the other, 1 decimal: "100 g (3.5 oz)". A portion's free text is never rewritten |
| Calories, protein grams | kcal, g | unchanged | unchanged | nothing |
| **Lift weight** | the set's `weight` + `unit` | lb | kg | see below |
| **Plates** | the gym's plate unit | the gym's unit | the gym's unit | the other, 1 decimal |

**Lift weights (PM: they keep their stored unit; display follows the system):**
- The figure shown first is in the user's system, converted from the set's stored unit and rounded to
  1 decimal (whole when it's whole).
- **When the set's stored unit differs from the system, its stored figure is always shown too**,
  whatever Show both says: "20.4 kg (45 lb)". The stored figure is what's on the bar or the
  dumbbell, and the weight-basis and plate math use it.
- With Show both on, every lift weight shows both, the stored figure included.
- **Entry stays in the set's stored unit**, labelled, so typing never rounds a stored weight: a set
  logged in lb takes lb. A new lift with no history starts in the system's unit (today's rule).
- Weight-basis rules (one dumbbell, the bar's total, the pin, plates only) are unchanged.

**Plates** show in the gym's plate unit first, always, and gain the other only with Show both.

**Input elsewhere** (body weight, height, water, goal) is typed in the system's unit and converted
to the stored unit on save, as today.

## 4. Gym-day layout: one setting from two

`gymDayLayout` replaces the device's Workout layout (`list` | `swipe`) and One exercise at a time
(on | off). Mapping, with no loss:

| Workout layout | One exercise at a time | `gymDayLayout` |
|---|---|---|
| Swipe | either | `swipe` (it already shows one lift a page) |
| List | On | `one-at-a-time` |
| List | Off | `list` |

Today's device defaults (List, On) map to **`one-at-a-time`**, so an untouched phone looks the same.
The app maps its device values once (§2's first upload), then shows one row with three choices.
The unfolded screen ignores it as today.

## 5. Claude's connector

- **`say` text follows the system:** weights, heights, water and distances in `units`, and with
  `showBothUnits` on, the other in brackets, from the same shared formatter. A lift weight follows
  §3: system first, the stored figure too when it differs.
- **The numbers in answers don't change.** Fields like `weightKg`, a set's `weight` and `unit`, and
  `units` stay as they are, so no tool's output shape changes. An answer that already has `units`
  gains **`showBothUnits`** (boolean) beside it, so Claude can phrase its own sentences the same way.
- The live voice snapshot's `units` already follows the profile; it gains `showBothUnits` too.
- Not readable or writable as a setting through the connector: no tool changes preferences.

## 6. Steps target and time zone in the app

Both are already profile fields the web edits; the app gains the rows.
- **Steps target, set by hand:** allowed. A `PATCH { stepsTarget }` from Settings is a change like
  any other: it sets `stepsChangedWeekOf` (so that week's automatic change isn't applied on top), and
  the ramp carries on from the new value up to `stepRampCap`. Range 0–100,000, as the web.
- **Time zone:** a `PATCH { timezone }` with a valid IANA name. It applies from the next entry: stored
  entries keep their `localDate`, and nothing is recomputed. The app offers the device's current
  zone first.

## 7. Announced, and older apps

- `GET /api/app-config` answers **`preferences: true`**. Without it, the app doesn't send
  `preferences` (an older server's `PATCH` refuses the unknown key) and keeps every preference on
  the device, as today.
- **Older apps** don't read or send `preferences`, so their `PUT` keeps it and they go on using
  their device values. **Show both** and the merged layout appear only in apps that know them.
- **The web** reads `preferences.showBothUnits` and the shared formatter. It doesn't show the
  gym-day keys.

## 8. Server build and tests

- `preferences`: a JSON column on the profile, `{}` by default; `ProfilePatchInput` and
  `ProfileInput` gain the strict object (all keys optional, the values above).
- **PATCH merges by key**, under the profile's existing write path. Tests:
  - two PATCHes to different keys both stick;
  - `null` clears one key and leaves the rest;
  - an unknown key, a device-only key (`reminders`, `bodyFigure`), a wrong type or a value off the
    list is a 400, and `preferences: null` is a 400;
  - a `PUT` that leaves it out keeps it, and one that sends it replaces it;
  - the profile always answers the object, `{}` when empty;
  - `app-config` answers `preferences: true`.
- **Shared formatter vectors:** each kind in §3 in both systems, with and without Show both, at the
  rounding edges (0.05 kg, 0.5 in, 999 and 1,000 ml); a lift in lb with the system metric, with Show
  both off and on; plates in the gym's unit; calories unchanged.
- **Connector:** `say` for a weight in each system and with Show both; `showBothUnits` beside `units`
  in the answers that have `units`, and no other field changed.
- **Steps target:** a hand PATCH sets `stepsChangedWeekOf`, and the ramp raises from it. **Time
  zone:** a PATCH doesn't move a stored entry's `localDate`.

## 9. Design review

1. **Two phones offline**, each changing a different preference: both land (per-key merge). The same
   key on both: the later write wins, as for every profile field.
2. **First upload from two phones with different device values:** the first to sync sets the key;
   the second finds it set and adopts it. One phone's choice changes, once, to the other's. Accepted:
   it's the point of syncing.
3. **Older apps** never see the new keys and never lose them.
4. **Abuse:** a closed set of keys and values in a small object; nothing free text.
5. **Privacy:** preferences only, not health data beyond what `units` already says; never logged,
   and not exported until the export exists (that PR adds them).
