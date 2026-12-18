# Preferences contract: one synced place for the user's settings

Owner request (2026-12-17), with the PM's calls on QA 1's settings audit
(`docs/superpowers/settings-audit-2026-12-17.md`): one global measurement setting with an option to
show both systems, and the gym-day preferences synced to the account instead of kept per phone.
Display and input only: **no stored value changes unit or meaning.**

**Who builds what (PM):** App 2 builds the app's Settings rows and the sync (§2). App 1 builds every
app screen that shows a unit, as a thin layer over §3's shared module with no rules of its own. Site
builds the web. Security and QA 3 review.

## 1. What syncs, and where

| Setting | Field | Values | Default | Notes |
|---|---|---|---|---|
| Measurement system | profile **`units`** (exists) | `imperial` \| `metric` | `imperial` | The one system for everything shown (§3). Not renamed: every app and the web already read it |
| Show both | `preferences.showBothUnits` | boolean | `false` | Adds the other system in brackets (§3) |
| Theme | profile **`theme`** (exists) | `dark` \| `light` \| `system` | `dark` | Unchanged. #864 made the app write it; this contract only records that it's the synced value |
| Gym-day layout | `preferences.gymDayLayout` | `list` \| `one-at-a-time` \| `swipe` | not set (§2); shown as **`swipe`** (§4) | Replaces the device's Workout layout and One exercise at a time (§4) |
| Warm-up sets | `preferences.warmupSets` | `auto` \| `off` | not set (§2) | Device `gym.warmupSets` |
| Vibrate on a ticked set | `preferences.tickVibrate` | boolean | not set (§2) | Device `gym.tickVibrate` |
| Music buttons | `preferences.musicButtons` | boolean | not set (§2) | Device `gym.musicButtons` |
| Check-in line | `preferences.checkInLine` | boolean | not set (§2) | Device `gym.checkInReminder`. The check-in method stays per gym |
| Steps target | profile `stepsTarget` (exists) | 0–100,000 or `null` | as today | Editable in the app too (§6) |
| Time zone | profile `timezone` (exists) | as today | as today | Editable in the app too (§6) |

**Stays on the device (PM):** reminders, notice alerts, water containers, the body figure, progress
photos and everything Health Connect. They aren't in `preferences`, and the server refuses them
there (§2).

**Stays contextual (unchanged):** a gym's plates and their unit, a plan's start-weight unit, a set's
`unit`, added lifts, GPS per workout type, per-app Claude levels and the recipes sort.

## 2. `preferences` on the profile

- **Shape:** a strict object, every key optional. A key that's left out is **not set**: the app keeps
  that preference's device value. `{}` is the default, and the profile always answers the object.
