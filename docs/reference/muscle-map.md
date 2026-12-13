# Muscle map and weekly sets per muscle

**The question (P5 in the feature-gap study, #384):**
- How should Nokaru map each exercise in its library to the muscles it trains?
- How should it count weekly sets per muscle, and what does the research say about weekly sets?
- How does it handle routines and ad-hoc sessions, and how does it fit the cover screen?

**The short answer:**
- **Mapping:** each exercise gets **primary** muscles (counted as 1 set) and **secondary** muscles (½ set). That "fractional" counting predicted growth best in the largest dose-response meta-regression to date.
- **What counts:** done working sets from every gym session, plan or routine.
- **The display:** plain bars of the user's own sets per muscle this week. The research ranges sit in an info sheet, **never as targets on the bars**.

Checked 2026-12-01. Labels:
- **peer-reviewed:** a PubMed abstract read through NCBI E-utilities.
- **guideline:** an ACSM position stand.
- **internal:** Nokaru's code or library.
- **inference:** our own reasoning, including the per-exercise mapping, which follows standard anatomy and the library's own muscle notes.

A training display, not advice.

## 1. Counting sets: the evidence

- **Fractional counting:** Pelland et al. 2026 (*Sports Med*; 67 studies, 2,058 participants) classified every set as **direct** or **indirect** for the muscle measured. They tried counting indirect sets as 1, ½ and 0. The **½ ("fractional")** method had the strongest evidence, and the authors call the direct/indirect distinction essential. Both size and strength rose with weekly volume, with **diminishing returns**, more pronounced for strength (peer-reviewed).
- **The ACSM position stand** (2026, an overview of 137 systematic reviews): hypertrophy was enhanced by **higher volumes (≥ 10 sets a week)**; strength by heavier loads, 2–3 sets, and ≥ 2 sessions a week (guideline).
- **Earlier dose-response:** Schoenfeld 2017 found a graded effect. Each extra weekly set added a little, across categories of < 5, 5–9 and 10+ sets per muscle (peer-reviewed, a meta-analysis, PMID 27433992).
- **In trained lifters:** Baz-Valle 2022 found no difference between 12–20 and > 20 weekly sets for the quadriceps (peer-reviewed, a systematic review). This was in experienced lifters, so it applies only weakly to a beginner.

**So for Nokaru:**
- count **primary = 1** and **secondary = ½** (Pelland);
- count only **done working sets**: warm-ups are excluded (`warmup: true`), as are sets not done;
- show the ranges as **context** only. Nokaru's plan is built for fat loss and strength with 2 sets per exercise ("2 sets keeps muscle and builds strength in a deficit; a 3rd mainly adds size", library note), so a lower number isn't a failure.

## 2. The mapping (all 24 exercises in `EXERCISE_LIBRARY`)

**Muscle groups.** Eleven groups, chosen to read on a small screen. Four more were added on 2026-12-13 for the lift library's catalogue, shown in *italics*; no exercise in this table maps to them:
- Back (lats and mid-back); *Lower back*; Chest; Front shoulders; *Side shoulders*; Rear shoulders;
- Biceps; Triceps; *Forearms*;
- Quads; Glutes; Hamstrings; Inner thighs; *Calves*;
- Core (not counted in v1: the core finisher is optional, and plank doses are in seconds).

**The basis:** the library already lists plain-language muscles for the six main exercises (internal). The swaps have none, so this table fills them from standard anatomy for each movement pattern (inference). Weighting choices worth review are marked †.

| Exercise (id) | Primary (1 set) | Secondary (½ set) |
|---|---|---|
| **Leg press** (`leg-press`) | Quads | Glutes †, Inner thighs |
| Goblet squat to a bench (`goblet-squat`) | Quads | Glutes, Inner thighs |
| Bodyweight box squat (`box-squat-bw`) | Quads | Glutes, Inner thighs |
| **Chest press** (`chest-press`) | Chest | Front shoulders, Triceps |
| Dumbbell bench press (`db-bench`) | Chest | Front shoulders, Triceps |
| Incline push-up (`incline-pushup`) | Chest | Front shoulders, Triceps |
| **Seated row** (`seated-row`) | Back | Rear shoulders, Biceps |
| One-arm dumbbell row (`db-row`) | Back | Rear shoulders, Biceps |
| Seated cable row (`cable-row`) | Back | Rear shoulders, Biceps |
| Band seated row (`band-row`) | Back | Rear shoulders, Biceps |
| **Lat pulldown** (`lat-pulldown`) | Back | Biceps, Rear shoulders |
| Assisted pull-up machine (`assisted-pullup`) | Back | Biceps, Rear shoulders |
| Single-arm cable pulldown (`cable-pulldown-1arm`) | Back | Biceps, Rear shoulders |
| Dumbbell pullover (`db-pullover`) | Back | Chest † |
| Band pulldown (`band-pulldown`) | Back | Biceps, Rear shoulders |
| **Seated leg curl** (`seated-leg-curl`) | Hamstrings | — |
| Lying leg curl (`lying-leg-curl`) | Hamstrings | — |
| Dumbbell Romanian deadlift (`db-rdl`) | Hamstrings, Glutes † | — |
| Glute bridge (`glute-bridge`) | Glutes | Hamstrings |
| **Shoulder press** (`shoulder-press`) | Front shoulders | Triceps, Chest (upper) |
| Seated dumbbell shoulder press (`db-shoulder-press`) | Front shoulders | Triceps, Chest (upper) |
| High-incline dumbbell press (`high-incline-db-press`) | Front shoulders | Chest, Triceps |
| Standing dumbbell shoulder press (`standing-db-press`) | Front shoulders | Triceps, Chest (upper) |
| Band overhead press (`band-overhead-press`) | Front shoulders | Triceps, Chest (upper) |

**The † choices:**
- **Leg press, glutes as secondary:** glute work rises with depth and foot position. The library lists glutes second, so ½ is the conservative choice.
- **Pullover, chest:** it trains lats and chest, with emphasis depending on the arm path. Back is primary and chest secondary.
- **RDL, glutes as primary:** the hip hinge loads both hamstrings and glutes heavily.

**Not counted:** cardio blocks (`warmup-bike`, `finisher-easy`, `incline-walk`), the core and stretch finisher, and any exercise id not in the table (future custom exercises show as "Other").

### What the current plan adds up to (weeks 2+, 2 sets × 3 sessions)

| Group | Weekly sets (fractional) | From |
|---|---|---|
| Back | **12** | rows 6 + pulldowns 6 |
| Chest | **9** | chest press 6 + shoulder press ½ × 6 |
| Front shoulders | **9** | shoulder press 6 + chest press ½ × 6 |
| Quads | **6** | leg press 6 |
| Hamstrings | **6** | leg curl 6 |
| Biceps · Triceps · Rear shoulders | **6** each | indirect, from rows and pulls, or from presses |
| Glutes · Inner thighs | **3** each | indirect, from the leg press |

**What this shows:** the plan trains the back most and the glutes least, through the leg press only (inference). That's useful input for Tune my workouts ([tune-my-workouts.md](tune-my-workouts.md)) and P14's routines. **This brief proposes no change to the plan.**

## 3. What the user sees

- **Session review** (App 1): a small front-and-back outline with the session's muscles shaded:
  - **primary** solid;
  - **secondary** light.

  Below it is a one-line list: "Back · Chest · Front shoulders". On the cover screen the outline sits beside the list, front and back at 64 dp per view (about 128 × 128 dp; [suggested-libraries.md](suggested-libraries.md)), and the list carries the meaning for TalkBack.
- **Progress › This week's sets** (App 2): one horizontal bar per group with sets this week (fractional, to 0.5), sorted high to low.
  - **Cover screen:** the top 6 groups, "Show all" for the rest, at 200% text.
  - **No target line on the bars.**
  - A "**What's typical?**" info sheet says:
    - growth tends to rise with weekly sets, with diminishing returns (Pelland 2026);
    - the ACSM 2026 overview links **10 or more sets a week** to more muscle growth;
    - Nokaru's plan is built for strength and fat loss at 2 sets per exercise.
  - **The week runs Monday to Sunday,** matching the check-in. Tapping a bar lists the exercises and sets behind it.
- **The check-in:** no muscle line in v1, to keep it short (inference; owner question).

## 4. Routines and ad-hoc sessions

- **Routines (P14):** routine sessions are ordinary `workout-sessions` with exercise ids, so they count automatically, with no extra work.
- **Swaps:** a swapped set counts under the **swap's** own mapping (`swapId` when present, else `exerciseId`).
- **Ad-hoc activities** (walk, run, ride, row machine and others): **not counted.** They're cardio, and they carry no sets. A rowing-machine session doesn't turn into "Back" sets (inference).
- **Health Connect imports:** they carry no sets (brief 04 is still a proposal), so they aren't counted.

## 5. Data and build

- **The mapping in the library** (shared first): add `muscleMap: { primary: Group[], secondary: Group[] }` to each main exercise **and each swap** in `docs/research/library/exercise-library.json`. The generator copies it into `EXERCISE_LIBRARY`.
- **The existing plain-language `muscles`** stays for copy.
- **A pure helper** `weeklySetsByMuscle(sessions, weekStart)` in `@nokaru/shared/gym`, with fixture tests for:
  - warm-ups excluded;
  - swaps;
  - fractional sums;
  - unknown ids;
  - routine sessions.
- **No server change.** No contract, no new field, no flag: it's computed on the device from synced sessions. Older apps are unaffected.
- **The outline drawing** (App 1): a simple SVG with 11 regions, front and back, in the app's theme colours.
- **Owners and size:**

| Piece | Owner | Size |
|---|---|---|
| Mapping in the library and the shared helper | the shared library (Server session) | S |
| Session-review outline | App 1 | M |
| Progress bars and the info sheet | App 2 | S–M |

**Overall: M.**

## 6. Proposal summary (for the backlog)

| Item | Value |
|---|---|
| **What the user sees** | A shaded body outline in each session review; "This week's sets" bars on Progress, with an info sheet on what's typical. |
| **Data** | A primary/secondary mapping per exercise and swap in the shared library; weekly sets computed on the device (primary 1, secondary ½; working sets only). |
| **Permissions** | None. |
| **Privacy** | No new data; nothing new reaches the server or Claude. |
| **Owner sessions** | Shared library (Server session) → App 1 (review outline) and App 2 (Progress bars). |
| **Size** | **M** |

## 7. Open questions for the PM or the owner

1. **The † weightings:** leg-press glutes ½, pullover chest ½, RDL glutes 1. Fine?
2. **No target line on the bars** (recommended), only the info sheet?
3. **A check-in line** about the week's muscle balance: never (recommended for v1), or later?
4. **Pass the plan's low glute volume to Tune my workouts** as a known gap, or leave it?

## Sources (read 2026-12-01)

| Kind | Source |
|---|---|
| peer-reviewed | Pelland JC et al. The resistance training dose response: meta-regressions exploring the effects of weekly volume and frequency on muscle hypertrophy and strength gains. *Sports Med* 2026;56(2):481-505. PMID 41343037 |
| guideline | Currier BS et al. ACSM Position Stand: resistance training prescription for muscle function, hypertrophy and physical performance in healthy adults: an overview of reviews. *Med Sci Sports Exerc* 2026;58(4):851-72. PMID 41843416 |
| peer-reviewed | Schoenfeld BJ et al. Dose-response relationship between weekly resistance training volume and increases in muscle mass. *J Sports Sci* 2017;35(11):1073-82. PMID 27433992 |
| peer-reviewed | Baz-Valle E et al. A systematic review of the effects of different resistance training volumes on muscle hypertrophy. *J Hum Kinet* 2022;81:199-210. PMID 35291645 |
| internal | `server/src/shared/gym/library.ts` (`EXERCISE_LIBRARY`: six main exercises, 18 swaps, `muscles`, the volume-ramp note), `server/src/shared/schemas.ts` (`WorkoutSet.warmup`, `swapId`), routines research (P14, #428) |
