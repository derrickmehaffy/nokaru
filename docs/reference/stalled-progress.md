# When progress stalls on a machine: what the app could do

**The question:** double progression adds weight once every set reaches 12 reps. Eventually a user repeats the same weight and reps session after session. Today the app keeps saying "same weight, aim for 12" forever. What does the evidence say about stalls, and what could the hint offer instead?

**What this isn't:** advice for any person. It describes options for the app's hint. **Changes to the owner's own program are his call.**

**The short answer:**
- **No trial tests a stall response in beginners**, with or without a calorie deficit. Any hint rests on general principles plus expert and app practice.
- **Stalls are expected, not a warning sign.** Gym-goers gained about 30–50% in strength in year one before levelling off. In a deficit, strength gains were similar in pooled trials, though muscle gains were smaller.
- **The best-supported first step is the one the app already uses: add reps before weight.** Adding reps at the same load gave similar gains to adding load.
- **Options for the app:**
  1. **Detect a stall:** no rep gain at the same weight over about 4 normal sessions.
  2. **Then offer a short choice:** one more rep, the optional extra set, a 10% reset, a swap, or keep going.

Checked 2026-12-02. Labels:
- **meta-analysis**, **RCT**, **observational**: peer-reviewed studies, mostly read as abstracts.
- **position stand / consensus**: a professional society's statement or a Delphi panel.
- **vendor-doc:** an app's help page.
- **inference:** our own reasoning.

## 1. What the app does today (`server/src/shared/gym/rules.ts`)

| Piece | Rule |
|---|---|
| Hint | `progressionHint` looks only at **the last normal session**: add weight at 12 on every set; reps to 15 first if the next plate is more than 10% heavier; back off if reps fall under 8 after an increase; otherwise **hold, aim for 12** |
| Sets | Week 1: 1 plus 1 optional. Weeks 2+: 2 plus 1 optional (none for the shoulder press). A lighter week removes one set and the optional one |
| Excluded | Warm-ups and eased sets (sore days, docs/contracts/eased-sets.md) never count |
| Swaps | Each exercise has swaps with their own history |
| Other load types | **Assisted** moves: progress means **less help**, so "the same weight" is the same help (`reduceAssist`, `unassisted`). **Bodyweight and band** moves: no weight is ever suggested, only reps to 12 (`repsTo12`) and then "make it harder" (`harder`). |
| **Missing** | Any idea of **how long** a hold has lasted |

## 2. The evidence

