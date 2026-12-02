# Health copy guide: what Nokaru says about health data

**What this is:** one list of the words, colours and patterns Nokaru uses, and avoids, wherever it shows health or body data. Site, App 1, App 2, App 3 and QA all check copy against it. It gathers the rules from each research brief so they can't drift apart as 1.7 adds more surfaces.

**Why:**
1. **Staying a wellness product.** FDA's general-wellness guidance (revised January 2026) keeps apps that estimate heart rate, HRV and sleep out of device regulation **while their claims stay about wellness**. These take a product out:
   - naming diseases, diagnostic thresholds, or calling a value abnormal;
   - claims of clinical accuracy;
   - alerts that prompt clinical action or give treatment advice;
   - unvalidated values that look clinical (vendor-doc, FDA; review, Covington).
2. **The WHOOP warning letter (July 2025)** cited medical-grade wording, implied links to health outcomes and **a target-range colour gauge**. It said **disclaimers didn't outweigh the design** (vendor-doc, FDA). So wording and visuals matter more than a footer.
3. **Nokaru's own anti-goals** (design spec §4): no shaming, no red "over budget", no broken streaks, no good/bad food labels, no praise for very low intake, and no pushing a beginner too hard. The public site already promises the check-in "never says a food is good or bad, and it never praises eating too little" (`site/src/pages/index.astro`).

This guide is product writing guidance, not legal advice.

## 1. Seven principles

1. **Describe the user's own data. Don't judge it.** "Above your usual", "lighter than your usual week", "down 2.5 cm in 4 weeks".
2. **Compare only with the user's own past.** Never with other people, population norms or "ideal" values.
3. **Say where a number came from, and that it's an estimate when it is.** "From Zepp", "estimated by your device", "your rating × minutes".
4. **No targets the user didn't set.** Research ranges live in an info sheet as context ("many adults aim for…"), never as a line, goal or badge on a chart.
5. **Offer choices. Don't give instructions.** "The lighter option is there if you want it", not "Take it easy today". The user decides.
6. **Pain and red flags go one way only:** the existing stop-sign and "Something hurt" copy (§5). Nothing else tries to explain symptoms.
7. **Calm by default.** No urgency, exclamation marks, guilt, streak-loss language or alarm colours.

## 2. Words

| Avoid | Why | Use instead |
|---|---|---|
| abnormal, irregular, unhealthy, healthy, safe, dangerous, normal range | clinical judgement (FDA) | "above your usual", "below your usual", "different from your recent weeks" |
| risk, at risk, risk of injury, mortality, disease names (apnea, insomnia, hypertension, arrhythmia, diabetes, obesity…) | disease reference (FDA) | nothing: don't name conditions. For symptoms, the §5 flow |
| diagnose, detect, screen, monitor (for a condition), medical-grade, clinically proven, accurate | clinical claims (FDA; WHOOP letter) | "estimated", "from your device", "a hint" |
| score, readiness score, recovery %, strain, body battery, fitness age | single opaque scores look clinical and invite over-reading (the briefs) | the plain value: "6 h 50 m asleep", "effort 6 · 48 min" |
| **readiness** (outside the gym safety screen) | reserved for the Quick readiness check, a safety screen (brief 03) | "recovery hint", "overnight numbers" |
| overtraining, overreaching, danger zone, injury risk, ACWR | injury claims with weak evidence (session-effort.md) | "heavier than your usual week" |
| sleep debt, deficit, poor sleep, bad night | judgement and clinical framing (brief 02) | "6 h 10 m asleep", "4 of 7 nights recorded" |
| good food, bad food, junk, cheat meal, clean eating, guilt-free, earn it, burn it off | food moralising (spec §4) | the food's name and its numbers |
| great job eating so little, under budget!, perfect day | praise for low intake (spec §4) | neutral totals: "1,640 kcal · 128 g protein" |
| over budget (in red), you went over | shaming (spec §4) | "300 kcal more than your target", in normal text |
| you missed, failed, broke your streak, don't lose your streak | streak and failure framing (spec §4) | "Last workout: Monday", or a calendar with no counter (feature-gap §6) |
| ideal weight, goal body, target waist | targets the user didn't set (body-tracking.md) | the user's own goal, only if they set one |
| fat-burning zone, boost metabolism, detox, tone up | unsupported claims | the workout's plain description |
| you should, you need to, take it easy today | instructions about the user's body | "the lighter option is there if you want it" |
| this is nothing to worry about, that sounds like… | reassurance or diagnosis (tune-my-workouts.md §3) | the §5 copy only |

