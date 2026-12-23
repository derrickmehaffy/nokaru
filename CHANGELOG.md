# Changelog

All notable changes to the Nokaru Android app are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.9.6] - 2026-12-23

### Added

- Announce warmupTemplates in app-config (#1187)
- Save a lift's warm-up and start with it each time (#1186)
- Store and sync saved warm-ups per lift (#1185)
- Saved warm-up templates per lift (#1184)
- A lighter week stops at a plate-loaded machine's sled (#1180)
- Build a new plan or edit one from Your plan (#1177)
- A plan lift's sets, reps, rest and start weight in the editor (#1176)
- The plan editor's plan and day screens (#1175)
- The plan editor's model, for building and editing plans (#1174)
- After something hurt, hold only that area's lifts (#1167)
- A gym session's review asks whether anything hurt (#1160)
- A big number pad for weight and reps on the cover (#1159)
- Announce liveRateSet in app-config (#1165)
- Voice can rate a set (rate_set) (#1158)
- At a block change, judge last time against its old range (#1156)
- A scheduled lighter week drops the weight (#1155)
- Do the rest of a lift on another machine (#1150)
- A plan's lighter-week load, stored and sent with planWeekReps (#1141)
- Plan lifts follow the week's reps (repsByWeek) (#1138)
- Eased sets: save, send with easedSets, skip in progression (#1139)
- Choose to keep your weight steady in setup and Profile (#1066)

### Fixed

- The lift picker's results stay above the search keyboard (#1179)
- A point on an empty number pad starts at zero (#1171)
- The empty-bar lookup reads only its own keys (#1170)
- A lighter week never drops a barbell below the empty bar (#1161)
- The number pad says "85 point" mid-entry (#1168)
- A lighter week never drops below the empty bar (#1166)
- An import's lift names are looked up as own keys only (#1157)
- Switching to losing asks for a goal below the current weight (#1152)
- The plan view shows each week's reps (#1154)
- A plan day asks the rack question for lifts needing safeties (#1153)
- The list layout opens a superset partner's card at 0 s (#1146)
- An assisted lift's spoken labels say help (#1149)

## [1.9.5] - 2026-12-22

### Added

- Import your lift history from Strong or Hevy, with one question per file about dumbbell weights (#955, #1042, #1128)
- Supersets: pair two lifts and do them in alternating rounds, with the right rests between them and "Do later" moving both (#956, #1061, #1111)
- Rate each set Easy, OK or Hard, and tag drop or failure sets; a hard last set holds the next weight (#1027, #1034, #1040)
- Day tags on Today (sick, travel, poor sleep and more); a tagged week holds the check-in's suggestion, and the Period tag stays on your phone (#941, #975, #1012)
- Planned breaks: plan a break from History; break days don't count as missed, reminders go quiet, the check-in and steps target hold, and you get "Welcome back from your break" (#1098, #1109, #1116, #1118)
- The weekly check-in is ready for a "keep my weight steady" goal; choosing it in setup and Profile comes in the next release (#1051, #1057)
- Export my data from Settings as a zip, now including what's kept only on your phone (#1032, #1038, #1103, #1121)
- Add a food from photos of the package when a barcode isn't found (#1064, #1078)
- A per-lift setup note at each gym, such as seat height or pin position (#1007, #1018)
- A "left today" home-screen widget for protein or calories, and both widgets follow your wallpaper colours (#1022, #1124)
- Food log: move an item to another meal, copy one meal of a past day to today, and long meals open as one line (#1092, #1095, #1096)
- Filter recipes by the equipment you have, how long they keep and whether they freeze (#1050, #1105)
- Claude can go through your food preferences, change your weight goal, and plan or end breaks, each only if you allow it in Claude access, with every change listed under Changes by Claude with Undo (#1077, #1083, #1087, #1091, #1101, #1102, #1108, #1112, #1113)
- The gym-session card shows on the lock and cover screens (#943)

### Fixed

- Assisted lifts (like the assisted pull-up machine) treat the weight as help: no harder "warm-up" sets, a progress chart of help where less is stronger, "Help" labels, and Claude's tips take help off as you get stronger (#1125, #1126, #1127, #1145)
- With the eating-disorder setting on, the check-in never suggests eating less or a faster loss, and the steps target doesn't rise on its own (#1054, #1055, #1060)
- One weigh-in counts per day everywhere, and Progress says "Today's weigh-in" and confirms each save (#1052, #1137)
- "Do this again" keeps a bench-press swap and asks the rack question first (#1110)
- The session card shows on a secure lock screen (#1013)
- Lighter "eased" sets are never counted as a personal best (#1140)
- The export file is named with your local date (#1144)
- A confirmation isn't asked for when a drop set's weight is lower, as planned (#1045)
- The recovery hint says when Samsung Health shares no data (#936, #944)
- Smaller wording and screen-reader fixes (#931, #935, #1119, #1142)

## [1.9.4] - 2026-12-19

### Added

- Your units, everywhere: body weight, measurements, water, distances and gym lift weights follow your chosen system, and a new "Show both" setting adds the other unit alongside (#896, #904, #906, #926)
- Your preferences (units, Show both, gym-day layout and more) are saved to your account, so they follow you to a new phone (#894, #895)
- Settings has a steps target and a time zone row (#898)
- Share a month in review or a personal best as an image, without body weight or meals in it (#910, #923)
- Heart-rate zones after a cardio workout, when your watch recorded heart rate often enough (#929)
- 20 training plan templates with move-up rules, and 11 more lifts to choose from (#901, #902)
- Claude says each lift's weight in that lift's own unit during a live workout (#920, #928)
- Claude can read and change your usual meals and My foods (#887)
- A "Welcome back" after a break, and the check-in now says that logging most meals roughly matters most (#903, #907)

### Fixed

- Screen readers read cardio screens and weights in words ("beats per minute", "20 pounds") instead of reading out abbreviations and brackets (#917, #926, #930)
- One bad saved time in your preferences no longer drops your other preferences (#922)
- Time zone search works on the phone and finds zones by their current names (#916, #921)
- Food memory note dates use your own time zone (#892)
- Smaller follow-ups for units, food tools and note dates (#905)

## [1.9.3] - 2026-12-18

### Added

- Training plans on the phone. Your plan shows your active plan week by week and lets you switch plans, and Browse plans lets you start one from a template. Start on the gym day follows your active plan: its days, lifts, sets per week, rest and warm-ups. With no active plan, the gym day works as before. Building and editing plans is for the web app (#854, #855, #890)
- Log sets by voice during a plan workout; each set rests for the plan's time for that lift (#860)
- On a plan lift, the next-weight hint follows the plan's rep range and progression (#863)
- Saved plan workouts are named by their day and week (#871)
- When you log a food you've corrected before, Nokaru uses your numbers, scaled to the amount, and says "Using your numbers from <date>". Tap Use estimate to use the fresh estimate instead (#867, #877)
- Settings › Appearance & units and Settings › Check-in & progress gather settings that were scattered around the app (#869)
- Settings › Notifications holds your reminders and important notices; the water reminder is set there (#888)
- Settings › Gym has a Voice logging status row, GPS distance per activity type, and a way to turn the rest-end notification back on after "Not now" (#865, #880)

### Changed

- Swipe is now the default gym-day layout on the folded screen. If you chose List, you keep it (#885)

### Fixed

- A plan workout's review lists only that plan's lifts, not built-in ones as "Skipped" (#886)
- The theme you pick on the phone now syncs with the web (#864)
- The plan week buttons no longer jump on lighter weeks (#859)
- The "Full body with dumbbells" summary now says twice a week, matching its card (#897)
- A photo estimate is never lost because of a note this version can't read (#893)
- If you skip a lift by voice and then ask to add it back, Claude now says it's already in today's workout instead of wrongly saying it was added (#873)

## [1.9.2] - 2026-12-17

### Added

- A swipe layout for the gym day: one lift a page, with a progress strip, ‹ › buttons and a Wrap up page. Turn it on in Settings › Gym › Workout layout; List stays the default. It's for the folded screen; the unfolded screen keeps its two panes (#818)
- Changes Claude makes to the sets of a past workout now show in Changes by Claude, and you can undo them there (#826, #841, #842)
- If a past workout's sets changed somewhere else since you opened Edit sets, for example because Claude edited them, your save no longer writes over them. A card shows the newer sets and lets you edit again, keep yours or dismiss (#845, #846)
- Groundwork for training plans: plans you build sync to the phone. Following a plan on the gym day comes in a later update (#833, #838, #844, #851)

### Fixed

- Barbell lifts start at the empty bar and never go below it, and barbell warm-ups never drop below the bar or repeat it (#827)
- "Not sure" for a rack's safeties now shows as Not sure in your gym's equipment (#827)
- "Do this again" now repeats the workout as you did it: each set's variant (for example seated and lying leg curl in one slot), lifts you swapped in from the lift library such as barbell bench, and only the optional sets you ticked. A swapped-in lift also stays when you change gyms or mark another machine Not at this gym (#828, #831, #837, #839)
- Long lift names on the swipe buttons wrap instead of being cut off (#828)
- Claude can now see lifts from the lift library in your workout history and next session (#824)

## [1.9.1] - 2026-12-17

**Before you update:** open the app and let it sync. Edits to old workouts that are still waiting to send from 1.9.0 could put back weights this update changes.

### Changed

- Dumbbell weights now mean one dumbbell. On lifts where you hold two dumbbells, log the weight of one. Your earlier sets on those lifts were logged as the total of both, so this update halves them once to match.
- Every lift now says what its weight means: per dumbbell, with the bar, stack, plates only, or with the sled.

### Added

- Bench press is now a swap for chest press, under "From the lift library". Picking it asks about rack safeties first.
- Mix variants within a lift: do one set of seated leg curl and the next lying, using the "Done as" chips. Each variant remembers its own weights, and voice says the variant you're on.

### Fixed

- You can add sets past the plan's number, up to 10 a lift, and a quick double tap can't go past that.
- A warm-up set can't be turned into an extra working set past that limit.
- Voice's "Next" is now always the set it will log next, and "do later" moves on from the lift voice is on.
- Bench sets logged as dumbbell bench before bench press was a swap are moved to barbell bench at the weight logged, instead of being halved.
- Voice no longer changes a set you already logged on the phone.

## [1.9.0] - 2026-12-15

### Added

- Gym connector stops on 2027-01-14, 30 days after 1.9 (#801)
- Voice control part 2 on the phone (#792)
- The plan preview shows the kept lifts Start will add (#797)
- Tier note every caution or refer day; QA 1's repeat notes (#791)
- Voice control part 2 on the one connector (#780)
- Repeats bring added lifts; kept barbell lifts' tier note (#790)
- Coaching for added lifts; safeties gates read the gym now (#789)
- Keep an added lift, and kept lifts in every session (#787)
- Added lifts on the gym day, and the Add a lift row (#775)
- Side shoulders, forearms, lower back and calves (#769)
- Kept lifts store and Settings › Gym › Added lifts (#771)
- The Add a lift picker (#773)
- Added lifts in the session model (#768)
- Kept lifts, synced per user (#766)
- One connector: every tool listed, live tools on main (#765)
- Lift library catalogue content (#763)
- Claude access: per-area toggles from the server table (#762)
- Progress on the cover as tabs, one section at a time (#761)
- Added lifts in a session's slots (#756)
- MCP access levels are app toggles, with no ceiling (#755)
- Equipment families for the lift library (#753)
- Name gym sessions by plan day and week, not number (#750)
- Settings in sections, one short home and a screen each (#760)
- Turn off warm-up sets from the warm-up menu (#749)
- Profile screen behind the settings name card (#754)
- Recipes cover: header folds on scroll, only over-by rows (#747)
- Gym card first on the cover, Resume opens the session (#748)
- Lift catalogue in the exercise library generator (#744)
- Setup and sign-in: say what's missing, prefill the email (#746)
- Move's recent workout rows open their summary (#743)
- Log a weigh-in from today's weight chip (#739)
- Recent workouts on move, every kind, tappable (#738)
- Cooking for 1 or 2 on the recipe page (#735)
- A summary page for every walk, run, ride and import (#737)
- Write finished gym sessions to Health Connect (#730)
- Push-up surface always on, no env flag (#725)
- Record dates within a year (held until 1.8 is installed) (#245)
- Water and recipe writes on the connector, one draft-E (#578)

### Fixed

- Voice weight moves the card; voice skip reads Skipped today (#800)
- Applied voice skips keep counting toward end_workout (#799)
- Preview orders kept lifts as the gym day; titles keep reps (#798)
- End_workout counts held lifts; pin #780's voice mutants (#793)
- A repeat leaves out lifts it didn't do; header counts all (#794)
- A safeties downgrade mid-session gates the picker at once (#785)
- Picking a Progress tab stops the log weight focus retries (#786)
- Log weight's keyboard opens on a cold launch every time (#782)
- One set reads "1 set" in This week's sets; empty-map test (#783)
- No keyboard on every return to Weight after a shortcut (#779)
- Ready-for-qa runs server Jest with an empty ENV_PATH (#781)
- Labelled fixed stop-signs button, reps buttons name the lift (#752)
- Log weight refocuses every time; tab row keeps tab in view (#774)
- Kept lifts refuse plan lifts and fail closed without owner (#772)
- One-connector follow-ups from QA 3 on #765 (#770)
- Claude access: gym connector card name; one TalkBack Cancel (#764)
- Gym title wraps and Busy keeps its label at large text (#751)
- Back sits top left on every pushed screen (#759)
- Today at large text, water toast, send, kcal once, steps (#758)
- Weigh-in sheet guard frees on any failure; synthetic example (#745)
- Promote-merge says to wait for a pending status; lock nits (#742)
- Build-info's .git walk honours GIT_CEILING_DIRECTORIES (#741)
- Build-qa and ready-for-qa take the shared heavy-job lock (#740)
- One Android build at a time, capped at 8 GB (#736)
- Gym day's finish is now end workout, out from under the card (#732)
- An off gym-write switch never keeps its onSince (#731)
- The push-up row names the surface Claude set (#720)

## [1.8.0] - 2026-12-05

### Added

- Recipe library: browse about 175 breakfasts, lunches, dinners, snacks and meal-prep recipes, with search, filters, sort and how often you've made each. The list loads as you scroll (#593, #603, #607, #615, #617, #628, #629, #630, #632, #634, #653, #661, #665, #675).
- Log a recipe, or use it in Fill, from a compact bar and a sheet. On the inner screen, a recipe's ingredients sit beside its steps (#621, #656).
- Recent meals in the meal box: tap one to log it again (#647).
- Muscles worked: the gym session review shows the muscles you trained on a body figure, male or female as you choose in Settings (#592).
- Music buttons on gym screens: turn them on in Settings to play, pause and skip what you're listening to, with no extra permission (#604).
- "Log as planned" on the rest notification ticks the set without opening the app; the gym day then tells you, with Undo (#637).
- Desk break on Move: a short walk, then optional extras. Once the readiness check clears you, the extras include an incline push-up ladder (#636, #689).
- Optional core and stretch extras on gym days and on Move (#624).
- A light buzz when you tick a working set. It follows the vibrate switch in Settings › Gym and Android's touch feedback setting (#655).
- Month in review on Progress (#684).
- Your usual bedtime, or one you set, in the check-in (#690).
- Edit your protein target in Settings (#676).
- Claude access has a Recipes row, so Claude can find and read the library's recipes and your own (#627, #635, #645).
- Changes by Claude is ready to list water Claude logs, with Undo, once the server supports it (#584).

### Changed

- On the cover screen, Progress has section chips and Today's meal box comes right after the numbers (#641, #644).
- Move uses two panes on the inner screen (#649).
- The gym's confirmations use the app's own sheet, Undo messages stay for 10 seconds, and Back on an imported recipe asks before leaving (#638, #648, #664, #668).
- A short line says why before workout-related permission requests (#640).
- Newly added recipes give protein powder per scoop in their summaries (#619, #622, #652).
- History lets you add entries for the last 365 days only (#258).

### Fixed

- Gym day fixes: it moves on after your working sets, and starting and discarding a session behave as expected (#620).
- The recovery hint reads every night from watches that record heart-rate variability often (#658).
- A deleted entry no longer flashes back as its Undo ends, on Today, History, Usuals and Foods (#660).
- Changes by Claude refreshes after an Undo (#666).
- The first launch asks you to sign in, never "session expired" or "welcome back" (#639).
- A recipe load error doesn't assume you're offline (#618).
- No doubled leftover chip name, and Fill's search says when nothing matches (#663).

### Security

- Security hardening (#590, #709).

## [1.7.0] - 2026-12-03

### Added

- Log gym sets by voice: with the separate "Nokaru gym" connector, tell Claude when you finish a set and the app fills it in. Each voice change is listed in Changes by Claude; untick a set in the app to take it back. Turning sharing off stops it (#545, #555, #556, #562).
- A recovery hint, if you turn it on: after a rough night by your resting heart rate and HRV, Today and the gym day offer "Go lighter today", which takes a set off each lift for that day only. The plan stays as it is (#493, #582).
- Updated targets: an "Update my targets?" card offers new calorie and protein targets worked out from your profile (#539).
- Choose a daily step ceiling in Settings, 8,000 by default (#550, #565).
- Under Today's calories, your average over the past 7 days next to your target, once you've logged at least 3 of those days (#567).
- When an estimate had to guess an item's amount, the app asks "About how much?" (Small, Medium, Large or type it) to refine it (#561, #563).
- Workouts from a watch that records only total calories now show their calories (#551).
- Barcode scanning: on a server with barcode lookup turned on, scan a packaged food to look it up at Open Food Facts. 1.6 apps show it too (#406, #412, #416).

### Changed

- Your weight trend uses each day's first weigh-in, and handles gaps between weigh-ins more fairly (#537).
- Once your trend reaches your goal weight, the check-in stops suggesting cuts or more steps (#540).
- Reminders: at most 3 a day, one per window (morning, afternoon, evening), with quiet hours from 21:30 to 07:00 by default. New optional weigh-in and gym-day reminders (#501).
- Clearer water and steps wording (#536).
- Progress charts read better with TalkBack (#527).

### Fixed

- Cover screen: rows you edit stay in view, the gym day sits clear of the bars, and the log-food shortcut works (#564).
- Opening a gym day scrolls just enough to show your current set (#582).
- Settings targets update straight after offline changes sync (#580).
- Voice weights can't get stuck searching plate combinations (#569).
- Food screens no longer write what you typed into error logs (#581).

## [1.6.0] - 2026-12-03

### Added

- **GPS distance for outdoor workouts.** Track a walk or run with your phone's location, only while that workout is open, with live pace (#413).
- **Weigh-ins from a smart scale.** Weigh-ins from Health Connect appear in your weight history; you pick which app's readings to use (#426, #446, #448).
- **Sleep in the check-in.** Your recent nights' sleep from Health Connect shows as one line in the weekly check-in (#450, #453, #460).
- **How hard was it?** Rate a gym session's effort on the review; History shows it, and Progress shows your weekly effort (#449, #452, #484).
- **Import a recipe.** From a photo of a printed recipe, or by pasting a link to a recipe page (#455, #456, #458, #462, #464, #477, #506, #543).
- **Sets per muscle.** This week's working sets for each muscle group on Progress, with a body map (#461, #463, #474).
- **Body measurements.** Log waist and other measurements on Progress and in the check-in (#467, #468, #469).
- **Progress photos.** Take them in Nokaru's own camera view or pick them; they stay on your phone (#475, #485).
- **Warm-up sets** with their own lighter weight before your working sets (#466).
- **Do this again.** Repeat a past gym session's lifts without moving your 12-week plan (#471, #472, #482, #486, #504).
- **A weight for every set.** Each set, warm-up included, has its own weight, with "Use for the sets after this" (#509).
- **Fix a saved session.** Correct the weights, reps and done sets of a finished workout from its review (#544).

### Fixed

- The widget's actions work on the first tap after an app update (#502).
- Bottom buttons stay above the navigation bar on the cover screen (#534).
- Smaller fixes to the recipe import screen offline and the sets-per-muscle info sheet (#474, #543).

### Security

- Server hardening for recipe links and repeated requests (#479, #500).

## [1.5.0] - 2026-12-02

### Added

- **Log a meal from the receipt.** Take a photo of an order receipt, including notes like "no onions", and Nokaru estimates the meal (#396, #398, #372).
- **Say your meal.** Tap the mic in the log box and speak. Recognition runs on your phone only, on Android 13 and later when the speech model is installed (#390).
- **My recipes.** Create and edit your own recipes; Nokaru estimates calories and protein per serving (#375, #382, #392, #399).
- **Fill what's left today.** On Recipes, pick up to five foods, usuals or recipes and Nokaru sizes the portions to fill today's calories and protein, protein first (#421).
- **Log again or copy a day.** Log a past meal again today, or copy a whole day (#387).
- **Quick-log widget.** Add it to your home screen: Log meal opens the log box ready to type, Weigh in and + Water open Today, and Start workout opens Move (#395, #439).
- **Plates on plate-loaded machines.** Set up your gym's plates and sled weight; Nokaru shows what to load (#377, #391, #393, #402).
- **Heart rate on gym sets.** With a heart-rate strap connected to Health Connect, each set and session shows your heart rate (#352, #356, #357, #358).
- **Estimated one-rep max** line on lift charts (#386).
- **This month** calendar on Progress: days with a workout, other activity, food or check-in, with no streaks or "missed" days (#434).

### Fixed

- The widget's first tap after an update opens the app, and its buttons stay at least 48 dp at the largest text size (#439).
- Log meal and Log food put the cursor in the log box after a cold start (#418).
- Today's "Start a workout" row counts your profile's day, not the phone's (#435).
- New features turn on right after an upgrade, without a restart (#355).
- A meal or photo meal saved again after losing signal is never duplicated or lost (#394, #401).
- The plate editor's sled field scrolls and stays above the keyboard at large text, and its setting clears on sign-out (#410).
- Smaller fixes to Today's next-session line, workout minutes and recipe favourites (#351, #354, #369).

### Security

- Server hardening, including keeping Health Connect weights private to Claude unless you allow that area (#361, #363, #423).

## [1.4.0] - 2026-12-01

Recipes to help you decide what to eat, and quick workouts for walks, runs and rides, with heart rate and calories from your band. Install it over 1.3.0; your data is kept.

### Recipes
- **A recipe library** on the Recipes tab, next to My usuals: simple high-protein recipes with calories, protein and prep time, filtered by meal or by quick, meal-prep and protein-powder (#346)
- **Fits today:** recipes sorted by what fits the calories and protein you have left today, showing "fits" or how far over each one goes (#346)
- **I made this:** pick the servings and log it with the recipe's exact numbers, no estimate. The meal follows the time of day, and you can change it before saving (#346)
- **Favorites:** star a recipe and up to 3 favorites show as one-tap chips on Today, with Undo. Hide recipes you don't like with "Not for me", and bring them back in Settings (#350)

### Workouts
- **Start a workout** from Today or Move: walk, run, ride, hike, elliptical, row, swim, yoga or other (#343)
- **A live timer** sized for the folded screen, with Pause and hold-to-finish. It keeps going with the screen off and shows a notification while it runs (#343)
- **A summary** when you finish: moving time, an optional distance, how it felt, and a note (#343)
- **Heart rate, calories and distance from Health Connect** fill in after your band or watch syncs, labelled with the app they came from, e.g. "from Zepp" (#344)
- **Import workouts other apps record**, like Zepp or Samsung Health. If one overlaps a workout you started in Nokaru, they're merged, not counted twice (#349)
- Workouts show in History, as Active minutes on Progress, in the weekly check-in, and on Today (#348)
- Health Connect permissions are each optional and asked the first time you use them

### Fixed
- A change-email approval link can only be used once, even if tapped twice at the same moment (#339)

### Security
- Sign-in attempt limits now survive server updates (#341)

**Install:** download `nokaru-1.4.0.apk`, check it against `nokaru-1.4.0.apk.sha256`, and install it over 1.3.0.
**Signing certificate SHA-256:** `80:09:DD:05:B7:D6:6B:24:AE:ED:27:38:04:A0:C2:85:D1:44:62:0E:A5:F7:43:55:94:56:9B:30:09:42:D3:5B`

## [1.3.0] - 2026-12-01

A big one: easier gym days on the folded screen, much finer control over food, water tracking, and Claude can now log for you if you allow it. Install it over 1.2.x; your data is kept.

### Gym
- **One exercise at a time** on the folded screen: just the current lift and an "Up next" line, which opens the full list. It's on by default; turn it off in Settings (#325, #326)
- **Start any exercise now**, or mark one busy and do it later (#217)
- **Preview the plan** before you start (#266)
- **A session review** after you finish, also reachable from History, with a "next time" line and personal best badges (#216, #235, #232)
- **A lift chart** on Progress (#231)
- Take 15 s off the rest timer, as well as adding 30 s (#305)
- Weights move in the plate step you use (e.g. 5 lb) and start at the suggested weight (#210, #221)
- Every exercise links to a web image search, in place of pictures (#225, #243)
- Your next session, and today's session, show on Today (#282, #297)
- If your readiness answers held back increases, Move offers a quick recheck after 14 days (#302)
- Many layout fixes for the folded screen and large text (#253, #288, #320)

### Food
- **Log a meal from a photo**, reviewed before you save. The estimate shows a range (#300, #291)
- **Photograph a nutrition label** to fill in its numbers, or use a label's numbers for a meal (#277, #219)
- **My foods:** save foods with their label nutrients (carbs, fat, sugar, fibre, sodium) and add them to a meal by servings (#278, #289, #294, #327)
- **Fix a meal** with a short correction, change an item's amount, or remove an item (#233, #254, #268)
- **Amount eaten:** say you ate less or more than the meal (#261)
- **Leftovers:** save the rest of a meal for later (#263)
- **My usuals** on the Recipes tab (#239)
- **Nutrition details** by day, week and month (#281)
- A photo meal shows its photo on its detail page (#316)
- Queue a meal photo while offline; it's estimated when you're back online (#312)

### Water
- Log water on Today with your own containers, set a daily goal, and get an optional reminder every 2 hours (#240, #296, #252)
- Water shows on Progress, the weekly check-in, and each History day (#274, #276, #280)

### Claude
- **Claude can log for you, if you allow it.** Choose none, read or write for each area, or use a quick preset. Raising access asks for your password or two-step code. Every change Claude makes is listed in the app with an undo (#256, #262, #265)
- Claude now sees your protein goal and your steps (#248)

### Account and other
- Set up two-step sign-in in the app, and change your password (#173)
- Steps on Progress against your step target (#275)
- Opt-in notification for important notices (#140)
- Links from emails open in the app (#175, #178, #180)

### Fixed
- Removed foods stay removed when a meal is re-estimated (#269)
- The keyboard no longer covers the field you're typing in (#166, #186, #260)
- Gym and check-in dates follow your profile's time zone (#259, #264)
- Better TalkBack support for sheets, check-ins and the Back button (#183, #187, #189, #190)
- Upgrading from 1.2.x re-syncs your data once, so leftovers and photos show correctly (#306)

### Security
- Security hardening across the app and server (#156, #177, #179, #270, #301, #324)

**Install:** download `nokaru-1.3.0.apk`, check it against `nokaru-1.3.0.apk.sha256`, and install it over 1.2.x.
**Signing certificate SHA-256:** `80:09:DD:05:B7:D6:6B:24:AE:ED:27:38:04:A0:C2:85:D1:44:62:0E:A5:F7:43:55:94:56:9B:30:09:42:D3:5B`

## [1.2.1] - 2026-11-30

Fixes 1.2.0 closing straight away when you open it. Install it over 1.2.0; your data is kept.

### Fixed
- Nokaru no longer closes immediately on launch. The release build was dropping a piece of Android's background-task system that the app needs at start-up (#192)

**Install:** download `nokaru-1.2.1.apk`, check it against `nokaru-1.2.1.apk.sha256`, and install it over 1.2.0.
**Signing certificate SHA-256:** `80:09:DD:05:B7:D6:6B:24:AE:ED:27:38:04:A0:C2:85:D1:44:62:0E:A5:F7:43:55:94:56:9B:30:09:42:D3:5B`

## [1.2.0] - 2026-11-30

A big gym-day cleanup, your history and progress, and a lot of accessibility work. It installs over 1.1.0 and keeps your data.

### Added
- History of past days: look back day by day and add anything you forgot to log (#106)
- Progress: a weight trend chart, a milestone staircase that remembers your best so far, and a rough goal date (#108)
- Mark a day off straight from Today (#101)
- Optional reminders: an evening nudge if nothing is logged, and a Monday check-in reminder. Off until you turn them on (#114, #150)
- App shortcuts: long-press the Nokaru icon to jump straight in (#118, #133)
- Settings › Claude access: see the apps you've connected, disconnect one or all of them, or turn sharing off (#126)
- Notices from the server appear as a calm banner on Today and in About › Notices (#122)
- If the server needs a newer app, you'll see a gentle "Update available". It's never forced (#124)
- The weekly check-in can suggest a steps target change, only when you've been hitting your current one, and offers work offline (#95, #103, #104)

### Changed
- Gym day is much shorter: compact set rows, setup details behind a tap, one exercise open at a time, and a slim rest bar that keeps the big countdown. On the inner screen it's two panes with Finish always in view (#130, #143, #148)
- The calorie target is kept inside safe limits, with clearer health wording (#104)
- Large text and TalkBack work better across the app: far less cut off at 200% text, clearer input edges, sheets that keep TalkBack focus, and better spoken labels (#141, #144, #145, #146, #147, #149, #152, #155)
- Sign-in, verification and account emails have a new, clearer design (#119, #128)

### Fixed
- Starting or ending a rest no longer moves the list under your finger (#158)
- TalkBack names the machine you're actually using after a swap (#143)
- Two phones saving the same day off, weight or check-in no longer create duplicates (#84)
- The steps card no longer claims a target change that wasn't applied (#139)
- Reminders are cleared whenever you're signed out (#150)

### Security
- Sign-in only offers authenticator-app two-step codes, never emailed ones (#105, #125, #138)
- Limits on how many account emails can be sent to one address, and per day (#116)
- Emailed sign-in codes can't create new accounts (#154)
- The server no longer stores session IP addresses, and expired sessions are removed (#102)

**Install:** download `nokaru-1.2.0.apk`, check it against `nokaru-1.2.0.apk.sha256`, and install it over 1.1.0.
**Signing certificate SHA-256:** `80:09:DD:05:B7:D6:6B:24:AE:ED:27:38:04:A0:C2:85:D1:44:62:0E:A5:F7:43:55:94:56:9B:30:09:42:D3:5B`

[1.9.6]: https://github.com/derrickmehaffy/nokaru/compare/v1.9.5...v1.9.6
[1.9.5]: https://github.com/derrickmehaffy/nokaru/compare/v1.9.4...v1.9.5
[1.9.4]: https://github.com/derrickmehaffy/nokaru/compare/v1.9.3...v1.9.4
[1.9.3]: https://github.com/derrickmehaffy/nokaru/compare/v1.9.2...v1.9.3
[1.9.2]: https://github.com/derrickmehaffy/nokaru/compare/v1.9.1...v1.9.2
[1.9.1]: https://github.com/derrickmehaffy/nokaru/compare/v1.9.0...v1.9.1
[1.9.0]: https://github.com/derrickmehaffy/nokaru/compare/v1.8.0...v1.9.0
[1.8.0]: https://github.com/derrickmehaffy/nokaru/compare/v1.7.0...v1.8.0
[1.7.0]: https://github.com/derrickmehaffy/nokaru/compare/v1.6.0...v1.7.0
[1.6.0]: https://github.com/derrickmehaffy/nokaru/compare/v1.5.0...v1.6.0
[1.5.0]: https://github.com/derrickmehaffy/nokaru/compare/v1.4.0...v1.5.0
[1.4.0]: https://github.com/derrickmehaffy/nokaru/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/derrickmehaffy/nokaru/compare/v1.2.1...v1.3.0
[1.2.1]: https://github.com/derrickmehaffy/nokaru/compare/v1.2.0...v1.2.1
[1.2.0]: https://github.com/derrickmehaffy/nokaru/compare/v1.1.0...v1.2.0
