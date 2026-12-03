# Coming back after a gap: what the app could show

**The question:** people stop logging for days or weeks (a holiday, illness, a busy month) and then come back. What does Nokaru do today when they return, what does the evidence say about lapses and returning, and what should the app show?

**What this isn't:** advice for any person, or psychological advice. It's about the app's screens and rules.

**The short answer:**
- **Today the app has no idea a gap happened.**
  - The check-in quietly says there isn't enough data.
  - The gym hint suggests last session's weights however long ago that was.
  - Reminders carry on as before.
  - Nothing says "welcome back". That's calm, but it misses the moment.
- **What helps, from the evidence:**
  - **Gaps are normal.** Most people stop logging within weeks, and most smart-scale users have a gap of a month or more.
  - **How people explain a lapse matters.** Blaming oneself predicted worse results.
  - **Showing a broken streak lowers re-engagement.** Nokaru has no streaks; keep it that way.
  - **Weight often rises a little during long gaps.** Saying so in advance takes the sting out.
- **What doesn't help much:** re-engagement pushes (about +4% use) and "fresh start" reminders (no effect in the one large trial).
- **Strength fades little in the first 3–4 weeks off** and comes back quickly.
- **So:**
  - a **quiet welcome-back card** after 7 or more days away, with no counts of missed days;
  - a **gentler first gym session** after 3 or more weeks off;
  - **clear check-in wording** while data rebuilds;
  - **at most one** "we're here when you're ready" notification, off by default.

Checked 2026-12-02. Labels:
- **meta-analysis**, **RCT**, **cohort**, **review**, **experiments**: peer-reviewed, mostly abstracts.
- **vendor-doc:** an app's help page.
- **unverified:** a secondary source.
- **inference:** our own reasoning.

**A caution on sources:** three of the cohort papers on weight during gaps (Helander 2014 and 2016) are co-authored by Brian Wansink, some of whose other work was later retracted. These papers weren't marked retracted when checked in PubMed. Vuorinen 2021, a larger cohort, finds the same direction.

## 1. What the app does today after a gap

| Area | Today (code) |
|---|---|
| **Check-in** | The rate needs **4 or more weigh-in days in each window week** (`rate.ts`, A4), otherwise `notEnoughData`. The offer needs **5 or more logged days a week** (`decision.ts`), otherwise `notEnoughLogging`. After a gap, the check-in shows its "not enough data" state for up to 3 weeks. |
| **Weight trend** | A gap counts as one step (weight-trend.md). The PM chose a time-aware α (B2), so after a gap the trend moves further toward the new weight. |
| **Steps** | The ramp holds at `notEnoughData` with fewer than 4 days of data in a week (`steps.ts`) |
| **Gym** | The plan week counts **sessions, not calendar time** (`weekOf`). The next-session hint uses the last normal session **however long ago** (`progressionHint`). |
| **Reminders** | The evening check, the Monday check-in and water carry on as set (`reminders/`). Nothing reacts to inactivity. |
| **Streaks** | None. The health copy guide rules out streak and "missed" framing (health-copy.md). |

## 2. The evidence

### Lapses and how they're explained

| Finding | Source | Label |
|---|---|---|
| On a very-low-calorie diet, people who **blamed their first lapse on themselves** lost less weight than those who blamed the situation (r = −0.36), and dropped out sooner | Mooney 1992 (n = 76) | cohort |
| A "what the hell" effect after breaking a diet rule, linked to short-term goals | Cochran & Tesser 1996 (book chapter) | unverified |
| Self-compassion after eating something off-plan reduced distress and later eating in restrictive eaters | Adams & Leary 2007 | lab experiment |
| Self-compassion looked helpful for eating behaviour and weight, but the studies are few and weak | Rahimi-Ardabili 2018 (6 studies); Brenton-Peters 2021 (20 studies) | systematic reviews |
| No trial found that tests telling people "a lapse is normal" | — | not found |

### How fast logging drops, and gaps

| Finding | Source | Label |
|---|---|---|
| In a food-photo app, only **2.6%** of 189,770 users became active users | Helander 2014 | cohort |
| Diet self-monitoring "declines quickly"; logging was 1.9–5.3 days a week | Patel 2019 (n = 105) | RCT |
| Fewer than half were still tracking after week 10. Days with 2 or more eating occasions logged predicted weight loss best. | Turner-McGrievy 2019 | RCT secondary analysis |
| **72.5%** of 9,768 smart-scale users had a gap of 30 days or more, and weight rose during gaps: **+0.6 to +1.4 kg** by BMI group | Vuorinen 2021 | cohort |
| Weighing breaks longer than a month carried a risk of gain | Helander 2014 (n = 40) | cohort |
| Weight was 0.4–0.6% higher after Christmas; about half came off soon after | Helander 2016 | cohort (letter) |

