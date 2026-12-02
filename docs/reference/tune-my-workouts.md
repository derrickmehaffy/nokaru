# "Tune my workouts": safe bounds, effort signals and pain triage

**Status:** research for the backlog idea "AI 'Tune my workouts' session" (1.5+), checked 2026-12-02. Public-safe, no medical claims.

**What it's for:** in that idea, Claude proposes plan changes after a short check-in, and a **rule layer** validates every proposal before the user sees it. This page gives that rule layer its numbers and the evidence behind them, how heart-rate data could inform "too easy / too hard", and the rule-based pain triage that runs **before** any AI suggestion.

**Evidence labels:** **Strong**, **Moderate**, **Weak**, **Expert opinion** (no direct trials), and **Unverified** (stated by secondary sources only). The project's own research notes on exercise and cardio for sedentary beginners (2026-11-28) are summarised here with their original public sources.

## 1. The rules that bound any proposal

These are the limits a proposal can't exceed. The model may only suggest values inside them; the validator clips or rejects anything outside.

| Area | Bound | Evidence |
|---|---|---|
| **Load increase** | **+2–10%** per step, the lower end for small-muscle exercises, and only after the user beat the rep target by **1–2 reps on two sessions in a row**. Where the next machine plate is a bigger jump than 10%, progress **reps first** (for example up to 15), then load. | ACSM 2009 position stand [1]: **Moderate** (consensus). The coarse machine stack is **Expert opinion** [2]. |
| **Sets** | **1–3 sets per exercise.** About 10 sets per muscle per week is already in the range that builds muscle, so more is never needed for a beginner keeping muscle in a deficit. Never add more than **one set per exercise per week.** | ACSM 2026 [3]: **Strong** for 2–3 sets and ≥2 sessions/week. The "+1 set/week" ramp is **Expert opinion**. |
| **Effort per set** | Never prescribe **training to failure.** Keep a floor of **1–2 reps in reserve.** Beginners misjudge reps in reserve by about one rep, so "2–3 left" is often really 3–5, which is fine. | Failure adds little or nothing [4][5]. RIR accuracy [6]: **Moderate**. |
| **Rest** | **60–120 s** between sets. Longer is allowed, never shorter than 60 s in a proposal. | No extra muscle gain detected past about 90 s [7]: **Moderate**. |
| **Sessions per week** | Stay with the plan's sessions per week. Change the **days**, not the count, unless the user asks. | ACSM 2026 ≥2/week [3]. Adherence beats optimality: **Expert opinion**. |
| **Cardio duration** | **One change per week:** +5 min **or** +1% incline (to the peak block only). **Cap 45 min per session** and **8% incline.** | The 10% rule has weak evidence. Progression above **30% over two weeks** looked riskier for novice runners [8][9]: **Weak** (running data, applied to walking). The caps are **Expert opinion**. |
| **Cardio effort gate** | Progress only if the last session felt **≤6/10 on the app's anchored scale** *and* nothing hurt the next day. **Step back** (repeat or undo the last change) after a session at **≥8/10**, or pain lasting more than a day. | The talk test and anchored 0–10 effort scale [10][11]: **Moderate**. The step-back rule: **Expert opinion**. |
| **Aggressive vs gentle** | A preference that only picks a point **inside** these bounds (for example the load step at the top or bottom of 2–10%, or a set added every week or every other week). It never widens them. | Design choice. |
| **Screening** | No proposal may raise intensity for a user whose readiness check (PAR-Q+-style) is unresolved. Walking and steps stay available. | ACSM 2015 screening update and the 2011 consensus [12][13]: **Strong** (position statement). |

### Deloads and missed time

- **Deloads:**
  - Coaches agree on a definition: a planned period of reduced training stress to manage fatigue (Delphi consensus, 2023) [14].
  - One trial in trained lifters compared a full week off mid-programme with continuous training [15]. Its detailed results weren't read here (**Unverified**).
  - No evidence says sedentary beginners on 2–3 sets at moderate effort need scheduled deloads.
  - **Proposal:** offer a lighter week (one set fewer per exercise, or the previous load) **on signals**, not on a calendar: two sessions in a row rated hard, a stall across several sessions, or reported fatigue or poor sleep. **Expert opinion.**
- **After missed sessions:** resume at the **last completed week's** volume. After about **two weeks or more off**, drop load one step (or about 10%) for the first session back, then progress as usual. **Expert opinion**, consistent with the slow-ramp rationale for avoiding unaccustomed high volume [16].

## 2. "Too easy / too hard": which signals to trust

The check-in asks how sessions felt. Logged data can **support** the answer, but never override it.

