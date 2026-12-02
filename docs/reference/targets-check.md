# Calorie and protein targets: what the formula does, and options

**The question:** Nokaru's daily calorie and protein targets are the numbers a user sees most. How do the formulas in `server/src/shared/targets.ts` compare with the evidence for someone losing weight while starting to lift? What could they do differently, and at what cost?

**What this isn't:** advice for any person. It describes what the app's formula could do. **Any change to the owner's own targets is his decision.** The worked example below uses synthetic example figures.

**The short answer:**
- **The formula is defensible as it stands.** Mifflin–St Jeor is the best common equation. The protein target (0.8 g per lb of goal weight ≈ 1.76 g/kg of goal weight) sits inside the evidence-based range.
- **The calorie floors** are conservative product-safety floors. They're not physiological limits.
- **The main gap is the activity factor.** ×1.2 is roughly the expenditure of people who can't walk, so the real starting deficit is usually **about 900–1,000 kcal, not 500** (~890 in the synthetic example). The week-4 adaptive target corrects it, and the copy already says "a moderate deficit". §4 gives options and trade-offs.

Checked 2026-12-02. Labels:
- **peer-reviewed:** a PubMed abstract or paper.
- **guideline:** an NHLBI or AHA/ACC/TOS document.
- **position stand:** a professional society's consensus.
- **inference:** our own arithmetic.

This builds on the project's private research library (02-weight-loss, 2026-11-28). Its public-safe findings are summarised here with their sources.

## 1. What the app does today (`targets.ts`, spec §10)

| Piece | Rule |
|---|---|
| Resting energy | Mifflin–St Jeor (MSJ), with the formula basis's constant: male +5, female −161, average −78 |
| Expenditure | MSJ × **1.2** (always; the "usual day" answer is stored as context only) |
| Calories | expenditure − **500**, never below the **floor** (1,500 male · 1,200 female · 1,350 average), rounded to 10 |
| Protein | **0.8 g per lb of goal weight**, rounded to 5; a "protein day" is ≥ 85% of it |
| Adaptation | from week 4: loss **< 0.25 %/week** over days 8–28 (a least-squares slope, ≥ 4 weigh-ins a week) → an *offer* of −150 kcal or +3,000 steps a day. Faster than 1 %/week → an offer to eat about 200 more. Doctor trigger at min(1.5 %/week, 1.5 kg/week) |

**Synthetic example figures:** a 45-year-old woman (female formula basis), 165 cm, 90 kg (198 lb), with a goal of 75 kg (165 lb) and a typical sedentary-to-light day (inference, from the formula):

| | Value |
|---|---|
| MSJ resting energy | 1,545 kcal |
| Formula expenditure (× 1.2) | 1,854 kcal |
| **Calorie target** | **1,350 kcal** (above her 1,200 floor) |
| Likely true expenditure for a sedentary-to-light day (× ~1.45) | ~2,240 kcal |
| **Likely real deficit** | **~890 kcal a day** (roughly 0.8 kg or 1.8 lb a week at first by the simple 7,700 kcal/kg rule, which overestimates over time) |
| **Protein target** | **130 g** ≈ 1.73 g/kg of goal weight ≈ 1.44 g/kg of current weight |

## 2. Calories: the evidence

| Finding | Source |
|---|---|
| **MSJ estimates resting energy within 10% of measured in more people** than Harris–Benedict, Owen or WHO/FAO/UNU, with or without obesity. But noteworthy individual errors remain, so any equation is a starting estimate. | peer-reviewed, Frankenfield 2005 (ADA systematic review) |
| **×1.2 sits at the very bottom of measured human activity levels.** Doubly-labelled-water data put sedentary and light lifestyles at about 1.40–1.69 × resting energy. | peer-reviewed, Black 1996 (574 doubly-labelled-water measurements); FAO/WHO/UNU via the library |
| The guideline loss rate is 1–2 lb a week, from a **500–1,000 kcal** daily deficit | guideline, NHLBI Practical Guide (2000) |
| **1,200–1,500 (women) and 1,500–1,800 (men) are prescription ranges** for supervised programmes, not floors where harm starts | guideline, AHA/ACC/TOS 2013 (Jensen); NHLBI |
| A fixed 500 kcal deficit is **proportionally harsher for smaller people** | inference, from the same guidelines |
| Slower loss (about 0.7 vs 1.4 %/week) kept more lean mass in strength-training athletes | peer-reviewed, Garthe 2011 (elite athletes; may not transfer) |
| Weight responds slowly to a change in intake, and appetite rises about 100 kcal a day per kg lost, so loss slows over time | peer-reviewed, Hall 2011; Polidori 2016 (via the library) |

**What this means** (inference): the ×1.2 start gives a **real deficit near the top of the guideline range** for most people with a sedentary-to-light day. That's within guidelines, and the week-4 offer exists to correct it. The costs are faster early loss (more often tripping the ">1 %/week" offer) and possibly more hunger. For **small users**, the floor rather than the deficit sets the target.

## 3. Protein: the evidence

| Finding | Source |
|---|---|
| **1.4–2.0 g/kg a day** is enough for most exercising people. Higher intakes (2.3–3.1 g/kg) may help resistance-trained people keep lean mass in a deficit. | position stand, ISSN (Jäger 2017) |
| Protein supplementation during resistance training increased muscle mass and strength. **Gains plateaued at about 1.6 g/kg a day**; the upper confidence bound was higher. | peer-reviewed, Morton 2018 (meta-analysis, 49 RCTs) |
| More protein gives **small additional gains in lean mass** and lower-body strength during resistance training | peer-reviewed, Nunes 2022 (systematic review and meta-analysis) |
| Higher-protein energy-restricted diets kept slightly more fat-free mass (~0.4 kg) and lost slightly more fat | peer-reviewed, Wycherley 2012 (meta-analysis, 24 RCTs) |
| In a large deficit with intense exercise, **2.4 g/kg** gained lean mass and lost more fat than 1.2 g/kg | peer-reviewed, Longland 2016 (young men, extreme protocol) |
| **Per kg of what?** In obesity, g/kg of *current* weight overstates need. Practitioners use goal, ideal or adjusted weight. | expert opinion (the library) |

