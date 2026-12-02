# "Sore, go easy": a lighter option on sore days

**The question** (ideas backlog, 2026-12-02): the owner was sore two days into the program, and had to ask how to ease off the presses. What could Nokaru offer when someone is sore?
- How do other apps handle it?
- What does the evidence say about training through soreness?
- What should a "lighter set" be?
- Should that set count toward progression?

**The short answer:**
- **Add "Sore today"** to the exercise's options. It offers **a lighter set** (about **70%** of today's suggested weight, stopping at last time's reps, with plenty left in the tank) or **skip this exercise today**.
- **Mark lighter sets so progression ignores them.** The next suggestion comes from the last normal session, and never backs off because of an eased set.
- **Point to the existing "Something hurt" path** when it isn't ordinary soreness.

Checked 2026-12-02. Labels:
- **peer-reviewed:** a PubMed abstract read through NCBI E-utilities.
- **review:** a narrative review.
- **vendor-doc / store-listing / search excerpt:** as in the earlier briefs.
- **inference:** our own reasoning.

These are training display choices, not medical advice.

## 1. What the evidence says about soreness

| Finding | Source |
|---|---|
| Delayed-onset soreness follows unaccustomed or eccentric-heavy exercise. It reduces joint range of motion and peak torque while it lasts. Starting new exercises progressively over 1–2 weeks lessens the disruption. | review, Cheung 2003 (PMID 12617692) |
| Repeating the same strenuous eccentric exercise 3 and 6 days later, while muscles were still recovering, **did not make the damage worse or slow recovery** (untrained men). | peer-reviewed, Nosaka & Clarkson 1995 (PMID 8531624) |
| **Light exercise of a sore muscle cut soreness and tenderness by about 40% for a while**, with no effect on recovery speed. Strength right after was about 15% lower. | peer-reviewed, Zainuddin 2006 (PMID 16604130) |
| **Submaximal (50%) eccentric work caused less secondary damage and faster recovery** than maximal work. | peer-reviewed, Nosaka & Newton 2002 (PMID 11991771) |
| Gradually increasing submaximal sessions is the most useful way to limit soreness (the "repeated bout effect"). | review, Hody 2019 (PMID 31130877) |

**What this means for Nokaru** (inference from the above):
- **Training lightly through ordinary soreness is reasonable,** and may make the muscles feel better for a while.
- **Skipping is also fine.** Neither choice changes how fast muscles recover.
- **A heavy set at the usual weight is the option to avoid.** Strength is lower while sore, so the user is likely to miss reps. A missed set then feeds a back-off that isn't really earned.

**Soreness vs pain.** The Tune my workouts triage ([tune-my-workouts.md](tune-my-workouts.md) §3) already separates them:
- **Ordinary soreness:** a dull ache in the muscles worked, starting 12–72 h after, and easing. That's this feature.
- **Pain:** sharp, in a joint, radiating, getting worse, or with swelling, plus the stop signs and the library's rhabdomyolysis note. That's the existing **"Something hurt"** path.

## 2. How other apps handle it

| App | What it does | Source |
|---|---|---|
| **Fitbod** | A **recovery percentage per muscle** drives which muscles the next workout trains. Users can adjust it by hand. | search excerpt (help centre 403) |
| **JEFIT** | A **recovery status per muscle** on a muscle map. | store-listing |
| **Hevy, Strong** | No soreness or recovery feature was found. Users change weights by hand. | vendor-doc, store-listing (none found) |
| **WHOOP / Oura** | Whole-body recovery scores from heart rate and HRV, not soreness. Nokaru's version is the recovery hint (brief 03). | vendor-doc |

**Takeaway:** Fitbod-style recovery percentages are model-driven and need many logged sessions. A **one-tap "sore today" choice** suits a beginner's fixed plan better, and it says nothing it can't know (inference).

## 3. What the user sees (App 1)

**Where:** the exercise's ⋯ menu, or the Swap sheet, gains a third reason next to "Busy right now" and "Not at this gym": **"Sore today"**.

**The sheet:**
- **Lighter today:** "**45 lb × 10**", about 70% of today's suggested weight, rounded **down** to the gym's step or the plate math (1.5). Reps are capped at last time's reps, or 10 if there's no last time. The set list shows the lighter weight, and the user can still edit it.
- **Skip it today:** the slot is marked skipped. The plan moves on as usual.
- **A small line underneath:** "Sharp pain, a joint, or getting worse? **Something hurt**". It opens the existing flow, with its stop signs and swap rules. No other advice text.

**On the cover screen:** three rows, each target at least 48 dp. The weight reads at 200% text, and Set 1 doesn't move.

**After the session:** the review shows "Leg press: lighter today (sore)". There's no PR from a lighter set, and no streak or "missed" language.

**Next session:** the suggestion is based on **the last normal session** for that exercise. "Last time" shows that session, with a quiet note: "Last time was lighter (sore)".

### The defaults, and why

| Setting | Default | Basis |
|---|---|---|
| Load | **about 70%** of today's suggested weight, rounded down | The backlog's figure. Submaximal work limits further damage (Nosaka & Newton 2002 used 50%). 70% keeps a training stimulus and a familiar movement (inference). The user can change it. |
| Reps | **last time's reps**, never more; 10 if unknown | The plan's 10–12 range. No pushing to failure while strength is down (inference) |
| Sets | **the plan's working sets**, with "Stop after 1" available | It's a lighter day, not a new routine (inference) |
| Effort cue | "Stop with 3–4 reps in the tank" | Matches the plan's week-1 RIR (library) |

## 4. Should the lighter set count toward progression?

