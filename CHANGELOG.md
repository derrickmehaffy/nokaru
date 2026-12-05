# Changelog

All notable changes to the Nokaru Android app are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.8.0] - 2026-12-05

### Added

- Recipes ranked by your food answers (food profile B) (#710)
- Sync the push-up rung with the server behind its flag (#699)
- Food profile questions, hidden until the server flag (#707)
- Push-up rung on the profile and connector, behind a flag (#704)
- Changes by claude lists water, with undo (#584)
- A setting that hides food suggestions (#601)
- Usual bedtime and a bedtime you set, in the check-in (#690)
- Incline push-up ladder on the desk break (#689)
- Build log lists the fingerprinted files (#686)
- Month in review on progress (#684)
- The gym's confirms ask in the app's own sheet (#668)
- Recipes up to write in claude access, behind mcpRecipes (#680)
- Claude access recipes row, when the server has the area (#645)
- Golden photo eval — open-licence set and results (#22)
- History adds only to the last 365 days (#258)
- Editable protein target in settings (#676)
- Food profile type and endpoints, off until privacy is live (#673)
- 10 dinners, lunches and snacks (batch 12) (#675)
- 15 breakfasts, snacks and dinners (batch 11) (#665)
- Discard an imported recipe from the app's own sheet (#664)
- Changes by claude lists recipe edits with undo (#662)
- 12 breakfasts, snacks and quick dinners (batch 10) (#661)
- Added by claude badge on your own recipes (#659)
- 13 breakfasts, snacks and meal-prep recipes (batch 9) (#653)
- Two panes for Move on the inner screen (#649)
- Per-scoop protein powder wording in recipe summaries (#652)
- Recipe ingredients beside the steps on the inner screen (#656)
- Recent meals in the meal box, one tap to log again (#647)
- A light haptic when you tick a working set (#655)
- 10 s Undo toasts; Back on an imported recipe asks first (#648)
- Progress section chips on the cover (#641)
- The meal box right after the numbers on Today's cover (#644)
- 12 quick dinners (batch 8) for the recipe library (#634)
- Find_recipes leaves out the user's hidden recipes (#635)
- Confirm token for Claude's deletes and overwrites (#633)
- 10 s gym undo toasts, and #636/#637 test follow-ups (#638)
- A "log as planned" action on the rest notification (#637)
- Desk break on Move, a short walk then optional extras (#636)
- 13 breakfasts and snacks for the recipe library (#632)
- Recipes connector area with find_recipes and get_recipe (#627)
- 12 meal-prep recipes for the recipe library (#630)
- Recipes browse with search, filters, sort and made count (#629)
- 12 quick dinners for the recipe library (#628)
- Optional core and stretch extra on gym days and Move (#624)
- Use generic protein powder wording in seeded recipes (#619)
- Use generic protein powder wording in the recipe library (#622)
- Log a recipe or Fill through a compact bar and a sheet (#621)
- 13 snacks for the recipe library (#617)
- 13 lunches for the recipe library (#615)
- Recipe library read in pages, list rendered as you scroll (#603)
- 13 breakfasts for the recipe library (#607)
- Music buttons on gym screens (media keys, no permission) (#604)
- Source fingerprint in /api/health (#597)
- 12 more dinners for the recipe library (#593)
- Muscles worked in the gym session review (P5) (#592)
- Seed recipes added to recipes.json after first boot (#591)

### Fixed

- Auth, changes and today log the error's kind, not the error (#709)
- Food suggestions setting is a switch, without the hide icon (#706)
- A failed bedtime save never crashes the check-in (#701)
- Fingerprint skips Cloud's files; health parts behind a flag (#696)
- The recovery hint reads every night of a dense HRV writer (#658)
- Changes by claude re-reads rows after an undo (#666)
- A deleted row no longer flashes back as its Undo ends (#660)
- No doubled leftover chip name; fill search says no match (#663)
- Walk reason card eases shut; empty progress sections hide chip (#654)
- Room above and below a two-line recent meal chip (#657)
- One line on why before a permission sheet, none from past data (#640)
- First run says sign in, never session expired or welcome back (#639)
- Reset recipe browse on account switch; pin filter footer (#643)
- Gym day moves on after working sets; ask at Start; Discard (#620)
- Log sheets' confirm sits above the tab-bar spot (#623)
- Recipe load errors don't assume the phone is offline (#618)
- A partly loaded recipe library says so (#616)
- Muscle map polish: 3:1 secondary tone and list wrapping (#612)
- The connector profile reader is an allow-list (#590)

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

[1.8.0]: https://github.com/derrickmehaffy/nokaru/compare/v1.7.0...v1.8.0
[1.7.0]: https://github.com/derrickmehaffy/nokaru/compare/v1.6.0...v1.7.0
[1.6.0]: https://github.com/derrickmehaffy/nokaru/compare/v1.5.0...v1.6.0
[1.5.0]: https://github.com/derrickmehaffy/nokaru/compare/v1.4.0...v1.5.0
[1.4.0]: https://github.com/derrickmehaffy/nokaru/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/derrickmehaffy/nokaru/compare/v1.2.1...v1.3.0
[1.2.1]: https://github.com/derrickmehaffy/nokaru/compare/v1.2.0...v1.2.1
[1.2.0]: https://github.com/derrickmehaffy/nokaru/compare/v1.1.0...v1.2.0