- **`PATCH /api/me/profile { preferences: { … } }` merges by key** (PM on #872). A device sends only
  the keys the user changed. `null` for a key clears it back to not set. An unknown key, a wrong type
  or a value outside the list is a **400** (as for every profile field). Sending `preferences: null`
  is a 400; clear keys one by one.
  - **Atomic:** the merge reads and writes the stored object **under the owner's lock** (the one the
    profile's other writes take), so two PATCHes to different keys, at the same moment from two
    devices, both land. The last write to a key wins.
  - **Per-key times:** the server keeps **`preferencesUpdatedAt`**, `{ key: ISO time }`, set to the
    server's time for each key a PATCH writes or clears. The profile answers it; it's read-only
    (a PATCH that sends it is a 400; a PUT ignores it).
  - **The answer is the truth:** the PATCH answers the whole profile, with the **merged**
    `preferences` and `preferencesUpdatedAt`. The app adopts that answer for every key, replacing its
    local copy, so a key another device changed in the meantime shows at once.
- **The answer is read leniently** (App 2 and QA 3 on #894): the shared `Profile` schema reads
  `preferences` as a loose object, unknown keys kept and a value off a list read as not set, and
  `preferencesUpdatedAt` as any strings. So a key or value a later server adds never fails an older
  app's parse of the whole profile (it parses the profile before every profile write). Input stays
  strict: an unknown key or an off-list value in a write is still a 400.
- **The app sends `preferences` only through `PATCH`, never in a `PUT`** (App 2 on #872: its offline
  flush is a GET, then a whole PUT, which would replace the object). **A `PUT` that leaves
  `preferences` out keeps it**, like `waterGoalMl`, so neither the app's PUT nor an older app ever
  wipes it. A `PUT` that sends it replaces the object; no client does that.
- **No migration, and only what the user chose moves** (QA 3 and PM on #872). Existing rows read `{}`.
  - **Touched keys:** the app tracks, per preference, whether **the user set it on this device**
    (a "touched" flag beside the value). A default the user never changed is **untouched** and is
    **never uploaded**.
  - **Phones that already exist:** when the app first runs with this, it marks a device value
    touched **only if it differs from today's default** (§1, §4). An untouched phone so never
    overwrites another phone's real choice.
  - **The first sync:** on its first profile read with `preferences` present, the app PATCHes each
    **touched** key that the server has **not set**. A key the server already has wins over an
    untouched device value, and the app adopts it. A touched device value against a key the server
    already has: the newer wins, by the device's touched time against `preferencesUpdatedAt`.
  - **Values set before this release have no touched time** (App 2): they count as older than any
    server time. So a key the server already has wins over them, and they upload only where the
    server hasn't set the key. From this release on, the app stamps the time whenever the user
    changes a value.
  - **Clocks** (QA 3 on #872): "newer wins" compares the phone's touched time with the server's
    `preferencesUpdatedAt`, so a phone clock minutes off can pick the wrong side. Only a skewed
    phone, on its first sync, with the same key touched on both sides, can hit it, once. Accepted
    for v1.
  - Afterwards every change is a touched key, sent as its own PATCH.
- **Offline:** a preference change queues its own PATCH of the changed key, replayed in order; the
  answer replaces the local copy as above.
- **Stored** as a JSON column of at most these keys (well under 1 KB); never logged.

## 3. Units: one system, and "Show both"

**The rule (QA 1 §3.4):** the system is profile `units`; with no profile loaded yet, `imperial`, the
server's default. Every fallback in the app and the web uses this one rule.

**Shared formatting (`shared/units.ts`).** The phone and the web format from one module, so the
two can't drift (as with `moveUpLabel`). Pure, with no Node or RN imports. It exports (Site on #872):
- **`measureParts(kind, value, { units, showBoth, storedUnit? }) → { main: string; other: string | null }`**:
  the figure in the user's system and, when it's shown, the other one, without brackets. Dense
  tables put `other` on a muted second line; charts put `main`'s unit on the axis.
- **`formatMeasure(kind, value, opts) → string`**: `main`, then ` (other)` when there is one. Built on
  `measureParts`, so the two never disagree.
- **`toSystem(kind, value, units, storedUnit?) → number`**: the number in the user's system, rounded
  as `main` is, for axes and sorting.
- **`unitLabel(kind, units) → string`**: `'lb'`, `'kg'`, `'in'`, `'cm'`, `'fl oz'`, `'ml'`, `'mi'`,
  `'km'` and the rest, as `main` writes them.
- **`measureSpoken(kind, value, opts) → string`** (App 1): the same figures in words, for screen
  readers and the web's labels: "45 pounds, 20.4 kilograms", "5 feet 6 inches", "64 fluid ounces".
  Never an abbreviation and never brackets; singular for exactly 1 ("1 pound"). The connector's `say`
  uses the same words (§5).
- **`storedFirst: true`** (App 1), for kind `lift` only: the stored figure becomes `main` and the
  system figure `other`. The open gym card uses it (below); every other place leaves it off.
- The existing converters (`kgToLb`, `lbToKg`) stay as they are.

**Volume units are US:** "fl oz" is the US fluid ounce (29.5735 ml), as the app's water already uses
(QA 3).

| Kind | Stored as | Shown, imperial | Shown, metric | Show both adds |
|---|---|---|---|---|
| Body weight, goal | kg | lb, 1 decimal | kg, 1 decimal | the other, 1 decimal: "150.0 lb (68.0 kg)" |
| Height | cm | ft and in: total inches rounded first, then split (182.8 cm is 72 in, "6 ft 0 in", never "5 ft 12 in") | cm, whole | "5 ft 6 in (168 cm)" |
| Water | ml | fl oz, whole | ml under 1 L, then L to 1 decimal | "64 fl oz (1.9 L)" |
| Distance | m | mi, 2 decimals | km, 2 decimals | "3.10 mi (4.99 km)" |
| Food amount with a `unit` of g, oz, ml or fl oz | as logged | as logged | as logged | the other, 1 decimal: "100 g (3.5 oz)". A portion's free text is never rewritten |
| Calories, protein grams | kcal, g | unchanged | unchanged | nothing |
| **Lift weight** | the set's `weight` + `unit` | lb | kg | see below |
| **Plates** | the gym's plate unit | the gym's unit | the gym's unit | the other, 1 decimal |

**Lift weights (PM: they keep their stored unit; display follows the system).** The rules below are
for every read-only place (history, the review, progress, the Move card, the web, Claude). **The open
gym card's entry rows are the exception** (App 1): the set rows, the weight field, the stepper, the
weight and plates sheets and the warm-up ramp show **the stored figure first**, then the system
figure in brackets when the units differ or Show both is on: "45 lb (20.4 kg)". There the user types
and steps in the stored unit, so the first number is the one they enter.
- The figure shown first is in the user's system, converted from the set's stored unit and rounded to
  1 decimal (whole when it's whole).
- **When the set's stored unit differs from the system, its stored figure is always shown too**,
  whatever Show both says: "20.4 kg (45 lb)". The stored figure is what's on the bar or the
  dumbbell, and the weight-basis and plate math use it.
- With Show both on, every lift weight shows both, the stored figure included.
- **Entry stays in the set's stored unit**, labelled, so typing never rounds a stored weight: a set
  logged in lb takes lb. A new lift with no history starts in the system's unit (today's rule).
- Weight-basis rules (one dumbbell, the bar's total, the pin, plates only) are unchanged.

**Plates** show in the gym's plate unit first, always, and gain the other only with Show both. So
do a gym's **other equipment weights** (App 1): the heaviest dumbbells and the bar weight in the
equipment editor (kind `equipment`).

**Body measurements** (kind `bodyLength`: waist, hips and the rest), stored in cm: in or cm to 1
decimal, and Show both adds the other to 1 decimal: "32.0 in (81.3 cm)".

**Pace and speed** from GPS (kinds `pace` and `speed`): **in the system's unit only** ("9:12 /mi",
"14.2 mph"; "/km", "km/h"). Show both adds nothing, since a pace in brackets is hard to read.

**Derived lift figures** (Site on #872): e1RM, best set, block against block and the like, which can
mix sets stored in lb and kg. Each set is converted to the user's system first, then the figure is
computed and rounded like a lift weight. **There's no stored figure** to show beside it, since none
exists; Show both adds the other system in brackets, as for body weight.
- **`volume`** (load × reps, summed) is its own kind: whole numbers in the system's unit ("12,450 lb"),
  and Show both adds the other, whole ("12,450 lb (5,647 kg)").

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

**The default is `swipe`** (owner decision, 2026-12-17): with `gymDayLayout` not set, the app shows
Swipe. Explicit choices are kept:
- **`gymDayLayout` is touched when either old key is stored** (App 2 on #882), not when the values
  differ from a default: the device writes `gym.workoutLayout` only when the user picks a layout in
  Settings, and `gym.onePage` only when they change it. So an explicit List with One at a time on
  (the old defaults' values) still counts as the user's choice;
- a touched phone maps its values by the table above, an unstored key at its old default (List, On),
  and uploads the result once (§2's first upload): a stored `list` uploads `one-at-a-time`, or `list`
  with `gym.onePage` off. The user keeps their layout;
- a phone with neither key stored is untouched: it uploads nothing and shows Swipe, the new default.

The app maps its device values once (§2's first upload), then shows one row with three choices.
The unfolded screen ignores it as today.

## 5. Claude's connector

- **Spoken answers never say both systems** (PM, 2026-12-18). Show both is visual only: reading two
  units aloud mid-set is noise. A spoken figure is in one unit:
  - **a lift weight in its stored unit**, what's on the bar or the dumbbell ("8 at 45 pounds"),
    whatever the user's system;
  - **everything else in the user's system** (`units`).
- **Where the connector speaks today:** live gym (`mcp-live`) and past-set edits (`mcp-past-sets`) are
  the only `say` texts with a measure. Past-set edits already speak each set's stored unit. Live gym
  speaks the live snapshot's one `units`, since the snapshot carries no unit per lift; a per-lift unit
  in the snapshot is its own contract change (live gym, next), after which live gym speaks each lift's
  own unit too.
- **With that live-gym change (not yet built): a weight said in another unit.** When a spoken
  `log_set` or `set_next_weight` weight is in a unit other than the lift's, the phone converts it to
  the lift's unit and snaps it to the lift's plates or steps, as the card does, so a lift's sets stay
  in one unit (App 1, PM). The answer says both figures once, so a mismatch is heard rather than
  silent: "20 kilograms, that's about 44 pounds". The exact stored figure follows in the next answer,
  once the phone has applied it ("Logged as 45 pounds"); the server can't know it sooner, since the
  phone snaps to the lift's plates. When the units match, it says the one figure. The full rule is
  `mcp-live-gym.md` §2a.
  Today's answers say the snapshot's `units` only.
- **Claude's own written sentences** may follow `showBothUnits`, since text on a screen is visual.
- **The numbers in answers don't change.** Fields like `weightKg`, a set's `weight` and `unit`, and
  `units` stay as they are, so no tool's output shape changes. An answer that already has `units`
  gains **`showBothUnits`** (boolean) beside it, so Claude can phrase its own sentences the same way.
- The live voice snapshot's `units` already follows the profile. It doesn't gain `showBothUnits`:
  speech never says both (above).
- **Tools read `showBothUnits` alone** (Security on #894): the connector's profile reader derives it
  from the stored preferences. The `preferences` object itself is never readable through it, so a
  later key can't reach a tool by accident.
- Not readable or writable as a setting through the connector: no tool changes preferences.

## 6. Steps target and time zone in the app

Both are already profile fields the web edits; the app gains the rows.
- **Steps target, set by hand:** allowed. A `PATCH { stepsTarget }` from Settings is a change like
  any other: it sets `stepsChangedWeekOf` (so that week's automatic change isn't applied on top), and
  the ramp carries on from the new value up to `stepRampCap`. Range 0–100,000, as the web.
  - **Above the cap, it stands** (App 2): it isn't clamped. The ramp holds at or above its cap, as
    profile.md already says, so it never raises a hand-set target further; lowering it is the user's
    own change or the step-back offer.
- **Time zone:** a `PATCH { timezone }`. The server accepts what it accepts today: a zone name its
  runtime knows (`America/Chicago`, `UTC`, `Etc/GMT+5`; the profile's `TimeZone`). **The app sends an
  IANA name only**, from the device's zone list, never an offset like `+05:00` (App 2). It applies
  from the next entry: stored entries keep their `localDate`, and nothing is recomputed. The app
  offers the device's current zone first.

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
- **PATCH merges by key**, under the owner's lock. Tests:
  - two PATCHes to different keys both stick, sent **at the same moment** (concurrent requests);
  - each PATCH answers the merged object, and `preferencesUpdatedAt` moves for the keys it wrote only;
  - `preferencesUpdatedAt` is read-only (400 on PATCH, ignored on PUT);
  - `null` clears one key and leaves the rest;
  - an unknown key, a device-only key (`reminders`, `bodyFigure`), a wrong type or a value off the
    list is a 400, and `preferences: null` is a 400;
  - a `PUT` that leaves it out keeps it, and one that sends it replaces it;
  - the profile always answers the object, `{}` when empty;
  - `app-config` answers `preferences: true`.
- **Shared formatter vectors:** each kind in §3 in both systems, with and without Show both, at the
  rounding edges (0.05 kg, 0.5 in, 999 and 1,000 ml); the height carry (182.8 cm → "6 ft 0 in"); US fl
  oz; a lift in lb with the system metric, with Show both off and on; plates in the gym's unit;
  calories unchanged; one e1RM from a lb set and a kg set, and a volume, each with Show both off and
  on; `measureParts`, `toSystem` and `unitLabel` agreeing with `formatMeasure` for every vector;
  `storedFirst` for a lift in each order; `measureSpoken` for each kind, with 1 singular;
  `bodyLength`, `equipment`, and `pace`/`speed` unchanged by Show both.
- **Connector:** `say` for a weight in each system and with Show both; `showBothUnits` beside `units`
  in the answers that have `units`, and no other field changed. **Old answers still parse** (QA 3):
  each changed tool's answer, with `showBothUnits` removed, equals the answer from before this change
  for the same data, and parses with the tool's previous output schema.
- **Steps target:** a hand PATCH sets `stepsChangedWeekOf`, and the ramp raises from it. **Time
  zone:** a PATCH doesn't move a stored entry's `localDate`.

## 9. Design review

1. **Two phones offline**, each changing a different preference: both land (per-key merge). The same
   key on both: the later write wins, as for every profile field.
2. **First upload from two phones:** only touched keys move. An untouched phone never overwrites a
   touched choice. Two phones that both touched a key: the newer change wins, by time. One phone's
   choice changes, once, to the other's. Accepted: it's the point of syncing.
3. **Older apps** never see the new keys and never lose them.
4. **Abuse:** a closed set of keys and values in a small object; nothing free text.
5. **Privacy:** preferences only, not health data beyond what `units` already says; never logged,
   and not exported until the export exists (that PR adds them).
6. **Visible changes the switch makes** (App 1; QA should expect them): height reads "5 ft 3 in"
   rather than "5′ 3″", and metric height is whole cm rather than 1 decimal; water reads "fl oz"
   rather than "oz", and metric over 1 L reads "1.9 L"; outside the open card, a lift logged in the
   other unit shows the converted figure first. Imperial water is whole fl oz, so a container set at
   8.5 oz reads "9 fl oz" (App 1 on #896). An untouched phone's gym day opens in Swipe (QA 3 on
   #882).