**No.** Treat it like a warm-up for progression purposes:
- **The progression hint** reads the last session's **working** sets and excludes warm-ups (`progressionHint`, `working()`). Lighter sets must be excluded the same way:
  - otherwise the hint would see "45 × 10, reps below 12" and suggest **holding at 45**, the lighter weight, next time;
  - and the next normal session would then compare against 45 as "previous top weight", so the step back up to the real weight would look like a jump and could trigger the "harder and reps < 8" **back-off**.
- **Where "last time" comes from:** the most recent session where the exercise had **normal** working sets.
- **Personal records and estimated 1RM** (#386) ignore lighter sets.
- **What lighter sets still count for:**
  - **session effort (P13)**: the user rates the whole session as usual;
  - **weekly sets per muscle (P5)**: the work was done, so count them, labelled as lighter in the tap-through list (inference; owner question).
- **The plan's sequence** advances as normal. It's a gym session that happened.

## 5. Data

**Where a "sore" skip reason can live** (corrected after QA 3 on #489): `SkipReason` and `SwapReason` are enforced **only by the server**. No app version reads, writes or validates a session's `slots` (checked on main: the app's only `SwapReason` is a local UI type in `SwapSheet.tsx`), and the connector doesn't return them. So a new reason doesn't break older apps; the server just has to accept it, which the `easedSets` flag can gate. **Note: today's app doesn't write slot outcomes at all**, so any skip reason only takes effect once App 1 starts writing `slots`.

**Proposal:**
- **Lighter sets:** `WorkoutSet` gains an optional **`eased: boolean`**, additive.
  - **Omitted on PUT keeps it,** like `doneAt` and `hr`, so an older app's edit doesn't erase it.
  - **Older apps strip it when they read, and their edits leave it out, which keeps it** (the server keeps an omitted `eased`: omit-keeps, #505). They treat the set as a normal working set. On an old app the next hint may hold; that's acceptable, since the owner uses the current app (inference).
- **Skipping because sore** (owner choice, §7 Q3): either **(a)** add `sore` to `SkipReason` on the server, behind the `easedSets` flag (only the server validates it, so this is safe), or **(b)** reuse the existing `energy` reason, with no schema change. **(a)** is recommended now that the compatibility concern is gone: it keeps sore skips countable. Either way it applies only once the app writes `slots`.
- **Capability flag:** app-config `easedSets: true`. Without it, the app hides "Lighter today" and offers only Skip, because an older server would drop `eased`.
- **Shared change:** `progressionHint`'s `working()` and the "last time" lookup also exclude `eased`. Fixture tests:
  - a lighter session followed by a normal one;
  - lighter right after a weight increase;
  - all sets lighter.
- **No new permissions, and no health data:** soreness isn't stored as a body state, only as "this set was eased". Pain stays in the existing `SomethingHurt` (health data).

## 6. Proposal summary (for the backlog)

| Item | Value |
|---|---|
| **What the user sees** | "Sore today" in the exercise's options: a lighter set (about 70%, reps capped at last time's, 3–4 in reserve) or skip, plus a link to "Something hurt". The next suggestion ignores the lighter set. |
| **Data** | An optional `eased` flag on `WorkoutSet` (omit-keeps). Sore skips: a flagged `sore` `SkipReason` (recommended) or `energy` (§5); both wait until the app writes `slots`. |
| **Permissions** | None. |
| **Privacy** | No new health data. Claude sees eased sets under the workouts area (security to confirm). |
| **Owner sessions** | Server (contract, `eased` field, flag) and shared (progression exclusion) → App 1 (sheet, set list, review copy). |
| **Size** | **S–M**: shared S, Server S, App 1 S–M. |

## 7. Open questions for the PM or the owner

1. **70%** as the default (the backlog's figure), or 60%?
2. **Count lighter sets in weekly sets per muscle (P5)?** Recommended yes, labelled.
3. **Skip reason** (revised after QA 3): a flagged `sore` `SkipReason` (recommended; server-only validation, so older apps are unaffected), or reuse `energy`? The earlier answer "reuse `energy`" rested on the compatibility claim this revision corrects.
4. **A next-day nudge:** if the user tapped "Sore today" for the same area twice in a week, should the check-in mention it? Recommended no in v1, to keep it calm.

## Sources (read 2026-12-02)

| Kind | Source |
|---|---|
| review | Cheung K, Hume P, Maxwell L. Delayed onset muscle soreness: treatment strategies and performance factors. *Sports Med* 2003;33(2):145-64. PMID 12617692 |
| peer-reviewed | Nosaka K, Clarkson PM. Muscle damage following repeated bouts of high force eccentric exercise. *Med Sci Sports Exerc* 1995;27(9):1263-9. PMID 8531624 |
| peer-reviewed | Zainuddin Z et al. Light concentric exercise has a temporarily analgesic effect on delayed-onset muscle soreness, but no effect on recovery from eccentric exercise. *Appl Physiol Nutr Metab* 2006;31(2):126-34. PMID 16604130 |
| peer-reviewed | Nosaka K, Newton M. Difference in the magnitude of muscle damage between maximal and submaximal eccentric loading. *J Strength Cond Res* 2002;16(2):202-8. PMID 11991771 |
| review | Hody S et al. Eccentric muscle contractions: risks and benefits. *Front Physiol* 2019;10:536. PMID 31130877 |
| search excerpt · store-listing | Fitbod muscle recovery (help centre returned 403); JEFIT recovery status (App Store); see the feature-gap study's sources (#384) |
| internal | `server/src/shared/schemas.ts` (`WorkoutSet`, `SlotOutcome`, `SkipReason`, `SwapReason`, `SomethingHurt`); `server/src/shared/gym/rules.ts` (`progressionHint`); `app/src/features/gym/SwapSheet.tsx`; [tune-my-workouts.md](tune-my-workouts.md) §3; the ideas-backlog entry "Sore, go easy" (2026-12-02) |
