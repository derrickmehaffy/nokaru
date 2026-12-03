# Water and step goals: where the defaults come from, and options

**The question:** Nokaru has a daily water goal (default 64 fl oz, about 1.9 L) and a daily step target (a personal baseline that rises over time). It also offers "+3,000 steps a day" when weight loss is slow. How do these compare with the evidence and official guidance, and what could change?

**What this isn't:** advice for any person. It describes the app's defaults and options. **Changes to the owner's own goals are his call.**

**The short answer:**
- **Water:**
  - The official figures are for **total water, food included**: 2.7 L (women) and 3.7 L (men) in the US, and 2.0 and 2.5 L in the EU. About a fifth comes from food.
  - "8 glasses a day" has **no study behind it**.
  - Drinking more water **didn't clearly help weight loss** in a 2024 meta-analysis.
  - **So:** 64 oz is a reasonable, editable default for drinks. The copy should say it's a habit goal, not a requirement, and that thirst, heat and exercise change it.
- **Steps:**
  - The app's design (a personal baseline, then +1,000 every 2 weeks up to 8,000) **fits the evidence well**. Health benefits rise from about 2,500–4,000 steps and level off around **7,000–8,000** (6,000–8,000 for people 60 and over, 8,000–10,000 under 60). Adaptive goals held up better than a fixed 10,000.
  - **Two things to look at:**
    - **the 8,000 cap**, which is below where benefit levels off for younger adults;
    - **the "+3,000 steps" offer**, whose effect on weight is small (pedometer programmes averaged about 0.05 kg a week).

Checked 2026-12-02. Labels:
- **guideline:** an agency or position stand.
- **meta-analysis**, **RCT**, **cohort**, **review:** peer-reviewed, mostly abstracts.
- **vendor-doc:** an app's help page.
- **unverified:** a snippet or community post.
- **inference:** our own reasoning.

## 1. What the app does today

| Piece | Rule (code) |
|---|---|
| **Water goal** | Default **64 fl oz** (1,900 ml in metric), editable from 0.5 to 6 L, synced on the profile (`water/settings.ts`, `waterGoalMl`). Containers: Glass 8 oz, Bottle 16.9 oz. Reminders follow the reminder budget (reminder-budget.md): at most 3 a day. |
| **Step baseline** | Once **2 complete weeks** have passed, the mean of the last 2 weeks' days with data (at least 7 days), rounded to 100 (`stepsBaseline`) |
| **Step ramp** | Every 2 weeks at target: **+1,000**, automatic with a one-tap undo, **capped at 8,000**. Each week more than 1,500 under: an **offer** to step back 1,000, never below 2,000. Medication mode never raises. (`stepRamp`, A18–A21) |
| **Slow-loss offer** | At the check-in, if loss is slow and steps are met, one option is **+3,000 steps a day**, up to 15,000 (`slowStepsDelta`, `stepsOfferMax`, A12). The other is −150 kcal. |

## 2. Water: the evidence

