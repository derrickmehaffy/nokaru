# Reaching the goal weight: maintenance, and options

**The headline:** **the weekly check-in never looks at the goal weight.** Its adaptive offer runs the same way at the goal as on the way down. Once a user reaches the goal and their loss slows (or they gain a little, which the check-in counts as slow), it **offers another calorie cut or more steps** again. It's only ever an offer, never an automatic cut, and the decline cooldown, the calorie floor and medication mode still apply. The only goal-aware thing today is the milestone line, "Goal reached: {w}."

**The question:** what should Nokaru do when someone reaches their goal? This brief covers what the evidence says about keeping weight off, and what the targets, the check-in and the copy could do.

**What this isn't:** advice for any person. It describes options for the app. **Changes to the owner's own targets are his call.** The example uses synthetic figures.

**The short answer:**
1. **Fix the headline first, whatever else is chosen.** At or below the goal, the check-in should **never offer a cut**.
2. **A maintenance mode, chosen by the user, never automatic:**
   - the calorie target moves to **estimated maintenance** in one step (a gradual "reverse diet" did no better in the one trial);
   - a **band** around the goal: about ±0.7 kg or ±1.5 lb, as MacroFactor uses;
   - **a calm "re-start" point** about 2 kg above the goal, as in STOP Regain and WW.
3. **Keep the habits that predicted maintenance:**
   - weekly or more frequent weighing;
   - activity of about 200–300 minutes a week;
   - the protein target.
4. **The copy should say plainly** that some regain is common and isn't failure.

Checked 2026-12-02. Labels:
- **meta-analysis**, **RCT**, **cohort**, **review**: peer-reviewed, mostly abstracts.
- **guideline:** a society or agency.
- **vendor-doc:** an app's help page.
- **unverified:** a search snippet, or a source we couldn't open.
- **inference:** our own reasoning.

## 1. What the app does today

| Piece | Rule (code) |
|---|---|
| **Targets** | `computeTargets`: MSJ × 1.2 − 500, never below the floor; protein from the **goal** weight (targets-check.md) |
| **Check-in** | `checkInDecision`. Safety messages first, then: too early, not enough logging, a change too recent, declined recently, **on track (losing ≥ 0.25%/week)**, otherwise **slow, "gaining included"** → the slow offer: −150 kcal or +3,000 steps. **No input carries the goal.** |
| **Milestones** | `milestoneProgress`: steps every 5 lb down to the goal. At the goal, `nextLb` is null and the copy shows "Goal reached: {w}." The best-so-far marker shows when the trend is 0.5 lb or more above the best. |
| **Steps ramp** | Unaffected by the goal (water-and-steps.md) |

**So** (inference):
- **At the goal with a stable trend:** the check-in sees "slow" and offers a cut.
- **At the goal with a small gain:** the same.
- **Below the goal:** the same again, so the target keeps falling towards the floor.

## 2. The evidence

### How common regain is

| Finding | Source | Label |
|---|---|---|
| Across 29 long-term US programmes, people kept off about **17–29% of the loss at 5 years**, still on average more than 3 kg and 3% below their start. More exercise went with more kept off. | Anderson 2001 | meta-analysis |
| More than half the loss is typically regained within 2 years, and more than 80% by 5 years | Hall & Kahan 2018 | review |
| After 8 years of an intensive programme, **50% were still at least 5% down** (vs 36% with usual care) | Look AHEAD 2014 (5,145 adults with type 2 diabetes) | RCT |
| About 20% of people who intentionally lose 10% or more keep it off for a year or more | Wing & Hill 2001 | review |

### What pushes regain

