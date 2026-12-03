# Month in review, share card, sleep timing, wheelchair pushes and media controls

**The question:** five small ideas from the backlog ("Goals and activity" and "Media", and the feature-gap list). For each: what the app does today, whether the evidence and other apps support it, what it costs in permissions and privacy, and whether to build it now, later or not at all.

**What this isn't:** advice for any person. These are options for the app. **Changes to anyone's targets are the owner's call.**

**The short answer:**
- **Month or year in review: build (App 2, S–M).** Most of it already exists on the device: the consistency calendar's fact line, personal bests, the weight trend and meal rows. Compute it on the device from one pure shared function, so the MCP can use the same function on the server. No streaks, no comparison with other people.
- **Share card: build later, after the review card (App 2 with App 1, S–M).** One image made on the device and handed to Android's share sheet by the user. No weight and no Health Connect values by default. It needs two new libraries (`react-native-view-shot`, `expo-sharing`), a privacy-page line and Security's review.
- **Sleep timing guidance: build the in-app part only (App 2, S); no push.** Show "your usual bedtime this week" in the check-in, with an optional bedtime the user sets for themselves. A bedtime notification stays out: the reminder budget and the health copy guide already rule it out, and it would fall in the default quiet hours.
- **Wheelchair pushes: defer.** No Android app was found that writes `WheelchairPushesRecord` to Health Connect. Samsung Health has no wheelchair mode, Google counts wheelchair movement as steps, and Garmin's Health Connect share list doesn't include pushes. Revisit when a writer appears.
- **Media controls in gym mode: build level 1 only (App 1, S); drop level 2.** Play/pause, previous and next through `AudioManager.dispatchMediaKeyEvent` need no permission. Level 2 needs notification access, which reads every notification on the phone, is blocked for sideloaded apps by default since Android 13, and must be justified to Play as core functionality.

Checked 2026-12-03, from `origin/main` (ac3eb2e0) and public pages. Labels:
- **peer-reviewed:** a meta-analysis, RCT, cohort or similar, read as a PubMed or journal abstract.
- **guideline:** a public-health or professional body's guidance.
- **vendor-doc:** a platform's or app vendor's own docs, help pages or blog.
- **store-listing:** an app store listing.
- **community:** a forum post or user report.
- **review:** earlier private research (cited as "review (private research NN)"), or press.
- **internal:** Nokaru code or docs on `origin/main`.
- **inference:** our own reasoning.
- **unverified:** a search excerpt or secondary source not re-checked.
- **not collected:** a page that needed a login, blocked bots, or wasn't found.

## 1. Month or year in review

### The question and the short answer

Should Progress show a calm summary of a month or a year: sessions, personal bests, the trend's change and the most-logged meals?

**Build, App 2, S–M.** The pieces exist on the device. The value is reflection, especially in January. The risk is drifting into streaks and rankings, which the design spec rules out. Keep it a record, like the consistency calendar.

### What the app does today

- **Consistency calendar** on Progress (`app/src/features/history/ConsistencyCard.tsx`, `consistency.ts`): a month grid of workout, activity, food, check-in and day-off marks, one TalkBack label per day. It already has a neutral **fact line**, for example "December: workouts on 9 days · food logged on 20 days", with no comparison with other months and no goal (internal).
- **History's "Last 7 days" tiles** (`WeekSummary.tsx`): average kcal, protein days and average steps (internal).
- **Personal bests** (`app/src/features/gym/personalBest.ts`): a session has a personal best when a done working set beats every earlier session on weight × reps. It's app-only today, not in `@nokaru/shared` (internal).
- **Weight trend:** `emaTrend` from `@nokaru/shared`, shown on Progress (`ProgressScreen.tsx`) (internal).
- **Progress also has:** the weight chart and staircase, lift chart, steps, water, active minutes, effort weeks, muscle sets and the body card (internal).
- **There's no month or year summary,** and nothing ranks meals by how often they're logged. My usuals (`app/src/features/usuals/`) are saved meals the user picks, not a count (internal).

### Evidence it helps

- **No trial tests a "month in review" card.** The nearest evidence is self-monitoring with feedback, which the behaviour-change review rates as useful when it is regular and non-judgemental (review (private research 05)).
- **Streaks backfire when broken.** An intact streak raised engagement, a broken one lowered it, more so when people blamed themselves (Silverman & Barasch 2023, already in coming-back.md) (peer-reviewed).
- **Missing a day doesn't reset a habit** (Lally 2010; review (private research 05)) (peer-reviewed). So a review should count what happened, never what was missed.
- **New months and years prompt goal-setting** (Dai 2014, in coming-back.md), but reminders timed to them didn't help in the one large trial (Dai 2017) (peer-reviewed). So the card is a quiet record, not a push (inference).

### What comparable apps do

| App | What it shows | Label |
|---|---|---|
| **Hevy** monthly report | Workouts, time, volume, sets, a graph against earlier months, the month's PRs, a calendar of workout days, muscle distribution and most-logged exercises. Free and Pro. Only last month is viewable. Shareable slides. | vendor-doc (read 2026-12-03) |
| **Hevy** year in review | Each December: workouts, active time, volume, best month, most-trained body parts, most-logged exercises, PRs. Needs at least ten workouts. Free. A search excerpt says it also shows the "longest streak". | vendor-doc; streak line unverified |
| **Strava** Year in Sport | Personal recap moved behind the subscription in December 2025, with "monthly stat cards". | review (press, 2025) |
| **MyFitnessPal** | No in-app personal recap found. The 2023 "Year in Review" is a company blog post about all members. The feature-gap list says MFP has one: **unverified**. | vendor-doc (blog); not collected (help centre) |

