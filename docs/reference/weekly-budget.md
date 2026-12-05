# Weekly vs daily calories: evidence and options

**The question:** Nokaru gives one daily calorie target ("830 kcal left"). Some apps let users **bank** unused calories, or plan **higher days** such as weekends, while keeping the same weekly total. Should Nokaru offer that?

**What this isn't:** advice for any person. It's an option for the app. **Changes to the owner's own targets are his call.**

**The short answer:**
- **No study tests a weekly budget with banking.** The nearest evidence is intermittent restriction: cutting harder on some days than others.
- **Intermittent restriction gives about the same weight loss as a steady daily cut,** across several meta-analyses, the largest with 99 trials. Adherence is no better.
- **In one alternate-day trial:**
  - people overshot the low days and undershot the high ones;
  - more dropped out;
  - another trial reported more hunger.
- **Consistency across the week predicted keeping weight off.** Weight loss also stalls at weekends.
- **A "flexible" mindset** (one treat doesn't ruin the day) goes with better outcomes, but that's a trait, not a banking feature.
- **MacroFactor's own help warns** that rolling unused calories over can encourage under-eating all week to splurge at the weekend.
- **So:**
  - keep the daily target;
  - add a calm **weekly view** (the week's average against the target);
  - if anything more, offer **planned higher days** set in advance, with the floor every day. Not automatic banking.

Checked 2026-12-02. Labels:
- **meta-analysis**, **RCT**, **cohort**, **cross-sectional**: peer-reviewed, abstracts.
- **vendor-doc:** an app's help page.
- **unverified:** a store listing or forum.
- **inference:** our own reasoning.

## 1. What the app does today

- **Today:** the Today screen shows the day's target as "830 kcal left", "~200 over" or "Right around your target". Over the target is plain text, never red (spec §4).
- **The check-in** already thinks in weeks:
  - it uses 7-day averages;
  - it flags a week averaging under 1,200 kcal (`safety.lowWeek`), and two such weeks in a row (`safety.lowIntake.doctor`) (`decision.ts`).
- **There's no weekly budget, no banking and no per-day targets.**

## 2. The evidence

### Intermittent vs steady restriction

| Finding | Source | Label |
|---|---|---|
| No difference in weight over 6 months or more (mean difference 0.08 kg) | Headland 2016 (9 studies) | meta-analysis |
| No significant difference: −1.0 kg (CI crossing zero) | Harris 2018 (6 RCTs) | meta-analysis |
| No significant difference: −0.6 kg | Cioffi 2018 (11 RCTs) | meta-analysis |
| Only **alternate-day fasting** beat a steady cut, by 1.3 kg (moderate certainty). In trials of 24 weeks or more, none beat the others. "Broadly similar." | Semnani-Azad 2025, *BMJ* (99 RCTs, 6,582 adults) | network meta-analysis |
| 5:2 vs daily, 1 year: −8.0 vs −9.0 kg, similar regain, **more hunger** with 5:2 | Sundfør 2018 (n = 112) | RCT |
| Daily vs week-on/week-off vs 5:2, 1 year: −6.6, −5.1 and −5.0 kg, no significant difference; 56% dropped out overall | Headland 2019 (n = 332) | RCT |
| Alternate-day fasting: **38% dropped out vs 29%** for a daily cut. People **ate more than planned on low days and less on high days**; the daily group mostly met targets. | Trepanowski 2017 (n = 100) | RCT |

### Weekends and consistency

| Finding | Source | Label |
|---|---|---|
| People who **ate the same way all week** were more likely to keep weight within 5 lb over the next year (OR 1.58) than people who were stricter on weekdays | Gorin 2004 (NWCR, 1,429 people) | cohort |
| During a year of calorie restriction, people **stopped losing weight at weekends** | Racette 2008 (n = 48) | RCT secondary analysis |
| Weight peaks Sunday–Monday and falls through the week, most clearly in people who lose or maintain | Orsama 2014; Turicchi 2020 | cohort |

### Flexible eating and higher days

| Finding | Source | Label |
|---|---|---|
| **Flexible** control went with lower BMI, less binge eating and more success; **rigid** control with the opposite | Westenhoefer 1999 (54,517) and 2013 | cohort |
| Rigid dieting went with eating-disorder symptoms and low mood | Stewart 2002 | cross-sectional |
| 11 restricted days then 3 free days: less hunger and better adherence than steady restriction (small, 6 weeks) | Davoodi 2014 (n = 74) | RCT |
| Two higher-carbohydrate days a week kept more lean mass (7 weeks, trained adults) | Campbell 2020 (n = 27) | RCT |
| Two-week breaks at maintenance: more loss than continuous restriction | Byrne 2018 (MATADOR) | RCT |

### Risks

| Finding | Source | Label |
|---|---|---|
| No study tests whether calorie banking causes compensatory restriction | — | not found |
| Among people with an eating disorder, most MyFitnessPal users felt it contributed. People tracking for weight or shape reasons reported more all-or-nothing thinking. | Levinson 2017; Messer 2021 | cross-sectional |
| MacroFactor doesn't roll calories over automatically, and doesn't recommend rollover for most users, warning of binge-and-restrict patterns | MacroFactor help (articles 92, 108) | vendor-doc |

### How other apps do it

- **MacroFactor:**
  - a weekly goal stays fixed when a day is raised; the other days fall;
  - planned "calorie shifting" on coached plans;
  - rollover is manual only, and not recommended (vendor-doc).
- **WW:**
  - up to **4 unused daily Points** roll into the weekly budget automatically, with no rollover on weigh-in day;
  - the weekly budget resets each week;
  - the daily budget is still shown, and rollover can be turned off (vendor-doc).
- **Lose It!:** a premium "Calorie Schedule" for planned higher days (unverified; the help centre wasn't collected).
- **Cronometer:** a target template per weekday, with no rollover (vendor-doc).
- **MyFitnessPal:** goals by day of the week on Premium (search snippet; the support page wasn't collected).

## 3. Options

| Option | What the user sees | For | Against | Owner, size |
|---|---|---|---|---|
| **K1. Keep the daily target, and add a weekly view** (recommended) | A line under the Today hero, or on Progress: "**This week: 1,640 a day on average · target 1,650**". It's information only; nothing carries over. | Shows that one big day doesn't matter, the "flexible" mindset, without banking; consistent with the check-in, which already uses weekly averages | One more line | App 2; **S** |
| **K2. Planned higher days** (optional, off by default) | In Settings, pick up to 2 days a week and an amount (for example +300 on Saturday). The other days fall to keep the weekly total. **No day goes below the floor;** if it would, the higher day is capped. | Fits a planned weekend without guilt; set ahead, not reactive; MacroFactor and Lose It! do the same | Weekend eating is linked to stalled loss and regain, so it may enable the pattern it plans for; more to explain | Build: Server (shared targets) + App 2; **S–M** |
| **K3. Automatic rollover** (WW-style) | Unused calories, capped at about 300, move to later days that week | Familiar | The evidence points toward consistency; risks under-eating to "save up"; MacroFactor advises against it | — |
| K4. A weekly budget only | One weekly number | Maximum flexibility | Loses the daily anchor; the most room for binge-and-restrict | — |

**Rules for any option** (inference):
- **The daily floor holds every day.** A low day never goes under the formula basis's floor.
- **The low-intake safety messages stay weekly**, as today.
- **Medication mode:** K2 is unavailable.
- **The copy never says** "save up", "earn", "cheat day" or "make up for it" (health-copy.md).

## 4. If an option is chosen

| Piece | Owner | Size |
|---|---|---|
| K1: a weekly average from logged days (unlogged days left out), with copy that says how many days it covers (for example "average of 5 logged days") | App 2 | **S** |
| K2: per-weekday targets in `computeTargets` with the floor per day, a profile field (a closed list of up to 2 days, and a bounded amount), the settings screen, and tests | Build: Server (shared, contract) + App 2 | **S–M** |

- **Data:** K1 none; K2 one small profile field.
- **Permissions:** none.

## 5. Open questions for the PM, then the owner

1. **K1, the weekly view:** yes (recommended)?
2. **K2, planned higher days:** offer it, off by default, or leave it out?
3. **K3, automatic rollover:** confirm it's left out?

**Decided (PM, 2026-12-02):**
- **K1:** approved for the backlog.
- **K3 and K4:** rejected.
- **K2:** not decided. If it's built (Security):
  - a closed weekday list (at most 2) and a bounded amount;
  - the daily floor and medication mode enforced in the shared `computeTargets`, not only hidden in the UI;
  - connector writes only through a confirm token, if ever added.

## Sources (read 2026-12-02; abstracts)

| Kind | Source |
|---|---|
| meta-analysis | Headland M et al. *Nutrients* 2016;8(6):354. PMID 27338458 · Harris L et al. *JBI Database Syst Rev* 2018;16(2):507–47. PMID 29419624 · Cioffi I et al. *J Transl Med* 2018;16:371. PMID 30583725 · Enríquez Guerrero A et al. *Eur J Clin Nutr* 2021;75(7):1024–39. PMID 33293678 · Semnani-Azad Z et al. *BMJ* 2025;389:e082007. PMID 40533200 · Huang J et al. *Int J Behav Nutr Phys Act* 2024;21:108. PMID 39327619 |
| RCT | Harvie MN et al. *Int J Obes* 2011;35(5):714–27. PMID 20921964 · Harvie M et al. *Br J Nutr* 2013;110(8):1534–47. PMID 23591120 · Sundfør TM et al. *Nutr Metab Cardiovasc Dis* 2018;28(7):698–706. PMID 29778565 · Headland ML et al. *Int J Obes* 2019;43(10):2028–36. PMID 30470804 · Trepanowski JF et al. *JAMA Intern Med* 2017;177(7):930–8. PMID 28459931 · Racette SB et al. *Obesity* 2008;16(8):1826–30. PMID 18551108 · Davoodi SH et al. *Int J Prev Med* 2014;5(4):447–56. PMID 24829732 · Campbell BI et al. *J Funct Morphol Kinesiol* 2020;5(1):19. PMID 33467235 · Byrne NM et al. *Int J Obes* 2018;42(2):129–38. PMID 28925405 |
| cohort | Gorin AA et al. *Int J Obes* 2004;28(2):278–81. PMID 14647183 · Orsama AL et al. *Obes Facts* 2014;7(1):36–47. PMID 24504358 · Turicchi J et al. *PLoS One* 2020. PMID 32353079 · Westenhoefer J et al. *Int J Eat Disord* 1999;26(1):53–64. PMID 10349584 · Westenhoefer J et al. *Eat Behav* 2013;14(1):69–72. PMID 23265405 |
| cross-sectional | Stewart TM et al. *Appetite* 2002;38(1):39–44. PMID 11883916 · Levinson CA et al. *Eat Behav* 2017. PMID 28843591 · Messer M et al. *Eat Behav* 2021. PMID 34543856 |
| vendor-doc | MacroFactor help: weekly budget (article 92), rollover (108), refeeds (30) · WW, "Rollovers" (2023-04-05) · Cronometer, Macro Scheduler (2021-10-28) · Noom, calorie goals blog |
| unverified | Lose It! Calorie Schedule (App Store listing; help centre not collected) · MyFitnessPal goals by day (search snippet; support page 403) |
| internal | `app/src/features/today/Hero.tsx`, `server/src/shared/checkin/decision.ts` (`safety.lowWeek`, `safety.lowIntake.doctor`), `server/src/shared/targets.ts`, health-copy.md |