| Finding | Source | Label |
|---|---|---|
| **Total water, food and drinks:** about **3.7 L/day men, 2.7 L/day women** (US adequate intake). About **20% from food**, 80% from drinks, coffee and tea included. Most healthy people meet their needs "by letting their thirst guide them". **No upper limit** was set. | IOM / National Academies (release 2004, report 2005) | guideline |
| **EU:** **2.5 L men, 2.0 L women**, total water | EFSA 2010 (press release; the full opinion wasn't collected) | guideline |
| Very active people in hot weather often need **6 L or more** in total | IOM release | guideline |
| **"8 × 8 oz":** "No scientific studies were found in support"; caffeinated drinks count | Valtin 2002 | review |
| During exercise, avoid losing more than **2% of body weight** as water. Sweat rates vary widely, so plans are individual. | ACSM, Sawka 2007 | guideline |
| **Water before meals:** about 2 kg more loss over 12 weeks (adults 55–75); −1.3 kg (borderline) in a UK primary-care trial | Dennis 2010; Parretti 2015 | RCTs |
| **Pooled:** water intake didn't significantly change weight (−0.33 kg, CI crossing zero); replacing sugary drinks with water came close (−0.81 kg) | Chen 2024 (8 RCTs) | meta-analysis |
| **Very high intakes:** low blood sodium is mainly an endurance-event problem, from drinking beyond thirst | Hew-Butler 2017 | review |

**What this means** (inference):
- **Drinks** at the official figures, with about a fifth of total water left to food, come to roughly **1.6–2.0 L (EU)** or **2.2–3.0 L (US)**. 64 oz (1.9 L) sits within that range. These are our numbers; neither agency publishes a drinks-only figure.
- There's **no per-kilogram rule**, so scaling by body weight isn't supported.
- The goal is best framed as a **habit target**, not a health requirement.
- The app shouldn't claim water helps weight loss.

## 3. Steps: the evidence

| Finding | Source | Label |
|---|---|---|
| Mortality risk fell with more steps, **levelling off at about 6,000–8,000 (age 60+) and 8,000–10,000 (under 60)** | Paluch 2022 (15 cohorts, 47,471 people) | meta-analysis |
| Benefit starts at about **2,500–4,000 steps**; each extra 1,000 steps: HR 0.85 for all-cause mortality | Banach 2023 (17 cohorts) | meta-analysis |
| Curves bend at about **5,000–7,000**. **7,000 vs 2,000** steps: all-cause mortality HR 0.53, with lower risks for CVD, dementia, depressive symptoms and falls. The authors call 7,000 "more realistic and achievable" for some. | Ding 2025 (57 studies) | meta-analysis |
| 8,000 vs 4,000 steps: HR 0.49 | Saint-Maurice 2020 (NHANES) | cohort |
| **Pace:** findings are mixed. Brisker steps added benefit in UK Biobank but not in NHANES once total steps were counted. | Del Pozo Cruz 2022; Saint-Maurice 2020 | cohorts |
| **Weight:** pedometer programmes without a diet averaged **−1.27 kg, about 0.05 kg a week** | Richardson 2008 | meta-analysis |
| Pedometer users added **about 2,500 steps/day**; having a goal predicted it | Bravata 2007 | meta-analysis |
| **Adaptive goals:** a fixed 10,000 gave a bigger early rise, but adaptive goals **declined less than half as fast** and were ahead by the end (4 months) | Adams 2017 | RCT |
| Step monitoring's effect shrinks over time (+1,126 steps at ≤4 months to +434 at 3–4 years); apps did less than pedometers | Chaudhry 2020 (70 RCTs) | meta-analysis |
| **10,000** traces to Japanese walking clubs and a business slogan; increments over a personal baseline are favoured | Tudor-Locke & Bassett 2004 | review |
| Recommended activity time comes to about **7,000–8,000 steps/day**; 30 brisk minutes ≈ 3,000 extra steps | Tudor-Locke 2011 | review |

**Other apps** (vendor-doc):
- **Fitbit / Google Health:** a 10,000 default, editable.
- **Google Fit:** Heart Points (150 moderate minutes a week), not steps.
- **Apple:** rings for move, exercise and stand, with no step target.
- **Samsung's** default isn't documented (forum posts say 6,000; unverified).

**What this means** (inference):
- **Baseline, then +1,000 every 2 weeks:** closer to the evidence than a fixed 10,000. Adaptive goals held up better.
- **The 8,000 cap:**
  - sits where benefit levels off for people 60 and over;
  - sits at the low end for younger adults, where it levels off at 8,000–10,000;
  - matches Ding's "realistic" 7,000-plus.
- **"+3,000 a day"** is about 30 brisk minutes. It's a real increase in activity, but the expected effect **on weight** is small. So it suits a "move more" option better than a "lose faster" one.

## 4. Options

### Water

| Option | What the user sees | For | Against |
|---|---|---|---|
| **W1. Keep 64 oz** (today), with clearer copy | Default 64 oz / 1.9 L. One info line: "A habit goal for drinks. Food adds water too, and you'll need more in heat or after exercise. Thirst is a good guide." | Inside both agencies' range; no change; no health claim | One size for everyone |
| **W2. A default by formula basis** | Drinks default about 1.6 L (female basis) or 2.0 L (male), from EFSA's figures less the share from food; average basis in between; editable | Ties to a published figure | Looks precise when it isn't; a body that needs more water isn't the same as a profile field |
| **W3. No default goal** | A tracker with no target until the user sets one | No implied requirement | Loses the habit nudge, which the reminders depend on |
| **W+ (any option):** "more on gym days" | An optional +500 ml on days with a logged workout | The guidance says more with exercise and heat | No per-person figure exists; keep it optional |

### Steps

| Option | What changes | For | Against |
|---|---|---|---|
| **S1. Keep the ramp and the 8,000 cap** (today) | — | Evidence-aligned; calm | Under 60, benefit keeps rising to 8,000–10,000 |
| **S2. Raise the cap to 10,000 for under-60s** | The ramp keeps going in +1,000 steps every 2 weeks | Matches Paluch's under-60 range | More pressure; the extra gains are smaller |
| **S3. Let the user set the cap** (default 8,000) | A setting from 6,000 to 12,000 | Respects choice | One more setting |

### The slow-loss "+3,000 steps" offer

| Option | What changes | For | Against |
|---|---|---|---|
| **O1. Keep +3,000** (today) | — | About 30 brisk minutes, a meaningful activity change | Its effect on weight is small (about 0.05 kg a week from pedometer programmes) |
| **O2. Keep it, with honest copy** | "More steps help health and add a little to your loss; the calorie option moves weight more" | Truthful; keeps the choice | Wordier |
| **O3. +2,000 instead** | Smaller ask | Closer to what pedometer programmes achieved (+2,000–2,500) | An even smaller weight effect |

**If asked to pick** (inference): **W1**, plus the optional W+ line; **S1**, or S3 if the owner wants control; **O2**.

## 5. If options are chosen

| Piece | Owner | Size |
|---|---|---|
| Water info line and copy (W1), optional gym-day extra (W+) | App 2 | **S** |
| A step cap by age (S2) or a setting (S3), in the shared ramp with tests | Build: Server (shared) and App 2 | **S** |
| The offer copy (O2), or the delta constant (O3) | Build: Server (shared constant) and App 2 copy | **S** |

- **No data, permission or Health Connect change.**
- The health copy guide (health-copy.md) applies to the new lines: no promises, and "estimated" where it fits.

## 6. Open questions for the PM, then the owner

1. **Water:** W1 with the info line (recommended)? Add W+?
2. **Step cap:** keep 8,000 (S1), or offer a setting (S3)?
3. **"+3,000 steps":** keep it with honest copy (O2)?

## Sources (read 2026-12-02; mostly abstracts)

| Kind | Source |
|---|---|
| guideline | National Academies, "Report sets dietary intake levels for water, salt and potassium" (2004 release; DRI report 2005, DOI 10.17226/10925), https://www.nationalacademies.org/news/report-sets-dietary-intake-levels-for-water-salt-and-potassium-to-maintain-health-and-reduce-chronic-disease-risk · EFSA, water DRVs (press release 2010-03-26), https://www.efsa.europa.eu/en/press/news/nda100326; opinion: EFSA Journal 8(3):1459 (not collected) |
| guideline | ACSM position stand: exercise and fluid replacement. Sawka MN et al. *Med Sci Sports Exerc* 2007;39(2):377–90. PMID 17277604 |
| review | Valtin H. "Drink at least eight glasses of water a day." Really? *Am J Physiol Regul Integr Comp Physiol* 2002;283(5):R993–1004. PMID 12376390 · Hew-Butler T et al. Exercise-associated hyponatremia: 2017 update. *Front Med* 2017;4:21. PMID 28316971 |
| RCT | Dennis EA et al. *Obesity* 2010;18(2):300–7. PMID 19661958 · Parretti HM et al. *Obesity* 2015;23(9):1785–91. PMID 26237305 · Adams MA et al. *BMC Public Health* 2017;17(1):286. PMID 28356097 |
| meta-analysis | Chen QY et al. *Nutrients* 2024;16(7):963. PMID 38612997 |
| meta-analysis | Paluch AE et al. *Lancet Public Health* 2022;7(3):e219–28. PMID 35247352 · Banach M et al. *Eur J Prev Cardiol* 2023;30(18):1975–85. PMID 37555441 · Ding D et al. *Lancet Public Health* 2025;10(8):e668–81. PMID 40713949 |
| cohort | Saint-Maurice PF et al. *JAMA* 2020;323(12):1151–60. PMID 32207799 · Del Pozo Cruz B et al. *JAMA Intern Med* 2022;182(11):1139–48. PMID 36094529 |
| meta-analysis | Bravata DM et al. *JAMA* 2007;298(19):2296–304. PMID 18029834 · Richardson CR et al. *Ann Fam Med* 2008;6(1):69–77. PMID 18195317 · Chaudhry UAR et al. *Int J Behav Nutr Phys Act* 2020;17(1):129. PMID 33036635 |
| review | Tudor-Locke C, Bassett DR. *Sports Med* 2004;34(1):1–8. PMID 14715035 · Tudor-Locke C et al. How many steps/day are enough? For adults. *Int J Behav Nutr Phys Act* 2011;8:79. PMID 21798015 |
| vendor-doc | Fitbit step goal, https://support.google.com/fitbit/answer/14236914 · Google Fit Heart Points, https://support.google.com/fit/answer/7619539 · Apple Watch activity, https://support.apple.com/guide/watch/track-daily-activity-with-apple-watch-apd3bf6d85a6/watchos |
| not collected | EFSA's full opinion (403); the National Academies report pages (blocked); the full text of the 2015 hyponatremia consensus (403) |
| internal | `app/src/features/water/settings.ts`, `server/src/shared/checkin/steps.ts` (`stepsBaseline`, `stepRamp`), `server/src/shared/checkin/constants.ts` (`slowStepsDelta`, `stepsOfferMax`), `app/src/features/checkin/stepsTarget.ts`, reminder-budget.md, health-copy.md |