**For Nokaru** (inference): copy Hevy's content (counts, bests, most-logged), not its comparisons against earlier months or its streak, and keep it free and on the device.

### Permissions

None. It reads data the app already has.

### Privacy

- **No new data stored or sent** if it's computed on the device (option A or B below).
- **Site privacy page:** no change.
- **Claude and the MCP:** only through a new read tool (below), under the areas the user already granted. Weigh-ins from Health Connect stay hidden unless the `health_connect` area is granted (`server/src/lib/owned.ts`) (internal).

### MCP parity

Nothing new is user-editable, so parity only asks for a read:
- **`get_month_review`** (month or year): **read**, listed when **any** of `gym`, `meals`, `weights` is granted, leaving out the parts of areas not granted (the `get_today` pattern in `server/src/lib/mcp-tool-areas.ts`).
- This needs the summary logic, including personal bests, as a **pure function in `@nokaru/shared`**, so the app and server give the same answer (inference).

### What the user sees on the cover screen

- A **"December in review"** card at the top of Progress for the first 7 days of a new month, and **"2026 in review"** in early January; afterwards it sits under the consistency calendar as a **"Month in review"** row that opens the month shown in the calendar.
- Content, one line each, plain words with icons (synthetic example): "Workouts on 11 days", "3 personal bests: leg press, seated row, chest press", "Trend: down 0.9 kg", "Most logged: oat porridge (14), chicken rice bowl (9)".
- No "best month", no "longest streak", no "vs last month". An empty part is left out, never "0 workouts".
- The trend line follows the weight-trend rules and units. It's absent with too few weigh-ins.
- Rows are 48 dp or more and wrap at 200% text; icons carry no meaning alone; one TalkBack label per row. Gold only on the personal-best icon (spec §15).
- A **Dismiss** (48 dp) hides the top card for that month.

### Options

| Option | What the user sees | For | Against | Owner session | Size |
|---|---|---|---|---|---|
| A. Month card on the device | The card above, month only | Reuses the fact line, bests, trend; no server | No MCP parity; year needs a whole year of local rows | App 2 | S |
| **B. Month and year, shared function** | Month card, plus a year card in January; same numbers over the MCP | One rule everywhere; parity | Moves personal bests into shared (a small refactor App 1 must review) | App 2 + Server (shared, MCP) | S–M |
| C. Server aggregate endpoint | Same card, fetched | Cheap on old phones | Doesn't work offline; another contract; the device already has the rows | Server + App 2 | M |
| D. Hevy-style slides with comparisons | Swipeable slides, "vs last month" | Familiar | Comparison and streak framing the spec rules out | App 2 | M |

**Recommended: B.** Ship A's card first (App 2), with the computation written so Server can lift it into `@nokaru/shared` and add `get_month_review` in the next contract round.

## 2. Share card

### The question and the short answer

Should the user be able to make an image of a personal best or a month and share it by hand, through Android's share sheet, with no feed and no accounts?

**Build later, after the review card. App 2 (month card) and App 1 (personal best from the session review), S–M.** It's the lightest kind of social feature. The cost is two new native libraries and privacy care over what the image shows.

### What the app does today

- **No sharing of anything.** No `Share.share`, `expo-sharing` or view capture in `app/src` (internal, git grep).
- **Not in `app/package.json`:** `react-native-view-shot`, `expo-sharing`, `@shopify/react-native-skia`. `react-native-svg` is there (internal).
- **Precedents:**
  - The privacy page's "Planned features" already describes a *Share logs* button through Android's share sheet, "only when you tap it" (`site/src/pages/privacy.astro`) (internal).
  - Progress photos are on the device only, with **screenshots blocked** and no sharing (body-tracking.md) (internal).
  - Meal and label photos are picked with `exif: false` and re-encoded (`labelPhoto.ts`) (internal).

### Evidence it helps

- **No trial tests share cards.** Social features in apps have weak evidence; if they come, they should be **opt-in, small-circle and non-competitive** (review (private research 05) §8) (inference from review).
- **Unprompted sharing is a complaint:** Fitbod reviewers mention "pushy share prompts" (review (private research 26)).
- So: never prompt to share, and only offer it where the user already is (inference).

### What comparable apps do

| App | What it does | Label |
|---|---|---|
| **Hevy** | Shares workouts, PRs, volume, muscle charts and monthly-report slides to Instagram Stories or "More" (the share sheet); light, dark or transparent background; save as image. No privacy options described. | vendor-doc (read 2026-12-03) |
| **Strava** | "Sticker" of stats or map with a transparent background for Instagram Stories, or save to the camera roll. Works for private activities too; **stats the user hid on the activity don't appear on the sticker**. Article dated 23 October 2026. | vendor-doc |

**For Nokaru** (inference): Strava's rule is the useful one. What's hidden in the app stays off the image.

### Libraries (public docs only, nothing installed)

