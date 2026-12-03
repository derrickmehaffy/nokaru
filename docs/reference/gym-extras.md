# Gym extras: core and stretch finisher, desk breaks, Wear OS

**The question:** three gym ideas from the backlog are still open. Should Nokaru:
1. show the **core and stretch finisher** that's already in the shared library;
2. add **desk-break "movement snacks"** with an opt-in workday reminder, plus an **incline push-up ladder**;
3. build a **Wear OS app** to log sets and see the rest timer on a watch?

**What this isn't:** advice for any person. It's about what the app could show. Changes to the owner's plan or targets are the owner's call.

**The short answer:**
- **Core and stretch finisher: build (App 1, S–M).** The content, doses, cues and safety rules are already in `library.ts`, and nothing renders them. Show it as an **optional, collapsed card after the finisher** on gym days and as a **"5-min extra" from Move** on other days, one move per screen with the existing countdown pattern. It never counts toward the 3 strength sessions. The evidence supports it as an extra for feeling looser, not as back care or fat loss.
- **Desk breaks and the push-up ladder: build the routine and ladder, defer the interval reminder (App 1, S; reminder App 2, S later).**
  - A 2–5 min **walk-first** routine from Move, with push-ups and two stretches as optional extras.
  - A **45-minute repeating reminder doesn't fit the reminder budget** (at most 3 a day, one per window). Offer at most one "desk break" kind inside the budget, or nothing pushed at first.
  - **Don't log each break by default.** Steps already arrive from Health Connect, and the Move tab can already time a walk.
  - The ladder (wall → counter → desk → braced bench → knees → floor) fits the existing `incline-pushup` swap and its "hands on a lower surface" hint.
- **Wear OS app: defer (App 1, L).** The owner has a strap, not a watch, so nobody would test it. React Native doesn't run on Wear OS: it means a second, native Kotlin/Compose app, a Data Layer bridge, and its own Play review. The cover screen, the gym voice connector (#562) and the bridged rest-end notification already cover most of the need. Revisit if the owner gets a Wear OS watch.