| Topic | Finding | Source | Label |
|---|---|---|---|
| **When plateaus come** | About 14,700 gym clients (1 set per exercise, once a week): strength rose about 30–50% in year one, then levelled off. The authors were unsure whether the plateau can be overcome. | Steele & Fisher 2022 | observational |
| **A calorie deficit** | A deficit cut lean-mass gains (ES −0.57) but **not clearly strength gains** (ES −0.31, not significant). About 500 kcal/day prevented lean-mass gains. | Murphy & Koehler 2022 | meta-analysis |
| **Add reps, then weight** | Adding reps at the same load gave muscle and strength gains similar to adding load (8–12RM, trained adults) | Plotkin 2022 | RCT |
| **Load range** | Light and heavy loads build similar muscle when sets are hard. Heavier loads build more 1RM strength. | Schoenfeld 2017; Lopez 2021 | meta-analyses |
| **Volume** | More weekly sets gave more muscle and strength, with diminishing returns, steeper for strength | Pelland 2026 | meta-regression |
| **Strength basics** | Heavier loads, 2–3 sets and at least 2 sessions a week help strength. Periodisation and training to failure didn't matter consistently. | ACSM 2026 | position stand |
| **Load increases** | Raise the load 2–10% once 1–2 reps past the target are possible | ACSM 2009 (superseded) | position stand |
| **Deloads** | A deload is a planned cut in training stress. No agreement on length, frequency or how much to cut; deloading "when fatigued" was agreed. | Bell 2023 | consensus (Delphi) |
| **A full week off** | Trained adults who took week 5 off: muscle no different, strength gains somewhat lower | Coleman 2024 | RCT (trained only) |
| **Swapping exercises** | Some planned variation may help; random or frequent rotation may hinder | Kassiano 2022 | systematic review |
| **Swapping exercises** | A constant routine and a varied one gave similar gains | Kassiano 2025 | RCT |
| **Smaller jumps (microloading)** | No controlled trial found | — | not found |
| **Sleep** | Six hours or less cut performance about 7.6% on average, mostly later in the day | Craven 2022 | meta-analysis |
| **Protein** | Lean-mass benefit levelled off around 1.6 g/kg/day (targets-check.md covers the app's protein target) | Morton 2018 | meta-analysis |

**How other apps handle stalls** (vendor-doc):
- **StrongLifts:** after **3 failed sessions in a row**, it drops the weight **10%** next time. Its plateau article's order is: check sleep, food and technique first; repeat the weight; add weight less often or in smaller steps; add variation; deload only for fatigue.
- **JEFIT:** an effort ramp across weeks, then a planned deload (marketing pages).
- **Fitbod and Hevy:** they adjust after hard sets and rotate exercises; their help pages weren't collected (403).

**What this means** (inference):
- A stall in a beginner on a deficit is normal and not a reason for alarm.
- Rep progression already covers small stalls.
- After a longer hold, the evidence doesn't favour one response, so offer a few and let the user pick.
- **None** of these responses is shown to work better than simply continuing.

## 3. Options for the hint

### A. Detecting a stall

| Option | Rule | For | Against |
|---|---|---|---|
| **A1. No detection** (today) | Hold forever | Simple | A user stuck for weeks gets no help |
| **A2. 4 normal sessions without a rep gain at the same load** (recommended) | **"Rep gain" is per set:** the reps on any working set at the top load beat that set's best in the earlier sessions of the run. Comparing set by set, rather than total reps, means an extra or missing set doesn't count as a gain or a loss (QA 3). "The same load" is the same weight, or the **same help** on an assisted move. On **bodyweight and band** moves, a stall is 4 sessions without a rep gain while under 12. Eased sessions (sore days) are skipped. **A lighter week isn't stored on a session today**, so either record it on the session or let lighter-week sessions count (they rarely gain reps, so they'd push towards a stall). | About 1.5 weeks at 3 sessions a week; less jumpy than StrongLifts' 3 | Needs the last few sessions, not only the last one; the lighter-week gap needs a decision |
| **A3. 3 sessions** (StrongLifts) | as A2, with 3 | Matches a known app | A normal bad day plus two holds already counts |

### B. What to offer after a stall

Shown once per stall as a small card under the hint. The user picks one or dismisses it. **Nothing changes without a tap.**

| Option | What the user sees | Evidence | Against |
|---|---|---|---|
| **B1. Keep going** (always offered) | "Stalls are normal. Same weight; any extra rep counts." | Deficit evidence; plateaus are common | — |
| **B2. One more rep** | "Aim for one more rep on your last set than last time." | Adding reps ≈ adding load (Plotkin) | Small |
| **B3. Add the optional set** (weeks 2+, where the plan has one) | "Add the optional 3rd set for the next 2 weeks." | More volume, more gains (Pelland) | Longer sessions; not for the shoulder press |
| **B4. Reset 10% and build back** | "Drop 10% and work back up." On an **assisted** move, 10% **more help**. **Not offered for bodyweight or band moves**, which have no weight; they get B2 and B5 only. | StrongLifts' rule; the deload consensus | No trial shows a reset beats continuing; it feels like a step back |
| **B5. Try the swap** | "Try [swap] for a few weeks." The swap catalogue exists. | Planned variation may help (Kassiano 2022); others found no difference (Kassiano 2025) | A new move's weights start over |

**Recommended set:** B1 always, plus B2 and B3, plus B4 and B5 under "More options". It's calm, and nothing is automatic.

### C. Copy rules (health-copy.md's no-failure framing)

- No failure framing (health-copy.md) and no "plateau". Use "stall" in code only; the user sees "**Same numbers for a while**".
- **No advice about sleep, food or illness in the hint.** A neutral line with a link to the info sheet is fine: "Sleep, eating and stress can all affect a session".
- **Stop signs stay as they are.** Pain still goes to `SomethingHurt`.