- **`react-native-view-shot`** (Expo's `captureRef`): captures a view to PNG or JPG; default `result` is a temporary file that lives while the app runs. Expo's SDK 58 page lists version 6.1.1 and says it's included in Expo Go (vendor-doc).
- **`expo-sharing`** `shareAsync(fileUri, { mimeType, dialogTitle })`: opens the Android share sheet for a local file (vendor-doc).
- **React Native's own `Share`** can't do it: on Android it shares a text `message` only; `url` is iOS-only (vendor-doc).
- **Skia** `makeImageSnapshot` captures a Skia canvas, not ordinary views, and an open issue reports timing problems; it would mean drawing the card in Skia and adding a large library (vendor-doc; unverified for the current version). **View-shot is the simpler fit** (inference).
- Both new libraries go through the dependency audit (review (private research 16)) and Security (inference).

### Permissions

- **None.** Capturing the app's own view and handing a file to the share sheet needs no Android permission (vendor-doc, no permission listed; inference).
- `READ_MEDIA_IMAGES` stays blocked (`BLOCKED_PERMISSIONS` in `app/app.config.ts`): Nokaru never saves to the gallery itself; the share sheet's "Save" is the other app's choice (internal).
- **Play:** a share the user starts is a user-initiated transfer, the same reasoning the permission audit uses for the Claude connector (internal, permission-audit §5). Health Connect's policy bans sharing its data "publicly without explicit consent" (api.md §11) (internal), so **Health Connect values stay off the card by default**.

### Privacy

- **What's on the image by default:** the lift name, the personal-best weight × reps (or the month's counts), the date, and a small Nokaru mark. **No body weight, no trend, no sleep, steps or heart rate, no name or email.**
- **Optional, off by default, per card:** the weight trend's change (as a change, never a body weight). **Never meal names** (the owner, 2026-12-03).
- **EXIF:** a PNG rendered from a view carries no camera EXIF or location (inference; check the output file in QA). Use PNG, and delete the temporary file after the share sheet closes.
- **Nothing is sent to Nokaru's server.** The image goes only where the user sends it.
- **Site privacy page:** yes, a short line, like *Share logs*: "You can make an image of a personal best or a month and share it through Android's share sheet. It's made on your phone, only when you tap Share, and Nokaru doesn't keep or send it." (Site).
- **Claude/MCP:** no access; nothing stored.

### MCP parity

None. Nothing is stored or editable. (A connector can't share for the user, and shouldn't.)

### What the user sees on the cover screen

- A **Share** button (48 dp, icon plus the word) on the personal-best row in the session review and on the month-review card. Never a prompt.
- Tapping opens a **preview sheet**: the card at cover width, a switch "Include trend change" (off), and **Share** (56 dp, full width). Text in the card has a fixed size (the image is a picture), but the sheet's controls scale to 200%.
- The card's own text describes the content in words (no colour-only meaning), dark background by default, light optional.

### Options

| Option | What the user sees | For | Against | Owner session | Size |
|---|---|---|---|---|---|
| A. Text share | Share sends "New personal best: leg press 60 kg × 10" as text | No new library | Plain; no image | App 1 + App 2 | S |
| **B. Image card via view-shot + expo-sharing** | The preview sheet and a PNG card | Matches Hevy and Strava; no permission | Two new libraries; Security and dependency audit | App 2 (card, month) + App 1 (PR entry) + Site | S–M |
| C. Skia-drawn card | Same, drawn in Skia | Pixel control | Big dependency for one feature | App 2 | M |
| D. Stories sticker (transparent) | Transparent overlay for Instagram | Popular | Instagram-specific; more design | App 2 | M |

**Recommended: B, after the month review ships**, with A as a fallback if Security rejects the libraries.

## 3. Sleep timing guidance

### The question and the short answer

After sleep is read, should Nokaru give a gentle, consistent bedtime nudge, with no sleep score?

**Build the in-app part only (App 2, S).** Show the user's usual bedtime and, if they choose, a bedtime they set for themselves, in the check-in sleep card. **No notification**: the reminder budget already says sleep timing gets no push, the health copy guide bans notifications about sleep, and a bedtime falls inside the default quiet hours (21:30–07:00). The evidence links regular sleep timing with better outcomes in observational studies; it doesn't show that a reminder changes that for long.

### What the app does today

- **Sleep reads exist (P7):** `sleep-night` rows with `minutesAsleep`, `minutesInBed`, `sleepStart`, `staged`, `timeZone` by wake-up date (`server/src/api/sleep-night/…/schema.json`; app `app/src/features/health/sleep/`) (internal). There's no stored wake time, but start plus time in bed gives it (inference).
- **The check-in sleep card** (`app/src/features/checkin/cards/SleepCard.tsx`, `sleepWeek.ts`) already shows "bedtime within ±45 min on 4 nights" of the week's median start, hidden with fewer than 4 nights. Nothing about sleep is stored on the check-in (internal).
- **Reminders** (`app/src/features/reminders/prefs.ts`) follow the budget: three windows, the evening one ending 21:15, push kinds `evening`, `checkin`, `water`, `weighIn`, `gym`. **No sleep kind** (internal).
- **Claude doesn't see sleep:** no MCP tool reads it, and the privacy page says so (internal).
- Brief 02 and health-copy.md already set the words: no score, debt, disorder words, colours or push about sleep (internal).

