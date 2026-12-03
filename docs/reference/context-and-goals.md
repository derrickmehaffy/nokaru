# Day tags, private health notes, goal choice and cycle tracking

**The question:** four backlog ideas give the check-in more context about the person using it:
- tags on a day that explain a stall;
- private health notes that add referral lines;
- a choice between losing weight and keeping it steady;
- reading period dates from Health Connect.

For each one: what does the app do today, what does the evidence say, and what should Nokaru show?

**What this isn't:** medical advice for any person. It describes what the app could show. Changes to anyone's targets are the owner's call. Every example uses synthetic figures.

**The short answer:**
- **1. Day tags (P15, merged with weigh-in context tags): build, in two steps.** Preset tags on a day. A few "water-shift" tags (creatine started, period, travel, salty meal, new medicine) hold back the slow-loss offer and add one plain line to the check-in. Leave statistical "this tag goes with that change" lines for later, or drop them: one person's weekly data is too noisy for them. Sensitive tags go in a new `day_tags` connector area that's off by default. **App 2 + Build: Server + Site, M.**
- **2. Private health notes: defer, until people other than the owner use the app.** When it's built, store as little as possible: a "My clinician guides my eating" switch (referral lines, no cut offers) and a "Hide my protein target" switch. Don't use a list of named conditions. **Build: Server + App 2 + Site, S–M, when it's built.**
- **3. Goal choice, lose or keep steady: build, with maintenance mode (approved for after 1.7).** What's left is small: the choice at setup, an optional goal weight, a steady band around today's weight, "steady" copy variants, and no staircase. **App 2 + Build: Server, S on top of maintenance mode.**
- **4. Cycle tracking from Health Connect: defer.**
  - The owner doesn't need it.
  - Play treats reproductive data with "heightened scrutiny".
  - The data is sensitive in the US since 2022.
  - The manual "Period" day tag (idea 1) covers the check-in need with no new permission.
  - If it's ever built, it should be read on the phone only, never synced. **App 2 + Site, M.**

Checked 2026-12-03 against origin/main at `ac3eb2e0`. Labels:
- **peer-reviewed:** a meta-analysis, RCT, cohort and so on, mostly from PubMed abstracts.
- **guideline:** a professional society or agency.
- **vendor-doc:** an app's or platform's help page, blog or policy page.
- **store-listing:** an app store listing.
- **community:** a forum, third-party guide or reviewer.
- **review:** Nokaru's earlier private research ("review (private research NN)").
- **internal:** Nokaru code or docs on origin/main.
- **inference:** our own reasoning.
- **unverified:** a search snippet or secondary source we couldn't check.
- **not collected:** a page we couldn't read.