### Fresh starts, streaks and messages

| Finding | Source | Label |
|---|---|---|
| Diet searches, gym visits and goal-setting rise after a new week, month, year or birthday | Dai 2014 | archival field studies |
| Reminders timed to "fresh start" dates **didn't improve** medication adherence | Dai 2017 (n = 13,323) | RCT (null) |
| An intact streak raised later engagement compared with a broken one. The effect was bigger when people blamed themselves, and smaller when the streak could be repaired. | Silverman & Barasch 2023 (7 studies) | experiments |
| A streak freeze raised daily active learners by **0.38%** | Duolingo blog | vendor-doc |
| A tailored message raised app use in the next 24 hours by **3.9%** | Bidargaddi 2018 (n = 1,255) | micro-randomised trial |
| Machine-learning lapse prediction with in-the-moment help: a benefit on only one of two diet plans | Forman 2019 (n = 181) | RCT |

### Strength after a break

| Finding | Source | Label |
|---|---|---|
| Under 4 weeks off, strength declines are "limited" | Mujika & Padilla 2000 | review |
| Losses grow with break length; larger in previously inactive people and over-65s | Bosquet 2013 (103 studies) | meta-analysis |
| Strength held for up to **3 weeks** off, then fell faster (athletes) | McMaster 2013 | review |
| Cycles of 6 weeks training and 3 weeks off gave the **same** 24-week gains as continuous training, with fast regains | Ogasawara 2013 (n = 14, untrained) | RCT |
| After 12 weeks off, strength fell 5–15%, and was regained within 8 weeks | Blocquiaux 2020 (older men) | trial |
| How much to lighten the load on return: **no controlled evidence or guideline** found | — | not found |

### How other apps do it (vendor-doc)

- **MacroFactor:** leaves unlogged days out of its estimate. After a long gap it **pauses** expenditure updates, says so in a "Logging Break" note, and resumes on its own.
- **Noom:** a "Start Over" option, and blog copy framing slips as normal.
- **MyFitnessPal and Headspace:** their streaks reset after a missed day; MyFitnessPal suggests backfilling from memory.
- **Duolingo:** streak freezes and limited repairs.

## 3. Options

### A. The welcome-back card (Today)

| Option | What the user sees | For | Against |
|---|---|---|---|
| **A1. A quiet card after 7 or more days with nothing logged** (recommended) | Once, on the first open: "**Welcome back.** Pick up wherever suits you." Two buttons: **Log today's weight** · **See what's next at the gym**, plus a ✕. **No count of days away, and no "missed".** | Self-blame predicts worse results, so neutral wording avoids it; it gives a first easy step | One more card (it shows once per gap) |
| A2. Nothing (today) | — | No new UI | Misses an easy first step |
| A3. "Start over" | Resets the plan and milestones | A clean slate | Throws away real progress; the evidence doesn't support it |

### B. The first gym session back

| Option | Rule | For | Against |
|---|---|---|---|
| **B1. Last time's weights, with a note, after 3 or more weeks off** (recommended) | If an exercise's last normal session is 21 or more days ago, the hint says: "It's been a few weeks. Start at last time's weight, or a little lighter, and see how it feels." The weight field keeps last time's value, and the user changes it. | Strength fades little in 3–4 weeks and returns fast; no evidence for a fixed cut | Gives no number to new lifters |
| B2. Suggest 10% lighter after 4 or more weeks | The prefilled weight drops 10% (one or two machine steps) | Concrete | No controlled evidence for the figure; may undershoot |
| B3. Restart the plan's set ramp after 8 or more weeks | Week-1 sets (1 plus 1 optional) for the first week back | Eases soreness after long breaks (inference) | Changes the plan's week logic (`weekOf` counts sessions) |

### C. The check-in while data rebuilds

