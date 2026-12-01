# Changelog

All notable changes to the Nokaru Android app are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.3.0] - 2026-12-01

### Added

- Add a food from My foods to a meal (#327)
- A photo meal's detail shows its photo and the +20% note (#316)
- Queue a meal photo offline, estimated when it syncs (#312)
- Meal items carry my foods' nutrients, scaled like the server (#319)
- Add a food to My foods from a label photo (#294)
- One exercise at a time is on by default (#326)
- My foods list, add and edit, behind myFoods (#289)
- One exercise at a time on the cover screen (#325)
- Take 15 s off the rest (#305)
- Per-area claude access with presets and step-up (#256)
- Dev-only fixtures for cover-screen screenshots (#317)
- Recheck how you feel after 14 days (#302)
- My foods and label nutrients (#278)
- Today's gym session row on Today (#297)
- Next gym session on Today (#282)
- Connector write tools, change log, caps and undo (#265)
- Calibrate meal-photo calories, with a range (#291)
- Log a meal from a photo, reviewed before saving (#300)
- The water goal follows the owner, on the profile (#296)
- Per-user monthly AI cap (#287)
- Optional water goal on the profile (#286)
- Nutrition details by day, week and month (#281)
- Photograph a nutrition label to fill its numbers (#277)
- AI_FAKE canned estimates for local runs and e2e (#283)
- History day shows its water, with a tap to its drinks (#280)
- Steps on progress, 7 and 30 days with the step target (#275)
- Weekly check-in shows the week's average water (#276)
- Water on progress, 7 and 30 days against the goal (#274)
- Save the rest of a meal as a leftover (#263)
- Gym plan preview before start (#266)
- Change connector areas in the app, with step-up for raises (#262)
- My usuals on the recipes tab (#239)
- Optional water reminder, every 2 hours (#252)
- Amount eaten, less or more than the meal (#261)
- Water intake on today, with my containers (#240)
- Connector grants get per-area levels and consent (#257)
- Fix a meal with a short correction (#233)
- Leftovers on saved meals (#234)
- Water entries, one drink each, capped per day (#237)
- Rescale an item when its portion changes (#254)
- Connector names the protein goal and floor, shows steps (#248)
- Workout slot outcomes and something-hurt fields (#229)
- Next time line in the session review (#235)
- Use label numbers for a meal (#219)
- Image search link on the warm-up, finisher and incline walk (#243)
- Personal best badge in history and the session review (#232)
- Lift chart on progress (#231)
- Meal correction re-estimate, item amounts, fixed rows (#222)
- Image search link in place of exercise pictures (#225)
- Saved-meal useCount and lastUsedAt for My usuals (#215)
- Start any gym exercise now, busy one later (#217)
- Saved-meal totals follow items; cap at 200 per owner (#213)
- Read-only gym session review after finish and from history (#216)
- Connector address from the server (#202)
- Connector address in app-config (#203)
- Important notices as a notification, opt-in (#140)
- Tell the app how long a two-step lockout lasts (#176)
- Page for links that open in the app (#175)
- Two-step sign-in and change password (#173)
- Nokaru admin notices page (N5) (#162)
- Estimate details for developer options (#165)
- Recipes marked not for me on the profile (#164)
- Account emails use the site's templates (#163)
- Nokaru admin account tools (N4) (#159)
- Nokaru admin stats page and 5xx counter (N3) (#151)

### Fixed

- Exact per-serving values on a new label row (#328)
- Gym and Today follow-ups for 1.3.0 (#320)
- Never cache a meal photo (#324)
- Photo review hides +20% once edited; re-pull new columns (#306)
- A food removed from a meal stays removed on re-estimate (#269)
- Remove an item from a meal (#268)
- A saved water goal is sent at once when online (#303)
- Encode the photo note like every user text in the prompt (#301)
- A phone's own steps re-total may lower its day (#298)
- Gym quick wins for the cover screen (#288)
- Undo toast timeout per toast; leftover rest names (#279)
- The day's drinks list names the full date (#285)
- Only the settings PATCH can reach the step-up endpoint (#270)
- Compile with Strapi's generated types present (#284)
- Deleting a leftover's meal brings the leftover back (#272)
- Check-ins use the profile's day (#264)
- Cover-screen gym day layout (#253)
- Keep the focused field above the keyboard (#260)
- Gym dates use the profile's time zone (#259)
- Review and lift chart nits from qa (#250)
- Clearing a meal's label makes it manual (#251)
- Tidy the Today meal composer into one row (#242)
- Decode echoed &amp; &lt; &gt; in model item text (#244)
- Estimator prompt encodes &, < and > in user text (#226)
- Start the gym day at the suggested weight (#221)
- Session review says bw only for bodyweight moves (#227)
- A re-estimate runs once per trigger (#214)
- Gym weight steps snap to the plate increment (#210)
- No address promised when the connector is off (#207)
- Enforce the proxy hop count at boot (#200)
- Connector pages send same-origin referrer policy (#204)
- Connector address under /api/fitness (#198)
- Connector at /api/fitness, URL from Cloud's default domain (#197)
- No server preselected when none is set (#196)
- Dev builds never default to the live server (#195)
- Keep WorkManager's database through R8 (#192)
- Check-in options and if-then input get a 3:1 edge (#190)
- Check-in stats with no data name themselves to TalkBack (#189)
- Back closes only the top sheet (#187)
- Chain and keep the turn off fields in view (#186)
- Read apksigner's build-tools 37 signer format (#185)
- Sheets are modal for TalkBack by default (#183)
- Pass the release signing secrets to the publish build (#184)
- Show an added optional set on the gym row (#181)
- Protect two-step secrets on screen and clipboard (#177)
- New-address email links work only in the app (#180)
- Send app-only email links to the open-in-app page (#178)
- Estimate-info gives 404 for a deleted meal (#170)
- Change-email approval links work once (#172)
- Keep the next set and weight field in view (#166)
- Ask before ending a notice (#171)
- Honest admin audit status (#169)
- Admin stats indexes on fresh databases; wider link lint (#161)

### Security

- Security hardening (#179)
- Security hardening (#156)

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

[1.3.0]: https://github.com/derrickmehaffy/nokaru/compare/v1.2.1...v1.3.0
[1.2.1]: https://github.com/derrickmehaffy/nokaru/compare/v1.2.0...v1.2.1
[1.2.0]: https://github.com/derrickmehaffy/nokaru/compare/v1.1.0...v1.2.0
