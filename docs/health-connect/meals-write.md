# Writing meals to Health Connect: findings and a proposal

**The question:** should Nokaru write each logged meal to Health Connect as a `NutritionRecord`, so other apps (Samsung Health, Google Health) see calories and protein eaten? What would it take, and what can go wrong? This is the nutrition counterpart of the workout write (exercise-write.md, #168); nokaru-opportunities.md #7 rated it low–medium.

**The short answer:**
- **It's technically simple:**
  - one `NutritionRecord` per meal, keyed by the meal's id, updated on edit and deleted on delete;
  - one new permission, `WRITE_NUTRITION`;
  - no reads.
- **The value is uncertain.**
  - **Google Health** reads nutrition from Health Connect (vendor-doc).
  - **Samsung Health** writes its own food log to Health Connect, but **no doc says it shows other apps' meals.** That needs a test on the owner's phone first.
- **The main risk is double counting.** Health Connect adds up nutrition from every app (only Activity and Sleep are de-duplicated). So someone who also logs food in another app would see doubled totals elsewhere. That makes it a **setting, off by default**.
- **Privacy:** a meal's text goes to Health Connect, where any app the user allows can read it. Offer the description as a separate opt-in, or leave it out.

Checked 2026-12-02. Labels:
- **vendor-doc:** Android, Samsung or Google documentation.
- **unverified:** a forum post, or something not stated in docs.
- **inference:** our own reasoning.

## 1. The record

| Piece | What Health Connect has | Label |
|---|---|---|
| Type | `NutritionRecord`, an interval record: start and end time with zone offsets, metadata, 41 optional nutrients, `name`, `mealType` | vendor-doc |
| Nutrients | `energy` (kcal), `protein`, `totalCarbohydrate`, `totalFat`, `sugar`, `dietaryFiber`, `sodium`, and others. All optional. Macros 0–100,000 g, micronutrients 0–100 g, energy 0–100,000 kcal | vendor-doc |
| Meal type | UNKNOWN, BREAKFAST, LUNCH, DINNER, SNACK. Nokaru's `slot` values map 1:1 | vendor-doc |
| Name | "Name for food or drink, provided by the user"; optional | vendor-doc |
| Metadata | `Metadata.manualEntry(clientRecordId, clientRecordVersion)`; a device is optional for manual entry | vendor-doc |
| Permissions | `WRITE_NUTRITION` (and `READ_NUTRITION`, which Nokaru wouldn't ask for); hydration is separate | vendor-doc |

**Nokaru's meal → the record** (inference, from the `meal-entry` schema and `shared/schemas.ts`):

| Nokaru | Health Connect |
|---|---|
| `clientId` | `clientRecordId` |
| `updatedAt` in ms | `clientRecordVersion`. Health Connect ignores a write unless the version is higher, so it must rise on every edit |
| `eatenAt`, with the zone offset in effect then (never UTC by default) | `startTime`; `endTime` = start + 1 minute, as in Google's example; no guidance on length was found |
| `calories`, `proteinG` | `energy`, `protein` |
| item `fatG`, `carbsG`, `sugarG`, `fibreG`, `sodiumMg`, summed when every item has them | `totalFat`, `totalCarbohydrate`, `sugar`, `dietaryFiber`, `sodium`. Left out when partial, so a missing value never reads as zero |
| `slot` | `mealType` |
| `description` | `name`, **only if the user opts in** (§4) |

## 2. Keeping it in step

| Event in Nokaru | Write | Label |
|---|---|---|
| A meal is logged and its estimate is **done** or **low** | Insert | inference |
| The estimate is **pending** | Wait | inference |
| The estimate **failed** (no numbers) | Never written | inference |
| An edit (by hand, a re-estimate or a Claude edit) | Insert again with a higher version (an upsert) | vendor-doc (the upsert rule) |
| A delete (tombstone) | `deleteRecords` by `clientRecordId`. Deleting a missing id fails, so guard it | vendor-doc |
| An undone delete | Insert again with a new, higher version | inference; **untested**: check in plan A that a re-insert after a delete isn't ignored |
| A meal logged elsewhere (the site or Claude) | Written the next time the app opens on the phone | inference |

- **When to write:** in the foreground after logging, plus a one-off WorkManager job, as Google's write guide suggests. Writes don't appear to need the background-read permission, but no page says so outright; test it.
- **Rate limits:** background limits are stricter, and the exact numbers aren't published. Write only what changed since the last sync, and resume after a failure rather than rewriting everything (vendor-doc).
- **Never read nutrition back.** Google says data read from Health Connect mustn't be written back. Nokaru is the logger, so it reads nothing here (vendor-doc; nokaru-opportunities.md).

## 3. Who would see it

| App | Reads other apps' nutrition? | Label |
|---|---|---|
| **Google Health** | Yes: "Nutrition (including Food, Meal type, Energy, and Macros)". Its help page also warns that one meal can arrive through several connections. | vendor-doc |
| **Samsung Health** | **Not documented.** Samsung lists Nutrition among the synced types and writes its own Food tracker entries to Health Connect, but says nothing about reading others'. Community threads report duplicates when MyFitnessPal is linked twice, which hints that it does read. | vendor-doc (writes); unverified (reads) |
| **Fitbit app** (older) | Didn't show Health Connect nutrition (a 2024–25 feature request); its status since the move to Google Health isn't checked | unverified |

**Double counting:** "Only the Activity and Sleep data types are deduped." Nutrition totals add every app together, so a meal logged in two apps counts twice in any app's total (vendor-doc). This is why the write should be an opt-in toggle.

## 4. Privacy and permissions

- **A meal's description can be personal.** Once written to Health Connect, any app the user lets read nutrition can see it. Options:
  - **(a)** never write `name`;
  - **(b)** a second opt-in, "Include meal descriptions" (recommended);
  - **(c)** always write it.

  Numbers and meal type alone are enough for totals.
- **Photos, notes, corrections and receipt details are never written** (inference; there's nowhere to put them anyway).
- **The first release write permission:** today the release manifest has **no `health.WRITE_` permission**, and the `withHealthPrivacyRationale` test enforces that. Adding `WRITE_NUTRITION` changes that rule, so it needs Security's review and an entry in `scripts/release/manifest-allowlist.json`. `WRITE_EXERCISE` (P4) is the other planned write.
- **Before it ships:**
  - a privacy-page line, live first: "If you turn on Share meals with Health Connect, Nokaru writes each meal's calories and nutrients (and, if you choose, its description) to Health Connect, where other apps you allow can read them";
  - a Play declaration update: "Nutrition and weight management", justified per type;
  - the permission audit updated.

  Play's policy approves "tracking nutrition" and forbids ads and selling data (vendor-doc).

## 5. Proposal

| Item | Value |
|---|---|
| **What the user sees** | Settings › Health Connect › **Share meals with Health Connect** (off), with **Include meal descriptions** (off) under it. Turning it on asks for `WRITE_NUTRITION` and offers to share the last 30 days. One line of copy: "Other apps that count food may show these meals twice if you log there too." |
| **Why** | Other apps that read nutrition (Google Health for certain, Samsung Health possibly) can show what was eaten next to activity. Nothing changes inside Nokaru. |
| **HC record types** | `NutritionRecord`, write only |
| **Permissions** | `WRITE_NUTRITION`, asked for when the toggle is turned on |
| **Owner sessions** | App 2 (the Health Connect wrapper in `hc.ts`, the setting, the sync), Site (the privacy line), Security (the first release write), the owner (the Play declaration) |
| **Size** | **S–M**: the mapping and sync are S; the setting, copy and backfill are S; tests use `FakeHealthConnectClient` |
| **Test first** | Owner checklist B, below, before building, to see whether Samsung Health shows the meals at all |

### Test before building (the owner's Fold; sessions never touch his phone)

**Status (PM, 2026-12-02): parked.**

There's no Nokaru build for this yet. The Toolbox is approved for the QA emulator only, never the phone, so the owner can't insert a test meal himself. The useful phone test waits for a dev build.

On the emulator, QA 1 can check the write with the Toolbox's "Read Health Record" (vendor-doc). Use the same setup and cleanup as exercise-write.md §3A. The PM confirmed that the owner's Toolbox approval covers this check, under the same conditions.

**With a dev build that writes meals:**
1. Log a meal in Nokaru. Does it appear in **Samsung Health › Food**, and in its daily calories?
2. Log the same food in Samsung Health too. Is the day's total doubled?
3. Edit the meal in Nokaru. Does Samsung update its copy or keep the old one?
4. Delete it. Does it disappear?
5. **Google Health,** if installed: repeat steps 1–4.

If step 1 fails, the main reason to build this is gone, and it stays a Google Health-only nicety.

## 6. Open questions for the PM, then the owner

1. **Build it at all?** I'd suggest only after step 1 above shows Samsung Health uses it, since the owner's phone runs Samsung Health.
2. **Descriptions:** option (b), a separate opt-in (recommended)?
3. **Backfill on first turn-on:** the last 30 days, or from now on?

## Sources (read 2026-12-02)

| Kind | Source |
|---|---|
| vendor-doc | Android reference: `NutritionRecord`, https://developer.android.com/reference/kotlin/androidx/health/connect/client/records/NutritionRecord · `MealType`, https://developer.android.com/reference/kotlin/androidx/health/connect/client/records/MealType · `HealthConnectClient` (`deleteRecords`), https://developer.android.com/reference/kotlin/androidx/health/connect/client/HealthConnectClient |
| vendor-doc | Android guides: data types and permissions, https://developer.android.com/health-and-fitness/guides/health-connect/plan/data-types · write data, https://developer.android.com/health-and-fitness/guides/health-connect/develop/write-data · metadata, https://developer.android.com/health-and-fitness/guides/health-connect/develop/metadata · sync data, https://developer.android.com/health-and-fitness/guides/health-connect/develop/sync-data · aggregate data (Activity and Sleep only), https://developer.android.com/health-and-fitness/guides/health-connect/develop/aggregate-data · rate limiting, https://developer.android.com/health-and-fitness/guides/health-connect/plan/rate-limiting · declare access, https://developer.android.com/health-and-fitness/guides/health-connect/publish/declare-access |
| vendor-doc | Google Play: health permissions policy, https://support.google.com/googleplay/android-developer/answer/12991134 · Google Health: data it reads from Health Connect, https://support.google.com/googlehealth/answer/14506680 · nutrition and duplicates, https://support.google.com/googlehealth/answer/14237210 |
| vendor-doc | Samsung Developer: Accessing Samsung Health data through Health Connect (2025-02-18), https://developer.samsung.com/health/blog/en/accessing-samsung-health-data-through-health-connect · Health Connect FAQ, https://developer.samsung.com/health/health-connect-faq.html |
| unverified | Samsung Community: duplicated nutrients with MyFitnessPal, https://r1.community.samsung.com/t5/samsung-health/samsung-health-nutrient-data-duplicated-sometimes-more/m-p/29272625 · Fitbit Community feature request, https://community.fitbit.com/t5/Product-Feedback/Allow-Fitbit-to-sync-weight-nutrition-and-glucose-from-Health-Connect/m-p/5661644 |
| internal | `server/src/api/meal-entry/content-types/meal-entry/schema.json`, `server/src/shared/schemas.ts` (`NUTRIENT_MAX`), `app/plugins/withHealthPrivacyRationale.js` and its test, `app/src/features/health/hc.ts`, [nokaru-opportunities.md](nokaru-opportunities.md) #7, [best-practices.md](best-practices.md), [permission-audit-2026-12.md](permission-audit-2026-12.md), [exercise-write.md](exercise-write.md) |
