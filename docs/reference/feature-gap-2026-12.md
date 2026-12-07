# Feature-gap study: Nokaru vs leading fitness apps (December 2026)

**The question:** the owner wants Nokaru to be the one place for all fitness tracking. What do the leading apps offer that Nokaru doesn't, and which of those gaps are worth building first for **a single beginner lifter who logs everything, mostly on a Galaxy Fold's cover screen**, with an Amazfit Helio Strap writing to Health Connect through Zepp?

**The short answer:** Nokaru already covers more of the logging core than most single-purpose apps (food by text, photo and label; a smoothed weight trend; a beginner plan with suggested weights; PRs; workouts with Health Connect heart rate). The gaps cluster in five places:
1. **Getting data in with less effort:** home and cover-screen widgets, copy a meal or day, barcode, voice.
2. **Health Connect, both ways:** reading weight, sleep and resting heart rate, and writing gym sessions back.
3. **Strength insight:** muscle map and weekly sets per muscle, estimated 1RM, live strap heart rate during sets.
4. **Body tracking beyond weight:** measurements and progress photos.
5. **After the 12-week plan:** repeating past workouts and building your own routines.

The ranked top 15 is in §4. Each proposal in §5 says what the user sees, why (with evidence), the data and permissions, the Health Connect record types, the owning session, a size and privacy notes.

Checked 2026-12-01. Labels:
- **vendor-doc:** the vendor's own site, help centre or blog.
- **store-listing:** an app-store listing.
- **review:** press or an independent reviewer.
- **search excerpt:** a search engine's excerpt of a vendor page that blocked direct reading.
- **unverified:** community posts, conflicting sources, or not re-checked.
- **inference:** our own reasoning.

These are product notes, not health advice. Nothing here makes a medical claim; where a feature touches heart rate or sleep, it's framed as what the app could show.

> **Location:** the brief asked for `docs/research/`, which is git-ignored in this repo, so the study lives in `docs/reference/` next to [tune-my-workouts.md](tune-my-workouts.md) and [chain-nutrition.md](chain-nutrition.md).

## 1. What was surveyed

18 apps, across nine areas: strength, cardio, recovery and sleep, body metrics, nutrition, habits, social and coaching, wearables and Health Connect, and gamification.

| Group | Apps |
|---|---|
| Strength | Hevy, Strong, JEFIT, Fitbod, Nike Training Club |
| Platforms and wearables | Samsung Health, Google Fit (retiring) and the Google Health app (formerly Fitbit), Apple Fitness/Health (reference only), Garmin Connect, Zepp |
| Recovery and cardio | WHOOP, Oura, Strava |
| Nutrition and habits | MyFitnessPal, Cronometer, MacroFactor, Lose It!, Noom |

**Not collected** (none were bypassed; no CAPTCHA was met):
- **Google Play listings** for most apps returned no description, so Android-only details (widgets, Wear OS tiles, foldable support) are thin everywhere.
- **Bot blocks (HTTP 403):** whoop.com, Hevy's help centre, fitbod.me and its help centre, Garmin's strength FAQ. Claims from those sites come from search excerpts and are labelled that way.
- **Other:** loseit.com refused the fetch; Cronometer's pricing page and Garmin Connect+'s page returned 404; an Amazfit product page returned 429.

**Two 2026 changes to keep in mind:**
- The Fitbit app became the **Google Health app** on 19 May 2026; its Gemini coach is a paid Premium feature (vendor-doc, Google blog; review, TechCrunch).
- **Google Fit's APIs** are supported only until the end of 2026; Health Connect replaces them on Android (vendor-doc, Android developers).

## 2. What Nokaru has today