### Evidence it helps

| Finding | Source | Label |
|---|---|---|
| In about 61,000 UK Biobank adults with accelerometers, the most regular sleepers had lower all-cause mortality than the least regular; regularity predicted it better than duration. Observational, adjusted. | Windred 2024, *Sleep*; review (private research 07) §1.5 | peer-reviewed (cohort) |
| 41 studies, about 92,000 people: later timing and more variable sleep generally went with worse outcomes; **no cut-offs** could be set; evidence very low to moderate (GRADE). The authors encourage regular bed and wake times. | Chaput 2020, *Appl Physiol Nutr Metab* | peer-reviewed (systematic review) |
| 61 students: more regular sleep went with better grades (r = 0.37) and earlier melatonin timing. Small, correlational. | Phillips 2017, *Sci Rep* | peer-reviewed (cohort) |
| Daily push feedback on last night's sleep lengthened the next night by about 40 min at first, **fading by about 4 min a day** (about a week); variability fell only in the less stable subgroup. 81 workers, 2 weeks, no control arm for the pre-post part. | Takeuchi 2024, *JMIR* | peer-reviewed (micro-randomised trial) |
| Reminders help in the moment and fade (HeartSteps; reminder-budget.md) | Klasnja 2019 | peer-reviewed |
| No adult RCT found that tests a bedtime reminder against sleep regularity over months | — | not collected (not found) |
| Earlier review: regularity "ignore in v1; later, perhaps show the bedtime spread, but no target" | review (private research 07) §5 | review |

**What this means** (inference): showing the user's own pattern is supported and cheap. A daily nudge is likely to fade. Nothing here supports a target the app sets.

### What comparable apps do

| App | What it does | Label |
|---|---|---|
| **Samsung Health** Bedtime Guidance | Suggests a bedtime from the last 3 days' sleep (sleep pressure, circadian rhythm), with reminders; Galaxy Watch Ultra or later; "experimental", can be turned off; not for people diagnosed with sleep apnea | unverified (search excerpts of Samsung pages; the newsroom page timed out) |
| **Oura** Bedtime Guidance | A suggested bedtime window from the user's best sleep and lowest resting heart rate; needs two weeks of consistent data; card an hour before; notifications optional; can't be edited; membership for Gen3+. Updated 14 October 2026. | vendor-doc |
| **WHOOP** Sleep Planner | Bed and wake times from circadian rhythm, strain and "sleep debt", with goals of 70/85/100% of "sleep need"; needs 3 days | vendor-doc (WHOOP blog); community |
| **Garmin** | Sleep coach gives a sleep-need figure; users ask for a bedtime reminder, none found in the manuals | vendor-doc (manual); community |
| **Google Health (Fitbit)** | User sets a bedtime and wake-up target; a star marks nights within 15 min; weekly bedtimes view. Older Fitbit versions sent bedtime reminders; the current help page doesn't mention them | vendor-doc; review (press, 2016) |

**For Nokaru** (inference): Google's model fits the health copy guide best: **the user sets the target**, the app shows their own nights against it, no score. Oura's and WHOOP's are built on scores and "debt", which Nokaru doesn't use.

### Permissions

None new. It uses `READ_SLEEP`, already declared for P7 (permission audit §1). No `READ_HEALTH_DATA_IN_BACKGROUND`; no new Play declaration (internal).

### Privacy

- **New data:** an optional "bedtime I'm aiming for" (a time of day). Keep it **on the device** (kv, like reminder prefs), cleared on sign-out, or on the profile if it should follow the user across phones (an owner question).
- **Site privacy page:** no change if on the device. If it's on the profile, one clause in the sleep line ("and a bedtime you choose to aim for").
- **Claude/MCP:** sleep isn't on the MCP today, and stays off unless a tool is added under `health_connect` (off by default).

### MCP parity

- If the bedtime stays on the device, there's nothing for the MCP to read (the same as reminder prefs today).
- If it moves to the profile: **`get_sleep_bedtime`** (read) and **`set_sleep_bedtime`** (write). It's user-set, not Health Connect data, so it could sit in `targets`. But `targets` is read-only today, so write needs a new write level there: an M7 decision for Security (inference).
- A future **`list_sleep`** (read, `health_connect`) was already proposed in brief 02 §5; it isn't part of this idea.

### What the user sees on the cover screen