**Already built or researched** from the same backlog list (not repeated here):
- **Equipment-aware "My gym" and "My gyms": built.** `app/src/features/gyms/` (equipment editor, hours, check-in reminder) and the `gym` content type (`server/src/api/gym`). The gym day picks swaps by the gym's equipment (`shared/gym/equipment.ts`).
- **Tune my workouts: researched.** [`docs/reference/tune-my-workouts.md`](tune-my-workouts.md) (safe bounds, effort signals, pain triage). No app code yet.
- **P4, gym sessions written to Health Connect: researched, not shipped.** [`docs/health-connect/exercise-write.md`](../health-connect/exercise-write.md) and [brief 04](../health-connect/briefs/04-strength-segments.md). `WRITE_EXERCISE` isn't declared yet ([permission audit](../health-connect/permission-audit-2026-12.md)); the #168 contract is still open.
- **P6, live strap heart rate: researched, not built.** [`docs/health-connect/devices-live.md`](../health-connect/devices-live.md) and [`strength-hr.md`](../health-connect/strength-hr.md). Per-set heart rate read **after** the session from Health Connect is built (#352, `app/src/features/gym/heartRate.ts`); there's no Bluetooth code on main.

Checked 2026-12-03. Labels:
- **peer-reviewed:** a meta-analysis, RCT, cohort or other study, from its PubMed or Europe PMC abstract.
- **guideline:** a position stand or public-health guideline.
- **vendor-doc:** official Android, Google Play, Expo or app-vendor documentation.
- **store-listing:** an app-store or APK-mirror listing.
- **community:** a forum post, blog or third-party write-up.
- **review:** earlier private research (private research NN).
- **internal:** Nokaru code or docs on origin/main.
- **inference:** our own reasoning.
- **unverified:** a search excerpt or a claim not re-checked.
- **not collected:** a page we couldn't read (login, bot block).

---

## 1. Core and stretch finisher

### The question and the short answer
- **Question:** the library has an optional core and stretch block. Should the app show it, where, and how on the cover screen?
- **Answer: build.** Show it as an optional extra, after the finisher on gym days and on its own from Move on other days. Keep it out of the strength tally. Copy says what it is (extra strength, feeling looser), never what it fixes. **App 1, S–M**, with a small Server contract if it's logged.

### What the app does today
- **The content exists** (internal, `server/src/shared/gym/library.ts`, `accessory[0]`, id `core-stretch-finisher`):
  - `optional: true`; `when`: best on rest days, or after lifting only if there's time; never counts toward the 3 strength sessions;
  - core: dead bug and bird dog (2 × 6–8 per side), front plank with knees down if needed (2 × 20–30 s);
  - stretches: half-kneeling hip flexor, doorway chest, seated hamstring (30–60 s, per side where it applies);
  - rules: short stretches before lifting are fine with warm-up sets after; stretching after lifting doesn't speed recovery; "Stop if it hurts (pain, not just effort)";
  - every move has a cue and an `imageId` (placeholder images).
- **Nothing renders it** (internal). The only app reference is the image-search term in `app/src/features/exercises/imageSearch.ts`. `GymDayScreen.tsx` shows "warm-up, the 6 machines in library order, the finisher, save"; its "finisher" is `finisher-easy`, 10 min easy bike or elliptical.
- **Timers:** the warm-up and finisher are `CardioRow`s with a countdown (`endAt`), Start, Stop and Mark done; the rest bar shares the same tick (internal, `GymDayScreen.tsx`). Gym mode uses ≥56 dp targets and keep-awake.
- **Storage:** a session's `cardio` blocks have `kind: 'warmup' | 'finisher' | 'incline_walk'` (internal, `shared/schemas.ts` `CardioBlock`). There's no place to record an accessory block today.

### Evidence it helps
| Finding | Label | Confidence |
|---|---|---|
| Core or motor-control training is **no better than other exercise** for chronic low back pain | peer-reviewed (Saragiotto 2016 Cochrane; Smith 2014 meta-analysis), via review (private research 09) | Strong that it isn't superior |
| Exercise of any kind cuts new low-back-pain episodes by about a third or more | peer-reviewed (Steffens 2016; Shiri 2018), via review (private research 09) | Moderate |
| Six weeks of abdominal exercise didn't reduce abdominal fat (no spot reduction) | peer-reviewed (Vispute 2011), via review (private research 01) | Moderate (small RCT) |
| Static holds under 60 s inside a warm-up that's followed by dynamic activity have trivial effects on performance; stretching has no clear effect on injury | peer-reviewed (Behm 2016 systematic review) | Moderate |
| Stretching after exercise doesn't improve strength recovery or soreness | peer-reviewed (Afonso 2021 meta-analysis) | Weak–Moderate (very low certainty, consistently null) |
| Strength training improves range of motion about as much as stretching | peer-reviewed (Afonso 2021, *Healthcare*), via review (private research 01) | Moderate |
| Stretching didn't prevent sports injuries (RR about 0.96); strength training did | peer-reviewed (Lauersen 2014 meta-analysis), via review (private research 01) | Moderate |
| Flexibility work: about **60 s total per exercise, on 2 or more days a week** | guideline (Garber 2011, ACSM position stand) | Guideline |
| Plank 20–30 s and 6–8 slow reps per side as a beginner dose | inference (no trial compares doses for this use) | Expert opinion |

**What this means for the app** (inference):
- The block is a fine **optional extra** for feeling looser and a little extra trunk work. It isn't back treatment, posture correction or fat loss, and the library's own `why` already says so.
- **Timing is a preference.** Before lifting is fine if short; after lifting isn't a recovery aid; a rest day is fine. So offer it **after the finisher and from Move**, and don't make it a step of the gym day.
- The gym day is already about 50 minutes (review, private research 09), so default the card to **collapsed**.

### What comparable apps do
- **Fitbod:** stretching is a setting under My Plan → Preferences. The user turns on soft-tissue, dynamic or static stretches and places each as warm-up **or** cool-down; length adapts to the session (vendor-doc, Fitbod help, read 2026-12-03).
- **Hevy, Strong:** no built-in finisher found; users add core moves to their own routines (inference from the routines survey in [routines.md](routines.md); not re-checked).
- **Nokaru's difference:** a fixed, short, optional block with library cues and the stop rule, no settings needed (inference).

### Permissions
- **None.** No Health Connect or Android permission. Reuses the existing keep-awake and timer.

### Privacy
- **Guide only (no logging):** no new data.
- **If "done" is logged:** one more optional item on a gym session, or an activity entry on other days. The privacy page's "gym workouts and the sets you log" and "other workouts" lines already cover it (internal, `site/src/pages/privacy.astro`), so **no privacy-page change**. Name it in the CHANGELOG.
- **Claude:** sees it only in the `gym` area, like the rest of the session. Not a health area.

### MCP parity
- If logging ships, it's part of the session, so the existing reads cover it: **`list_workouts`** (gym, read) returns the new field next to `cardio`.
- **Gym connector (voice):** **`workout_status`** (gym, read) could name the block when it's the open step, and a new **`mark_extra_done`** (gym, write, gym connector only) could tick it, through the same live-command path as `log_set` (`docs/contracts/mcp-live-gym.md`).
- Without logging there's nothing to edit, so no new tool.

### What the user sees on the cover screen (≈360 × 840 dp)
- **After the finisher**, a collapsed row: "**Extra: core and stretch · about 8 min** (optional)" with a chevron and the words "doesn't count toward your 3". One 56 dp row; tap to open.
- **Open:** one move per screen, the same density as an exercise card:
  - the move's name (card title), its dose ("2 × 20–30 s"), the cue, and the placeholder picture with "What it looks like ↗";
  - for holds: a big **Start 30 s** button (≥56 dp) and a countdown in the rest-timer style, with a vibration at the end (no sound by default);
  - for reps: **Done** (≥56 dp); "per side" shown in words;
  - **Next**, **Skip this one** and **Stop here** buttons, each ≥48 dp, with text labels.
- "Stop if it hurts (pain, not just effort)" is on every screen in normal text, linking to the existing "Something hurt" flow.
- **No colour-only states:** done moves show a check **and** "done".
- **200% text:** the cue wraps; the buttons stack (the existing `stacked` layout of `CardioRow`); the countdown stays one line using the compact numeral style.
- **From Move** on other days: "**5-min extra: core and stretch**" in the start list, opening the same flow.

### Options
| Option | What the user sees | For | Against | Owner | Size |
|---|---|---|---|---|---|
| **A. Guided card, not logged** | The collapsed row after the finisher and the Move entry; one move per screen with timers | Fastest; no contract; no chore feel | Nothing shows it was done; Tune my workouts can't see it | App 1 | S |
| **B. A plus "done" logged** (recommended) | As A, plus "Extra · done 7 min" in the session review and History | Visible in History and to Claude; feeds a later Tune my workouts | An additive contract field (old apps must ignore it) | App 1 + Server | M |
| C. A step inside the gym day | Always listed after the finisher, like the warm-up | Hard to miss | Lengthens a 50-min day; reads as required; conflicts with "best on rest days" | App 1 | S |
| D. Drop | — | No work | Library content stays unused; the backlog idea is unmet | — | — |

**Recommended: B, shipped as A first.** A is one App 1 PR. The "done" field follows with a contract:
- an **optional `extras` array** on the workout session (for example `{ id, minutes, doneAt }`);
- **not** a new `CardioBlock.kind`, so older apps that parse `cardio` strictly aren't surprised (inference; the server's MCP reader already drops unknown kinds with `safeParse`);
- on non-gym days, an `activity-session` of type `other` with the name in `notes`, or a new `stretch` type (PM's choice).

### Owner sessions
- **App 1:** the card, the Move entry, the per-move timer screens.
- **Server:** the `extras` contract and the `list_workouts` field (option B).
- **Site:** none.

---

## 2. Desk-break "movement snacks" and the incline push-up ladder

### The question and the short answer
- **Questions:**
  - Is a short desk break worth a routine in the app, and what should it contain?
  - Does an opt-in **30 / 45 / 60 min** workday reminder fit the reminder budget?
  - Should a finished break log as an activity?
  - What's the push-up ladder, and when does a user move up a rung?
- **Answers:**
  - **Build the routine** (App 1, S): **walk first** (2–5 min), with optional extras: incline push-ups, the hip-flexor stretch and the doorway chest stretch from the finisher. Start it from Move.
  - **Defer the interval reminder.** A reminder every 45 minutes through a workday is **about 8–10 pushes a day**, against a budget of **3 a day, one per window** (internal, [reminder-budget.md](reminder-budget.md), implemented in `app/src/features/reminders/`). If anything, add a **"desk break" kind inside the budget** (one per chosen window, skipped if a break was done in that window).
  - **Don't log by default.** Show a soft "2 breaks today" count on Move, with no streak. Let the user save one as a walk if they want, using the existing timed workout.
  - **Build the ladder** (App 1 + Server, S): six rungs, advance when **every set reaches 12 with 2–3 reps left**, the same rule as the plan.

### What the app does today
- **No desk-break routine** and no reminder kind for it (internal). Reminder kinds are `evening`, `checkin`, `water`, `weighIn` and `gym` (`app/src/features/reminders/prefs.ts`).
- **The reminder budget is live** (#495): three windows (morning 07:00–11:00, afternoon 12:00–17:00, evening 18:00–21:15 in code), at most one notification per window, same-window reminders combined, quiet hours, off by default, skip-when-done (`schedule.ts`).
- **Timed walks exist:** Move's start list times a walk, run or ride and saves an `activity-session` (`type` enum includes `walk`, `yoga`, `other`) (internal, `app/src/features/activity/`, `server/src/api/activity-session`).
- **Steps** come from Health Connect daily (internal, `daily-step`).
- **Push-ups:** `incline-pushup` is a **swap** for the chest press ("No equipment free; also a good home option"), bodyweight load, with the cue "Higher hands make it easier" (internal, `library.ts`). The progression hint for bodyweight moves says "Next time: aim for 12 on every set" and then `harder.incline-pushup`: "Next time: hands on a lower surface" (internal, `app/src/features/gym/copy.ts`). There's **no ladder of named surfaces**.

### Evidence it helps
**Breaking up sitting** (say what the studies found; the app copy promises nothing):

| Finding | Label | Confidence |
|---|---|---|
| In about 1 million adults, high activity (about 60–75 min a day of moderate activity) removed the extra mortality linked to sitting over 8 h a day; low activity carried risk even with little sitting | peer-reviewed (Ekelund 2016 harmonised meta-analysis), via review (private research 09) | Moderate (observational, self-report) |
| WHO: limit sedentary time and replace it with activity of any intensity. **No break interval or hours limit is given** | guideline (Bull 2020, WHO) | Guideline |
| In one-day lab crossover trials, walking breaks lowered post-meal glucose and insulin compared with unbroken sitting (pooled glucose SMD about −0.5) | peer-reviewed (Dunstan 2012; Loh 2020 meta-analysis, 37 studies) | Moderate for the short-term marker |
| Light walking breaks beat standing breaks for glucose | peer-reviewed (Bailey 2015; Buffey 2022) | Moderate |
| Dose: 5 min every 30 min was the only pattern that cut glucose in one dose-response trial; 1 min every 60 min still lowered blood pressure | peer-reviewed (Duran 2023, crossover) | Moderate–Weak (small) |
| **No trial shows breaks reduce disease events**; free-living adherence is unknown | peer-reviewed (Buffey 2022), via review (private research 09) | Weak for long-term claims |
| Workplace prompts: mixed; one study found fewer long sitting bouts but no change in total sitting | peer-reviewed (Shrestha 2018 Cochrane) | Low quality |
| A 45–60 min reminder sits at the weak end of the tested range | review (private research 09) | Expert opinion |
| Reminders raise use in the moment, and the effect fades (habituation) | peer-reviewed (Klasnja 2019; via reminder-budget.md) | Moderate |

**The push-up ladder:**

| Finding | Label | Confidence |
|---|---|---|
| Hands-elevated (on a 61 cm box) and knee push-ups produced the **lowest** ground reaction force of six variations; feet-elevated the highest (n = 23) | peer-reviewed (Ebben 2011, abstract) | Moderate for "higher hands = easier"; the abstract doesn't rank knees against a raised bench |
| Push-ups and bench press at matched muscle activity gave similar strength gains | peer-reviewed (Calatayud 2015) | Weak for beginners (trained people, banded push-ups) |
| Double progression to 12 reps with 2–3 in reserve is the plan's own rule | internal (`progression.double-12`) | — |

**What this means** (inference):
- The walk is the part with evidence; the stretches are comfort extras. Copy says "**Long sitting adds up. Short walks help.**" (review, private research 09) and never names blood sugar, posture or disease.
- Because the evidence uses 20–30 min intervals and the budget allows 3 pushes a day, a **pushed interval reminder can't follow the trials anyway**. A user who wants that cadence already has watch or band inactivity alerts.
- **Ladder order** (from the backlog, research 09 and Ebben): **wall → kitchen counter (about 90 cm) → desk (about 75 cm) → sturdy bench braced against a wall (never a wheeled chair) → knees on the floor → floor**. Knees vs bench is a judgement call; keep the bench first because it keeps the same straight-body pattern (inference).
- **Moving up:** every set reaches 12 with 2–3 reps left → next session, the next rung. Below 8 reps after a move: back one rung (mirrors `backOff`).

### What comparable apps do
- **Fitbit / Google Health:** "Reminders to move" nudge 10 minutes before the hour if under 250 steps that hour; default 9:00–18:00; off during sleep; off by default on Pixel Watch 4 (vendor-doc, Google help, read 2026-12-03).
- **Samsung Health:** "Inactive time alerts" after **50 minutes** inactive; schedule by time and day; the interval can't be changed (vendor-doc, Samsung support; community, Samsung forum).
- **Apple Watch:** a stand reminder if seated for the first 50 minutes of an hour; turning it off keeps tracking stand hours (community, Apple discussions, quoting Apple support; the Apple support page itself not collected).
- **Pattern** (inference): every platform does this **on the wrist, from sensors**, roughly hourly, and lets the user switch it off. A phone app's clock-based reminder can't tell whether the user already moved, except through steps read later.

### Permissions
- **Routine and ladder:** none.
- **Reminder (if built):** the existing notification permission, asked in context when the user turns it on. **Inexact** scheduling, like the other reminders: `USE_EXACT_ALARM` stays reserved for the rest timer (internal, reminder-budget.md §2). A new channel ("Desk break", default importance). No Play-policy change.
- **"Skip if you already moved":** would need same-day steps. Today's step read is daily; an hourly read adds no new permission (`READ_STEPS` is declared) but more background reads. **Not recommended** for a first version (inference).

### Privacy
- **Routine, not logged:** no new data. A "breaks today" count stays on the phone (kv).
- **Saved as a walk:** an `activity-session`, already on the privacy page ("Other workouts…"). **No privacy-page change.**
- **Ladder:** the current rung, if stored, is gym data like the plan; derived from history it adds nothing new.
- **Reminder settings:** device kv, like the others; cleared at sign-out (internal, `prefs.ts`). No privacy change.
- **Claude:** sees saved walks in `list_workouts` (gym, read). Never sees reminder settings. Not a health area.

### MCP parity
- **Reminder settings:** device-only today for every kind, with no MCP tool; keep it that way (inference: they aren't synced, so there's nothing for the server to edit).
- **Saved breaks:** read through **`list_workouts`** (gym, read). Writing a walk over the connector would be a new **`log_activity`** (gym, write). The main connector's `gym` area is **read-only** today (internal, `mcp-areas.ts`), so this needs the M7 write rules extended: PM's call.
- **Ladder:** if the rung is its own field, **`get_pushup_level`** (gym, read) and **`set_pushup_level`** (gym, write). If it's derived from which surface's id was logged (recommended), no new tool: `list_workouts` already shows the sets.

### What the user sees on the cover screen
- **Move:** "**Desk break · 2–5 min**" in the start list (56 dp row).
- **The break:**
  1. "**Walk for a few minutes**" with **Start 3 min** (≥56 dp), a countdown, and **I'm back** to finish early.
  2. "**Extras, if you like**" with three 48 dp rows: incline push-ups, hip-flexor stretch, doorway chest stretch. Each opens the same one-move screen as the finisher.
  3. **Done** returns to Move. A quiet line: "2 breaks today". No streak, no "missed".
  - Optional "**Save as a walk**" link; default off.
- **Push-ups:** the move screen shows the rung in words and a picture: "**Counter push-ups** (step 2 of 6)". When the rule is met, the review line reads "Next time: try the desk" (extends `harder.incline-pushup`). A "Change surface" link (48 dp) opens the six rungs as a list with text, never colour only.
- **200% text:** rows wrap to two lines; countdowns stay one line; buttons stack.

### Options
| Option | What the user sees | For | Against | Owner | Size |
|---|---|---|---|---|---|
| **A. Routine from Move, not logged, ladder** (recommended first) | The Move entry, walk timer, extras, "2 breaks today"; the ladder on push-up screens | Evidence-led (walk first); no chore; no new data | No reminder | App 1 (+ Server for ladder rungs in the library) | S |
| B. A + one "Desk break" reminder kind inside the budget | A, plus a toggle in Reminders: which windows (afternoon by default), skipped if a break was done in that window, combined with others | Fits the budget and existing scheduler | At most 3 a day, far from the 20–30 min trial cadence | App 2 | S |
| C. A + a 30/45/60 min interval reminder during work hours | A, plus a repeating nudge 09:00–17:00 | Matches the backlog wording | ~8–10 pushes a day, **breaks the budget**; habituates; duplicates watch inactivity alerts | App 2 | M |
| D. A + every break logged as an activity | A, plus a History row per break | Visible record | Chore feel; double counts with steps; clutters History | App 1 | S |

**Recommended: A now; B later if the owner asks for a nudge.** C needs a PM decision to change the budget, and the research says the interval wouldn't match the trials anyway.

**The ladder in the library:** the rungs need ids (for example `pushup-wall`, `pushup-counter`, `pushup-desk`, `pushup-bench`, `pushup-knees`, `pushup-floor`) so history and the hint follow each one. `library.ts` is generated from `tests/fixtures/gym/exercise-library.json`, so that's a **research-library version bump plus a regenerate** (internal, the file header), then App 1 copy.

### Owner sessions
- **App 1:** the Move entry, the break flow, the push-up rung screens and hint copy.
- **Server:** the library version with the rungs (shared PR first).
- **App 2:** the reminder kind (option B), later.
- **Site:** none.

---

## 3. Wear OS app

### The question and the short answer
- **Question:** should Nokaru ship a Wear OS app to log sets and see the rest timer on a watch?
- **Answer: defer.** The owner has a strap with no screen, not a watch, so the app would have no tester. It's a **separate native app** with its own review, and the main needs are covered today. Size **L**. Revisit if the owner gets a Wear OS watch, or a public user asks.

### What the app does today
- **Cover screen first:** the gym day is built for the Fold's cover screen, one exercise open at a time, ≥56 dp targets, a Display-XL rest countdown, keep-awake (internal, `GymDayScreen.tsx`).
- **Rest-end notification:** one local notification when rest ends, on the `gym-timer` channel, exact (`alarmClock`) when Alarms & reminders is granted; hidden while the app is open (internal, `app/src/features/gym/notify.ts`).
- **Voice logging (#562):** the "Nokaru gym" connector has `workout_status` (read), `log_set`, `do_later` and `undo_last` (gym write, gym connector only). The phone applies each command through the same code as a tap (internal, `server/src/mcp-tools/live-gym.ts`, `mcp-tool-areas.ts`, `docs/contracts/mcp-live-gym.md`, `app/src/features/gym/live/`).
- **Heart rate:** per-set summaries read from Health Connect after the session (#352). Live strap heart rate (P6) is researched, not built.
- **No Wear OS code** on main (internal).

### Evidence it helps
- **No peer-reviewed study** compares logging sets on a watch with logging on a phone (not found).
- The feature-gap study lists Wear OS under "lower down", App 1 · L, noting the owner has a strap (internal, [feature-gap-2026-12.md](feature-gap-2026-12.md) §6).
- **Inference:** the value of a watch app is leaving the phone in a bag. For the owner, voice through earbuds plus the cover screen meet the same need without a watch.

### What comparable apps do
- **Hevy:** a Wear OS app; log sets from the wrist; a tile; routines on the watch; the rest timer starts after each logged set (store-listing, APKMirror "Hevy (Wear OS)"; community, Android Authority review; Hevy's watch-side timer behaviour not confirmed).
- **JEFIT:** a Wear OS app; start sets, log reps, sync with the phone in real time; heart rate shown live on the phone with a Wear OS watch (store-listing, Google Play; vendor-doc, jefit.com/watch). Smartwatch limits on the free tier: unverified.
- **Strong:** **Apple Watch only**, no Wear OS (community, a JEFIT comparison post and an Arvo blog post; Strong's own pages not collected).
- **Fitbod:** a Wear OS app; the watch needs Android 8.0 or above (vendor-doc, Fitbod help).
- **Arvo** (a competitor's blog, 2026): the lifting leaders mostly skip Wear OS, because React Native doesn't run there (community).

### Building it: what it would take
- **React Native and Expo don't target Wear OS.** No official Expo Wear OS target was found in Expo's changelogs; community projects say core RN components don't fit round screens (community, react-native-wear-connectivity README; Arvo; unverified for SDK 58).
- **So the watch app is native Kotlin + Jetpack Compose for Wear OS,** a second codebase:
  - an `:wear` Gradle module added by an **Expo config plugin**, so it survives `expo prebuild --clean` (community, Arvo);
  - the **same package name and signing key** as the phone app (vendor-doc, Play WO-G7);
  - a **separate APK/AAB** with `<uses-feature android:name="android.hardware.type.watch">`, uploaded to the Wear OS form factor, with its own version codes (vendor-doc, Android packaging);
  - `com.google.android.wearable.standalone` set to `false` (needs the phone) (vendor-doc).
- **Talking to the phone:** the **Wearable Data Layer** (`MessageClient` / `DataClient`), Android phones only; not meant as the main network path (vendor-doc). On the phone side, a small Expo module with a `WearableListenerService` (community, Samsung developer blog; `expo-wearable-messaging` package, unverified).
- **Health Services** (`ExerciseClient`) would give live heart rate on the watch during a session (vendor-doc). That needs body-sensor permissions on the watch, and overlaps with P6.
- **Play's Wear OS quality bar** (vendor-doc, read 2026-12-03):
  - 48 × 48 dp targets (WO-V2), follow the user's font size (WO-V1), fit round screens down to 192 dp (WO-V16), black background (WO-V13);
  - an **Ongoing Activity** during the workout (WO-V4); preserve state (WO-V5);
  - **no username or password typed on the watch** (WO-P6), so sign-in goes through the phone;
  - target API 34+ (WO-P1); **64-bit** from 15 September 2026;
  - at least one 1:1 Wear OS screenshot (WO-G5); closed testing before opting in to Wear OS review.
  - A failed Wear OS review **can block listing updates for the phone too**, until the watch artifact is replaced (vendor-doc FAQ).
- **Size** (inference): small on disk (a Compose watch app is typically a few MB), but the work is **L**: a second UI in another language, the bridge, an Ongoing Activity, tests, emulator QA on round 192 dp and 227 dp screens, and a review track. No watch exists to test on.

### A cheaper partial step (no watch app)
- **Bridged notifications:** Android bridges a phone app's notifications to a paired watch by default. **Ongoing** notifications aren't bridged (except Live Updates on some versions) (vendor-doc). Nokaru's rest-end notification is a normal one-shot notification, so on a paired watch it should already buzz the wrist when rest ends (inference; **untested**, no watch).
- **A "Done" action** on that notification ("Log set as planned") should work from the watch through bridging (inference; the bridging page doesn't cover actions, unverified), with no watch app. Size S, App 1. This could come later, if a watch user asks.

### Permissions
- **Watch app:** body sensors / Health Services permissions on the watch if live heart rate is used; a Play health-apps declaration update and Data safety changes for the watch artifact (inference from the HC policy in `docs/health-connect/api.md` §11). Without heart rate: no new sensitive permission.
- **Bridged-notification step:** none.

### Privacy
- **Watch app:** set data passes phone ↔ watch over the Data Layer (on-device, Google Play services); nothing new on Nokaru's server. A privacy-page line ("If you use the Wear OS app…") would be needed, and one for watch heart rate if read.
- **Bridged step:** no new data; note that rest notifications may show on a paired watch (inference: they contain no health values, per health-copy.md §7).
- **Claude:** unchanged; the watch app would write through the phone, like voice.

### MCP parity
- **No new tool.** The watch would log through the phone's own code. Voice logging already uses `workout_status`, `log_set`, `do_later` and `undo_last` (gym connector), so the watch and the MCP stay in step automatically.

### What the user sees (on a watch, if built; on the cover screen, today)
- **Watch (if built):** an Ongoing Activity chip; one set per screen: exercise name, "Set 2 of 2 · 10 × 40 kg" (synthetic example), a large **Done** button (≥48 dp), +/− steppers for reps and weight, and the rest countdown in large numerals after Done. Round-screen safe at 192 dp; text wraps at large font sizes.
- **Cover screen (today):** unchanged; it remains the primary gym surface.

### Options
| Option | What the user sees | For | Against | Owner | Size |
|---|---|---|---|---|---|
| **A. Defer** (recommended) | Nothing new; the cover screen and voice | No untestable work; no extra review track | Watch users can't log on the wrist | — | — |
| B. A "Log as planned" action on the rest-end notification | A button on the rest notification, on phone and (bridged) watch | Small; helps phone users too; no watch app | Logging blind; needs undo; untested on a watch | App 1 | S |
| C. Full Wear OS app (Kotlin/Compose + Data Layer) | A watch app with sets, rest timer, tile | Parity with Hevy and JEFIT | Second codebase; Play review; no tester | App 1 (+ a native-module owner) | L |
| D. Drop | — | Clear backlog | Loses a common competitor feature | — | — |

**Recommended: A.** Keep B on the backlog as the cheap step if a watch user appears. Mark the idea "Researched; deferred until a Wear OS watch is available".

### Owner sessions
- **App 1:** B or C if pulled.
- **Server:** none.
- **Site:** a privacy line only for C.

---

## Open questions for the PM, then the owner

**Decided (2026-12-03):**
- **The owner (Q2, Q5):**
  - desk breaks: the routine from Move only, not logged, with no interval reminder (one budgeted "Desk break" kind possible later);
  - Wear OS deferred, keeping "Log as planned" on the rest notification as a small item.
- **The PM (routine):**
  - build the core and stretch finisher (A, then B);
  - build the push-up ladder.


Each question is marked **(owner)** or **(routine)**: the PM decides the routine ones.

1. **(routine) Finisher:** ship the guided card first (A) and the `extras` field later (B)? And on non-gym days, log as `other` or a new `stretch` activity type?
2. **(owner) Desk breaks:** routine only for now, or add one budgeted "Desk break" reminder kind (option B)? The 45-min interval (C) needs the reminder budget changed: keep it out?
3. **(routine) Logging breaks:** off by default with an optional "Save as a walk", as recommended?
4. **(routine) Push-up ladder:** six rung ids in the next library version (a Server shared PR first)? Bench before knees, as proposed?
5. **(owner) Wear OS:** defer until the owner has a Wear OS watch? Keep the rest-notification "Log as planned" action as a small backlog item?
6. **(routine) Privacy page (aside):** the live page says Claude "can never change your gym sessions". #562's gym connector writes sets, and Site's held #546 already updates that line. It must be live before the release that ships voice set logging.

## Build notes for later contracts

From Security's review (#571) and QA 3:
- **`extras`:**
  - a closed list of library ids, and bounded minutes, with no free text;
  - **omit keeps:** a save that leaves `extras` out keeps what's stored, because app versions 1.2–1.6 save a session as a whole object without the field.
- **Non-gym days:** prefer a new `stretch` activity type over `other` with notes.
- **`mark_extra_done`:** the P1 live-command rules, plus its own review.
- **`log_activity` and `set_pushup_level`:** need the M7 write rules extended first.
- **A desk-break reminder:** no health values in its text.
- **A "Log as planned" notification action:** its own review.

## Sources

| Claim | Label | Source | Read |
|---|---|---|---|
| Finisher content, `finisher-easy`, `incline-pushup`, progression rule | internal | `server/src/shared/gym/library.ts` (origin/main) | 2026-12-03 |
| Gym day layout, timers, cover rules | internal | `app/src/features/gym/GymDayScreen.tsx` | 2026-12-03 |
| `harder.incline-pushup` copy | internal | `app/src/features/gym/copy.ts` | 2026-12-03 |
| `CardioBlock` kinds | internal | `server/src/shared/schemas.ts` | 2026-12-03 |
| Reminder budget and its code | internal | `docs/reference/reminder-budget.md`; `app/src/features/reminders/prefs.ts`, `schedule.ts` | 2026-12-03 |
| Activity sessions and types | internal | `server/src/api/activity-session/content-types/activity-session/schema.json`; `app/src/features/activity/` | 2026-12-03 |
| MCP tools and areas | internal | `server/src/lib/mcp-tool-areas.ts`, `mcp-areas.ts`; `server/src/mcp-tools/live-gym.ts`, `workouts.ts`; `docs/contracts/mcp-live-gym.md` | 2026-12-03 |
| Rest-end notification | internal | `app/src/features/gym/notify.ts` | 2026-12-03 |
| My gym(s), Tune my workouts, P4, P6 status | internal | `app/src/features/gyms/`; `server/src/api/gym`; `docs/reference/tune-my-workouts.md`; `docs/health-connect/exercise-write.md`, `briefs/04-strength-segments.md`, `permission-audit-2026-12.md`, `devices-live.md`, `strength-hr.md`; `app/src/features/gym/heartRate.ts` | 2026-12-03 |
| Privacy page lines | internal | `site/src/pages/privacy.astro` | 2026-12-03 |
| Health copy rules | internal | `docs/reference/health-copy.md` | 2026-12-03 |
| Sitting, breaks, back pain, stretching, push-ups (evidence summaries) | review | private research 01 (exercise) and 09 (desk-worker health) | 2026-12-03 |
| Ekelund 2016 | peer-reviewed | https://pubmed.ncbi.nlm.nih.gov/27475271/ (via review 09) | 2026-12-03 |
| Bull 2020 (WHO) | guideline | https://pubmed.ncbi.nlm.nih.gov/33239350/ (via review 09) | 2026-12-03 |
| Dunstan 2012 | peer-reviewed | https://pubmed.ncbi.nlm.nih.gov/22374636/ (via review 09) | 2026-12-03 |
| Bailey 2015 | peer-reviewed | https://pubmed.ncbi.nlm.nih.gov/24704421/ (via review 09) | 2026-12-03 |
| Loh 2020 | peer-reviewed | https://pubmed.ncbi.nlm.nih.gov/31552570/ (via review 09) | 2026-12-03 |
| Buffey 2022 | peer-reviewed | https://pubmed.ncbi.nlm.nih.gov/35147898/ (via review 09) | 2026-12-03 |
| Duran 2023 | peer-reviewed | https://pubmed.ncbi.nlm.nih.gov/36728338/ (via review 09) | 2026-12-03 |
| Shrestha 2018 (Cochrane) | peer-reviewed | https://pubmed.ncbi.nlm.nih.gov/30556590/ (via review 09) | 2026-12-03 |
| Klasnja 2019 (habituation) | peer-reviewed | via `docs/reference/reminder-budget.md` | 2026-12-03 |
| Saragiotto 2016; Smith 2014 | peer-reviewed | https://pubmed.ncbi.nlm.nih.gov/26742533/ · https://pubmed.ncbi.nlm.nih.gov/25488399/ (via review 09) | 2026-12-03 |
| Steffens 2016; Shiri 2018 | peer-reviewed | https://pubmed.ncbi.nlm.nih.gov/26752509/ · https://pubmed.ncbi.nlm.nih.gov/29053873/ (via review 09) | 2026-12-03 |
| Vispute 2011 | peer-reviewed | https://pubmed.ncbi.nlm.nih.gov/21804427/ (via review 01) | 2026-12-03 |
| Behm 2016 | peer-reviewed | https://pubmed.ncbi.nlm.nih.gov/26642915/ (via reviews 01, 09) | 2026-12-03 |
| Afonso 2021 (post-exercise stretching) | peer-reviewed | https://pubmed.ncbi.nlm.nih.gov/34025459/ (via review 09) | 2026-12-03 |
| Afonso 2021 (RT vs stretching for ROM) | peer-reviewed | https://pubmed.ncbi.nlm.nih.gov/33917036/ (via review 01) | 2026-12-03 |
| Lauersen 2014 | peer-reviewed | https://pubmed.ncbi.nlm.nih.gov/24100287/ (via review 01) | 2026-12-03 |
| Garber 2011, ACSM position stand (flexibility 60 s per exercise, ≥2 d/wk) | guideline | Europe PMC abstract, PMID 21694556: https://europepmc.org/article/MED/21694556 | 2026-12-03 |
| Ebben 2011, push-up variations (n = 23) | peer-reviewed | Europe PMC abstract, PMID 21873902: https://europepmc.org/article/MED/21873902 (PubMed page needed cookies) | 2026-12-03 |
| Calatayud 2015 | peer-reviewed | https://pubmed.ncbi.nlm.nih.gov/24983847/ (via review 09) | 2026-12-03 |
| Fitbod stretching settings | vendor-doc | https://help.fitbod.me/hc/en-us/articles/360019715433 (search excerpt) | 2026-12-03 |
| Fitbod Wear OS | vendor-doc | https://help.fitbod.me/hc/en-us/articles/4406074415383-WearOS-on-Android (search excerpt) | 2026-12-03 |
| Fitbit reminders to move | vendor-doc | https://support.google.com/fitbit/answer/14225534 (search excerpt) | 2026-12-03 |
| Samsung Health inactive time alerts | vendor-doc · community | https://www.samsung.com/us/support/answer/ANS10001350 · https://eu.community.samsung.com/t5/wearables/how-to-reduce-inactive-alert-time-from-50-mins-to-a-lesser-time/td-p/6116369 (search excerpts) | 2026-12-03 |
| Apple Watch stand reminder | community | https://discussions.apple.com/thread/254781663 (quotes Apple support; Apple's page not collected) | 2026-12-03 |
| Hevy Wear OS | store-listing · community | https://www.apkmirror.com/apk/hevy-gym-workout-tracker/hevy-gym-log-workout-tracker-wear-os · https://www.hevyapp.com/features/workout-rest-timer/ · Android Authority review (search excerpts) | 2026-12-03 |
| JEFIT Wear OS | store-listing · vendor-doc | https://play.google.com/store/apps/details?id=je.fit · https://www.jefit.com/watch (search excerpts) | 2026-12-03 |
| Strong: Apple Watch only | community | https://www.jefit.com/blog/best-apps-to-log-sets-and-reps-on-smartwatch-in-2026-top-7-tested · https://arvo.guru/blog/wear-os-strength-training-gap (competitor posts) | 2026-12-03 |
| React Native / Expo and Wear OS | community · unverified | https://github.com/fabonreact/react-native-wear-connectivity · https://arvo.guru/blog/wear-os-strength-training-gap · https://expo.dev/changelog/sdk-56 (search excerpts) | 2026-12-03 |
| Data Layer API | vendor-doc | https://developer.android.com/training/wearables/data/overview (search excerpt) | 2026-12-03 |
| Phone ↔ watch companion module | community | https://developer.samsung.com/sdp/blog/en-us/2023/10/31/from-wrist-to-hand-develop-a-companion-app-for-your-wearable-application (search excerpt) | 2026-12-03 |
| Wear OS packaging and Play review | vendor-doc | https://developer.android.com/training/wearables/packaging | 2026-12-03 |
| Wear OS app quality requirements | vendor-doc | https://developer.android.com/docs/quality-guidelines/wear-app-quality | 2026-12-03 |
| Health Services | vendor-doc | https://developer.android.com/health-and-fitness/guides/health-services | 2026-12-03 |
| Notification bridging | vendor-doc | https://developer.android.com/training/wearables/notifications/bridger | 2026-12-03 |