## 4. If an option is chosen

| Piece | Owner | Size |
|---|---|---|
| `stallOf(history)` in shared gym rules: the A2 rule over `normalSessions`, compared set by set, with fixture tests (eased, lighter week, swap history, units, assisted moves where less help counts as a gain, bodyweight and band moves) | Build: Server (shared) | **S** |
| A `stall` field on the hint response, plus the chosen option per exercise (B3's 2 weeks, B4's reset target) in the plan state | Build: Server | **S** |
| The card and choice sheet on the gym day; copy; 48 dp targets; the cover screen | App 1 | **S–M** |
| Claude connector: the stall shows in `get_gym` reads (read only) | Build: Server | **S** |

- **Data:** derived from existing sets, plus a small per-exercise choice.
- **Permissions and Health Connect:** none.
- **Privacy:** none new.
- **Older apps:** they ignore the new field and keep today's hint (inference).
- **Security's build notes** (on #519): the per-exercise choice is a closed enum or a bounded number; the stall is worked out read-only under `gym: read`, with neutral wording; stop signs stay as they are.

## 5. Open questions for the PM, then the owner

1. **The stall rule:** A2, 4 sessions (recommended)?
2. **What the card offers:** B1–B3 up front, with B4 and B5 under "More options"?
3. **Should a 10% reset (B4) be offered at all?** No trial supports it over continuing.

## Sources (read 2026-12-02; mostly abstracts)

| Kind | Source |
|---|---|
| observational | Steele J, Fisher JP et al. Long-term time-course of strength adaptation to minimal dose resistance training. *Res Q Exerc Sport* 2022. DOI 10.1080/02701367.2022.2070592 |
| meta-analysis | Murphy C, Koehler K. Energy deficiency impairs resistance training gains in lean mass but not strength. *Scand J Med Sci Sports* 2022;32(1):125–37. PMID 34623696 |
| RCT | Plotkin D et al. Progressive overload without progressing load? *PeerJ* 2022;10:e14142. PMID 36199287 |
| meta-analysis | Schoenfeld BJ et al. Strength and hypertrophy adaptations between low- vs high-load resistance training. *J Strength Cond Res* 2017;31(12):3508–23. PMID 28834797 · Lopez P et al. *Med Sci Sports Exerc* 2021;53(6):1206–16. PMID 33433148 |
| meta-regression | Pelland JC et al. Resistance training volume and frequency. *Sports Med* 2026;56(2):481–505. PMID 41343037 |
| position stand | ACSM 2026 resistance training position stand, *Med Sci Sports Exerc*, DOI 10.1249/mss.0000000000003897 (abstract) · ACSM 2009 progression models, *Med Sci Sports Exerc* 41(3):687–708, PMID 19204579 |
| consensus | Bell L et al. Deloading practices in strength and physique sports: a Delphi consensus. *Sports Med Open* 2023;9:87. PMID 37730925 |
| RCT | Coleman M et al. A deload week in a resistance training programme. *PeerJ* 2024;12:e16777. PMID 38274324 |
| systematic review · RCT | Kassiano W et al. Exercise variation. *J Strength Cond Res* 2022;36(6):1753–62. PMID 35438660 · Kassiano W et al. *Res Q Exerc Sport* 2025;96(2). DOI 10.1080/02701367.2024.2409961 |
| meta-analysis | Craven J et al. Sleep restriction and exercise performance. *Sports Med* 2022. PMID 35708888 · Morton RW et al. *Br J Sports Med* 2018;52(6):376–84. PMID 28698222 |
| vendor-doc | StrongLifts: increments, https://support.stronglifts.com/article/71-increments · plateaus, https://stronglifts.com/stronglifts-5x5/plateaus/ · JEFIT blog (adaptive mesocycle) |
| not collected | Fitbod's and Hevy's help pages on plateaus (403); Strong (no page found) |
| internal | `server/src/shared/gym/rules.ts` (`progressionHint`, `normalSessions`, `setsFor`), `library.ts` (`progressionRules`, swaps), sore-go-easy.md and docs/contracts/eased-sets.md (eased sets), health-copy.md, targets-check.md |
