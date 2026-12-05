# Starting targets, version 2 (1.7)

The owner chose new starting targets (Research's
[`../reference/targets-check.md`](../reference/targets-check.md), #497):
- **calories:** Mifflin–St Jeor × **1.4** − 500 (was × 1.2);
- **protein:** **2.0 g per kg of goal weight** (was 0.8 g per lb).

The floors and the 500 kcal deficit are unchanged. This contract is the shared formula, how existing
users keep their numbers until they accept the new ones, and what App 2's **"Update my targets?"**
offer writes. The rules today are [`profile.md`](profile.md) "Starting targets".

## 1. The two versions

| | Version 1 (today) | Version 2 |
|---|---|---|
| BMR | `10 × weightKg + 6.25 × heightCm − 5 × age + BMR_CONSTANT[formulaBasis]` | the same |
| TDEE | BMR × **1.2** | BMR × **1.4** |
| Calories | max(TDEE − 500, the basis's floor), rounded to 10 | the same rule |
| Protein | **0.8 g per lb** of goal weight, rounded to 5 | **2.0 g per kg** of goal weight, rounded to 5 |
| "Protein day" | 85% of protein, rounded down to 5 | the same |

- **Still a constant.** × 1.4 is a fixed factor, not the activity answer: `activityLevel` ("your usual
  day") stays context only.
- **The floors are unchanged:** 1,500 male, 1,200 female, 1,350 average. They're product-safety
  floors, not physiological limits.
- **The week-4 adaptive target is unchanged.** Its offers start from the current target. The
  "eat about 200 more" offer is capped at the TDEE, so for a version-2 user the cap is × 1.4.

**A synthetic example** (unlike any real user): female basis, 45, 165 cm, 68 kg, goal 60 kg.
Version 1: 1,200 kcal (the floor) and 105 g. Version 2: 1,360 kcal and 120 g.

## 2. The stored version: `targetsVersion`

Targets are computed live from the profile on every device and on the connector, unless the user
set an override (`calorieTarget`, `proteinTargetG`). Changing the formula in place would silently
change every existing user's numbers when the app updates. So the profile stores which version
applies:

| Field | Type | Rules |
|---|---|---|
| `targetsVersion` | `1`, `2`, or `null` | `null` and absent mean **1**. Any other value is 400 |

- **New users:** setup sends `targetsVersion: 2`, and only when the server has no profile yet. An
  existing account that signs in on a new device skips setup, and any future re-setup screen must
  not upgrade anyone without the offer.
- **Existing users** keep version 1 until they accept the offer (§3).
- **Omit keeps:** a `PUT /api/me/profile` that leaves it out keeps the stored value, like
  `waterGoalMl`, so an older app's `PUT` never resets it. A `PUT` that sends it, `null` included,
  sets it. `PATCH` changes it like any field.
- **The app sends it only when a change carries it.** The app's profile writes go through the
  offline profile patch (`state/profilePatch.ts`): it fetches the profile, merges the queued change
  over it and sends one whole `PUT`. **`profileInputOf` must not copy `targetsVersion` from the
  fetched profile.** Otherwise a device that fetched `null` before another device's update landed
  would send `null` and put the user back on version 1. Omit-keeps protects only a `PUT` that
  leaves the field out.
- **The profile always answers it**, `null` until set.
- **No migration.** Existing rows read `null`, which is version 1.

## 3. "Update my targets?" (App 2)

- **Shown once** to a user on version 1. It shows the current numbers next to version 2's.
- **"Update"** queues one offline profile patch, sent by the usual `PUT` (§2):
  - `targetsVersion: 2`;
  - `calorieTarget: null` and `proteinTargetG: null` **only if** the user agrees to drop an override.
    A user who set their own target keeps it unless they choose otherwise.

  One write means another device sees the whole change at once, and it works offline.
- **"Not now"** sends nothing. The app remembers locally that it asked.
- **Copy:** the health copy guide (#491) applies: "estimated", and nothing the user didn't choose.
  Version 2 is "an estimate the app tunes after 4 weeks".

## 4. Shared and server

- **`computeTargets(p, asOf)`:** `TargetInput` gains `targetsVersion?: 1 | 2 | null`. Absent or
  `null` computes version 1, so every caller is unchanged until it passes the profile's value.
  `Targets` is unchanged.
- **Named constants:** `ACTIVITY_FACTOR` (`{ 1: 1.2, 2: 1.4 }`) replaces `STARTING_ACTIVITY_FACTOR`,
  and protein gets one constant per version. `CALORIE_FLOOR` and the deficit are unchanged.
- **The callers that pass it:**
  - the connector's `userSetup` (`mcp-tools/common.ts`), so Claude sees the same targets as the app;
  - the app's `dailyTargets`, the setup reveal, Settings' app info and the check-in's `tdee`.
- **The schemas:** `ProfileBase` gains `targetsVersion` as the literals `1` or `2`, or `null` (no
  coerced or ranged number), so `PUT` and `PATCH` both accept it. The server's `PUT` copies only
  that field for omit-keeps.
- **Doc comments** that name version 1's numbers (`ProfileBase.activityLevel`, `Targets.proteinG`)
  are updated.

## 5. Older apps and servers

- **Older apps (1.3 to 1.6)** don't know `targetsVersion` and always compute version 1.
  - A version-2 user who opens an older app sees version 1's lower numbers there. That's acceptable:
    the owner uses the current app, and nothing is written back.
  - Their setup `PUT` leaves the field out, which keeps it (§2).
- **Older servers:** their `PUT` drops `targetsVersion` silently and answers a profile without it,
  so the app would believe it saved version 2; their `PATCH` refuses it (400). So the app sends
  `targetsVersion` **only when** the server announces `targetsVersion: true` (§6). Without the flag
  it doesn't offer the update and sets new users up on version 1.

## 6. Compatibility

- **Announced:** `GET /api/app-config` answers **`targetsVersion: true`**, a literal `true`
  (COMMON §3).
- **Additive:** one nullable profile field. Export includes it with the profile; account deletion
  removes it with the profile.

## 7. The tests

- **Shared:**
  - version 1's numbers are unchanged (the existing fixtures);
  - version 2 with fixtures: each basis, the floor reached, and protein rounding;
  - absent and `null` compute version 1.
- **Server:**
  - `targetsVersion` stored and returned by `PUT` and `PATCH`; `3`, `0`, `1.5` and `"2"` are 400;
  - a `PUT` that leaves it out keeps it: a `PUT` with `2`, then one shaped like 1.6's
    `profileInputOf`, still answers `2`;
  - a `PUT` with `null` clears it, and so does `PATCH { targetsVersion: null }`;
  - the connector's targets follow the stored version, with and without overrides;
  - `targetsVersion: true` in app-config.

## 8. Order

1. This contract, with QA 3 and Security.
2. **Shared:** `computeTargets` with both versions, and `targetsVersion` on the profile schemas.
3. **Server:** omit-keeps on `PUT`, the connector, the flag and the tests in §7.
4. **The app** (App 2), against step 3: setup on version 2, the offer, and passing the version to
   every caller in §4.

## 9. Design review

1. **What the server can't tell apart:** a user who chose to stay on version 1 from one who hasn't
   seen the offer. It doesn't need to: the app remembers whether it asked.
2. **Older apps:** unaffected. They compute version 1, drop the field when they pull, and their
   `PUT` leaves it out, which keeps it.
3. **Offline:** "Update" is a queued offline profile patch, sent by the usual `PUT`; targets are
   computed on the phone, so nothing waits on the server.
4. **Abuse:** one small enum, validated on write. It changes only the user's own computed targets,
   still never below the floor.
5. **Privacy:** no new health data. The version says which formula applies, not anything about the
   body. Nothing is logged, and the formula basis is still never returned by the connector or sent
   to a model.
