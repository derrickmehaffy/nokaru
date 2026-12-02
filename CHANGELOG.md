# Changelog

All notable changes to the Nokaru Android app are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.5.0] - 2026-12-02

### Added

- Sleep night and session effort schemas (#436)
- Consistency calendar on progress (#434)
- Fill what's left today, sized protein first (#421)
- Barcode lookup at open food facts (foods-barcode.md) (#416)
- Barcode follow-ups: add the rest, data sources, barcode on foods (#412)
- Barcode lookup schemas and my-foods barcode fields (#407)
- Quick-log widget for home and cover screens (#395)
- Local-env.sh writes a fresh dev-only server/.env (#405)
- Store activity distanceSource (gps distance) (#403)
- Scan a barcode and look the food up, behind barcodeLookup (#406)
- Plate editor in the gym equipment screen (#402)
- Receipt photos: mode=receipt, photoKind, receiptPhoto (#396)
- Log a meal from a photo of the order receipt (#398)
- Activity distanceSource schema (gps distance) (#397)
- Voice logging into the log box, on-device only (#390)
- My recipes, create and edit your own recipes (#392)
- Log a meal again today, or copy a past day to today (#387)
- Plate math for plate-loaded gym machines (#391)
- Store gym plates with their rules (gymPlates) (#393)
- User recipes with the estimator (#382)
- Receipt photo schemas and identifier stripping (#372)
- Estimated 1rm line on lift charts (#386)
- Gym plates schema (#377)
- User recipe schemas (#375)
- Qa seed scripts for device passes (#376)
- App-config announces gymHrPatch (#358)
- Heart-rate patches on gym sessions (#356)
- Heart rate on gym sets, sessions and cardio blocks (#352)

### Fixed

- Widget first tap after update, 48 dp buttons, no refocus (#439)
- No user-recipes requests to a server without userRecipes (#437)
- Start-a-workout row counts the profile's day (#435)
- Local-env.sh reads dotenv keys and sets OFF_FAKE (#433)
- Log meal focuses on a cold start; weigh-in label (#418)
- Rate limits read the time under the lock (#429)
- Keep the emulator boot lock out of the emulator and adb server (#420)
- Local-env.sh empty values pass shellcheck (#408)
- A retried photo create never gets a 409 without its row (#401)
- Recipe servings rescale one unsent value; injection test (#399)
- A retried meal create never gets a 409 without its row (#394)
- Qa seed defaults to port 1337 and flags tz-split (#379)
- Fit Today's next-session line by measuring it (#369)
- Gym heart rate goes up as a patch, never the whole sets (#357)
- Read the app config again right after an upgrade (#355)
- Today's workout minutes round once; one copy of app names (#354)
- Favorite recipe chips show the star as an icon (#351)

### Security

- Security hardening (#423)
- Security hardening (#410)
- Security hardening (#363)
- Security hardening (#361)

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

[1.5.0]: https://github.com/derrickmehaffy/nokaru/compare/v1.4.0...v1.5.0
[1.4.0]: https://github.com/derrickmehaffy/nokaru/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/derrickmehaffy/nokaru/compare/v1.2.1...v1.3.0
[1.2.1]: https://github.com/derrickmehaffy/nokaru/compare/v1.2.0...v1.2.1
[1.2.0]: https://github.com/derrickmehaffy/nokaru/compare/v1.1.0...v1.2.0
