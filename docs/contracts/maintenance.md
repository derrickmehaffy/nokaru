# Maintenance mode, "keep my weight steady": contract (#958)

**Status: draft.** Owner: the Server session (shared rules, profile, connector). The app half
(setup, Settings, check-in copy) is App 2's. The PM approved the design (2026-12-20; the shared
notes, `server-958-maintenance-design.md`). Research checked the numbers (Stevens 2006, Wing 2006
STOP Regain, Hall 2011; via the PM): keep the ±1.5 kg band and the 3 kg restart point, and space
nudges 4 weeks apart. They're named constants, easy to change.

## 1. The profile fields (additive)

| Field | Type | Meaning |
|---|---|---|
| `goal` | `'lose' \| 'maintain'`, or absent | the user's goal. Absent or null reads as `'lose'`, so every existing row and older app is unchanged |
| `maintainWeightKg` | a weight in kg, or null | the steady band's centre. Set whenever `goal` becomes `'maintain'` |
| `maintainSince` | LocalDate, or null | **server-set** on each switch to `'maintain'`: today in the profile's `timezone` (UTC when unset), as the day-boundary rules use. Cleared on a switch back. Not writable: a PATCH that sends it is 400, as any unknown key is |

- **The centre** is the **current weight trend** when the user switches: at setup ("Keep my weight
  steady") or from the check-in's offer. It's not the start weight, which can be stale (PM). With
  no trend yet (fewer weigh-ins than the trend needs), the app sends its latest weigh-in, and the
  centre stays fixed until the user changes it. With no weigh-in at all (a new user at setup), it's
  the weight entered at setup.
- **`goalWeightKg` stays required in storage.** In maintain the **server mirrors it**: every write
  that leaves the profile in maintain with a `maintainWeightKg` sets `goalWeightKg` to the same
  value, whatever the client sent (QA 3 on #1048). The app hides it, so protein, progress, milestones, the connector and older apps'
  reads keep working. "Goal weight is optional" is the setup screen: it isn't asked when the user
  picks steady.
- **PATCH and PUT:**
  - `goal: 'maintain'` needs a `maintainWeightKg` (sent or stored), else 400
    `maintain_needs_weight`.
  - `goal: 'lose'` keeps `maintainWeightKg` (history), and the server clears `maintainSince`.
  - A field left out keeps it. A `goal` change is a recompute moment (§2).
- `PROFILE_FIELDS` and `PROFILE_READ_FIELDS` gain the three, so they're in `/api/me`, the export's
  `profile.json` and the sync.

## 2. Targets (`computeTargets`, shared)

- **`goal: 'maintain'`:** calories = round10(max(TDEE, the basis's floor)), so **no deficit**.
  Protein is from `goalWeightKg` (the centre), as today. Both targets versions.
- **`'lose'` or absent:** unchanged (the 500 kcal deficit).
- **Switching:** the app recomputes the starting target on a switch unless the user has a manual
  `calorieTarget`, the same rule as targets-v2.md §3.

## 3. The check-in (shared)

- **`goalCheckInDecision`** has these rules. **`checkInDecision`** stays exactly as it is, types
  included: its offers, options and reasons are unchanged, so a screen that reads it never meets a
  new kind.
- The app calls `goalCheckInDecision` only with `maintenanceGoal`, and with `goal: 'lose'` it
  decides as `checkInDecision` does (a test runs every existing check-in vector both ways). Its
  types are `GoalCheckInInput`, `GoalOfferOption`, `GoalNoOfferReason` and `GoalCheckInDecision`.

New inputs (`goal` is required in `GoalCheckInInput`; the rest are optional):

| Input | Meaning |
|---|---|
| `goal` | the profile's goal. Passing it (either value) opts in to this section |
| `maintainWeightKg` | the centre, in maintain |
| `prevTrendKg` | the trend at **`statsTo − 7` days, from the same series** as `trendKg` (App 2 on #1048), or null when the series has no value there. The app stores no trend per check-in, and a skipped week would break "the previous check-in", so it's a date, not a row. "2 in a row" compares this and `trendKg`, so the check-in stays stateless. Null is never "in a row": lose mode stays `atGoal`, maintain stays `steady` |
| `maintainSinceDay` | the tracking day of the switch to maintain (from `maintainSince`), or null. A switch made in Settings writes no check-in row, so the spacing rule (§3b) counts from it too |

The constants (`shared/checkin/constants.ts`):
- `MAINTAIN_BAND_KG = 1.5`;
- `MAINTAIN_STEP_KCAL = 100`;
- `MAINTAIN_RESTART_KG = 3`;
- `MAINTAIN_MAX_ABOVE_TDEE_KCAL = 300`: the most a nudge raises the target above the TDEE estimate;
- `MAINTAIN_NUDGE_SPACING_DAYS = 28`: at most one step per 4 weeks, so steps can't stack before the
  first takes effect (Research);
- the "2 in a row" rule.

Not in v1 (Research): a 150 kcal option, and scaling the band by body weight.

### 3a. Lose mode at goal: the offer to maintain

- The order of reasons is unchanged up to `atGoal`.
- With `goal` passed, and **both** `trendKg` and `prevTrendKg` at or below `goalWeightKg` (about
  two weeks at goal), the check-in answers `offer: { key: 'offer.maintain', options: [{ kind:
  'startMaintenance', newTarget, centreKg }] }`. `newTarget` is §2's maintain calories, and
  `centreKg` is `trendKg`, the centre accepting it sets (App 2: the numbers are in the option).
- Only one week at goal stays `atGoal` with no offer.
- **Never automatic.** A decline uses the existing decline cooldown (`declinedRecently`, 14 days),
  after which it's offered again while the trend stays at goal. Accepting is the app's switch (§1).
- **Medication mode:** no `startMaintenance` (a calorie change), so it stays `atGoal`.

### 3b. Maintain mode

- **Safety messages are unchanged** (a fast loss is still flagged), and so are reasons 1–5
  (`tooEarly`, `notEnoughData`, `safetyFirst`, `notEnoughLogging`, `changeTooRecent`,
  `declinedRecently`).
- **Spacing:** in maintain, `asOfDay` under `MAINTAIN_NUDGE_SPACING_DAYS` after the **later** of
  `lastTargetChangeDay` and `maintainSinceDay` is `changeTooRecent`. A step's effect shows only
  after weeks, so the next one waits. This **adds to** today's rule (the window must start after
  the last change); it doesn't replace it.
- **The fast-loss safety offer** (App 2 on #1048): in lose mode `safety.fast` offers +200 capped at
  TDEE. A maintain target already is TDEE, so the cap would offer no change. In maintain the cap
  is **TDEE + 200**, so the offer is always a real +200 (a vector covers it). Medication mode is
  unchanged (`safety.fast.med`, no offer).
- **No loss-rate reasons:** `onTrack`, `atGoal` and `offer.slow` don't apply.
- **In the band** (the trend within `MAINTAIN_BAND_KG` of the centre, or only one check-in outside
  it): `noOfferReason: 'steady'`.
- **Above the band on 2 check-ins in a row** (`trendKg` and `prevTrendKg` both above centre +
  band): `offer: { key: 'offer.steady', options }`. The options are:
  - `{ kind: 'decreaseKcal', newTarget, delta }`, by `MAINTAIN_STEP_KCAL`, never below the floor;
  - `{ kind: 'restartLoss', newTarget }` as well, when `trendKg` ≥ centre + `MAINTAIN_RESTART_KG`.
    That's switching back to `goal: 'lose'`, with the goal weight = the centre. `newTarget` is
    the lose-mode target (§2).

  No option left (at the floor, and no restart) is `noOptionLeft`.
- **Below the band on 2 in a row:** `offer.steady` with `{ kind: 'increaseKcal', newTarget, delta }`,
  up by `MAINTAIN_STEP_KCAL`, never above round10(TDEE) + `MAINTAIN_MAX_ABOVE_TDEE_KCAL` (300; QA 3
  on #1048). At that cap there's no option: `noOptionLeft`, with a vector. `increaseKcal` becomes
  an `OfferOption` kind.
- **Medication mode:** no calorie or goal option (as today's `decreaseKcal`). Outside the band,
  that leaves none: `noOptionLeft`. The safety messages still show.
- **`eatingDisorderSafe`** (#1049, the PM's decision, 2026-12-20): a new optional input on both
  check-in functions (left out, it's off). With it on, the check-in **never offers eating less,
  moving more to lose, or going back to losing**:
  - **Lose mode:** a slow week makes no `offer.slow` at all, a steps-only one included. Pushing
    more movement to make up for a stalled weight is the same risk. `atGoal`, `onTrack` and
    `offer.maintain` (a raise) are unchanged.
  - **Maintain mode:** above the band, no `decreaseKcal` and no `restartLoss`. Below the band,
    `increaseKcal` is unchanged.
  - **The reason** is `eatingDisorderSafe` in `goalCheckInDecision`, so the app can show a calm
    line. `checkInDecision`'s older types report `noOptionLeft` there, which today's app shows as
    no offer card.
  - **The safety messages**, the fast-loss +200 included, are unchanged.
  - Vectors v1.1 add the cases. A test runs every case with the setting on and proves nothing else
    changes.
- `contextTag` (a water-shift tag) holds an `offer.steady` as it holds `offer.slow`.

### 3c. Vectors

`tests/fixtures/checkin/maintenance-vectors.json` covers both modes, every reason and offer above,
the constants' edges (the band, the restart point, the 28-day spacing), and medication mode. App
2's tests read the same file.

## 4. The connector

- **Reads:**
  - `get_targets` answers `goal` (`'lose'` when absent), `maintainWeightKg`, `maintainSince` and
    `maintainBandKg`;
  - `get_today`'s targets line likewise;
  - `get_weights` adds `steadyBand: { lowKg, highKg }` in maintain.
- **No write tool in v1:** switching changes calorie targets. `set_goal` is #1047 (Later, for
  Security's ruling).

## 5. Gating and the app

- **Announced:** app-config `maintenanceGoal: true`. The app sends `goal` and
  `maintainWeightKg`, and passes the new check-in inputs, only then.
- **The app (App 2):**
  - setup and Settings get "Lose weight" or "Keep my weight steady";
  - steady copy variants with no loss-rate wording, which **never promise a quick effect**
    (Research): a step "may take a few weeks to show";
  - the check-in shows `offer.maintain`, `offer.steady` and `steady`;
  - progress shows the band in maintain.

## 6. Tests (the server PR)

- the profile fields: `maintainSince` server-set and cleared, `maintain_needs_weight`, omit keeps,
  `/api/me` and the export;
- `computeTargets` in maintain (no deficit, the floor, both versions);
- the check-in vectors (§3c), plus "left out, exactly as today" against the existing vectors;
- the connector reads;
- the `maintenanceGoal` app-config pin.

## 7. Design review

1. **What the server can't tell apart:** a real plateau from a slow week. That's why it waits for 2
   check-ins in a row, nudges by small steps, and never switches by itself.
2. **Older apps:** they never see the flag and never send `goal`, so they read as `'lose'`.
   `goalWeightKg` stays set.
3. **Offline:** the check-in is shared code on the phone. The switch syncs as a profile PATCH.
4. **Abuse:** profile fields the user already owns, bounded like the rest of the profile.
5. **Privacy:** health data, kept where the profile is. The connector reads only, at the areas it
   already needs.