| Finding | Source | Label |
|---|---|---|
| **Appetite rises about 100 kcal/day per kg lost,** more than three times the drop in energy expenditure | Polidori 2016 | secondary analysis of an RCT |
| Expenditure falls about 20–30 kcal/day per kg lost. Keeping weight off takes a sustained 300–500 kcal/day of effort. | Hall & Kahan 2018 | review |
| **Metabolic adaptation is small and fades:** −54 to −92 kcal/day, halving within weeks at stable weight, not significant at 1 year, and not predicting regain | Martins 2020 (two cohorts) | cohort |
| After extreme loss, resting expenditure was still about 500 kcal/day below prediction 6 years on, but it didn't predict regain | Fothergill 2016 (14 contestants) | cohort, extreme |

### What went with keeping it off

| Finding | Source | Label |
|---|---|---|
| Registry members who kept off a large loss: about **an hour of activity a day**, regular weighing, a consistent eating pattern on weekdays and weekends, and breakfast | Wing & Phelan 2005 (NWCR) | review |
| Over 10 years, more regain went with **less activity, less frequent weighing**, less restraint and more disinhibition | Thomas 2014 (2,886 people) | cohort (self-reported) |
| **STOP Regain** (people who'd lost about 19 kg): daily weighing plus a **colour-zone** system. Green within 3 lb of the start weight; yellow at 3–4 lb up, adjust; red at 5 lb up, restart active loss. In-person support cut those regaining 2.3 kg or more from 72% to 46% over 18 months. | Wing 2006; Brown University release 2006 | RCT; press |
| Daily weighing in that trial didn't harm mood; more weighing went with more restraint and fewer depressive symptoms | Wing 2007 | RCT (secondary) |
| Women keeping off 10% or more at 2 years reported about **275 minutes of activity a week** | Jakicic 2008 | RCT (post hoc) |

### Moving to maintenance

| Finding | Source | Label |
|---|---|---|
| **Gradual reverse dieting** (adding about 9–12% of calories a week) **vs one jump to estimated maintenance** vs unstructured eating, after a 5% loss: regain 3.7%, 2.7% and 1.3%, **not significantly different** | Rodriguez Da Silva 2025 (n = 49, resistance-trained) | RCT (small, preliminary) |
| In 2-week "energy balance" blocks between diet blocks, weight held at about 0 kg | Byrne 2018 (MATADOR, 51 men) | RCT |
| Other reverse-diet writing is theory or interviews, not outcome evidence | Trexler 2014; Peos 2019 | reviews |

### Guidelines and definitions

| Finding | Source | Label |
|---|---|---|
| A maintenance programme lasting a year or more; regular contact; **200–300 min/week of activity; weighing weekly or more often**; a reduced-calorie diet. No regain threshold is set. | Jensen 2013 (AHA/ACC/TOS) | guideline |
| Regain after diets is likely and isn't "failure"; maintenance support should follow | NICE NG246 (2025) | guideline, **search snippet only (403)** |
| Maintenance defined as a weight change **under 3%** | Stevens 2006 | review |
| Set personal "weight thresholds that signal the need for reengaging" | Hall & Kahan 2018 | review |

### How other apps do it (vendor-doc)

- **MacroFactor:** within **±1.5 lb** (about 0.7 kg) of the target, calories equal estimated expenditure. Above it, a small deficit of about 0.15% of body weight a week; below it, a small surplus. It works on the trend weight.
- **Noom:** maintenance mode shows a "Maintenance Zone" calorie budget, and the weight graph shows a band, not a downward line.
- **WW:** "Maintain Weight" adds a fixed amount to the budget, then adjusts weekly by ±3 Points on 500 g changes. An "intervention weight" about 2 kg above goal switches back to losing, with a short plan.
- **MyFitnessPal:** users switch to "maintain" themselves (forum reports; the help page wasn't collected).

## 3. Options

### A. The check-in at the goal (do this regardless)

| Option | Rule | For | Against |
|---|---|---|---|
| **A1. No cut at or below the goal** (recommended) | Add the goal to the check-in input. With the **trend at or below the goal**, a slow or gaining week gives `noOfferReason: 'atGoal'`, and the safety messages still run. | Fixes the headline with one shared change | None found |
| A2. Keep today's behaviour | — | — | Keeps cutting below the goal, towards the floor |

### B. Entering maintenance

| Option | What the user sees | For | Against |
|---|---|---|---|
| **B1. An offer at the check-in** (recommended) | When the trend has been at or below the goal for 2 weeks: "**You've reached your goal.** Keep going, or switch to maintenance?" with the choices **Maintain** / **Set a new goal** / **Not now**. | Nothing changes without a tap; fits the check-in's offer pattern | Waits for a check-in |
| B2. Automatic | Switches at the goal | No step | Changes a target without consent; against the app's pattern |
| B3. Manual only | A Settings switch | Simple | Users may never find it |

### C. The maintenance calorie target

| Option | Rule | For | Against |
|---|---|---|---|
| **C1. One step to estimated maintenance** (recommended) | **Average logged intake over the last 4 weeks + the trend's loss converted to kcal** (about 7,700 kcal per kg), rounded to 10, never below the floor. Shown as "estimated". | One trial found no benefit from going slowly; MacroFactor jumps | Relies on logging accuracy (the next research item); the 7,700 rule is rough |
| C2. Stepwise ("reverse diet") | +100–150 kcal a week until the trend holds | Feels gentler | No evidence it reduces regain; slower to reach balance |
| C3. A formula (MSJ × activity factor) | As for the starting target, without the −500 | Simple | The × 1.2 factor underestimates (targets-check.md) |

**Synthetic example** (C1): over 4 weeks, someone logs an average of **1,650 kcal** while the trend falls **0.3 kg a week**. The estimate is 1,650 + 0.3 × 7,700 ÷ 7 ≈ **1,980 kcal**, a target of 1,980. Their next check-ins adjust it within the band (D).

### D. The band and the re-start point

| Option | Rule | For | Against |
|---|---|---|---|
| **D1. A band, plus a re-start point** (recommended) | **Green:** the trend within ±0.7 kg (±1.5 lb) of the goal; no change. **Above the band:** the check-in offers −100 kcal. **Below it:** +100 kcal. **The re-start point**, 2 kg (about 4–5 lb) over the goal: "**Want to switch back to losing for a while?**" with a one-tap return to the losing target. | Mirrors MacroFactor's band and the STOP Regain and WW thresholds; calm | Two new numbers to explain |
| D2. A band only | as D1, without the re-start point | Simpler | No clear "time to act" moment |
| D3. A percentage band | ±1.5% and +3% (Stevens' under-3%) | Scales with body size | Harder to say in plain words |

### E. What else changes in maintenance

- **Weighing:** keep reminders, but at most weekly by default, within the reminder budget. The guideline and STOP Regain both point to frequent weighing.
- **Steps:** the ramp keeps its cap. No slow-loss "+3,000" offer in maintenance.
- **Protein:** unchanged, since it's already based on the goal weight.
- **Milestones:** the staircase becomes a "**band**" view: the trend line with the green band shaded, and no downward steps (Noom's pattern).
- **Medication mode:** the same rules, with prescriber wording; never an automatic change.
- **Copy** (per health-copy.md):
  - "Keeping weight steady takes ongoing effort, and small ups and downs are normal."
  - Never "failure", "slip" or "regain" alone. Use "**a little above your range**".

## 4. If options are chosen

| Piece | Owner | Size |
|---|---|---|
| **A1:** add `goalWeightKg` and the trend to `CheckInDecisionInput`, plus an `atGoal` reason, with tests | Build: Server (shared) | **S** |
| **B1, C1, D1:** a `phase: 'losing' \| 'maintaining'` on the profile; the maintenance estimate; the band offers and the re-start offer in `checkInDecision`; tests | Build: Server (shared, contract) | **M** |
| The goal offer, maintenance view, band chart, settings and copy | App 2 | **M** |
| Claude connector: `get_targets` shows the phase (read only) | Build: Server | **S** |

- **Data:** one profile field (the phase), plus the targets the check-in already stores.
- **Permissions:** none new.
- **Older apps:** versions 1.4–1.6 run `checkInDecision` **on the phone**, so until they update they keep making the slow offer at the goal, and they show the losing view. A1 reaches users only with the app update that ships it (QA 3).

## 5. Open questions for the PM, then the owner

1. **A1, no cut at or below the goal:** ship it on its own first (recommended)?
2. **Maintenance:** B1 (offer) + C1 (one step to estimated maintenance) + D1 (band and re-start point)?
3. **The band and the re-start point:** ±0.7 kg and +2 kg, or percentages?

## Sources (read 2026-12-02; mostly abstracts)

| Kind | Source |
|---|---|
| meta-analysis | Anderson JW et al. Long-term weight-loss maintenance: a meta-analysis of US studies. *Am J Clin Nutr* 2001;74:579–84. PMID 11684524 |
| review | Hall KD, Kahan S. Maintenance of lost weight and long-term management of obesity. *Med Clin North Am* 2018;102:183–97. PMID 29156185 · Wing RR, Hill JO. *Annu Rev Nutr* 2001;21:323–41. PMID 11375440 · Wing RR, Phelan S. *Am J Clin Nutr* 2005;82(1 Suppl):222S–5S. PMID 16002825 · Stevens J et al. *Int J Obes* 2006;30:391–9. PMID 16302013 · Rosenbaum M, Leibel RL. *Int J Obes* 2010;34 Suppl 1:S47–55. PMID 20935667 · Trexler ET et al. *J Int Soc Sports Nutr* 2014;11:7. PMID 24571926 · Peos JJ et al. *Sports* 2019;7:22. PMID 30654501 |
| RCT | Look AHEAD Research Group. *Obesity* 2014;22:5–13. PMID 24307184 · Wing RR et al. A self-regulation program for maintenance of weight loss (STOP Regain). *N Engl J Med* 2006;355:1563–71. PMID 17035649 · Wing RR et al. *J Consult Clin Psychol* 2007;75:652–6. PMID 17663619 · Jakicic JM et al. *Arch Intern Med* 2008;168:1550–9. PMID 18663167 · Byrne NM et al. (MATADOR) *Int J Obes* 2018;42:129–38. PMID 28925405 · Rodriguez Da Silva V et al. *J Int Soc Sports Nutr* 2025;22(Suppl 2):2550185. PMC12381988 |
| cohort | Thomas JG et al. *Am J Prev Med* 2014;46:17–23. PMID 24355667 · Martins C et al. *Am J Clin Nutr* 2020;112:558–65. PMID 32386226 · Martins C et al. *Am J Clin Nutr* 2020;112:1212–8. PMID 32844188 · Fothergill E et al. *Obesity* 2016;24:1612–9. PMID 27136388 · Polidori D et al. *Obesity* 2016;24:2289–95. PMID 27804272 |
| guideline | Jensen MD et al. 2013 AHA/ACC/TOS guideline. *Circulation* 2014;129(25 Suppl 2):S102–38. PMID 24222017 · NICE NG246 (2025; not collected, 403) |
| press | Brown University news release on STOP Regain (July 2006), archive2.news.brown.edu/1987-2007/2006-07/06-035.html |
| vendor-doc | MacroFactor, "How does dynamic maintenance work" (help.macrofactorapp.com) · Noom, "Maintenance mode" (noom.com support FAQ, 2026) · WW NZ, "How to maintain your weight loss" (2024-03-15) |
| not collected | NICE pages (403); the NEJM full text (403); MyFitnessPal's support article (403); Lose It! (no page found) |
| internal | `server/src/shared/checkin/decision.ts` (`checkInDecision`), `checkin/progress.ts` (`milestoneProgress`), `targets.ts` (`computeTargets`), `app/src/features/checkin/copy.ts` (`milestone.goal`), targets-check.md, weight-trend.md, water-and-steps.md, reminder-budget.md, health-copy.md |