In the check-in sleep card (no new screen):
- "Usual bedtime this week: around 23:10" (the week's median start, synthetic example), under the existing line.
- If the user set one: "You aimed for 23:00 · within 30 min on 4 nights". The count uses the user's own window, never "missed".
- **Set a bedtime** (48 dp text button) opens a sheet with a time picker, "Within 30 min" (fixed, or 15/30/45), and **Remove**.
- The info sheet adds one line: "Many people find a regular bedtime helps them feel rested. Needs vary." (It's general information in the §6 style; it needs the PM's approval as a new approved line.)
- All text wraps at 200%; no colour bands; TalkBack reads the whole line.

### Options

| Option | What the user sees | For | Against | Owner session | Size |
|---|---|---|---|---|---|
| A. Usual bedtime line | "Usual bedtime this week: around 23:10" | Uses existing rows; no target | Small change | App 2 | S |
| **B. A + a bedtime the user sets** | A plus "You aimed for 23:00 · within 30 min on 4 nights" | User-set target (health-copy §1.4); Google's model | One setting; info-sheet line to approve | App 2 | S |
| C. B + an optional wind-down reminder | A notification "Wind-down time?" at a time the user picks | Samsung, Fitbit and Oura do it | Breaks reminder-budget §3 and health-copy §7; falls in quiet hours; nudges fade | App 2 | S–M |
| D. A suggested bedtime the app works out | "Try 22:45 tonight" | Like Samsung and Oura | A target the user didn't set; looks clinical | App 2 | M |

**Recommended: B.** C only if the owner explicitly asks, as a reminder kind in the evening window with no sleep value in its text.

## 4. Wheelchair pushes as movement

### The question and the short answer

Should Nokaru read Health Connect's `WheelchairPushesRecord` alongside steps, and count it toward a movement target not expressed in steps?

**Defer.** The idea is right, but no Android source was found that writes the record today. Building it now would add a permission, a declaration line and a target that would show nothing. Revisit when a Health Connect writer appears.

### What the app does today

- **Steps:** read from Health Connect into `daily_steps` on foreground and Sync now (`app/src/features/health/readSteps.ts`); stored as `daily-step` rows (`steps` 0–100,000, `source` `health_connect` or `manual`) (internal).
- **The steps target:** baseline from the first two weeks' mean, a ramp up to a user-chosen cap of 6,000–12,000 (default 8,000), held with fewer than 4 days of data (`server/src/shared/checkin/steps.ts`; the brief's `server/src/shared/steps.ts` doesn't exist) (internal).
- **Today** shows a "Steps" chip with the `footprint` icon (`TodayScreen.tsx`) (internal). The copy audit asked for "everyday movement" wording and named this idea (review (private research 21)).
- **Declared:** `READ_STEPS` and the others in `HEALTH_READS`; **no `READ_WHEELCHAIR_PUSHES`** (`app/plugins/withHealthPrivacyRationale.js`) (internal).
- **Record:** an interval count, `COUNT_TOTAL` aggregate, `READ_/WRITE_WHEELCHAIR_PUSHES` (record-types.md). Like steps, it's summed across sources, not deduplicated by priority (record-types.md) (internal).

### Evidence it helps

- **WHO's 2020 guidelines include adults living with disability** for the first time; people living with disability are at least twice as likely to be inactive (Carty 2021, on the WHO guideline) (guideline; peer-reviewed).
- **Wrist push counts are rough:** Apple Watch push counts had a mean absolute error of 13.5% in 26 manual wheelchair users, "acceptable for personal self-monitoring" (Karinharju 2021, *J Spinal Cord Med*) (peer-reviewed). A review of 7 studies found accuracy varied by device (unverified, search excerpt).
- **Inclusion:** step-only tracking leaves wheelchair users out (review (private research 21)); Samsung community threads since 2023 ask for a wheelchair mode (community).

### What comparable apps and devices do

| Platform | Pushes? | Label |
|---|---|---|
| **Apple Watch** | Wheelchair setting counts **pushes instead of steps**, with push workouts | vendor-doc |
| **Garmin** (for example vívoactive 6) | Wheelchair mode tracks pushes, with push and handcycling activities | vendor-doc |
| **Garmin → Health Connect** | Reported share list: steps, distance, heart rate, sleep, weight and others; **pushes not listed**. Garmin's own page wasn't found. | review (press); not collected |
| **Samsung Health / Galaxy Watch** | **No wheelchair mode** found; users have asked since 2023 | community |
| **Pixel Watch / Google** | No wheelchair mode; a 2025 update counts wheelchair movement **as steps** | review (press) |
| **Huawei** | Wheelchair mode on its watches; Huawei Health's Health Connect support wasn't checked | vendor-doc; not collected |
| Any app writing `WheelchairPushesRecord` | **None found** | not collected |

### Permissions

- **`READ_WHEELCHAIR_PUSHES`:** a new Health Connect read, so a new rationale line, a new `HEALTH_READS` entry, and a **Play health apps declaration update** ("Activity and fitness") with its own justification, for example "Counts wheelchair pushes as everyday movement, alongside steps."
- Asked only when the user turns on "I use a wheelchair" (minimum access).

### Privacy

- **New data:** pushes per day on Nokaru's server (a `pushes` field on `daily-step`, or a sibling type), and a profile flag "counts pushes". **Disability status is sensitive**: the flag should be the minimum needed, never shown to Claude by default (inference).
- **Site privacy page:** yes, a line in the Health Connect section.
- **Claude/MCP:** Health Connect rows are hidden unless the `health_connect` area is granted (`owned.ts`), so pushes would be too.

### MCP parity

- Read: pushes inside **`get_today`** and **`get_days`** (the `steps` area, Health Connect parts only with `health_connect`).
- The "counts pushes" setting and a movement target would be profile edits: **`get_targets`** (read, `targets`) shows the movement target; no write until `targets` gains one (inference).

### What the user sees on the cover screen (if built)

- Today's chip reads **"Movement"**, with "1,240 pushes" or "6,300 steps" (or both on two lines), never the step icon alone; the icon changes with the unit and the word is always shown.
- The target ramp works the same way on pushes, with its own baseline (no conversion between steps and pushes: inference).
- 48 dp chip, wraps at 200%.

### Options

| Option | What the user sees | For | Against | Owner session | Size |
|---|---|---|---|---|---|
| **A. Defer; watch for a writer** | Nothing new | No dead permission or empty screens | Wheelchair users still see steps | — | — |
| B. Neutral copy now | "Movement" wording on the chip, steps unchanged | Cheap; inclusive words | Doesn't count pushes | App 1 (Today) | S |
| C. Read pushes, own target | The chip above, pushes baseline and ramp | Full idea | No known Android writer; permission, declaration, server field | App 2 + App 1 + Server + Site | M |
| D. Manual pushes entry | Type pushes per day | Works without a writer | Manual entry rarely sticks; unverified counts | App 2 + Server | S–M |

**Recommended: A**, with B if the PM wants the wording now. Re-check Samsung Health, Garmin and Health Connect's partner list each quarter.

## 5. Media controls in gym mode

### The question and the short answer

Should the Strength, Rest and Cardio screens show play/pause, previous and next for whatever app is playing?

**Build level 1 (App 1, S); drop level 2.** Level 1 sends media keys with no permission. Level 2 (title, artist, artwork) needs notification access, which is far broader than the feature, is blocked by default for sideloaded APKs, and has to be justified to Play.

### What the app does today

- **Gym mode primitives:** `GYM_TARGET = 56` dp targets, state shown in text and icon as well as colour (`app/src/features/gym/ui.tsx`) (internal).
- **One gym screen** (`GymDayScreen.tsx`) holds strength rows, the rest bar (`RestBar`, `CompactRestBar` for the cover screen) and cardio rows; the incline walk is `InclineWalkScreen.tsx` (internal).
- **Local native modules** in `app/modules/`: `nokaru-rest-countdown`, `nokaru-speech` and others. A media-key function fits one of these or a small new module (internal).
- **No media code** in the app. `FOREGROUND_SERVICE_MEDIA_PLAYBACK` is **blocked** (`BLOCKED_PERMISSIONS`); level 1 doesn't need it (internal).

### Evidence it helps

- No study found on in-app media controls and workouts. The case is convenience on the cover screen at the gym: no unlocking or app switching mid-set (inference; backlog).

### What comparable apps do

| App | What it does | Label |
|---|---|---|
| **Strava** | Spotify-only controls on the Record screen (play, pause, skip, browse) since April 2023, through Spotify's own integration. A November 2026 report describes a bug pausing background music on the Record screen. | review (press); unverified (2026 report) |
| **Hevy** | No in-app media controls found. A user reports Hevy's audio cues pause Spotify. | not collected; community |
| **Strong** | No in-app media controls found. | not collected |
| **Wear OS** | Music controls reachable from the workout screen on the watch | vendor-doc (Google Fit help) |

**For Nokaru** (inference): app-agnostic keys (level 1) beat a single-vendor SDK like Strava's.

### The two levels

- **Level 1: `AudioManager.dispatchMediaKeyEvent`** (API 19): sends a media key to "the current media key event consumer". **No permission listed.** Send `ACTION_DOWN` then `ACTION_UP` with `KEYCODE_MEDIA_PLAY_PAUSE`, `…_NEXT`, `…_PREVIOUS` (vendor-doc).
  - **Limits:** no track info and **no play state**, so the button is one "Play or pause" toggle (inference). If nothing is playing, Android may resume the last-used player; check on the Fold (unverified).
- **Level 2: `MediaSessionManager.getActiveSessions(listener)`:** needs `MEDIA_CONTENT_CONTROL` (system apps only) **or an enabled `NotificationListenerService`** (vendor-doc).
  - A notification listener receives **every notification on the phone, with its content** (unverified, secondary source), far more than a music title.
  - **Sideloaded APKs:** since Android 13, notification-listener access is a "restricted setting", greyed out for apps installed outside a store until the user allows it in the app's settings; Android 15 adds an extra confirmation (review (press); community, F-Droid tracker). **Nokaru is distributed as an APK from GitHub** (permission audit), so every user would hit this.
  - **Play:** the sensitive-permissions policy requires access to be "necessary for the app's core functionalities" and offer a working alternative if declined (vendor-doc). The notification-listener rule itself wasn't found on the page (not collected); a gym logger's music title is unlikely to count as core (inference).

### Permissions

- **Level 1:** none. No Play impact.
- **Level 2:** a `BIND_NOTIFICATION_LISTENER_SERVICE` service, special user access, restricted for sideloads, a Play justification and a data-safety review. **Not recommended.**

### Privacy

- **Level 1:** no data read, stored or sent. **Site privacy page:** no change needed; optionally a line under "What Nokaru doesn't do": "Music buttons on the gym screen send play, pause and skip to your music app; Nokaru doesn't see what's playing."
- **Level 2 (if ever):** a privacy-page section on notification access; the MCP must never see it.
- **Claude/MCP:** nothing.

### MCP parity

None. Controlling the phone's player isn't user data. The on/off setting is device-local kv, like reminder prefs.

### What the user sees on the cover screen

- A **music row** of three 56 dp buttons, **Previous · Play or pause · Next**, with icons and TalkBack labels "Previous track", "Play or pause", "Next track". Three buttons and gaps fit in about 190 dp of the cover screen's 360 dp width.
- **Where:** in the rest bar (`CompactRestBar`) under the countdown, and in the cardio row's controls; not on every strength row, so it never crowds the set buttons. On the strength view, one 56 dp **music** button opens the row.
- **Setting:** Settings › Gym › "Music buttons on gym screens", **off by default**.
- Icons don't scale with text; labels are spoken, and any visible caption wraps at 200%. No colour-only state (there is no state).

### Options

| Option | What the user sees | For | Against | Owner session | Size |
|---|---|---|---|---|---|
| **A. Level 1 keys** | Three 56 dp buttons in rest and cardio | No permission; app-agnostic | No title or play state | App 1 | S |
| B. Level 1 + level 2 optional | A, plus title and artwork after granting notification access | Richer | Reads all notifications; restricted for sideloads; Play justification; privacy section | App 1 + Site | M |
| C. Spotify SDK | Spotify-only controls and browsing | Rich for Spotify users | One vendor; an account link; a new SDK | App 1 | M |
| D. Nothing; rely on the system | The notification shade's media controls | Free | Needs unlock or a pull-down mid-set | — | — |

**Recommended: A.** Test with YouTube Music, YouTube, Audible and Spotify on the Fold, folded first.

## Open questions for the PM, then the owner

**Decided (2026-12-03):**
- **The owner** accepted the recommendation on every (owner) question:
  - Q1: the month card first, then the shared function and `get_month_review`, with **no most-logged meals**;
  - Q3: the share card after the month review, with `react-native-view-shot` and `expo-sharing`; the trend change off by default; **never body weight or meal names**;
  - Q4: the user-set bedtime kept **on the device only**; the info-sheet line approved; no bedtime notification;
  - Q6: media controls at level 1 only, off by default, in the rest bar and cardio row; level 2 dropped.
- **The PM:** Q5, wheelchair pushes deferred.


Each question is marked **(owner)** or **(routine)**: the PM decides the routine ones.

1. **(owner) Month in review:** month card first (A), then the shared function and `get_month_review` (B)? Should the card show the most-logged meals, or is that too close to judging food?
2. **(routine) Personal bests to `@nokaru/shared`:** OK for App 1 to review that move, for MCP parity?
3. **(owner) Share card:** after the month review, with `react-native-view-shot` and `expo-sharing` (Security and the dependency audit), or text-only (A)? Trend change off by default, body weight never?
4. **(owner) Sleep:** the user-set bedtime (B), kept on the device or on the profile? Approve the info-sheet line "Many people find a regular bedtime helps them feel rested. Needs vary."? Confirm no bedtime notification.
5. **(routine) Wheelchair pushes:** defer until a writer exists? Change the Today chip's wording to "Movement" now?
6. **(owner) Media controls:** level 1 only, off by default, in the rest bar and cardio row? Drop level 2?

## Build notes (Security's review of #573)

- **Share card:**
  - pin `react-native-view-shot` and `expo-sharing` to exact versions;
  - `expo-sharing`'s FileProvider is `exported=false`, limited to one share subfolder of the cache, and listed in the manifest allow-list;
  - capture a dedicated card component only, never a live or `FLAG_SECURE` screen;
  - delete the temporary PNG after sharing;
  - no body weight or Health Connect values by default.
- **`get_month_review`:** each part appears only under its granted area; Health Connect data only with `health_connect`.
- **Bedtime:** stays on the device.
- **Wheelchair pushes:** no stored flag if avoidable; never on the connector.
- **Media controls:** level 1 only. When it ships, add `BIND_NOTIFICATION_LISTENER_SERVICE` to `BLOCKED_PERMISSIONS`.

## Sources (read 2026-12-03)

| Label | Source |
|---|---|
| internal | `origin/main` ac3eb2e0: `app/src/features/history/ConsistencyCard.tsx`, `consistency.ts`, `WeekSummary.tsx`, `queries.ts`; `app/src/features/progress/ProgressScreen.tsx`; `app/src/features/gym/personalBest.ts`, `PbBadge.tsx`, `ui.tsx`, `GymDayScreen.tsx`; `app/src/features/usuals/`; `app/src/features/checkin/cards/SleepCard.tsx`, `sleepWeek.ts`; `app/src/features/health/sleep/`, `readSteps.ts`; `app/src/features/reminders/prefs.ts`; `app/src/features/meal/labelPhoto.ts`; `app/src/features/progress/body/photos/`; `app/package.json`; `app/app.config.ts` (`BLOCKED_PERMISSIONS`); `app/plugins/withHealthPrivacyRationale.js` (`HEALTH_READS`); `app/modules/`; `server/src/api/sleep-night`, `server/src/api/daily-step`; `server/src/shared/checkin/steps.ts`; `server/src/lib/mcp-tool-areas.ts`, `mcp-areas.ts`, `owned.ts`; `server/src/plugins/end-users-mcp/server/lib/consent-areas.ts`; `site/src/pages/privacy.astro` |
| internal | docs on main: [health-copy.md](health-copy.md), [reminder-budget.md](reminder-budget.md), [coming-back.md](coming-back.md), [weekly-budget.md](weekly-budget.md), [feature-gap-2026-12.md](feature-gap-2026-12.md), [body-tracking.md](body-tracking.md), [brief 02](../health-connect/briefs/02-sleep-in-checkin.md), [api.md §11](../health-connect/api.md), [permission-audit-2026-12.md](../health-connect/permission-audit-2026-12.md), [record-types.md](../health-connect/record-types.md) |
| review | Private research 05 (behaviour change), 07 (sleep, stress, alcohol, hydration), 16 (dependency audit), 21 (copy audit), 26 (competitive analysis: Hevy, Fitbod) |
| peer-reviewed | Windred DP et al. Sleep regularity is a stronger predictor of mortality risk than sleep duration. *Sleep* 2024;47(1):zsad253 (PMID 37738616) |
| peer-reviewed | Chaput JP et al. Sleep timing, sleep consistency, and health in adults: a systematic review. *Appl Physiol Nutr Metab* 2020;45(10 Suppl 2):S232–S247 (PMID 33054339) |
| peer-reviewed | Phillips AJK et al. Irregular sleep/wake patterns are associated with poorer academic performance and delayed circadian and sleep/wake timing. *Sci Rep* 2017;7:3216 (PMC5468315) |
| peer-reviewed | Takeuchi H et al. Just-in-time adaptive intervention for stabilizing sleep hours of Japanese workers: microrandomized trial. *J Med Internet Res* 2024;26:e49669 (PMC11200036) |
| peer-reviewed | Karinharju KS et al. Validity of the Apple Watch for monitoring push counts in people using manual wheelchairs. *J Spinal Cord Med* 2021 (PMID 30811310) |
| guideline; peer-reviewed | WHO 2020 guidelines on physical activity and sedentary behaviour; Carty C et al. The first global physical activity and sedentary behavior guidelines for people living with disability (UEA eprint 78165) |
| peer-reviewed | Silverman & Barasch 2023; Lally 2010; Dai 2014, 2017; Klasnja 2019 (as cited in coming-back.md, reminder-budget.md and private research 05) |
| vendor-doc | Hevy: monthly report https://www.hevyapp.com/features/monthly-report/ · year in review https://www.hevyapp.com/features/year-in-review/ · shareables https://www.hevyapp.com/features/shareable/ |
| vendor-doc | Strava: share as a transparent sticker https://support.strava.com/en-us/articles/17718841 (dated 23 October 2026) |
| vendor-doc | MyFitnessPal blog, 2023 Year in Review https://blog.myfitnesspal.com/myfitnesspal-year-in-review-2023/ |
| vendor-doc | Expo `captureRef` (SDK 58) https://docs.expo.dev/versions/v58.0.0/sdk/captureRef/ · `expo-sharing` https://docs.expo.dev/versions/latest/sdk/sharing · React Native `Share` https://reactnative.dev/docs/share |
| unverified | Skia `makeImageSnapshot` (third-party doc mirrors; GitHub issue Shopify/react-native-skia#1811) |
| vendor-doc | Oura Bedtime Guidance https://support.ouraring.com/hc/en-us/articles/360025445154 (updated 14 October 2026) |
| vendor-doc | Google Health help, Track sleep https://support.google.com/fitbit/answer/14236804 |
| vendor-doc | WHOOP Sleep Planner https://www.whoop.com/au/en/thelocker/feature-update-whoop-app-sleep-planner/ |
| vendor-doc; community | Garmin sleep tracking manual pages; Garmin forum requests for a bedtime reminder |
| unverified | Samsung Bedtime Guidance (Samsung newsroom and app pages, search excerpts; https://news.samsung.com/global/new-features-on-one-ui-8-watch-help-users-build-healthier-habits timed out) |
| vendor-doc | Android `WheelchairPushesRecord` https://developer.android.com/reference/androidx/health/connect/client/records/WheelchairPushesRecord |
| vendor-doc | Apple Watch push tracking https://support.apple.com/guide/watch/apd356e8c92e · Garmin vívoactive 6 wheelchair mode (Garmin manual) |
| review | Android Central / Tom's Guide on Garmin's Health Connect share list; Android Central on the Pixel Watch and wheelchairs; 9to5Google, March 2025 Pixel Watch drop |
| community | Samsung community threads asking for a wheelchair mode (eu.community.samsung.com, 2023–2024) |
| vendor-doc | Android `AudioManager.dispatchMediaKeyEvent` https://developer.android.com/reference/android/media/AudioManager · `MediaSessionManager` https://developer.android.com/reference/android/media/session/MediaSessionManager |
| vendor-doc | Google Play, Permissions and APIs that Access Sensitive Information https://support.google.com/googleplay/android-developer/answer/9888170 |
| review; community | Android 13 restricted settings: Android Authority, Esper, Kaspersky; F-Droid issue https://gitlab.com/fdroid/fdroidclient/-/issues/2680; Android 15 enhanced confirmation (Android Authority) |
| review | Strava × Spotify controls (MacRumors, DC Rainmaker, April 2023) |
| community | Apple Community thread on Hevy cues pausing Spotify |
| vendor-doc | Google Fit help: control music with your watch https://support.google.com/fit/answer/10267301 |
| not collected | Hevy help centre (403); Garmin's own Health Connect data list; Huawei Health's Health Connect support; Strong and Hevy media controls; a Play rule specific to notification listeners; MyFitnessPal help centre; any app that writes `WheelchairPushesRecord` |
