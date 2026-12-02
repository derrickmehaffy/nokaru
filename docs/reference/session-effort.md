# Session effort and weekly balance

**The question (P13 in the feature-gap study, #384):** how should Nokaru show how hard each session was, and how the week balanced across strength and cardio, using what it already stores? Should it use the user's rating (session-RPE) or heart-rate load?

**The short answer:**
- **Use session-RPE** as the one effort measure for every session, gym and cardio alike: a 0–10 "how hard was it overall?" × the session's minutes.
- **Show heart rate beside it**, but don't turn it into a load score in v1, because it misses much of what resistance training costs.
- **The weekly view compares the user only with their own last four weeks.** It never uses injury-risk ratios, targets or medical wording.

Checked 2026-12-01. Labels:
- **peer-reviewed:** a PubMed abstract read through NCBI E-utilities.
- **review:** a narrative or scoping review.
- **inference:** our own reasoning.

This is a training display, not health advice.

## 1. What Nokaru already stores (`server/src/shared/schemas.ts` on main)

| Where | Fields useful here |
|---|---|
| Gym session (`WorkoutSession`) | `startedAt`, `endedAt`; each set's `weight`, `reps`, `done`, `warmup`, `doneAt`, and `hr` (avg, max, the drop in the minute after); cardio blocks with `minutes` and `enrichment`; session `enrichment` (avg and max HR, active kcal) |
| Activity (`ActivitySession`) | `type`, `movingSeconds`, `feel` (**easy / ok / hard**), `enrichment` (avg and max HR, active kcal, distance) |
| Missing | **No effort rating on gym sessions.** The activity `feel` has only three levels. **No time-in-zone data**: only average and max HR are stored. |

## 2. The options

| Measure | How | Evidence | Fit for Nokaru |
|---|---|---|---|
| **Session-RPE** (Foster) | rating 0–10 (CR-10) × minutes = "arbitrary units" | Valid across exercise types against an HR standard; the two related consistently (peer-reviewed, Foster 2001). Reliable for low, moderate and high-intensity resistance training (ICC 0.88; peer-reviewed, Day 2004). Viable for resistance training, comparable to aerobic, though it may run lower than ratings taken right after each set (peer-reviewed, Sweet 2004). Correlates with HR-based loads at r 0.50–0.85 in soccer training (peer-reviewed, Impellizzeri 2004). A review finds it valid and practical, with smaller validity coefficients for resistance training than for endurance work (review, Haddad 2017, already cited in [tune-my-workouts.md](tune-my-workouts.md)). | **Best.** It works for machines, walks and rides alike. It needs one tap per session. |
| **HR-based load** (Banister or Edwards TRIMP) | duration × HR intensity (zones, or a weighted average) | Fine for steady cardio. In a high-effort mixed-modality study, sRPE represented the session's load better than either TRIMP (peer-reviewed, Frontiers in Physiology 2020, functional fitness; indirect for machines). HR rises little during short sets with long rests, so it misses much of a lifting session's cost (inference). Edwards' TRIMP needs time in zones, which Nokaru doesn't store. | **Secondary.** Show average HR with each session as now. Keep any HR load score for cardio only, later. |
| **Volume load** (sets × reps × weight) | per session or per exercise | Weekly sets per muscle show a graded dose-response for muscle growth (peer-reviewed, Schoenfeld 2017) | **A different question**: it measures work done, not how hard it felt. It belongs to the muscle map (P5), not to effort. |
| **Acute:chronic workload ratio** | last week ÷ last month | Its link to injury is a statistical artefact; it should be dismissed (peer-reviewed, Impellizzeri 2021). Load-and-injury research has major conceptual and methodological pitfalls (review, Impellizzeri 2020) | **Don't use.** No ratios, and no injury-risk framing. |

## 3. What the user sees

### After each session: one tap

- **The question:** "How hard was today's session overall?", asked on the gym session review and the activity summary.
- **The scale:** a single row of 0–10 chips. Chips at least 48 dp tall on the cover screen, wrapping to two rows if needed.
- **Anchors under 3, 5, 7 and 10:** "Moderate", "Hard", "Very hard", "Maximal", as on Foster's CR-10.
- **Optional:** skipping is fine.
- **Older activities:** an existing activity `feel` maps to **3 / 5 / 7** (easy / ok / hard) when no number was given (inference), and is labelled "from how it felt".
- **When to ask:** Foster's method asks about 30 minutes after the session (peer-reviewed, Sweet 2004). Nokaru asks at the review, which is practical (inference). The rating stays editable for a day.

### On Progress: "This week"

- **A stacked bar per week** for the last 6 weeks: strength minutes, cardio minutes, and easy-movement minutes (walks under the user's "hard" rating).
- **The week's effort total** (Σ rating × minutes) as a small number under the bar, with one plain line comparing it with the user's own previous four weeks:
  - **"Lighter than your usual week"**: under 80% of the 4-week average;
  - **"About your usual"**;
  - **"Heavier than your usual week"**: over 120%.

  The ±20% bands are a design choice (inference); there's no validated cut-off for this.
- **Per session in History:** "Effort 6 · 48 min · avg HR 118 (from Zepp)".
- **Fewer than 2 weeks of ratings:** show only minutes, with no comparison.

### What it feeds

- **Tune my workouts** already proposes a lighter week **on signals**, such as two sessions in a row rated hard ([tune-my-workouts.md](tune-my-workouts.md)). The rating is that signal's data.
- **The recovery hint** (brief 03) stays separate. Effort describes what the user did; the hint describes how their overnight numbers look.

## 4. What not to claim

- **Never use:** injury risk, "overtraining", "danger zone", "recovery %", "strain", red/amber/green, or targets to hit. ACWR-style ratios are out (§2).
- **Always:** compare the user only with **their own** weeks. "Heavier than usual" is descriptive. It never says to stop or to do more.
- **The info sheet:** "Effort is your own rating × minutes, a common way coaches track training. Nokaru compares each week with your recent weeks so you can spot patterns. It's not medical advice."

## 5. Data and contract (Server first)

- **A new optional field** on `WorkoutSessionInput` and `ActivitySessionInput`: `effort: Nullable(z.int().min(0).max(10))`.
  - **On PUT:** omitted keeps the stored value, and `null` clears it, the same rule as `doneAt` and `hr`, so older apps' edits don't erase it.
  - **Documented** in `docs/contracts/activity.md` and the gym contract.
- **A capability flag:** app-config `sessionEffort: true`. Apps ask for the rating only when the server announces it.
- **No server computation.** Weekly totals are worked out on the device from synced sessions.
- **The connector:** `list_workouts` and the activity list gain `effort` (read-only). It isn't health data, so it doesn't need the `health_connect` area (inference; security to confirm).
- **Older apps:** they strip `effort` on pull and leave it alone on PUT, so nothing breaks.

## 6. Proposal summary (for the backlog)

| Item | Value |
|---|---|
| **What the user sees** | A 0–10 "how hard overall?" tap after each gym session and activity; a weekly stacked bar (strength, cardio, easy) with a total effort number and "lighter / about / heavier than your usual". |
| **Data** | One optional `effort` (0–10) per session; minutes from the existing times. HR stays as stored. |
| **Permissions** | None new. |
| **Privacy line** | Not needed beyond the existing workout line: the rating is a workout entry like the others (Site to confirm). |
| **Owner sessions** | Server (contract, shared schema, flag) → App 1 (gym review prompt) and App 2 (activity prompt, Progress weekly view, History line). |
| **Size** | **M**: Server S, App 1 S, App 2 M. |

## 7. Open questions for the PM or the owner

1. **0–10 chips vs keeping easy / ok / hard:** 0–10 matches the evidence. Three chips are lighter on the cover screen. Recommended: 0–10, with the anchors.
2. **The ±20% bands** for "lighter" and "heavier": fine as a start?
3. **Ask at the review or later:** recommended at the review, editable for a day.
4. **An HR-based load for cardio** (Banister TRIMP from average HR): later, or never? Recommended later, and only with the recovery hint's resting HR.

## Sources (read 2026-12-01)

| Kind | Source |
|---|---|
| peer-reviewed | Foster C et al. A new approach to monitoring exercise training. *J Strength Cond Res* 2001;15(1):109-15. PMID 11708692 |
| peer-reviewed | Day ML et al. Monitoring exercise intensity during resistance training using the session RPE scale. *J Strength Cond Res* 2004;18(2):353-8. PMID 15142026 |
| peer-reviewed | Sweet TW et al. Quantitation of resistance training using the session rating of perceived exertion method. *J Strength Cond Res* 2004;18(4):796-802. PMID 15574104 |
| peer-reviewed | Impellizzeri FM et al. Use of RPE-based training load in soccer. *Med Sci Sports Exerc* 2004;36(6):1042-7. PMID 15179175 |
| review | Haddad M et al. Session-RPE method for training load monitoring. *Front Neurosci* 2017;11:612. https://pmc.ncbi.nlm.nih.gov/articles/PMC5673663/ |
| peer-reviewed | sRPE vs Edwards and Banister TRIMP in functional fitness training. *Front Physiol* 2020;11:919. https://pmc.ncbi.nlm.nih.gov/articles/PMC7435063/ |
| peer-reviewed | Schoenfeld BJ et al. Dose-response relationship between weekly resistance training volume and increases in muscle mass. *J Sports Sci* 2017;35(11):1073-82. PMID 27433992 |
| peer-reviewed | Impellizzeri FM et al. What role do chronic workloads play in the acute to chronic workload ratio? Time to dismiss ACWR. *Sports Med* 2021;51(3):581-92. PMID 33332011 |
| review | Impellizzeri FM et al. Training load and its role in injury prevention, part 2: conceptual and methodologic pitfalls. *J Athl Train* 2020;55(9):893-901. PMID 32991699 |
| internal | `server/src/shared/schemas.ts` (`WorkoutSession`, `WorkoutSet`, `ActivitySession`, `ActivityEnrichment`); [tune-my-workouts.md](tune-my-workouts.md) |