## 3. Colour and visuals

- **No red/amber/green bands** on any health or body metric: heart rate, HRV, sleep, effort, weight, waist or calories. The WHOOP letter cited a target-range colour gauge.
- **No gauges, dials or "zones" with a target band.** Use plain bars and lines.
- **Colour never carries meaning alone** (spec §15): every state also has words.
- **Gold is for milestones only** (spec §15). It never marks a health value.
- **No target lines** on muscle, effort, sleep or body charts (muscle-map.md, session-effort.md). A user-set goal (weight) is the only exception.

## 4. Numbers and labels

- **Always the source** for imported data: "from Zepp", "from Samsung Health".
- **"Estimated"** when a model or device made the number: food estimates, sleep time, calories burned, e1RM ("an estimate from your sets, not a test").
- **Sensible rounding:** sleep to the minute, waist to 0.5 cm, heart rate to whole bpm. No false precision on estimates; show ranges where the estimator gives them.
- **Noise:** say nothing about changes inside measurement noise. Examples: waist under 2 cm (body-tracking.md), and single nights for resting heart rate (brief 03).
- **Units** follow the user's settings, with words for screen readers ("140 pounds", not "140 lb").

## 5. Pain, symptoms and red flags

- **Only the existing copy, word for word:**
  - the library's `stopSigns` and `care.rhabdo`;
  - the Tune my workouts triage (tune-my-workouts.md §3);
  - the **"Something hurt"** flow.
- **Allowed:** "see a physio or doctor", and "get care today" where the stop signs already say it.
- **Never:** explain a symptom, guess a cause, or reassure.
- **Soreness ≠ pain:** "Sore today" (sore-go-easy.md) offers choices and links to "Something hurt". It never describes what soreness means.

## 6. General guidance (reference figures)

