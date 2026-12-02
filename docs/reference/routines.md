# Repeat a workout and My routines

**The question (P14 in the feature-gap study, #384):**
- How do the leading apps handle "repeat a past workout" and saved routines?
- What works on the Fold's cover screen?
- How do routines fit Nokaru's existing gym and ad-hoc workout data without breaking the 12-week plan or older apps?

**The short answer:**
- **Repeat and save:** start with **"Do this again"** and **"Save as routine"** on any past session. That's the cheapest path, and Strong, Hevy and Fitbod all use it.
- **Running a routine:** use the existing one-exercise-at-a-time gym screen.
- **Weights come from history, never from the routine itself**, which avoids the silent-overwrite problem other apps have.
- **Storage:** routine sessions are ordinary gym sessions with a new optional `routineId`. They're **pinned to the last plan session's number**, so they never advance the plan on new or old apps.

Checked 2026-12-01. Labels:
- **vendor-doc:** an official help page or site.
- **store-listing:** an app-store listing.
- **review:** press.
- **search excerpt:** a search engine's excerpt of a page that blocked reading. Hevy's help centre and Fitbod both returned 403; neither was bypassed.
- **unverified:** a forum post, or something not re-checked.
- **inference:** our own reasoning.

## 1. How others do it

| App | Repeat a past workout | Routines and progression |
|---|---|---|
| **Strong** | **"Save as template"** from a finished workout (vendor-doc) | The free tier allows 3 templates. At the end of a template workout, it offers four save choices, including keeping the template or updating only its values (vendor-doc). |
| **Hevy** | **"Save as routine"** from a past workout (search excerpt) | The free tier allows 4 routines (search excerpt). A PREVIOUS column shows the last values from the same routine or any workout, and it can auto-update routine values (search excerpt). **Android widgets** "Routine of the day" and "Last routines" start a workout in one tap (vendor-doc). |
| **JEFIT** | No clear repeat action found | Pre-fills from the last log or the routine. Double progression with an equipment-aware step, typically 2.5–5% (vendor-doc). |
| **Samsung Health** | No repeat action found | Custom workouts. Restarting a program erases its earlier workout data (vendor-doc). |
| **Strava** (May 2026) | **Import exercises from a recent session** (vendor-doc; review) | Not a routine system; it records sets, reps and weight. |
| **Garmin Connect** | A recorded activity can't become a workout (unverified, forum) | A workout library that's sent to the watch (vendor-doc). |
| **Fitbod** | Saved workouts (search excerpt) | Three reload modes: exact repeat, regenerate, or new weights only. Weights-only once flattened a 12/10/8 pyramid to 10/10/10 (search excerpt). |
| **MacroFactor Workouts** | Duplicate a workout (vendor-doc) | Programs run in **cycles, not calendar dates**, so missed days never pile up. At the end the user chooses to **repeat the block or finish**, with history kept. The **"Update program"** toggle appears only when the workout's structure changed. Smart progressions: reps to the top of the range, then the smallest load step (vendor-doc). |

**Patterns worth copying** (inference from the table):
1. **Save as routine from a past session's menu.** No editor is needed to start.
2. **Keep "last time" separate from the routine's targets.** The routine holds exercises, sets and rep ranges; weights come from history.
3. **Ask to update the routine only when its structure changed** (MacroFactor's toggle), and **default to keeping it**.
4. **Double progression with the gym's real increments.** Nokaru already does this (`progressionHint`, plates in 1.5).
5. **One-tap start** from a list, and later from the widget (P1).
6. **Cycles, not dates;** never delete history when a plan changes.

**Pitfalls to avoid:**
- low caps on how many routines a user can keep (Strong, Hevy);
- silent auto-updates of targets (Hevy);
- history lost on a restart (Samsung);
- workouts you can't save afterwards (Garmin);
- regeneration that flattens a set scheme (Fitbod).

**Cover screen:** no surveyed app documents gym logging on a foldable's cover screen (not found). The closest patterns are watch screens: an overview, then one set per screen with big steppers (Strong on Apple Watch, vendor-doc). Nokaru's gym screen already works this way (one exercise at a time on the cover).

## 2. Nokaru's data today, and the constraint

- **`workout-sessions`** (`docs/contracts/gym.md`): every gym session carries `sequenceNo` (1–100,000, "the Nth gym session; the plan follows the sequence") and `planWeek` (1–12), both **required**. After session 36, `weekOf` reports "Week 12+" and keeps the weeks-2+ rules. **The plan never ends on its own.**
- **How the app picks the next plan session:** `nextSequenceNo` = the **highest `sequenceNo` with a done working set**, + 1 (`app/src/features/gym/data.ts`). So any session saved with a new, higher number **advances the plan**, including on older apps.
- **Progression:** `progressionHint` reads the last sets of an **exercise id** in any session, with a fixed 12-rep top (15 when the step is over 10%). The exercise library is static, and the server doesn't check ids.
- **Ad-hoc workouts:** `activity-sessions` with `type`, `movingSeconds`, `feel` and enrichment. There's nothing plan-related to protect there.

## 3. What the user sees

### "Do this again" (S)

- **On a past activity** (History or the summary): **Do this again** starts the same type with the same GPS choice. No server change.
- **On a past gym session** (History detail): **Do this again** opens the gym screen with that session's exercises, in order, with its working-set counts.
  - Weights come from the progression hint as usual, with "Last time: 80 × 12, 12" shown quietly under each exercise.
  - **Two fill modes**, as in Fitbod and MacroFactor: **Suggest next** (default; double progression) or **Same as last time**.

### "Save as routine" (M)

- **Where:** in the past session's menu. Name it (prefilled, for example "Wednesday upper"), review the list, save.
- **What a routine holds:**
  - **exercises** in order, from the library and its swaps;
  - **working sets** per exercise (1–5);
  - **a rep range** (8–12, 10–12 or 12–15);
  - **rest** (60, 90 or 120 s);
  - optional cardio blocks.
- **No weights:** they always come from history, which avoids the silent-overwrite pitfall.
- **v1 editing:** rename, reorder (up and down buttons, each ≥ 48 dp; no drag on the cover screen), remove an exercise, change set counts and rep ranges. **Adding** an exercise uses the swap catalogue's list by muscle. Supersets come later.

### Starting and running a routine

- **Move tab › My routines:** the two most recent routines as large tiles on the cover screen, then the rest as a list. Later, a widget action (P1).
- **The gym screen,** unchanged: one exercise at a time, warm-ups (the 2026-12-02 ramp design), the rest timer, per-set heart rate. The header reads "**Wednesday upper** · routine" instead of "Session N · Week W".
- **The progression hint:** "last time" means the last time that **exercise** was done, in **any** session, plan or routine. The routine's rep range replaces the fixed 12 (§5).
- **At the end:** if the user swapped, added, removed or changed set counts, one question: **"Update 'Wednesday upper' with today's changes?"** Choices: **Keep routine** (default) or **Update**. No question if nothing changed.

### When the 12-week plan reaches "Week 12+"

The plan already continues as "Week 12+". Add a gentle card, which the owner decides:
- **Keep going with the plan:** the default; nothing changes.
- **Save your plan days as routines:** three routines from the last week's three sessions.

This follows MacroFactor's "repeat or finish" choice, and history is never deleted.

## 4. Where routine sessions are stored: two options

### Option A (recommended): ordinary `workout-sessions` with `routineId`

- **New optional fields on `WorkoutSessionInput`:**
  - `routineId`: the routine's `clientId`, which works offline;
  - `routineName`: a snapshot, string ≤ 60, so History still names a deleted routine.
- **Plan fields:** a routine session is saved with **`sequenceNo` and `planWeek` copied from the user's latest plan session**. It never takes `max + 1`. So `nextSequenceNo` doesn't move, on new **or** old apps, and the plan doesn't advance.
- **New apps** also leave out sessions with a `routineId` when they compute `nextSequenceNo` and the plan header.
- **Older apps** (≤ the version before the flag):
  - they strip both fields and see an ordinary session numbered like the last plan session;
  - History shows a second "Session N" row, which is cosmetic;
  - progression stays continuous, because it works by exercise id;
  - the plan doesn't advance.
- **One edge case:** a routine done **before any plan session** has no plan session to copy, and `sequenceNo` must be ≥ 1. New apps exclude it from the plan count. An older app would read it as session 1 and advance. **Recommendation:** offer routines only after the first plan session, or accept this edge case (an owner question).
- **Everything else carries over for free:** per-set HR patches, enrichment, the session effort rating (P13), the Health Connect write (P4), History, Progress, the check-in and the connector.

### Option B: a separate `routine-sessions` type

- **Clean,** but it duplicates the sets, HR patches, enrichment, History, Progress, check-in, connector and Health Connect write paths.
- **Every progression read** would need to merge two collections.
- **Size L+.** Not recommended.

### The `routines` type (per-user, every rule in `sync.md`)

| Field | Type | Rules |
|---|---|---|
| `clientId` | uuid v4 | fixed at create |
| `name` | string 1–60 | the user's own text |
| `exercises` | array of `{ exerciseId, sets 1–5, repMin 1–30, repMax repMin–30, restSec 30–300 }` | **1–12 entries**. Ids aren't checked against the library, like sessions |
| `cardio` | array of `{ kind, minutes }`, at most 4 | optional, the same kinds as `CardioBlock` |
| `gymId` | documentId, or null | optional; the default gym for this routine |
| `lastUsedAt` | server | bumped when a session with this `routineId` is created |
| `documentId`, `updatedAt`, `deletedAt` | server | as every synced type |

- **Cap:** **50 live routines**, generous on purpose; low caps are the most-cited complaint in other apps. Past it: **400 `too_many_routines`**.
- **Capability flag:** app-config `myRoutines: true`. Older apps never see the feature.
- **The connector:** `list_workouts` shows `routineName`. An optional `list_routines` tool comes later. The fields are the user's own entries, so they need no `health_connect` area (security to confirm).

## 5. Shared change: progression with a rep range (S)

- **Today:** `progressionHint` hard-codes a top of 12 (15 when the step is over 10%).
- **Change:** add an optional `repRange: { min, max }`:
  - the next step comes when every top-weight set reaches `max`;
  - the back-off threshold sits at `min`.
- **Plan sessions** keep passing nothing, so their behaviour is unchanged (fixture tests prove it).
- Keep the per-set structure: never flatten a scheme (the Fitbod pitfall).

## 6. Proposal summary (for the backlog)

| Item | Value |
|---|---|
| **What the user sees** | "Do this again" on any past activity or gym session; "Save as routine" from a past gym session; My routines on Move (tiles on the cover); routines run on the existing gym screen with suggested weights from history; one "Update routine?" question only when the structure changed. |
| **Data** | A new `routines` type. Two optional fields on `workout-sessions` (`routineId`, `routineName`); routine sessions copy the last plan session's number, so the plan never advances. |
| **Permissions** | None new. |
| **Privacy line** | Not needed beyond the existing workout line (Site to confirm). |
| **Owner sessions** | Server (contract, `routines` type, session fields, flag), shared (`progressionHint` rep range, first), App 1 (gym screen, Move list, editor, end-of-session prompt), App 2 ("Do this again" on History detail). |
| **Size** | **L** overall, in phases. **1:** "Do this again" for activities and gym sessions (S, no server change). **2:** routines type, Save as routine, run, Move list (M–L). **3:** editor extras, the Week 12+ card and the widget action (M). |

## 7. Open questions for the PM or the owner

1. **Option A** (routine sessions in `workout-sessions`, pinned to the last plan number): agree?
2. **Routines before the first plan session:** block them, or accept that older apps may advance the plan once?
3. **"Last time" means any session** (recommended), or only the same routine?
4. **The Week 12+ card:** offer "save your plan days as routines", or leave the plan running silently?
5. **The cap:** 50 routines?

## Sources (read 2026-12-01)

| Kind | Source |
|---|---|
| vendor-doc | Strong: about templates, https://help.strongapp.io/article/105-about-templates · update a template, https://help.strongapp.io/article/177-update-template · Apple Watch, https://help.strongapp.io/article/224-workout-on-apple-watch · Strong Pro, https://help.strongapp.io/article/132-strong-pro |
| vendor-doc | Hevy: routines, https://www.hevyapp.com/features/gym-routines/ · home-screen widgets, https://www.hevyapp.com/features/home-screen-widgets/ |
| search excerpt | Hevy help centre (403): articles 34105442929943, 35119778922263, 38385724273047 on help.hevyapp.com |
| vendor-doc | JEFIT: pre-fill settings, https://www.jefit.com/blog/teach-jefit-how-you-workout-with-pre-fill-value-settings · routine builder, https://www.jefit.com/blog/introducing-new-routine-builder-workout-planning-simplified |
| vendor-doc | Samsung Health: https://www.samsung.com/us/support/answer/ANS10006858 · https://www.samsung.com/us/support/answer/ANS10006882/ |
| vendor-doc · review | Strava strength training, https://support.strava.com/hc/en-us/articles/45450432871693-Strength-Training · T3, https://www.t3.com/active/strava-strength-training-update-0526 |
| vendor-doc · unverified | Garmin manuals (workouts library); Garmin forum on recorded activities, https://forums.garmin.com/apps-software/mobile-apps-web/f/garmin-connect-web/141198/ |
| search excerpt | Fitbod saved workouts (403): https://help.fitbod.me/hc/en-us/articles/6259258835863 |
| vendor-doc | MacroFactor: duplicate a workout, https://help.macrofactorapp.com/en/articles/327-duplicate-a-workout · the "Update program" toggle, https://help.macrofactorapp.com/en/articles/395-what-does-the-update-program-toggle-do · smart progressions, https://help.macrofactorapp.com/en/articles/305-understanding-and-using-smart-progressions · when a program ends, https://help.macrofactorapp.com/en/articles/396-what-happens-when-your-program-ends · missed workouts, https://help.macrofactorapp.com/en/articles/382-what-happens-to-my-program-if-i-miss-workouts-or-take-time-off |
| internal | `docs/contracts/gym.md` (`workout-sessions`), `server/src/shared/gym/rules.ts` (`weekOf`, `progressionHint`), `app/src/features/gym/data.ts` (`nextSequenceNo`), the warm-up ramp design (Build: App 1, 2026-12-02) |