| Signal | How to use it | Strength |
|---|---|---|
| **The user's answer** (too easy / about right / too hard), per exercise or per session | **The primary input.** | Enjoyment and felt effort predict sticking with it [17][18]: **Moderate**. |
| **Reps beyond the target** (double progression) | Beating the target by 1–2 reps twice means "too easy" for that exercise, so propose the load step (§1). | ACSM 2009 [1]. |
| **Missed reps** (below the target twice) | "Too hard": hold or step back. | **Expert opinion**. |
| **Session effort** (0–10 after the session, times its minutes, the "session-RPE" load) | A trend across weeks: rising load at the same plan suggests accumulating fatigue. | Session-RPE is valid and reliable across sports, with smaller resistance-training studies [19]: **Moderate**. |
| **Session heart rate** (from Health Connect or a live strap; see [strength-hr.md](../health-connect/strength-hr.md)) | **Information only.** Show the session's average and peak, and compare the same session **with itself** week over week: a lower heart rate at the same work suggests it's getting easier. | Age-predicted max-HR formulas carry large individual error, and medicines like beta-blockers flatten heart rate [10]. **Don't prescribe intensity from heart rate.** |
| **Heart-rate drop during rest between sets** | Again **with itself only:** if the drop in the first 60 s of rest grows for the same exercise and load, that supports "getting easier". It isn't a gate. | Small studies show the between-set drop depends on rest length and shrinks across sets [20]: **Weak** (pilot data). |
| **Resting heart rate and HRV** (morning values) | Only as a soft "maybe go lighter today" hint ([briefs/03](../health-connect/briefs/03-recovery-hint.md)), never to change the plan. | **Expert opinion.** |

**No medical framing:** heart-rate numbers are shown as training feedback. The app never says a heart rate is "unhealthy", "abnormal" or "safe".

## 3. Rule-based pain triage (runs before any AI suggestion)

The check-in asks "Did anything hurt? Where?" (with a body map), then **how it felt** and **how long it lasted**. These rules decide what happens; the AI only sees the outcome and may then suggest swaps **within** it. **Claude never diagnoses an injury.**