Related briefs, linked rather than repeated: [weight-trend.md](weight-trend.md) (noise, the cycle, glycogen and sodium), [goal-and-maintenance.md](goal-and-maintenance.md) (#525), [health-copy.md](health-copy.md), [coming-back.md](coming-back.md), [stalled-progress.md](stalled-progress.md), [feature-gap-2026-12.md](feature-gap-2026-12.md) §P15, [permission-audit-2026-12.md](../health-connect/permission-audit-2026-12.md), [api.md §11](../health-connect/api.md#11-play-policy-and-declarations), [nokaru-opportunities.md](../health-connect/nokaru-opportunities.md).

---

## 1. Day tags linked to the trend (P15, with context tags on weigh-ins)

### The question and the short answer
- **The question:**
  - Should a user be able to tag a day (creatine, new medicine, travel, salty meal, late meal, alcohol, short night, sore, period)?
  - Should a tag hold back the "eat less" offer?
  - Should the check-in say something when a tag lines up with a change?
- **Short answer: build, in two steps.**
  - **Step 1:** preset tags, the offer hold for water-shift tags, and one fixed explanatory line.
  - **Step 2, optional and later:** a descriptive "pattern" line, only when there's enough data.
  - The two backlog entries become one feature: a tag belongs to a **day**, not to a weigh-in. Most tags (late meal, travel) describe the day before a weigh-in, and a day can have no weigh-in.

### What the app does today
- **No tags anywhere** (internal):
  - `weight-entry` stores `localDate`, `measuredAt`, `weightKg`, `source`, `externalId` and the connector fields, with no note or tag;
  - there's no `day-tag` type in `server/src/api/`;
  - the closest type is `day-off`, which has a free-text `note`.
- **The check-in decision** (`server/src/shared/checkin/decision.ts`, `checkInDecision`):
  - The safety messages always run first (fast loss, the doctor line, low intake).
  - Then the first matching reason stops the offer: `tooEarly`/`notEnoughData`, `safetyFirst`, `notEnoughLogging`, `changeTooRecent`, `declinedRecently` (14 days), `onTrack` (≥ 0.25%/week), `atGoal` (#529, #540), `noOptionLeft`.
  - Otherwise the slow offer: −150 kcal (never in medication mode) or +3,000 steps (only when the ramp holds).
  - **No input describes context.** A water-weight bump in the 3-week window looks the same as a real stall.
- **The rate** is a least-squares slope of raw weigh-ins over the window (weight-trend.md §1). The trend line is a 10% EMA.
- **Synthetic example** (inference, least-squares over 21 days):
  - Someone at 70 kg loses a steady 0.25 kg a week, about **0.36%/week**, so the check-in says "on track".
  - Add a **+0.45 kg period bump** over the last 5 days, and the slope reads **0.12%/week**, which gets the slow offer.
  - Add instead **+0.86 kg from creatine** started in week 2, building up over 3–4 weeks as the evidence describes, and the slope reads a loss of only about **0.07%/week**, far below on track, so the slow offer fires again. (If the whole 0.86 kg arrived at once, the window would read as a gain.)
- **The offer is only an offer** ("offers, never automatic"). That's why the weigh-in tags were rejected for v1 (spec decision memo item 23, 2026-11-28). The harm is a wrong suggestion, not a wrong change.

### Evidence it helps
| Finding | Label |
|---|---|
| Creatine raises total body mass by about **0.86 kg** (143 RCTs) and 0.89 kg (61 trials). Total body water rises. With 3–5 g/day it builds up over about 3–4 weeks. | peer-reviewed (Pashayee-Khamene 2024; Ashtary-Larky 2025; Powers 2003), via review (private research 08) |
| With Nokaru's smoothing, that shows up as a 2–3 week "stall" that could trigger the slow offer | review (private research 08), inference |
| Weight was about **0.45 kg higher during menstruation** than in the first week of the cycle, tracking extracellular water (42 women, measured twice a week) | peer-reviewed (Kanellakis 2023) |
| Self-reported fluid retention peaked on the first day of flow and was lowest mid-follicular (62 women, 765 cycles, daily diaries) | peer-reviewed (White 2011) |
| Glycogen holds water, so carbohydrate-heavy days move the scale. High salt didn't raise body mass in one metabolic-ward trial, so the **sodium evidence is mixed**. | peer-reviewed (Kreitzman 1992; Heer 2000), via weight-trend.md |
| Morning weight varies about 0.5 kg day to day, with a weekly rhythm (highest Monday) | peer-reviewed (Cheuvront 2004; Orsama 2014), via weight-trend.md |
| Weight rose about 1.35% over Christmas, part of it lasting | peer-reviewed (Helander 2016, letter), via weight-trend.md |
| No trial found that tests whether tagging context in a diet app changes outcomes | not found |
| A single person's weekly data can't separate a tag's effect from noise and other habits. Even WHOOP's monthly analysis warns that unlogged behaviours may confound its estimates. | vendor-doc (WHOOP), inference |

**Confidence:** **strong** for the size of the creatine shift; **moderate** for the cycle (one small cohort, plus self-report); **weak or mixed** for sodium, travel and late meals; **none** for "tags improve results". The case for step 1 rests on avoiding a wrong offer, not on an outcome benefit.

### What comparable apps do
- **WHOOP Journal** (vendor-doc, WHOOP Locker, read 2026-12-03): the user logs daily behaviours (the count differs by page, from 140+ to 300+) and sees their estimated effect on Recovery. Its own advice is to track at most about 10 at a time. Monthly reports note that unlogged behaviours may confound the estimates.
- **Oura Tags** (vendor-doc, Oura support "Using Tags", read 2026-12-03): preset and custom tags (up to 32 characters) from the Today tab, with a start time and an optional end time. Deleting a custom tag deletes it from past entries too.
- **Garmin Lifestyle Logging** (vendor-doc, Garmin manual, read 2026-12-03): a daily behaviour journal with 4-week and 12-week reports against sleep score, overnight HRV and stress. Reviewers found the insights slow to appear, and noted correlation isn't causation (community, the5krunner and DC Rainmaker, 2025).
- **Avatar Nutrition** (vendor-doc, read 2026-12-03): at check-in, the user can flag their period, which tells the system the weight is temporarily raised. This is the closest match to the "hold the offer" idea.
- **MacroFactor** (vendor-doc, "Track your period"): period logging is "for personal reference" today. Its trend weight absorbs day-to-day swings. It doesn't say it holds adjustments (unverified beyond the snippet).

### Permissions
- **None.** Tags are typed by the user. Nothing comes from Health Connect.
- **Play:**
  - no Health apps declaration change;
  - the **Data safety** form's "Health info" row (private research 24) already covers user-entered health data, so add "day tags" to its description.

### Privacy
- **New data:** one row per tag per day: `localDate`, a fixed `tag` key, `deletedAt`, and the usual sync and connector fields.
  - **No free text.** A note field invites medicine names and diagnoses, which the app doesn't need (data minimisation).
  - Synced like other entries, so the check-in works on every device and after a reinstall.
- **Sensitive tags:** new medicine, alcohol and period can reveal health or reproductive information. Short night and sore are milder.
- **Site privacy page: needed.**
  - A "Day tags" line under "What the app stores";
  - the Claude section: tags are a health area, off unless ticked.
  - It must be live before the build that collects tags (health-copy.md data-handling checklist).
- **Claude/MCP:**
  - **default `none`**: a new health area, `day_tags`, added to `HEALTH_AREAS` in `server/src/lib/mcp-areas.ts`, so it's never in a preset and is ticked on its own;
  - connector output uses only the stored tag keys, never inferred labels (health-copy.md).
- **Logs:** no tag values in logs or crash reports (health-copy.md).

### MCP parity
| Tool | Area | Level | Notes |
|---|---|---|---|
| `get_day_tags` (date range) | `day_tags` (health) | read | Returns `{ localDate, tag }[]` |
| `tag_day` (`localDate`, `tag`) | `day_tags` (health) | write | For voice ("tag today as travel") |
| `untag_day` (`localDate`, `tag`) | `day_tags` (health) | write | Undo through Changes by Claude, like meals |
| `get_today` | adds today's tags only when `day_tags` is granted (`any`) | read | |

**A conflict to settle:** `levelsFromForm` in `consent-areas.ts` gives health areas **read only, never write**. Parity needs write. There are two ways to resolve it:
- (a) allow write on `day_tags` behind its own checkbox, which is a security decision;
- (b) split the tags in two: neutral tags (travel, late meal, salty meal, sore, short night) in a normal writable area, and sensitive ones (new medicine, alcohol, period, creatine) in the health area, read only.

Recommend (a), asked of Security with the contract.

### What the user sees on the cover screen
- **Today:** under the weight row, a **"Tag today"** text button (a 48 dp target) opens a sheet. A long-press alone wouldn't be discoverable.
- **The sheet:** two groups of chips.
  - **"Can shift the scale":** Creatine started · Period · Travel · Salty or big meal · New medicine.
  - **"Other":** Late meal · Alcohol · Short night · Sore.
  - Each chip is 48 dp tall and shows a ✓ plus "selected" for screen readers, not just colour. Chips wrap onto more lines at 200% text, and the sheet scrolls.
  - The wording follows health-copy.md: **"Short night"**, not "poor sleep", which is on the avoid list. "Sore" matches the existing "Sore today".
- **Today's tags** show as one small line on Today and in History: "Tagged: Travel".
- **The check-in:** at most **one** line, under the hero stats, when a water-shift tag held the offer. For example: "You tagged **Creatine started** on 12 Nov. Creatine often adds some water weight for a few weeks, so Nokaru isn't suggesting a change this week."
  - No colour band, no score, no causal claim about the user.
  - A **"How this works"** info sheet in the health-copy.md §8 shape.

### Options
| Option | What the user sees | For | Against | Owner session | Size |
|---|---|---|---|---|---|
| **A. Tags + offer hold + one fixed line** (recommended, step 1) | The sheet above. A water-shift tag in the window gives `noOfferReason: 'contextTag'`: creatine started and new medicine for 28 days after the tag; period, travel and salty meal when tagged in the window's last 7 days (inference from the evidence above). Safety messages still run. | Stops the clearest wrong offer; simple, testable rules; descriptive only | A new type, contract and consent area | Build: Server (contract, `day-tag`, decision input, MCP area) + App 2 (sheet, check-in line) + Site | **M** |
| B. A + a "pattern" line (step 2) | "Weeks with 3 or more late meals: next-morning weigh-ins ran higher." Shown only with at least 8 tagged and 8 untagged comparable days | Matches WHOOP, Oura and Garmin | n = 1 noise; risks reading as a cause; reviewers found it weak; more copy to police | App 2 + Build: Server | M |
| C. Tags on a weigh-in only (the original backlog entry) | A tag picker in the weight entry | Fewer screens | Most context belongs to the day before; nothing for days without a weigh-in | App 2 + Build: Server | S–M |
| D. Nothing (today) | — | No new data | A period or creatine bump can trigger "eat 150 less" | — | — |

**Recommended: A.** Revisit B after A has run for a few months, if users ask for it.

---

## 2. Private health notes

### The question and the short answer
- **The question:** should Nokaru let a user say they take insulin or sulfonylureas, blood-pressure medicine or warfarin, or have kidney disease? Each would add a "talk to your clinician" line, and kidney disease would hide the protein target.
- **Short answer: defer**, until the app has users other than the owner. Rejected for v1 on 2026-11-28 (spec decision memo item 24); nothing since changes that.
  - **When it's built, use a lighter shape** than a list of named conditions:
    - a "My clinician guides my eating" switch;
    - a separate "Hide my protein target" switch.
  - That gives the same safety effect, stores no diagnosis, and keeps disease names out of the app's copy (health-copy.md §2).
  - **No medical advice:** referral lines only.

### What the app does today: `medicationMode`
- **Stored on the profile** (internal):
  - `medicationMode` (boolean, default false) and `medicationStartDate` (date), in `server/src/extensions/end-users/content-types/profile/schema.json`;
  - both are in `PROFILE_FIELDS` (`server/src/lib/profile.ts`) and accepted by `PUT /api/me` (`me.ts`);
  - `ProfileBase` documents it as prescriber wording, no calorie cut, never a steps raise.
- **What it changes:**
  - `checkInDecision` (`decision.ts`):
    - fast loss gives `safety.fast.med` (no "+200 kcal" offer);
    - the doctor line becomes `safety.doctor.med` ("talk to your prescriber");
    - the slow offer never includes `decreaseKcal`.
  - The steps ramp (`server/src/shared/checkin/steps.ts`) holds with reason `medicationMode`, never raising on its own.
  - The offer card shows "Calorie changes are off while medication mode is on." (`offer.slow.med.note`).
  - The recovery hint ignores resting heart rate when the profile flag is true (`app/src/features/health/recovery/rules.ts`). It reads the profile directly, not through the flag below.
- **Not reachable in the app yet:**
  - `MEDICATION_MODE_ENABLED = false` (`app/src/features/checkin/flags.ts`), so the Settings row (`MedicationRow.tsx`, "Weight-loss medication", under a **Health** section) and the check-in branches stay dark;
  - the copy is written: `med.help` names GLP-1s and says Nokaru "stops suggesting eating less".
- **Not on the connector:** `medicationMode` isn't in the MCP `PROFILE_FIELDS` (`server/src/mcp-tools/common.ts`), so Claude never sees it.
- **Not on the privacy page:** "Profile" doesn't list it, which is fine while it's dark. It needs a line before the flag flips.
- **The protein target is now further above KDIGO's ceiling than the backlog says:**
  - targets version 2 (#526, #539) sets **2.0 g per kg of goal weight** (`server/src/shared/targets.ts`);
  - version 1 was 0.8 g/lb, about 1.76 g/kg.

**So** (inference): medication mode is the pattern to copy. It's one boolean, it changes offers and wording, and it never adjusts anything automatically.

### Evidence and guidelines
| Finding | Label |
|---|---|
| **KDIGO 2024:** suggests **0.8 g/kg/day** protein in adults with CKD G3–G5 (grade 2C). A practice point suggests avoiding more than **1.3 g/kg/day** in adults at risk of progression. | guideline (KDIGO 2024; NephJC summary), via review (private research 11) |
| **ADA Standards of Care 2026:** reassess drugs with a high hypoglycaemia risk (insulin, sulfonylureas) when therapy changes, and deintensify them first when weight loss lowers need | guideline (ADA 2026 §9), via review (private research 11) |
| Weight loss lowers systolic blood pressure by about **1 mmHg per kg** lost, so doses may need review | peer-reviewed (Neter 2003, meta-analysis), via review (private research 11) |
| With warfarin, **consistent** vitamin K intake matters more than avoiding it. DOACs aren't affected (expert opinion). | peer-reviewed (Booth 1997, title-level), via review (private research 11) |
| The app's job is to notice, say something calm and true, point to the right person, and step back | review (private research 11) |
| Naming diseases, or alerts that prompt clinical action, can take a wellness app out of FDA's general-wellness policy | vendor-doc (FDA 2026), via health-copy.md |
| Play: request and collect only what's essential to the app's core features (data minimisation) | vendor-doc (Play Health Connect policy FAQ) |

**Confidence:** **strong** that these groups exist and that the guidelines say this; **expert opinion** that a referral line is the right app response. Nothing shows a referral line changes outcomes (not found).

### What comparable apps do
- **MacroFactor, MyFitnessPal, Lose It!:** no condition notes found in their help centres (not collected; searches found none).
- **The closest pattern is Nokaru's own medication mode** (internal), which mirrors the GLP-1 guidance in private research 11 §4.5.

### Permissions
- **None.** Typed in Settings.
- **Play Data safety:** already "Health info, collected" (private research 24). Add "health notes" to the row's description.

### Privacy
- **New data:**
  - **the recommended shape:** two booleans on the profile, `clinicianGuided` and `hideProteinTarget`, with no condition or medicine name;
  - **the backlog's shape:** four condition flags, which is strictly more sensitive (a diagnosis on a server the operator can read; privacy page "What the app stores").
- **Site privacy page: needed**, a line under "Profile" (and one for medication mode when its flag flips).
- **Claude/MCP:** not shared by default. Either add the fields to a health area, or keep them out of the connector entirely (see below).

### MCP parity
| Tool | Area | Level | Notes |
|---|---|---|---|
| `get_targets`, `get_today`, `get_days` | `targets`, `meals` | read | When `hideProteinTarget` is on, **leave out every protein target field**: `proteinGoalG`, `proteinFloorG`, the older `proteinG` and `proteinDayG` targets, and `remaining.proteinG`, so Claude doesn't push a hidden target. Logged protein in meals stays. The flag itself stays hidden. |
| `get_health_notes` | new `health_notes` (health) | read | Only if the owner wants parity here |
| (no write tool) | — | — | **Recommend an exception to parity:** a voice command shouldn't switch off safety offers. Medication mode has no write tool either. Owner decision. |

### What the user sees on the cover screen
- **Settings › Health** (the section `MedicationRow` already uses). Three rows, each a full-width 48 dp row with **On/Off** in words:
  - **Weight-loss medication** (exists, dark);
  - **My clinician guides my eating.** Sub-line: "Nokaru won't suggest eating less, and points you to your clinician for changes." Turning it on works like medication mode (no cut offers), with "your clinician" wording.
  - **Hide my protein target.** Sub-line: "If a clinician has given you a protein limit, Nokaru can hide its target."
- **The check-in,** with the clinician switch on: "Before changing how much you eat, check with your clinician." This is the same slot as `safety.doctor.med`.
- **Today,** with protein hidden: the protein number and the "protein day" ring are gone, and calories fill the row. Text reflows at 200%.
- **No condition names** appear anywhere in the UI (health-copy.md §2).

### Options
| Option | What the user sees | For | Against | Owner session | Size |
|---|---|---|---|---|---|
| A. Four named notes (the backlog entry) | Checkboxes: insulin or a sulfonylurea, blood-pressure medicine, warfarin, kidney disease. Each adds its own referral line; kidney disease hides protein. | Most specific lines | Stores diagnoses; names diseases (health-copy.md §2); four lines to keep correct; still misses other conditions | Build: Server + App 2 + Site | M |
| **B. Two neutral switches** (recommended when built) | "My clinician guides my eating" + "Hide my protein target" | Same safety effect; no diagnosis stored; covers any condition; reuses medication mode's branches | Less specific wording | Build: Server (profile fields, decision input) + App 2 + Site | **S** |
| C. Turn on medication mode for everyone with a condition | — | No new code | Wrong wording ("weight-loss medication"); doesn't hide protein | App 2 | S |
| D. Defer (recommended now) | — | Nobody in these groups uses the app yet | Must come before opening the app to others | — | — |

**Recommended: D now, B when the app opens to other people.** Ship B together with turning on medication mode, since it shares the branches and the Settings section.

---

## 3. Goal choice: lose weight or keep it steady

### The question and the short answer
- **The question:** should setup and Settings › Targets offer "Lose weight" or "Keep my weight steady"?
- **Short answer: build, as part of maintenance mode.** Most of the design is already decided (#525). What's left is small:
  - the choice at **setup** (not only on reaching the goal);
  - an optional goal weight;
  - a band around **today's** weight;
  - "steady" copy variants;
  - no staircase.

### What's already decided and built
| Piece | State | Source |
|---|---|---|
| **A1:** no cut or extra steps at or below the goal | **Built.** `checkInDecision` takes `goalWeightKg` and `trendKg` and returns `atGoal`; the app passes them (#540). Hero copy: `offer.atGoal`. | internal (#529, #540; `decision.ts`; `app/src/features/checkin/copy.ts`) |
| **Maintenance mode (B1 + C1 + D1):** an offer after 2 weeks at the goal; one step to estimated maintenance (intake + trend loss × about 7,700 kcal/kg); a ±0.7 kg band with ±100 kcal nudges; a re-start point 2 kg above | **Approved for the backlog after 1.7** (PM, 2026-12-02). Not built: no `phase`, no "maintain" anywhere in `server/src/shared` or `app/src/features`. | goal-and-maintenance.md; the PM's decision log; internal grep |
| **Targets version 2:** ×1.4 activity factor, 2.0 g/kg of goal weight protein, the "Update my targets?" offer | **Built** (#526, #539) | internal (`targets.ts`, targets-v2.md) |
| **Setup step 2** ("Goal and starting weight") | Both weights required (`weightsComplete`); a goal at or above the start shows "Targets here are for losing weight." `computeTargets` always subtracts 500 kcal. | internal (`app/src/app/setup/2.tsx`, `state/setupDraft.ts`, `targets.ts`) |
| Profile `goalWeightKg` | **Required** (`REQUIRED` in `server/src/lib/profile.ts`; `ProfileBase`) | internal |

### What's left, and the evidence for it
- **Choosing "steady" at setup:**
  - Adults gain weight slowly over decades: a mean of 12.6 kg (women) and 9.7 kg (men) over about 35 years. More gain went with more chronic disease and less healthy ageing (peer-reviewed, Zheng 2017, two large cohorts).
  - So "not gaining" is a real goal (inference).
  - The copy audit already flagged the loss assumption (review, private research 21: "offer the goal choice… and allow skipping the goal weight").
- **The starting target for "steady":**
  - There's no intake history at setup, so C1's estimate can't run yet.
  - Use the formula's **TDEE with no −500**: `computeTargets(...).tdee`, rounded to 10 and never below the floor. Then hand over to C1 at the week-4 check-in.
  - The ×1.4 factor of version 2 is still an estimate (targets-check.md) (inference).
- **The band:** D1's ±0.7 kg, centred on the **trend at the time of choosing** (or the goal weight if one is set). MacroFactor centres its band on a chosen "target trend weight" (vendor-doc).
- **Protein:** `computeTargets` uses the goal weight. With no goal weight, use the start weight (inference). Protein then follows the person's weight, as most guidance does per kg of body weight.
- **Copy variants** (health-copy.md):
  - Setup's "Targets here are for losing weight." becomes conditional.
  - `safety.lowWeek` already works for any goal (private research 21).
  - The fast-loss and doctor lines **still run** in steady mode.
- **A new referral line for steady mode only:** "Your weight has kept going down while you've been keeping it steady. Unplanned weight loss is worth a check-up with your doctor." This fires when the trend falls more than 5% over 6 months (review, private research 11 §6, row 13; Gaddey 2014, ⚠️ full-text definition).
- **Milestones:** `milestoneProgress` and the setup staircase (`milestoneLine`) assume loss. In steady mode, show the **band view** (goal-and-maintenance.md §3E), not the staircase.

### What comparable apps do
- **MacroFactor:** the goal wizard has **"Maintain Weight"** with a target trend weight. Within ±1.5 lb, intake tracks expenditure; outside it, a small deficit or surplus. The dashboard chart becomes a dial around the target (vendor-doc, help article 125 and the goal-features blog, read 2026-12-03).
- **Noom:** "Maintenance mode" with a band on the weight graph (vendor-doc, via goal-and-maintenance.md).
- **MyFitnessPal:** lose, maintain or gain at sign-up (community; the help page wasn't collected).

### Permissions
- **None.**

### Privacy
- **New data:** one profile field, `goal: 'lose' | 'steady'`, the same as the `phase` field #525 planned. Use one field for both. `goalWeightKg` becomes nullable.
- **Site privacy page:** a small edit. "Profile" lists "start and goal weight": add "your goal (lose or keep steady)".
- **Claude/MCP:** the `targets` area, which isn't a health area. `get_targets` already returns `goalWeightKg` through `PROFILE_FIELDS`.

### MCP parity
| Tool | Area | Level | Notes |
|---|---|---|---|
| `get_targets` | `targets` | read | Adds `goal` and, in steady mode, `band: { lowKg, highKg }` |
| `set_goal` (`'lose' \| 'steady'`, optional `goalWeightKg`) | `targets` | write | **New:** `targets` is read-only today (`AREAS.targets = 'read'`). Changing the goal changes calorie targets, so it should go through the same **offer** pattern: the tool proposes and the app confirms, or it needs its own security review. Owner decision. |

### What the user sees on the cover screen
- **Setup step 2:** two large choice cards, at least 48 dp tall and full width, stacked on the cover screen: **Lose weight** / **Keep my weight steady**. The selected one shows a ✓ and "Selected" in words.
  - **Lose:** both weight fields, as today.
  - **Steady:** today's weight only, plus a collapsed "Add a goal weight (optional)".
  - Then the targets card, with "Estimated to keep your weight steady."
- **Settings › Targets:** a **Goal** row, "Lose weight" or "Keep steady". Changing it shows the new targets before saving, like "Update my targets?" (#539).
- **Progress:** in steady mode, no staircase. The trend line has the band shaded **and** labelled "Your range: 69.3–70.7 kg" (synthetic), so it doesn't rely on colour. The legend and labels reflow at 200%.
- **Check-in:** "In your range" / "a little above your range" (goal-and-maintenance.md copy). Never "failure" or "regain" alone.

### Options
| Option | What the user sees | For | Against | Owner session | Size |
|---|---|---|---|---|---|
| **A. Ship with maintenance mode** (recommended) | Setup choice + Settings row + band view; one `goal` field shared with #525's `phase` | One state machine; the band and nudges already approved | Waits until after 1.7 | Build: Server (contract: `goal`, nullable `goalWeightKg`, steady TDEE, the 5%/6-month line) + App 2 (setup, Settings, Progress) + Site | **S** on top of maintenance mode (**M**) |
| B. Setup choice only, before maintenance mode | "Steady" sets target = TDEE and no offers (`atGoal`-like) | Sooner | Two partial modes; band logic later anyway | App 2 + Build: Server | S |
| C. Keep loss-only setup | — | No work | Excludes anyone not losing; the copy audit flagged it | — | — |

**Recommended: A**, in the same contract and PR train as maintenance mode.

---

## 4. Cycle tracking from Health Connect

### The question and the short answer
- **The question:** should Nokaru read `MenstruationPeriodRecord` (and maybe `MenstruationFlowRecord`) from Health Connect, only as check-in context ("your period started this week, so the scale may read higher")?
- **Short answer: defer.**
  - The owner doesn't need it.
  - The permission falls in a category Play reviews with "heightened scrutiny".
  - Reproductive data is legally and socially sensitive in the US since 2022.
  - The useful part, explaining a bump and holding the offer, is covered by the **manual "Period" day tag** in idea 1, with no permission and nothing imported.
  - If it's built later, read it **on the phone only, never synced**, like the recovery hint's resting heart rate.

### What the app does today
- **Declares no menstruation permission.** `HEALTH_READS` in `app/plugins/withHealthPrivacyRationale.js` lists steps, exercise, heart rate, active calories, distance, history, weight, sleep, resting HR and HRV (internal; permission-audit-2026-12.md).
- **Earlier research put it out of scope:** "out of scope and highly sensitive" (nokaru-opportunities.md).
- **The record types** (record-types.md):
  - `MenstruationPeriodRecord`: an interval, no fields, `READ_MENSTRUATION`;
  - `MenstruationFlowRecord`: instantaneous, `flow`, the **same** `READ_MENSTRUATION` permission;
  - `MenstrualCyclePhaseRecord` (follicular or luteal): framework-only, Android 17, `READ_MENSTRUAL_CYCLE_PHASE`.
  - So asking for periods also grants flow (inference from the shared permission).

### Evidence it helps
- **The water shift is small and real:** about +0.45 kg during menstruation (peer-reviewed, Kanellakis 2023). Self-reported fluid retention peaks on day 1 of flow (peer-reviewed, White 2011).
- **That's enough to flip one check-in's offer** (the synthetic example in §1, inference).
- **A clinician's view, from a news source:** a Cleveland Clinic OB/GYN said cycle weight changes are common but "not necessarily … scientifically proven" in size (unverified, health news).
- **No study found** that tests whether cycle context in a diet app changes outcomes (not found).
- **Confidence:** moderate for the effect on the scale; none for a benefit from the feature.

### What comparable apps do
- **Samsung Health:** a Cycle tracking tile, where the user enters period dates. Predictions can use the Galaxy Watch5's skin temperature. Data can be deleted in Settings (vendor-doc, Samsung US and Canada support, Canada updated July 2026).
- **Fitbit / Google Health:** a menstrual health tile with predicted periods and fertile window, "not intended" for contraceptive or medical use. The data can't be shared from the app, and it can be deleted on its own (vendor-doc, Google help 14237115).
- **Oura:** Cycle Insights predicts periods from temperature and HRV after a questionnaire. On hormonal contraception, it shows period predictions only (vendor-doc, Oura support and blog).
- **MacroFactor:** period logging "purely for personal reference", with insights planned (vendor-doc, help article 17). Whether it reads Health Connect periods: not collected.
- **None of these is a diet app holding a calorie change for a period,** except Avatar Nutrition's check-in flag (§1).

### Permissions and Play-policy impact
- **Android:** `android.permission.health.READ_MENSTRUATION`, which also covers flow.
- **Play Health Connect policy** (vendor-doc, Play Console help 12991134, read 2026-12-03):
  - reproductive health data is "subject to **heightened scrutiny**"; you must show it's needed for a user-facing feature;
  - the fitness and wellness use case explicitly includes cycle phases "for wellness context";
  - minimum access, and a specific justification per permission ("needed for app functionality" isn't enough).
- **Health apps declaration:** a new data type, so resubmit with a justification (api.md §11). Possibly a new feature category beyond "Activity and fitness" and "Nutrition and weight management" (unverified; check the Console's list).
- **Data safety:** Health info, collected. Whether it's "stored on the server" depends on the option chosen.
- **Rationale activity and privacy page:** both need the new type (permission-audit-2026-12.md).

### Privacy
- **The US context (labelled, not legal advice):**
  - After *Dobbs* (June 2022), period data was widely reported as sensitive (news; FTC blog commentary via law-firm summaries: unverified).
  - The FTC's 2021 order against Flo required consent before sharing health data (vendor-doc, FTC press release).
  - Washington's My Health My Data Act (signed April 2023, in force 2024) regulates consumer health data held outside HIPAA, period apps included (news, Bloomberg Law; law-firm summaries).
- **Why it matters here:**
  - Nokaru's privacy page says **the server's operator can see stored data**, including self-hosted operators.
  - Synced period data would sit on a server someone else can read and could be asked to produce (inference).
- **So, if built:**
  - read on the phone at display time only, never written to Strapi or check-in `stats` (health-copy.md data-handling checks);
  - no Claude access;
  - a privacy-page line: "Nokaru reads your period dates on your phone only, to explain your weekly check-in. They aren't sent to Nokaru's server or to Claude."
- **The manual "Period" day tag** (idea 1) is synced by default. Consider making that one tag **phone-only** for the same reason. Open question 4.

### MCP parity
- **None proposed.** The data isn't user-edited in Nokaru (it's read from Health Connect) and isn't synced, so the connector has nothing to read.
- This matches the "kept on the device only" rule used for resting HR (permission-audit-2026-12.md).

### What the user sees on the cover screen
- **Settings › Health Connect:** an off-by-default row, **"Periods, for your check-in"**, at 48 dp, with "On/Off" in words.
  - Its explainer, before Android's prompt: "Nokaru reads your period dates on this phone only, to explain scale changes in your check-in. They're never sent anywhere."
- **Check-in:** the same single line as the Period tag in §1, with the source named: "(from Samsung Health)".
- **No predictions, no fertile window, no phase colours.** Those are a different product.

### Options
| Option | What the user sees | For | Against | Owner session | Size |
|---|---|---|---|---|---|
| A. Read periods from Health Connect, phone only | The row and line above; holds the offer like the Period tag | No manual entry for people who already track | A heightened-scrutiny permission; a declaration update; more review; not needed by the owner | App 2 (HC read, check-in input) + Site (privacy, rationale) | M |
| B. Read and sync to the server | as A, on every device | Works across devices | Reproductive data on an operator-readable server; worst for privacy | App 2 + Build: Server + Site | M |
| **C. Defer; the manual Period tag covers it** (recommended) | The "Period" chip in Day tags | No permission; the user decides each time | Manual | (in idea 1) | — |
| D. Drop | — | — | Closes a door other users may want | — | — |

**Recommended: C.** Revisit A when the app has users who ask for it, and before that, decide whether the Period tag is phone-only.

---

## Open questions for the PM, then the owner

**Decided (2026-12-03):**
- **The owner** accepted the recommendation on every (owner) question:
  - Q1: build option A;
  - Q4: the Period tag is phone-only;
  - Q5: defer health notes, then the two neutral switches, shipped with medication mode;
  - Q6: the connector stays read-only for safety switches;
  - Q8: defer cycle tracking.
- **The PM:**
  - Q2: split the tags, per Security (see "Decisions and build notes" below);
  - Q7: build goal choice with maintenance mode.


Each question is marked **(owner)** or **(routine)**: the PM decides the routine ones.

1. **(owner) Day tags:** build option A (tags + offer hold + one fixed line) as one feature replacing both backlog entries?
2. **(routine, PM with Security) Day tags on the connector:**
   - (a) a `day_tags` health area that allows **write** (a change to "health areas are never write", so it needs Security);
   - or (b) split neutral and sensitive tags into two areas?
3. **(routine) The water-shift hold windows** (28 days for creatine and new medicine; the last 7 days of the window for period, travel and salty meal): OK as defaults?
4. **(owner) The "Period" tag:** phone-only (never synced, no connector), or synced like the other tags?
5. **(owner) Health notes:** defer now, then the two neutral switches (B) rather than named conditions (A), shipped with medication mode's flag?
6. **(owner) Parity exception:** no connector write for health notes, the medication switch or (maybe) the goal, because they switch safety offers?
7. **(routine) Goal choice:** fold into the maintenance-mode contract, with one `goal` field (the same as #525's `phase`) and a nullable `goalWeightKg`?
8. **(owner) Cycle tracking from Health Connect:** defer (C)?

## Decisions and build notes (after #572 merged)

**Security's positions** (review of #572, 2026-12-03). The owner still decides the questions marked (owner):
- **Q2, tags on the connector: split the tags.**
  - Neutral tags go in a writable non-health area, under the MCP parity rules.
  - Sensitive tags go in the `day_tags` health area, read-only in v1. Writes come only under the health-write conditions, with their own review.
  - A tag never suppresses a safety message.
- **Q4, the Period tag:** phone-only. The offer hold is worked out on the device, with a generic `contextTag` reason, never written to check-in stats.
- **Q5–Q6:** no connector write for health notes or `medicationMode`.
- **`set_goal`:** only through a confirm token or an offer the app confirms, with the calorie floor enforced on the server.
- **Q8, cycle tracking:** defer; phone-only if ever built.

## Sources

| Kind | Source | Read |
|---|---|---|
| internal | `server/src/shared/checkin/decision.ts` (`checkInDecision`, `atGoal`, medication branches); `server/src/shared/checkin/steps.ts`; `server/src/shared/targets.ts` (`computeTargets`, version 2 protein); `server/src/shared/schemas.ts` (`ProfileBase`) | 2026-12-03 |
| internal | `server/src/api/weight-entry/…/schema.json`; `server/src/api/day-off/…/schema.json`; `server/src/extensions/end-users/content-types/profile/schema.json`; `server/src/lib/profile.ts`; `server/src/api/me/controllers/me.ts` | 2026-12-03 |
| internal | `server/src/lib/mcp-areas.ts` (`AREAS`, `HEALTH_AREAS`, `CONSENT_AREAS`); `server/src/lib/mcp-tool-areas.ts`; `server/src/plugins/end-users-mcp/server/lib/consent-areas.ts` (`levelsFromForm`); `server/src/mcp-tools/common.ts` (`PROFILE_FIELDS`), `nutrition.ts` | 2026-12-03 |
| internal | `app/src/features/checkin/flags.ts` (`MEDICATION_MODE_ENABLED = false`), `copy.ts` (`med.*`, `offer.atGoal`, `offer.slow.med.note`), `model.ts`; `app/src/features/settings/MedicationRow.tsx`; `app/src/features/health/recovery/rules.ts`; `app/src/app/setup/2.tsx`; `app/src/state/setupDraft.ts`; `app/plugins/withHealthPrivacyRationale.js` | 2026-12-03 |
| internal | commits #526, #529, #539, #540 on origin/main; the PM's decision log, 2026-12-02 (maintenance mode approved for after 1.7) | 2026-12-03 |
| internal | `site/src/pages/privacy.astro`; docs/reference: weight-trend.md, goal-and-maintenance.md, health-copy.md, feature-gap-2026-12.md §P15, targets-check.md; docs/health-connect: api.md §11, record-types.md, permission-audit-2026-12.md, nokaru-opportunities.md | 2026-12-03 |
| review | Private research 08 (supplements: creatine water weight), 11 (medical context: §1.3, §4.5, §6), 21 (copy audit), 24 (Play data safety draft) | 2026-12-03 |
| peer-reviewed | Pashayee-Khamene F et al. *J Int Soc Sports Nutr* 2024;21:2380058 · Ashtary-Larky D et al. *J Int Soc Sports Nutr* 2025;22:2586523 · Powers ME et al. *J Athl Train* 2003;38:44–50, PMID 12937471 (all via private research 08) | 2026-12-03 |
| peer-reviewed | Kanellakis S et al. Changes in body weight and body composition during the menstrual cycle. *Am J Hum Biol* 2023;35(11):e23951, PMID 37395124 · White CP et al. Fluid retention over the menstrual cycle. *Obstet Gynecol Int* 2011:138451, PMID 21845193, PMC3154522 | 2026-12-03 |
| peer-reviewed | Kreitzman 1992; Heer 2000; Cheuvront 2004; Orsama 2014; Helander 2016 (via weight-trend.md) | 2026-12-03 |
| peer-reviewed | Zheng Y et al. Associations of weight gain from early to middle adulthood with major health outcomes later in life. *JAMA* 2017;318(3):255–69, PMID 28719691, PMC5817436 | 2026-12-03 |
| peer-reviewed | Neter JE et al. *Hypertension* 2003;42:878–84, PMID 12975389 · Booth SL et al. *Thromb Haemost* 1997;77:504–9, PMID 9066002 (title-level) · Gaddey HL, Holder K. *Am Fam Physician* 2014, PMID 24784334 (all via private research 11) | 2026-12-03 |
| guideline | KDIGO 2024 CKD guideline, *Kidney Int* 2024;105(4S):S117–314, https://kdigo.org/wp-content/uploads/2024/03/KDIGO-2024-CKD-Guideline.pdf (recommendation numbers from summaries; the PDF wasn't re-read) · NephJC, "The KDIGO 2024 CKD Guidelines: part 2", https://www.nephjc.com/news/kdigo-ckd-part2 | 2026-12-03 |
| guideline | ADA Standards of Care in Diabetes 2026, §9, *Diabetes Care* 2026;49(Suppl 1):S183–215 (via private research 11) | 2026-12-03 |
| vendor-doc | Google Play Console Help, "Health Connect policy requirement FAQs", https://support.google.com/googleplay/android-developer/answer/12991134 (no date on the page) | 2026-12-03 |
| vendor-doc | FDA general-wellness guidance (January 2026), via health-copy.md | 2026-12-03 |
| vendor-doc | WHOOP Locker, "The WHOOP Journal" and "A new way to see insights on which behaviors affect your recovery", whoop.com/thelocker/ | 2026-12-03 (search excerpts) |
| vendor-doc | Oura Member Care, "Using Tags", https://support.ouraring.com/hc/en-us/articles/360038676993 · Oura Cycle Insights, https://support.ouraring.com/hc/en-us/articles/4410663885331 and ouraring.com/blog/oura-cycle-insights | 2026-12-03 (search excerpts) |
| vendor-doc | Garmin manual, "Lifestyle Logging", www8.garmin.com/manuals/webhelp/GUID-708A8F4D-…/EN-US/GUID-756C5C3F-….html | 2026-12-03 (search excerpt) |
| vendor-doc | Samsung US support, "Use Cycle Tracking in the Samsung Health app", https://www.samsung.com/us/support/answer/ANS10004563/ · Samsung Canada (updated July 2026) | 2026-12-03 (search excerpts) |
| vendor-doc | Google Fitbit / Google Health help, menstrual health tracking, https://support.google.com/fitbit/answer/14237115 | 2026-12-03 (search excerpt) |
| vendor-doc | MacroFactor help, "Track your period", https://help.macrofactorapp.com/en/articles/17-track-your-period · "How does dynamic maintenance work", help article 125 · macrofactor.com/goal-features/ | 2026-12-03 (search excerpts) |
| vendor-doc | Avatar Nutrition, "How will selecting menstrual cycle affect my adjustments?", avatarnutrition.freshdesk.com/…/19000075325 | 2026-12-03 (search excerpt) |
| vendor-doc | FTC press release, "Developer of popular women's fertility-tracking app settles FTC allegations…" (January 2021), ftc.gov | 2026-12-03 (search excerpt) |
| community | the5krunner, "Garmin Lifestyle Logging: fails to take on Whoop" (2025) · DC Rainmaker, Lifestyle Logging vs WHOOP (September 2025) · ntro.it.com MacroFactor period guide | 2026-12-03 (search excerpts) |
| unverified | Cleveland Clinic Health Essentials, "Do you gain weight on your period?" (quote via search) · Bloomberg Law and Yahoo News on Washington's My Health My Data Act (April 2023) · Epstein Becker Green, "FTC highlights risks to data in a post-Dobbs world" | 2026-12-03 (search excerpts) |
| not collected | MyFitnessPal and Lose It! goal-setup and condition help pages; whether MacroFactor reads Health Connect periods; the Play Console's current Health apps feature-category list; the full KDIGO PDF and ADA text (relied on private research 11 and summaries) | — |