From `main` (1.4 shipped; What's new on the site) plus the 1.5 and 1.6 work in flight.

| Area | Nokaru has |
|---|---|
| **Food** | Text logging with an estimate; plate photo (estimate) and nutrition label (exact); My foods with fat, carbs, sugar, fibre and sodium; My usuals and saved meals in one tap; fine-tune or correct in words; leftovers; offline-first. **In flight:** receipt photos (#364) with chain guidance ([chain-nutrition.md](chain-nutrition.md)); My recipes. |
| **Recipes** | A seed library; "fits today"; "I made this"; favourites on Today; "Not for me". |
| **Water** | Containers, a goal, a reminder, a streak at goal. |
| **Weight and targets** | Logging, a smoothed trend and staircase, a goal date, the Monday check-in with one suggestion, an adaptive target, day off. |
| **Gym** | A 12-week beginner machine plan; Today card; plan preview; one exercise at a time on the cover screen; suggested weight (double progression with an RIR target); a native rest timer that runs with the screen off; readiness check; swaps; My gyms with equipment profiles; session review; PRs; lift charts; lighter week. **In flight:** plate-loaded machines and per-side plate math (1.5). |
| **Workouts** | Quick-start walk, run, ride and more; a cover-screen live timer; a summary with how it felt; Health Connect heart rate, calories and distance labelled by source; import of other apps' sessions with overlap merge. **In flight:** GPS distance and live pace (1.6). |
| **Progress** | Weight, nutrition by day/week/month, steps, water, lift charts, active minutes. |
| **Health Connect** | Reads steps, exercise sessions, heart rate, active calories, distance and history. **No writes** in release builds. |
| **Claude** | A per-user connector with area-by-area read or write, every change listed and undoable; two-step sign-in. |

**Already proposed, not built:** the four Health Connect briefs ([briefs/](../health-connect/briefs/README.md): scale weigh-ins, sleep in the check-in, a recovery hint, strength sets as segments), the workout write (#168), and the ideas backlog (exercise pictures, Tune my workouts, core and stretch finisher, context tags on weigh-ins, and others).

## 3. The gap at a glance

✓ = Nokaru has it · ◐ = partly, or in flight · ✗ = missing. "Who has it" names a few apps from the survey, not all.

| Feature | Nokaru | Who has it |
|---|---|---|
| Last session's values next to each set | ✓ | Hevy, Strong, JEFIT |
| Suggested next weight | ✓ | JEFIT Elite, Hevy Trainer, Fitbod, MacroFactor Workouts |
| Rest timer with the screen off | ✓ | Hevy, Strong, JEFIT |
| Plate calculator | ◐ (1.5) | Strong, Hevy |
| PRs and lift charts | ✓ | Hevy, Strong, JEFIT, WHOOP, Strava |
| **Estimated 1RM** | ✗ | Strong, JEFIT |
| **Warm-up (ramp) set calculator** | ✗ | Strong, Hevy Pro |
| **Muscle map / weekly sets per muscle** | ✗ | Hevy, JEFIT, Strong, Strava, Garmin, WHOOP |
| **Supersets, custom routines, repeat a past workout** | ✗ | Hevy, Strong, JEFIT, Strava, WHOOP |
| **Exercise demos (pictures or video)** | ◐ (placeholders) | JEFIT, Fitbod, Hevy, Strong, NTC |
| **Live heart rate during sets** | ✗ (after-the-fact only) | Hevy, JEFIT, Fitbod (watch apps), Oura (third-party strap) |
| **Session effort score and weekly load balance** | ✗ | Strava, Oura, WHOOP, Zepp, Samsung |
| Smoothed weight trend | ✓ | MacroFactor |
| Adaptive target with a weekly check-in | ✓ | MacroFactor |
| **Body measurements and progress photos** | ✗ | Hevy, Strong, JEFIT, MacroFactor |
| **Weight from a scale via Health Connect** | ✗ (brief 01) | Strava, Oura, MacroFactor, Lose It! |
| **Sleep** | ✗ (brief 02) | Samsung, Google Health, Garmin, Zepp, Oura, WHOOP |
| **Resting HR / HRV readiness** | ✗ (brief 03) | Samsung, Garmin, Zepp, Oura, WHOOP |
| **Write workouts to Health Connect** | ✗ (#168) | Hevy, Lose It!, Oura, Strava |
| Photo and label food logging | ✓ | MacroFactor, Cronometer Gold, MFP Premium, Lose It! Premium |
| **Barcode scan** | ✗ | Cronometer (free), Samsung, MFP and Lose It! (paid) |
| **Voice logging** | ✗ | MacroFactor, Cronometer Gold, MFP Premium, Lose It! Premium |
| **Copy a meal or a whole day** | ◐ (usuals only) | MacroFactor, Cronometer |
| **Log to remaining macros** | ◐ (recipes "fit today") | MacroFactor |
| **Recipe import from a URL or photo** | ✗ | MFP (web), Cronometer Gold, MacroFactor |
| **Home-screen / cover-screen widgets** | ✗ | MacroFactor, Cronometer, Hevy, Strong, WHOOP, Samsung |
| **Behaviour tags linked to outcomes** | ✗ | WHOOP Journal, Oura Tags, Garmin Lifestyle Logging |
| Streaks | ◐ (water only) | MFP, Lose It!, Hevy, WHOOP |
| **Month or year in review** | ✗ | Hevy, Strava, MFP |
| AI coach on your own data | ◐ (Claude connector; Tune my workouts research) | WHOOP, Oura, Google Health Premium, Strava |
| Fasting timer | ✗ | MFP, Cronometer, Lose It! (all paid) |
| Wear OS app | ✗ | Hevy, JEFIT, Fitbod, MFP |
| Social feed, challenges | ✗ | Hevy, Strava, Samsung, Garmin |
| Cycle tracking | ✗ | Samsung, Google Health, Oura, MacroFactor |

## 4. Ranked top 15

Ranked for the target user: logs everything, beginner lifter, cover screen first, Helio Strap through Zepp. The ranking weighs daily friction saved, how much data the owner already produces but Nokaru ignores, fit with the calm-app anti-goals (spec §4), and size.

| # | Proposal | Size | Owner | Why it ranks here |
|---|---|---|---|---|
| 1 | [Cover-screen and home widgets](#p1-cover-screen-and-home-widgets) | M | App 1 (+ App 2, App 3 actions) | Every log starts from a folded phone; one tap saves an unlock and a navigation each time |
| 2 | [Copy a meal or yesterday](#p2-copy-a-meal-or-yesterday) | S | App 3 | The cheapest friction cut for someone who eats the same things |
| 3 | [Scale weigh-ins from Health Connect](#p3-scale-weigh-ins-from-health-connect) | M | App 2 | Brief 01 is build-ready; no typing on the most important daily number |
| 4 | [Write gym sessions to Health Connect](#p4-write-gym-sessions-to-health-connect) | M | App 1 + Server | Makes Nokaru the source of truth for strength in Samsung Health and Zepp's world |
| 5 | [Muscle map and weekly sets per muscle](#p5-muscle-map-and-weekly-sets-per-muscle) | M | App 1 + shared | The most common strength insight in the survey; shows a beginner the plan is balanced |
| 6 | [Live strap heart rate during gym sessions](#p6-live-strap-heart-rate-during-gym-sessions) | L | App 1 (native) | The owner's strap broadcasts live; per-set heart rate is uncommon and dependable |
| 7 | [Sleep in the check-in and on Today](#p7-sleep-in-the-check-in-and-on-today) | M | App 2 + Server | Zepp already writes sleep; brief 02 is build-ready |
| 8 | [Estimated 1RM and strength trend](#p8-estimated-1rm-and-strength-trend) | S | App 2 | Turns existing set data into one honest progress line per lift |
| 9 | [Barcode scanning](#p9-barcode-scanning) | M | App 3 + Server | Packaged food is the one case text and photos don't do exactly |
| 10 | [Body measurements and progress photos](#p10-body-measurements-and-progress-photos) | M | App 2 + Server + Site | Shows change when the scale stalls, which matters during recomposition |
| 11 | [Recovery hint from resting HR and HRV](#p11-recovery-hint-from-resting-hr-and-hrv) | S–M | App 1 | Brief 03; feeds the readiness check the gym already has |
| 12 | [Voice logging](#p12-voice-logging) | S | App 3 | The text box already parses sentences; dictation makes it hands-free |
| 13 | [Session effort and weekly balance](#p13-session-effort-and-weekly-balance) | M | App 2 | Uses heart rate Nokaru already reads to show load across strength and cardio |
| 14 | [Repeat a workout and My routines](#p14-repeat-a-workout-and-my-routines) | L | App 1 + Server | What happens after week 12; every strength app has it |
| 15 | [Tags on a day, linked to the trend](#p15-tags-on-a-day-linked-to-the-trend) | M | App 2 + Server | Explains plateaus and bad sessions; extends the backlog's weigh-in tags |

**Also worth doing, lower down** (§6): log to remaining macros, recipe import, Health Connect nutrition and weight writes, warm-up sets, a month in review, a consistency calendar, exercise demos (already in the backlog), sleep and bedtime guidance, fasting, Wear OS, sharing, cycle tracking.

## 5. Proposals

Each proposal follows the research role's shape. **New Health Connect permissions** each also need the Play declaration, a privacy-page update (Site) that claims only what the build does, and an in-app rationale ([api.md §11](../health-connect/api.md)). **New server fields** go contract-first in `docs/contracts/` (COMMON §3).

### P1. Cover-screen and home widgets

- **What the user sees:** a resizable widget for the Fold's cover screen and home screen with one-tap actions: **Log a meal** (opens the text box), **Weigh in**, **+ water** (the default container), **Start today's workout** or **Start a walk**, plus a small line of today's numbers (calories left, protein, steps). The 4×1 layout fits the folded screen; tapping a number opens Today.
- **Why:**
  - MacroFactor's quick-action widgets open search, barcode, weight or the log, and resize to show up to five shortcuts (vendor-doc, MacroFactor widgets announcement).
  - Cronometer ships an Android summary widget with an add-food button (vendor-doc, Cronometer help); Hevy, Strong, JEFIT and WHOOP all ship widgets (vendor-doc, store-listing, search excerpt).
  - Samsung lists Samsung Health among its cover-screen widgets on the Flip7 (vendor-doc, Samsung support). No surveyed app confirms a Fold-specific widget.
  - The Fold's cover screen runs the normal launcher, so a standard Android app widget should place there (**inference**; check on the device).
- **Data and permissions:** no new data. Reads local counts already on the device. No new Android permissions (an app widget needs a receiver, not a permission).
- **Health Connect:** none.
- **Owner:** App 1 (Today, the widget host, the native module); App 2 (water and weight actions) and App 3 (log a meal) supply deep links.
- **Size:** **M**. Expo needs a config plugin plus a small Kotlin `AppWidgetProvider` (or a maintained widget library); the actions are deep links into existing screens.
- **Privacy:** the widget shows numbers on a screen anyone can see while the phone is folded. Default to actions only; make the numbers line a setting, off by default.

### P2. Copy a meal or yesterday

- **What the user sees:** on any past meal, **Log again today** (with the meal slot to choose), and on History, **Copy this day to today**, with a preview to untick items. Undo for five seconds, like My usuals.
- **Why:** MacroFactor copies a food, several foods or a whole day to any date, with To Today and To Tomorrow shortcuts (vendor-doc, MacroFactor). Cronometer has Copy Previous Day per diary group (vendor-doc, Cronometer help). MyFitnessPal copies whole meals only (vendor-doc, help snippet; detail unverified). Nokaru's My usuals covers single items; repeating a whole breakfast or a rest-day pattern still takes several taps.
- **Data and permissions:** creates ordinary meal entries with the original estimates (no new estimate call). No new permissions.
- **Health Connect:** none.
- **Owner:** App 3.
- **Size:** **S**.
- **Privacy:** none beyond existing meal data.

### P3. Scale weigh-ins from Health Connect

- **What the user sees:** weigh-ins from a smart scale (or Samsung Health, or Zepp) appear in the weight log labelled by source, feed the trend and the check-in, and never double-count a manual entry.
- **Why:** this is [brief 01](../health-connect/briefs/01-scale-weigh-ins.md), already build-ready. Strava, Oura, MacroFactor and Lose It! all read weight from Health Connect (vendor-doc, each help article). Logging the trend's input by hand is the most repeated daily task in Nokaru.
- **Data and permissions:** `READ_WEIGHT`. The server already has `source: health_connect` and `externalId` on weight entries.
- **Health Connect:** `WeightRecord` (read). Optionally `BodyFatRecord` later with P10.
- **Owner:** App 2 (health, progress).
- **Size:** **M** (per the brief).
- **Privacy:** a privacy-page line for the new read. Skip Nokaru's own writes when reading (no echo).

### P4. Write gym sessions to Health Connect

- **What the user sees:** a setting, **Share workouts with Health Connect**, on by default as the spec says. Each finished gym day appears in Samsung Health and other apps as a strength session with its title and time, and calories from the strap if available. Later (brief 04), sets appear as exercise segments.
- **Why:** [#168](https://github.com/derrickmehaffy/nokaru/pull/168) and [brief 04](../health-connect/briefs/04-strength-segments.md). Hevy writes each workout to Health Connect as strength training (vendor-doc, search excerpt); Oura and Lose It! write exercise sessions (vendor-doc). Without it, other apps think the owner never lifts, and the strap's session in Zepp is the only record outside Nokaru.
- **Data and permissions:** `WRITE_EXERCISE`. Brief 04 adds an optional `doneAt` per set on the server.
- **Health Connect:** `ExerciseSessionRecord` with `EXERCISE_TYPE_STRENGTH_TRAINING` (write); segments need connect-client ≥ 1.2.0-alpha06 through a small Kotlin module (spec §11).
- **Owner:** App 1 (gym) + Server (contract for `doneAt`).
- **Size:** **M** for session-level writes; **L** with segments.
- **Privacy:** written data then lives in Health Connect under the user's control. The write-side overlap rule (spec §11) avoids a duplicate when the strap recorded the same session.

### P5. Muscle map and weekly sets per muscle

- **What the user sees:** in the session review, a front-and-back body outline with the muscles worked shaded (primary darker than secondary). On Progress, **Sets per muscle this week** as short bars, with a light marker for the plan's intended range. Tapping a muscle lists the exercises that hit it.
- **Why:** this is the most widely shared strength insight in the survey.
  - Hevy shows sets per muscle group per week and a muscle-distribution chart (vendor-doc, Hevy features).
  - Strong has a muscle heat map (vendor-doc); JEFIT a muscle map with recovery status (store-listing).
  - Strava added muscle maps for every logged workout in May 2026 (review, 9to5mac, Wareable).
  - Garmin Connect shows a muscle map per strength session (vendor-doc, search excerpt).
- **Data and permissions:** a muscle mapping (primary and secondary) for each exercise in the shared gym catalogue; counts come from logged sets. No new permissions.
- **Health Connect:** none.
- **Owner:** App 1 (review) and App 2 (Progress); the catalogue mapping is a small shared PR first (COMMON §3, shared schemas first).
- **Size:** **M** (the drawing and the mapping; the counting is small).
- **Privacy:** none.

### P6. Live strap heart rate during gym sessions

- **What the user sees:** while a gym day is running, a small live heart-rate number on the cover-screen exercise view. After each set: the set's peak; during rest: the drop after 60 s. In the review: per-set peaks and how rest recovery trends across sets. All labelled as display, not advice.
- **Why:**
  - [strength-hr.md](../health-connect/strength-hr.md) found that Zepp's Health Connect heart-rate density is **unverified**, and that the Helio Strap's **heart rate push** setting broadcasts live heart rate over the standard Bluetooth Heart Rate service (vendor-doc, Amazfit support).
  - Oura added third-party strap pairing for live workouts in June 2026 (review, Tom's Guide). Hevy reads a Bluetooth strap (vendor-doc). A per-set heart-rate view is uncommon among the apps surveyed (strength-hr.md §4).
- **Data and permissions:** Android Bluetooth permissions (`BLUETOOTH_SCAN` with `neverForLocation`, `BLUETOOTH_CONNECT`), asked on first use from the gym screen. Samples stored with the session.
- **Health Connect:** optionally write `HeartRateRecord` samples for the session, deduplicated against Zepp's (strength-hr.md §5).
- **Owner:** App 1 (native module, gym screens) + Server (a samples field or a compact summary, contract first).
- **Size:** **L** (a BLE module, pairing UI, foreground handling).
- **Privacy:** heart rate is health data. Store per-set summaries by default and raw samples only if needed; privacy-page update; no scanning outside a session.

### P7. Sleep in the check-in and on Today

- **What the user sees:** last night's sleep duration on Today (a small line) and the week's average and consistency in the Monday check-in, labelled by source ("from Zepp").
- **Why:** [brief 02](../health-connect/briefs/02-sleep-in-checkin.md). Every platform app surveyed shows sleep (Samsung, Google Health, Garmin, Zepp, Oura, WHOOP; vendor-doc). Zepp writes sleep to Health Connect (review, two sources on Zepp's Health Connect rollout). Sleep explains many "bad" gym days and weigh-ins.
- **Data and permissions:** `READ_SLEEP`. A `sleep-nights` collection on the server (the brief's recommendation).
- **Health Connect:** `SleepSessionRecord` (read; stages optional).
- **Owner:** App 2 (check-in, health) + Server.
- **Size:** **M** (per the brief).
- **Privacy:** privacy-page update; show duration and timing only, with no sleep "scores" or diagnostic language.

### P8. Estimated 1RM and strength trend

- **What the user sees:** on each lift's chart, a line of **estimated max** from the best set each session (Epley or Brzycki), with the actual heaviest set as dots. A plain caption: "An estimate from your sets, not a test."
- **Why:** Strong shows estimated 1RM, volume and 1RM graphs (store-listing); JEFIT shows 1RM estimates (vendor-doc). In a 10–12 rep plan the top weight moves slowly; an estimate that combines weight and reps shows progress the weight alone hides (**inference**).
- **Data and permissions:** none new; computed from logged sets.
- **Health Connect:** none.
- **Owner:** App 2 (progress, lift charts).
- **Size:** **S**.
- **Privacy:** none. Never prompt a max-effort test; the anti-goals rule out pushing a beginner to failure.

### P9. Barcode scanning

- **What the user sees:** a barcode button next to the label camera. A scan fills a food with the product's per-serving values and name; the user confirms the serving and saves it to My foods. Unknown codes fall back to the label photo.
- **Why:** Cronometer keeps barcode scanning free (store-listing); MyFitnessPal and Lose It! moved it behind Premium (vendor-doc, store-listing); Samsung Health's Food Tracker scans barcodes (vendor-doc); MacroFactor scans barcodes and labels (store-listing). For packaged food a barcode is exact and faster than a label photo.
- **Data and permissions:** the camera permission already exists for photos. A product database: Open Food Facts is open data under the ODbL (**unverified** here; check licence and attribution terms before building). Lookups go through the owner's server so the phone talks to one host.
- **Health Connect:** none.
- **Owner:** App 3 (foods, camera) + Server (a lookup endpoint with caching, contract first).
- **Size:** **M**.
- **Privacy:** a lookup reveals a product code, not the account; the server should not log codes against users. Privacy-page line for the third-party lookup.

### P10. Body measurements and progress photos

- **What the user sees:** a **Body** section beside weight: waist, hips, chest, arms and thighs (any subset), and optional progress photos taken with a pose guide. A side-by-side compare of two dates. Measurements appear in the check-in when they change.
- **Why:** Hevy, Strong and JEFIT keep body weight, measurements and progress photos in the same app (vendor-doc, store-listing); MacroFactor shares progress photos between its two apps (vendor-doc). For a beginner lifting while losing weight, waist and photos show change when the scale stalls (**inference**).
- **Data and permissions:** a `body-measurement` collection on the server (contract first). Photos: the camera permission already exists.
- **Health Connect:** `BodyFatRecord` and `LeanBodyMassRecord` could be read later. Health Connect has no circumference types (vendor-doc, data-types list), so measurements stay in Nokaru.
- **Owner:** App 2 (progress) + Server + Site (privacy page).
- **Size:** **M** (measurements **S**; photos add storage and the compare view).
- **Privacy:** progress photos are the most sensitive data Nokaru would hold. **Store them on the device only by default**, excluded from Claude's access and from any export unless the user opts in; never generate thumbnails server-side.

### P11. Recovery hint from resting HR and HRV

- **What the user sees:** on gym days, if overnight resting heart rate is well above the user's own 30-day baseline, the readiness check offers a gentle "lighter session?" note, the same as the existing lighter-week path. Always optional.
- **Why:** [brief 03](../health-connect/briefs/03-recovery-hint.md). Samsung's Energy Score, Garmin's Training Readiness, Zepp's HybridCharge and Oura's Readiness all turn overnight signals into a daily push-or-rest call (vendor-doc, each). Nokaru already has a readiness check to hang it on.
- **Data and permissions:** `READ_RESTING_HEART_RATE`, `READ_HEART_RATE_VARIABILITY`. Computed on the device; no server change in v1.
- **Health Connect:** `RestingHeartRateRecord`, `HeartRateVariabilityRmssdRecord` (read). **Zepp writes resting HR but not HRV**, per Google's per-partner list (vendor-doc, checked 2026-12-01); see [brief 03](../health-connect/briefs/03-recovery-hint.md#1-user-value-and-who-gets-it), which supersedes this line. For the owner, the hint runs on resting HR alone.
- **Owner:** App 1 (readiness).
- **Size:** **S–M**.
- **Privacy:** no score, no diagnosis, compare only with the user's own baseline.

### P12. Voice logging

- **What the user sees:** a mic button in the meal text box. Speak "two eggs and toast with butter", see the words, press send. Same estimate path as typing.
- **Why:** MacroFactor (speech-to-text), Cronometer Gold, MyFitnessPal Premium and Lose It! Premium ("say what you ate in a sentence") all offer voice logging (store-listing, vendor-doc). WHOOP added voice journal entries in 2026 (search excerpt). Nokaru's text box already accepts a sentence, so this is input only.
- **Data and permissions:** `RECORD_AUDIO` through Android's speech recognizer, asked on first tap. Prefer on-device recognition where the phone supports it.
- **Health Connect:** none.
- **Owner:** App 3.
- **Size:** **S**.
- **Privacy:** audio is never stored or sent to the Nokaru server; only the text is. Say which recognizer is used in the privacy page.

### P13. Session effort and weekly balance

- **What the user sees:** each workout and gym day gets a simple **effort** number from heart-rate time in zones × duration, and Progress shows a weekly bar split into strength, cardio and easy days, with a band ("lighter than usual", "about usual", "heavier than usual") against the user's own last four weeks.
- **Why:** Strava's Relative Effort (vendor-doc), Oura's Cardio Effort with a weekly band (review, TechCrunch), WHOOP's Strain (search excerpt), Zepp's Training Balance across strength, endurance and recovery (vendor-doc), and Samsung's Daily Cardio Load (vendor-doc).
- **Data and permissions:** none new: Nokaru already reads heart rate and stores workout windows. Needs a max-heart-rate setting (age-based default, editable).
- **Health Connect:** `HeartRateRecord` (already read).
- **Owner:** App 2 (progress, activity).
- **Size:** **M**.
- **Privacy:** none new. Framed as comparison with the user's own weeks, never as a target to beat.

### P14. Repeat a workout and My routines

- **What the user sees:** after the 12-week plan, or any time: **Repeat this workout** on any past session, and **My routines**: save a session as a routine, edit its exercises (from the swap catalogue), order and set counts, and run it with the same logger, suggested weights and rest timer. Supersets as a later step.
- **Why:** Hevy, Strong and JEFIT build custom routines and templates (vendor-doc, store-listing); Strava's Workout Log lets you repeat past sessions (review); WHOOP can push an AI-built session into Strength Trainer (search excerpt). Nokaru's plan is fixed, so the logger has nothing to offer once it ends (**inference**).
- **Data and permissions:** a `routine` collection on the server (contract first); sessions gain an optional `routineId`.
- **Health Connect:** writes follow P4.
- **Owner:** App 1 + Server.
- **Size:** **L**.
- **Privacy:** none new. Pairs with the Tune my workouts research ([tune-my-workouts.md](tune-my-workouts.md)) for what a "next block" should look like.

### P15. Tags on a day, linked to the trend

- **What the user sees:** optional tags on a day (late meal, alcohol, poor sleep, travel, sore, creatine started), a long-press away on Today. In the check-in, a short line when a tag lines up with a change: "Weeks with 3+ late meals: weigh-ins ran higher the next morning." Never more than one line, never a judgement.
- **Why:** WHOOP's Journal tags 140+ behaviours against Recovery (search excerpt); Oura's Tags show a tag's effect on scores (vendor-doc, search excerpt); Garmin's Lifestyle Logging links caffeine and alcohol to sleep and HRV (vendor-doc, search excerpt). It extends the backlog's "context tags on weight entries".
- **Data and permissions:** a `day-tag` collection (contract first). No permissions.
- **Health Connect:** none.
- **Owner:** App 2 (check-in) + Server.
- **Size:** **M**.
- **Privacy:** tags such as alcohol or medication are sensitive; keep them out of Claude's default read scope and make each tag deletable.

## 6. Other gaps, briefly

| Gap | Who has it | Proposal in one line | Owner · size | Rank note |
|---|---|---|---|---|
| Log to remaining macros | MacroFactor | Pick foods, and Nokaru sizes the portions to fill what's left today; extends "fits today" | App 3 · M | Strong for a protein target; after P2 |
| Recipe import from a URL or photo | MFP (web), Cronometer Gold, MacroFactor | Paste a link or photograph a recipe; Claude extracts ingredients into My recipes | App 3 + Server · M | After My recipes ships; server-side fetch needs SSRF guards |
| Nutrition and weight writes to Health Connect | Lose It!, Cronometer, MFP | Off by default (spec §11); `NutritionRecord`, `WeightRecord`, `HydrationRecord` | App 2, App 3 · M | Matters if another app should see intake |
| Warm-up (ramp) sets | Strong, Hevy Pro | One or two lighter sets before the first working set of a lift | App 1 · S | Less needed on machines; useful for free weights |
| Month or year in review | Hevy, Strava, MFP | A calm summary card: sessions, PRs, the trend's change | App 2 + Server · M | Good for January |
| Consistency calendar | Hevy, Strong, MFP and Lose It! streaks | A month grid of logged days and gym days, without a loss-framed streak | App 2 · S | Streaks conflict with the calm anti-goals; a calendar doesn't |
| Exercise demos | JEFIT, Fitbod, Hevy, Strong, NTC | Already in the backlog (placeholders decided); needs licensed or generated media | App 1 · L | Content work, not code |
| Sleep timing guidance | Samsung, Garmin, WHOOP, Oura | After P7: a consistent bedtime nudge, no sleep scores | App 2 · S | Depends on P7 |
| Fasting timer | MFP, Cronometer, Lose It! (all paid) | A simple eating-window timer | App 3 · S | Low value for this user; avoid diet-culture framing |
| Wear OS app | Hevy, JEFIT, Fitbod, MFP | Log sets and see the rest timer on a watch | App 1 · L | The owner has a strap, not a watch |
| Sharing and social | Hevy, Strava, Samsung, Garmin | A share card image for a PR or a month | App 2 · S | Single-user app; a share card is the most that fits |
| In-app AI coach | WHOOP, Oura, Google Health Premium | Covered by the Claude connector and Tune my workouts | Server · L | Already researched (#367) |
| Cycle tracking | Samsung, Google Health, Oura, MacroFactor | Read `MenstruationPeriodRecord` and note it in the check-in | App 2 · M | Not for this user; worth it for other users |

## 7. Notes for the PM

- **Fastest wins:** P2, P8 and P12 are size S with no server or permission work.
- **Already briefed:** P3, P7 and P11 are Health Connect briefs 01–03; P4 is #168 plus brief 04. Each needs the Play declaration and a privacy-page PR.
- **New contracts:** P6, P9, P10, P14 and P15 each need a contract in `docs/contracts/` before code.
- **Device checks first:** P1 (does a standard widget place on the Fold's cover screen?) and P6/P11 (what Zepp actually writes; the checklist in [sources.md](../health-connect/sources.md#checking-a-source-on-a-phone)).
- **Anti-goal check:** P13's bands, P15's correlation line and any streaks must stay descriptive. Nothing here scores sleep, labels food good or bad, or celebrates eating less.

## Sources (read 2026-12-01)

| App | Kind | Source |
|---|---|---|
| Hevy | vendor-doc · store-listing · search excerpt | https://www.hevyapp.com/features/ · https://apps.apple.com/us/app/hevy-workout-tracker-gym-log/id1458862350 · help.hevyapp.com (403; search excerpts only) |
| Strong | vendor-doc · store-listing | https://www.strong.app/ · https://help.strongapp.io/article/254-google-fit-health-connect-integration · https://apps.apple.com/us/app/strong-workout-tracker-gym-log/id464254577 |
| JEFIT | vendor-doc · store-listing | https://www.jefit.com/ · https://www.jefit.com/elite · https://apps.apple.com/us/app/jefit-gym-workout-plan-tracker/id449810000 |
| Fitbod | store-listing · review · search excerpt | https://apps.apple.com/us/app/fitbod-gym-fitness-planner/id1041517543 · https://www.garagegymreviews.com/fitbod-review · fitbod.me (403) |
| Nike Training Club | vendor-doc · store-listing | https://www.nike.com/ntc-app · https://apps.apple.com/us/app/nike-training-club-wellness/id301521403 |
| Samsung Health | vendor-doc | https://www.samsung.com/uk/apps/samsung-health/ · https://developer.samsung.com/health/health-connect-faq.html · https://www.samsung.com/uk/support/mobile-devices/how-to-set-up-and-use-widgets-on-the-cover-screen-of-your-galaxy-z-flip7 |
| Google Health / Google Fit | vendor-doc · review | https://blog.google/products-and-platforms/products/google-health/google-health-app/ · https://developer.android.com/health-and-fitness/health-connect/migration/fit · https://techcrunch.com/2026/05/07/googles-9-99-per-month-ai-health-coach-launches-may-19/ |
| Apple Fitness/Health | review | https://9to5mac.com/2025/12/30/ios-26s-fitness-app-has-three-upgrades-ready-for-new-years-goals/ |
| Garmin Connect | vendor-doc · review · search excerpt | https://www.garmin.com/en-US/garmin-technology/running-science/physiological-measurements/training-readiness/ · https://www.androidcentral.com/wearables/garmin/heres-everything-garmin-will-and-wont-share-with-google-health-connect · https://developer.android.com/health-and-fitness/community/newsletters/2025/08 |
| Zepp | vendor-doc · review | https://us.amazfit.com/pages/zepp-app · https://gadgetsandwearables.com/2025/01/24/zepp-health-connect/ · https://www.notebookcheck.net/Amazfit-smartwatches-get-new-Health-Connect-data-sync-feature.951489.0.html |
| WHOOP | search excerpt · review | whoop.com (403; excerpts of The Locker "2026 what's new", Strength Trainer and muscular-load pages) · https://www.engadget.com/2242774/most-expensive-whoop-membership-life-why-pay/ · https://wareable.com/fitness-trackers/whoop-coach-ai-strength-trainer-workout-builder-update |
| Oura | vendor-doc · review | https://ouraring.com/membership · https://support.ouraring.com/hc/en-us/articles/10786105824531 · https://techcrunch.com/2026/10/20/oura-is-launching-two-new-ways-to-track-and-understand-activity/ |
| Strava | vendor-doc · review | https://www.strava.com/subscribe · https://support.strava.com/hc/en-us/articles/43440435267597-Health-Connect-and-Strava · https://support.strava.com/hc/en-us/articles/216918477-Fitness-Freshness · https://9to5mac.com/2026/05/21/strava-adds-dedicated-strength-training-support-for-sets-reps-weight-and-muscle-groups/ |
| MyFitnessPal | vendor-doc · store-listing | https://www.myfitnesspal.com/premium · https://apps.apple.com/us/app/myfitnesspal-calorie-counter/id341232718 · https://support.myfitnesspal.com/hc/en-us/articles/360032271592-How-does-the-Recipe-Importer-on-the-website-work |
| Cronometer | vendor-doc · store-listing | https://cronometer.com/ · https://support.cronometer.com/hc/en-us/articles/360018695932-Mobile-Copy-Paste · https://support.cronometer.com/hc/en-us/articles/4417368926100-Android-Home-Screen-Widgets · https://support.cronometer.com/hc/en-us/articles/22731903751316-Health-Connect |
| MacroFactor | vendor-doc · store-listing | https://macrofactor.com/10-macrofactor-features/ · https://macrofactor.com/widgets-announcement/ · https://macrofactor.com/workouts/ · https://help.macrofactorapp.com/en/articles/65-connect-health-connect-or-apple-health |
| Lose It! | store-listing · search excerpt | https://apps.apple.com/us/app/-/id297368629 · https://loseit.zendesk.com/hc/en-us/articles/47650100219028-Using-Health-Connect-With-Lose-It (excerpt) · loseit.com (refused) |
| Noom | vendor-doc · store-listing | https://www.noom.com/ · https://apps.apple.com/us/app/noom-weight-loss-health/id634598719 |
| Health Connect | vendor-doc | https://developer.android.com/health-and-fitness/health-connect/data-types |