| Answer | Outcome | Basis |
|---|---|---|
| **Chest pain or pressure, fainting or near-fainting, unusual breathlessness, palpitations** during or after exercise | **Stop.** Show the "see a doctor before training again" message, and pause the plan's intensity changes. Walking copy stays, without targets. | The spec's stop signs. Warning symptoms often come before exercise-related cardiac events (AHA statement) [21]: **Strong**. |
| **Cola-dark urine, or severe or worsening muscle pain and swelling 1–3 days after a session** | **Stop.** Seek medical care the same day. | Exertional rhabdomyolysis: rare, but serious [16]. **Moderate**. |
| **Sharp, stabbing or joint pain; pain that radiates or comes with numbness or tingling; pain that lasts more than a few days or is worse each session; a visible swelling** | **No load on that area.** Swap or remove the exercises that load it, and suggest seeing a physio or doctor. Re-check it at the next check-in. | Backlog rule (owner's design). Conservative **Expert opinion**. |
| **Mild muscle soreness, a dull ache in the muscles worked, starting 12–72 h after and easing** | **Normal** (delayed-onset muscle soreness). Keep the plan. If it's strong, offer a lighter next session. | Unaccustomed exercise causes it. **Expert opinion**, widely accepted. |
| **Mild pain during an exercise (low on a 0–10 scale) that settles by the next morning and isn't worse week to week** | **Continue**, but hold load on that exercise and offer a swap. If it doesn't settle by the next morning, treat it as the row above. | Modelled on the "pain-monitoring model" from tendinopathy rehabilitation [22]. In that model, activity is continued while pain stays low and settles by the following day. The commonly taught threshold is about 5/10, shown in a figure of the source and **Unverified** in its text. For a general app, use a **lower** bar (≤3/10) and swaps rather than pushing through. |

**Other rules:**
- **Ordering:** stop rules outrank everything. A stop answer means the AI session doesn't propose intensity increases at all, only "rest and see a professional", plus non-loading options like easy walking where that isn't excluded.
- **Unsure answers count as pain:** "not sure" or skipped answers about a painful area mean the conservative row (no load on that area) until the next check-in.
- **Wording:** plain and calm. Say "see a physio or doctor", never a diagnosis ("sounds like tendinitis") or a reassurance about safety ("this is nothing to worry about").

## 4. What this means for the design

1. **Validate model output with a schema plus these bounds** (sets, reps, load step, rest, cardio minutes and incline, one change per area per week). Reject rather than "fix" anything outside them, and log the rejection (no user content) for tuning.
2. **The check-in collects the gate inputs:** effort per session (anchored 0–10), "too easy / about right / too hard" per exercise, and the pain triage answers.
3. **Heart rate is display-only:** a week-over-week comparison of the same session, with no thresholds.
4. **The aggressive/gentle preference** moves values within the bounds and never widens them.
5. **One change per area per week**, so the user can tell what helped. Every change is accepted or rejected by the user. Nothing changes automatically.

## Sources (checked 2026-12-02; IDs resolve on PubMed or the publisher; cdc.gov, acsm.org and doi.org/PeerJ refuse automated requests)

| # | Source |
|---|---|
| 1 | ACSM position stand. Progression models in resistance training for healthy adults. *Med Sci Sports Exerc* 2009;41(3):687–708. PMID 19204579. https://pubmed.ncbi.nlm.nih.gov/19204579/ (the 2–10% rule, "1–2 repetitions over the desired number on two consecutive training sessions") |
| 2 | Machine weight-stack increments: project note, **Expert opinion** (no source) |
| 3 | Currier BS et al. ACSM Position Stand: resistance training prescription for muscle function, hypertrophy and physical performance in healthy adults. *Med Sci Sports Exerc* 2026;58(4):851–72. Overview slide deck: https://acsm.org/wp-content/uploads/2026/03/Pronouncement-ppt-deck_resistance-training-ps.pdf |
| 4 | Refalo MC et al. Proximity-to-failure and hypertrophy: meta-analysis. *Sports Med* 2023;53(3):649–65. doi:10.1007/s40279-022-01784-y |
| 5 | Robinson ZP et al. Proximity to failure, strength and hypertrophy: meta-regressions. *Sports Med* 2024;54(9):2209–31 |
| 6 | Halperin I et al. Accuracy in predicting repetitions to failure: scoping review and meta-analysis. *Sports Med* 2022;52(2):377–90. PMID 34542869 |
| 7 | Singer A et al. Inter-set rest interval and hypertrophy: Bayesian meta-analysis. *Front Sports Act Living* 2024;6:1429789 |
| 8 | Buist I et al. No effect of a graded training program on running-related injuries in novice runners: RCT. *Am J Sports Med* 2008;36(1):33–9. PMID 17940147 |
| 9 | Nielsen RO et al. Excessive progression in weekly running distance and injury: cohort. *J Orthop Sports Phys Ther* 2014;44(10):739–47. PMID 25155475 |
| 10 | Tanaka H et al. Age-predicted maximal heart rate revisited. *J Am Coll Cardiol* 2001;37(1):153–6. PMID 11153730 (HRmax ≈ 208 − 0.7 × age; individual error large) |
| 11 | CDC, Physical Activity Guidelines: measuring intensity (talk test, 0–10 relative effort): https://www.cdc.gov/physical-activity-basics/measuring/index.html |
| 12 | Riebe D et al. Updating ACSM's recommendations for exercise preparticipation health screening. *Med Sci Sports Exerc* 2015;47(11):2473–9. PMID 26473759 |
| 13 | Warburton DE et al. Evidence-based risk assessment and recommendations for physical activity clearance (PAR-Q+). *Appl Physiol Nutr Metab* 2011;36(S1):S266–98. PMID 21800945 |
| 14 | Bell L et al. Integrating deloading into strength and physique sports training programmes: an international Delphi consensus. *Sports Med Open* 2023;9:87. https://pmc.ncbi.nlm.nih.gov/articles/PMC10511399/ |
| 15 | Coleman M et al. Gaining more from doing less? The effects of a one-week deload period during supervised resistance training. *PeerJ* 2024;12:e16777. doi:10.7717/peerj.16777 |
| 16 | Tietze DC, Borchers J. Exertional rhabdomyolysis in the athlete: a clinical review. *Sports Health* 2014;6(4):336–9. PMID 24982707 |
| 17 | Ekkekakis P et al. The pleasure and displeasure people feel when they exercise at different intensities. *Sports Med* 2011;41(8):641–71 |
| 18 | Burgess E et al. Determinants of adherence to lifestyle intervention in adults with obesity: systematic review. *Clin Obes* 2017;7(3):123–35. PMID 28296261 |
| 19 | Haddad M et al. Session-RPE method for training load monitoring: validity, ecological usefulness and influencing factors. *Front Neurosci* 2017;11:612. https://pmc.ncbi.nlm.nih.gov/articles/PMC5673663/ |
| 20 | Yoon C, Kim B-M. Pilot study on exercise performance and physiological response by rest interval during 65% 1RM bench press. *Appl Sci* 2023;13(13):7850. https://www.mdpi.com/2076-3417/13/13/7850 |
| 21 | Franklin BA et al. Exercise-related acute cardiovascular events: AHA scientific statement. *Circulation* 2020;141(13):e705–36. PMID 32100573 |
| 22 | Silbernagel KG, Hanlon S, Sprague A. Current clinical concepts: conservative management of Achilles tendinopathy (pain-monitoring model). *J Athl Train* 2020;55(5):438–47. PMID 32267723. https://pmc.ncbi.nlm.nih.gov/articles/PMC7249277/ |