| Option | What changes |
|---|---|
| **C1. Clear wording** (recommended) | The "not enough data" state after a gap says: "Your weekly picture rebuilds over the next 2–3 weeks as you weigh in and log. Nothing changes until then." Add the line "**Weight often goes up a little during breaks; that's normal and usually settles.**" |
| C2. Pause and say so (MacroFactor's pattern) | As C1, with an explicit "Paused while you're back into it" label. The same rules underneath. |

### D. A notification after inactivity

| Option | Rule | For | Against |
|---|---|---|---|
| **D1. None by default; one optional message** (recommended) | Off by default. If turned on: **one** notification after 7 days with nothing logged, "We're here when you're ready." Never repeated for that gap, inside the reminder budget and quiet hours. | Small benefit (about +4% use); respects calm | Most people won't turn it on |
| D2. On by default | as D1, on | Reaches more people | Risk of nagging; the effect is small |
| D3. A series of messages | — | — | Not supported by the evidence; against the reminder budget |

**Never:** streaks, "you missed N days", "don't lose your progress", or loss-framed copy (health-copy.md; Silverman & Barasch).

## 4. If options are chosen

| Piece | Owner | Size |
|---|---|---|
| A1: an `awayDays` rule on the device (days since the last log of any kind), the card, and its copy | App 2 (Today) | **S** |
| B1: a `daysSinceLast` check on the gym hint, plus the note. Count days from the last normal session's `localDate` (the user's day), not a timestamp. | Build: Server (shared rules) + App 1 | **S** |
| C1: copy only | App 2 | **S** |
| D1: one optional notification, using the reminder budget's windows | App 2 (reminders) | **S** |

- **Data:** none new. "Days away" is worked out on the device from existing logs.
- **Permissions:** none.
- **Privacy:** a notification's text never says why the user stopped or how long they were away.

## 5. Open questions for the PM, then the owner

1. **A1, the welcome-back card:** yes (recommended)?
2. **B1, a note after 3 or more weeks off,** or B2 (10% lighter)?
3. **D1, one optional notification,** off by default?

**Decided (PM, 2026-12-02):**
- **A1, B1 and C1:** approved for the backlog.
- **D1:** off by default. If it's built (Security): a local notification only, with generic lock-screen text, cleared at sign-out with the other reminders.

## Sources (read 2026-12-02; mostly abstracts)

| Kind | Source |
|---|---|
| cohort | Mooney JP et al. *Addict Behav* 1992. PMID 1502966 · Helander E et al. *JMIR* 2014;16(4):e109. PMID 24735567 · Helander EE et al. *PLoS One* 2014. PMID 25397613 · Helander EE, Wansink B, Chieh A. *N Engl J Med* 2016 (letter). PMID 27653588 · Vuorinen AL, Helander E et al. *JMIR* 2021. PMID 34075879 |
| RCT | Patel ML et al. *JMIR mHealth* 2019. PMID 30816851 · Turner-McGrievy GM et al. *J Acad Nutr Diet* 2019. PMID 31155473 · Dai H et al. *JAMA Cardiol* 2017. PMID 28196212 · Forman EM et al. *Transl Behav Med* 2019. PMID 31602471 · Bidargaddi N et al. *JMIR mHealth* 2018;6(11):e10123 · Ogasawara R et al. *Eur J Appl Physiol* 2013. PMID 23053130 |
| experiments | Adams CE, Leary MR. *J Soc Clin Psychol* 2007;26(10):1120–44 · Silverman J, Barasch A. *J Consum Res* 2023;49(6):1095–117 · Dai H, Milkman KL, Riis J. *Manage Sci* 2014 |
| review | Burke LE et al. *J Am Diet Assoc* 2011. PMID 21185970 · Rahimi-Ardabili H et al. *Mindfulness* 2018;9(2):388–400 · Brenton-Peters J et al. *J Psychosom Res* 2021. PMID 34560404 · Mujika I, Padilla S. *Sports Med* 2000. PMID 10966148 · McMaster DT et al. *Sports Med* 2013. PMID 23529287 · Nahum-Shani I et al. *Ann Behav Med* 2018. PMID 27663578 |
| meta-analysis | Bosquet L et al. *Scand J Med Sci Sports* 2013. PMID 23347054 |
| trial | Blocquiaux S et al. *Exp Gerontol* 2020. PMID 32017951 |
| unverified | Cochran W, Tesser A. 1996, in *Striving and Feeling* (secondary descriptions only) |
| vendor-doc | MacroFactor help (logging breaks, partial logging) · Noom support FAQ ("Start Over") · MyFitnessPal and Headspace support (streaks) · Duolingo blog (streak freeze) |
| internal | `server/src/shared/checkin/rate.ts`, `checkin/decision.ts`, `checkin/steps.ts`, `gym/rules.ts` (`weekOf`, `progressionHint`), `app/src/features/reminders/`, weight-trend.md, health-copy.md, reminder-budget.md |