- **The rule:** shown **once, in an info sheet**, attributed and framed as information, never as a target or a verdict on the user's week.
- **Approved lines so far:**
  - Sleep: "Many adults aim for 7 hours or more (AASM/SRS, CDC). Needs vary." (brief 02, the PM's decision)
  - Sets per muscle: "Muscle growth tends to rise with weekly sets, with diminishing returns. The ACSM's 2026 overview links 10 or more sets a week to more growth. Nokaru's plan is built for strength and fat loss at 2 sets per exercise." (muscle-map.md)
- **Not shown at all:** waist-to-height bands, BMI categories, body-fat formulas, heart-rate "normal ranges" (body-tracking.md, the PM's decisions).

## 7. Notifications

- **Never notify about a health value:** sleep, heart rate, HRV, weight change, effort or a recovery hint. These appear only when the user opens the app (briefs 02 and 03).
- **Reminders stay neutral and optional:** "Time to weigh in?", never "You haven't weighed in for 3 days". The reminder budget brief will set limits.

## 8. Info-sheet template

Every health surface has one "How this works" sheet, in this shape:

> **{What it shows}.** {Where the numbers come from}, {estimated by/your rating}. Nokaru compares {it} with your own {recent weeks/last month} so you can spot patterns. It's not medical advice.

**Examples already approved:**
- the recovery hint (brief 03);
- sleep (brief 02);
- effort (session-effort.md).

**Wording note:** in the privacy text, use **"Nokaru's server"**, never "your server" (security on #422).

## 9. Surface reference

| Surface | Say | Never | Source |
|---|---|---|---|
| Recovery hint | "Your overnight heart rate is above your usual. Fine to train; the lighter option is there if you want it." | a score, illness, alert, colour | [brief 03](../health-connect/briefs/03-recovery-hint.md) §6 |
| Sleep | "Last night: 6 h 50 m asleep (from Zepp)"; "in bed" when unstaged | score, debt, stages, disorder words, notifications | [brief 02](../health-connect/briefs/02-sleep-in-checkin.md) §7 |
| Session effort | "Effort 6 · 48 min"; "Lighter / About / Heavier than your usual week" | injury risk, strain, targets | [session-effort.md](session-effort.md) §4 |
| Muscle map | "This week's sets"; "What's typical?" sheet | target lines, "undertrained" | [muscle-map.md](muscle-map.md) §3 |
| Body | "Waist: 96.5 cm, down 2.5 cm in 4 weeks" (only ≥ 2 cm) | waist-to-height bands, ideal values, comparisons | [body-tracking.md](body-tracking.md) §1 |
| Progress photos | "Photos can show changes the scale and tape miss. They're optional and only on this phone." | daily prompts, filters, sharing | [body-tracking.md](body-tracking.md) §2 |
| Sore today | "Lighter today" / "Skip it today" / "Sharp pain, a joint, or getting worse? Something hurt" | any explanation of soreness | sore-go-easy.md (#489) §3 |
| Food and the check-in | totals and one suggestion | good/bad food, praise for low intake, red over-budget | design spec §4; site copy |

## 10. Review checklist (QA and authors)

For any PR that adds or changes health copy, charts or notifications:
- [ ] No word from the §2 "avoid" column **used about the user's health or body values**, in UI, notifications, accessibility labels or the CHANGELOG. The existing §5 safety copy is exempt (for example `stop.soreness`'s "Some soreness … is normal"), and so is ordinary use of a word that isn't about a value.
- [ ] Every imported number names its source; every estimate says so.
- [ ] No red/amber/green, gauge or target line on a health metric (§3).
- [ ] Choices, not instructions (§1.5); comparisons only with the user's own past.
- [ ] Symptoms only through the §5 copy.
- [ ] For a **new** health surface: an info sheet in the §8 shape.
- [ ] No notification about a health value (§7).
- [ ] Reference figures only in the info sheet, attributed (§6).
- [ ] Privacy text says "Nokaru's server".

**Data-handling checks** (security, on #491):
- [ ] No health values on the lock screen, in notifications or on the home or cover-screen widget. Widgets show actions, and a numbers line only where the user turned it on.
- [ ] Health lines (sleep, recovery, effort, muscle balance) are computed at display time, never written into check-in `stats` or other synced fields.
- [ ] No health values, notes or tags in logs, crash reports or analytics.
- [ ] FLAG_SECURE on screens that show progress photos or other sensitive body data. **To check** on the emulator or a device: open the screen and try a screenshot; Android should refuse it or save a black image. Then open Recents: the app's thumbnail should be blank while that screen was on top.
- [ ] Connector (MCP) output uses the stored facts only (for example `eased: true`), never inferred labels such as "sore", "unwell" or "overtrained".
- [ ] The privacy page line for a new data type is live, merged and deployed, before the build that collects it ships.

## Sources

| Kind | Source |
|---|---|
| vendor-doc | FDA, General Wellness: Policy for Low Risk Devices (January 2026): https://www.fda.gov/regulatory-information/search-fda-guidance-documents/general-wellness-policy-low-risk-devices |
| vendor-doc | FDA warning letter to WHOOP, Inc. (2025-07-14): https://www.fda.gov/inspections-compliance-enforcement-and-criminal-investigations/warning-letters/whoop-inc-709755-07142025 |
| review | Covington, "FDA issues revised guidance on general wellness products" (January 2026): https://cov.com/en/news-and-insights/insights/2026/01/fda-issues-revised-guidance-on-general-wellness-products |
| internal | the design spec's anti-goals (§4) and visual design (§15), git-ignored; `site/src/pages/index.astro` (the check-in promise); `EXERCISE_LIBRARY.stopSigns` and `care.rhabdo` |
| internal | [brief 02](../health-connect/briefs/02-sleep-in-checkin.md), [brief 03](../health-connect/briefs/03-recovery-hint.md), [session-effort.md](session-effort.md), [muscle-map.md](muscle-map.md), [body-tracking.md](body-tracking.md), [tune-my-workouts.md](tune-my-workouts.md), and sore-go-easy.md (#489) |

All read 2026-12-02. The FDA guidance points are as summarised in brief 03's sources; the full guidance PDF wasn't re-read for this guide.