**What this means** (inference): 0.8 g/lb of goal weight (≈ 1.76 g/kg of goal weight) sits **inside the ISSN range and above Morton's ~1.6 plateau**. It's a sensible default. Higher intakes may protect lean mass a little more in a deficit, at the cost of being harder to hit, especially with fewer meals a day.

## 4. Options, with trade-offs

These are options for the owner. Each keeps the floors, the adaptive offers and the safety rules.

### Calories

| Option | Example target (synthetic example) | For | Against |
|---|---|---|---|
| **A. Keep × 1.2 − 500** (today) | 1,350 | Conservative start; the adaptive target corrects it at week 4; no change needed | The real deficit is ~900–1,000 kcal, at the top of the guideline range; more early ">1 %/week" offers; hungrier start |
| **B. × 1.4 − 500** | 1,660 | The stated "moderate deficit" is closer to real; gentler start | Slower early loss; for someone truly sedentary, closer to maintenance until week 4 |
| **C. A percentage deficit: 20–25% of × 1.4** | 1,620–1,730 | Scales with body size, so it's fairer to small and large users | A new rule to explain; still an estimate, corrected at week 4 |

### Protein

| Option | Example target (goal 75 kg) | For | Against |
|---|---|---|---|
| **A. Keep 0.8 g/lb of goal weight** (today, ≈ 1.76 g/kg goal) | 130 g | Inside the ISSN range, above Morton's plateau; simple | — |
| **B. 1.6 g/kg of goal weight** | 120 g | Morton's plateau; easier with fewer meals a day | At the edge of "enough"; less lean-mass margin in a deficit |
| **C. 2.0–2.2 g/kg of goal weight** | 150–165 g | More lean-mass protection in a deficit (ISSN's upper range; Longland) | Harder to reach; small added benefit for a beginner |
| **D. A user choice within 1.6–2.2 g/kg of goal**, default as A | 120–165 g | Respects preference and appetite | One more setting to explain |

### Floors

**Keep as is** (1,500 / 1,200 / 1,350). They're conservative product-safety floors drawn from guideline prescription ranges (AHA/ACC/TOS; NHLBI). They aren't physiological limits, and the docs should say so. The "logged under 1,200" prompt stays gentle.

## 5. If an option is chosen

| Piece | Owner | Size |
|---|---|---|
| `computeTargets` (factor, percentage rule or protein basis) + tests | Build: Server (shared) | **S** |
| Copy: "an estimate the app tunes after 4 weeks", and the option's wording | App 2 (onboarding, settings) | **S** |
| Existing users: recompute on the next 5-lb trend step (spec §10), or offer "Update my targets?" once | App 2 | **S** |

**No data or permission change.** The health copy guide's (#491) rules apply to any new wording: no targets the user didn't set, and "estimated".

## Sources (read 2026-12-02; library items read 2026-11-28)

| Kind | Source |
|---|---|
| peer-reviewed | Frankenfield D, Roth-Yousey L, Compher C. Comparison of predictive equations for resting metabolic rate in healthy nonobese and obese adults: a systematic review. *J Am Diet Assoc* 2005;105(5):775-89. PMID 15883556 |
| peer-reviewed | Black AE et al. Human energy expenditure in affluent societies: 574 doubly-labelled water measurements. *Eur J Clin Nutr* 1996;50(2):72-92. PMID 8641250 |
| guideline | NHLBI/NAASO. *The Practical Guide* (NIH Pub. No. 00-4084), 2000: https://www.nhlbi.nih.gov/files/docs/guidelines/prctgd_c.pdf |
| guideline | Jensen MD et al. 2013 AHA/ACC/TOS guideline for the management of overweight and obesity in adults. *Circulation* 2014;129(25 Suppl 2):S102-38. PMID 24222017 |
| peer-reviewed | Garthe I et al. Two different weight-loss rates in elite athletes. *Int J Sport Nutr Exerc Metab* 2011;21(2):97-104 |
| peer-reviewed | Hall KD et al. Quantification of the effect of energy imbalance on bodyweight. *Lancet* 2011; Polidori D et al. *Obesity* 2016 (via the library) |
| position stand | Jäger R et al. ISSN position stand: protein and exercise. *J Int Soc Sports Nutr* 2017;14:20. PMID 28642676 |
| peer-reviewed | Morton RW et al. Protein supplementation and resistance-training gains: meta-analysis. *Br J Sports Med* 2018;52(6):376-84 |
| peer-reviewed | Nunes EA et al. Protein intake to support muscle mass and function in healthy adults: systematic review and meta-analysis. *J Cachexia Sarcopenia Muscle* 2022;13(2):795-810. PMID 35187864 |
| peer-reviewed | Wycherley TP et al. Energy-restricted high-protein diets: meta-analysis. *Am J Clin Nutr* 2012;96(6):1281-98 |
| peer-reviewed | Longland TM et al. Higher compared with lower dietary protein during an energy deficit combined with intense exercise. *Am J Clin Nutr* 2016;103(3):738-46 |
| internal | `server/src/shared/targets.ts` (`computeTargets`, `CALORIE_FLOOR`, `BMR_CONSTANT`), `server/src/shared/checkin/` (offers and safety), the design spec §10, the research library 02-weight-loss (private) |
