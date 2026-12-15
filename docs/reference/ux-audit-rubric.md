# UI/UX audit rubric and benchmark (before 1.8)

**The question:** before 1.8, the owner wants a UI/UX deep dive. This doc covers:
- what Android, Material 3 and WCAG guidance applies to Nokaru;
- how comparable nutrition and fitness apps organise logging, navigation and settings;
- a rubric QA can score our screens against;
- how the Recipes screen should browse 150+ recipes (§6).

QA 2's screen captures (kept private in `docs/research/ux-audit/screens/`) are scored against this rubric. The PM then combines both into the ranked findings report for the owner.

**The short answer:**
- **Score every screen against 50 checks in 9 groups** (§2, plus recipe browsing in §6):
  - navigation;
  - fold and continuity;
  - targets and reach;
  - type;
  - colour and dark theme;
  - TalkBack;
  - entry speed and feedback;
  - tone;
  - recipe browsing.
- **Test the cover screen first:** folded, one hand, dark theme, then at 200% text and with TalkBack. Then test unfolded.
- **Time seven common tasks in taps** (§3) and compare them with the targets drawn from the benchmark.
- **The benchmark's main lessons** (§4):
  - one obvious log entry point;
  - history that predicts the next entry;
  - copy and repeat;
  - a gym set logged in about two taps (pre-filled from last time, one tick that starts the rest timer);
  - a remembered "left / eaten" toggle;
  - neutral colours when over a target.
- **What to avoid:**
  - paywalled basics;
  - redesigns that hide the dense view;
  - red "over" shaming;
  - a feed as the home tab;
  - too many competing entry points on a small screen.
- **Two things already stand out from the code** (§5), for QA to confirm on device:
  - about 104 places outside tests cap text scaling;
  - the app has no haptics.

Checked 2026-12-03. Labels:
- **guideline:** official platform or standard (developer.android.com, W3C WCAG 2.2).
- **vendor-doc:** a vendor's own docs, help centre or blog (Samsung, React Native, the benchmarked apps).
- **store-listing:** a Google Play or App Store page.
- **review:** press or an independent reviewer.
- **community:** forums, Trustpilot, blogs.
- **internal:** Nokaru code or docs on main.
- **inference:** our own reasoning.
- **not collected:** blocked, login-only, or not found.

This is a design rubric, not health advice. Wording checks follow [health-copy.md](health-copy.md).

## 1. How to score

### Setup

Test in this order. Each pass is a separate column in QA's sheet.
1. **Cover screen**, folded, portrait, dark theme, default text size, one hand (thumb only).
2. **Cover screen at 200% text:** the system font size at its maximum.
3. **Cover screen with TalkBack on.**
4. **Inner screen**, unfolded, then **fold mid-task** to check continuity.
5. **Light theme**, a quick pass for contrast only.

The cover is about 360 dp wide, which is the **compact** width class (under 600 dp). The inner screen is medium or expanded (guideline: window size classes). The Fold's exact cover dp size isn't published (not collected); 360 × 840 dp is our working figure (internal).

### Scale

Score each check per screen:
- **2:** meets it.
- **1:** partly meets it, or meets it with a workaround.
- **0:** misses it.
- **n/a:** doesn't apply.

Give each 0 or 1 a **severity**:
- **S1, blocks:** the task can't be done, or it fails a WCAG A/AA rule or Tier 3 adaptive quality.
- **S2, slows:** extra taps, a reach problem, unclear state.
- **S3, polish.**

The PM's report ranks findings by severity, then by how often the screen is used. The gym and Today screens come first, because they're used on the cover at the gym (internal: owner priorities).

### Finding format

One line per finding, so the PM can merge them:

```
<check id> · <screen> · <pass (cover/200%/TalkBack/inner)> · <score> · <S1–S3> · <what you saw, one sentence> · <screen capture file>
```

## 2. The rubric

### N. Navigation

| Id | Check | How to test | Source |
|---|---|---|---|
| N1 | Compact width uses a **bottom bar of 3–5 equal destinations**. At 600 dp and wider, a **rail** replaces it. | Fold and unfold on each tab. | guideline: navigation bar; layout and nav patterns; Tier 2 `UI_Secondary_Elements` |
| N2 | The selected tab is shown by **more than colour**: an indicator pill, weight or icon fill. | Look at the bar in greyscale (developer options › simulate colour space). | guideline: WCAG 1.4.1 |
| N3 | **One primary action per screen** (FAB-level), always visible while scrolling. Secondary actions go inline or in the top bar; rare ones in overflow. | Scroll each main screen and list its "big" buttons. | guideline: FAB; layout and nav patterns |
| N4 | **Back does what you expect** with predictive back: it closes sheets first, and an "unsaved changes?" prompt appears only when a form has edits. | Back from each sheet, form and detail screen, with and without edits. | guideline: predictive back |
| N5 | **Settings are findable in two taps** from any tab, grouped by task (account, targets, gym, Health Connect, Claude), and every setting has a plain label. | From each tab, find "change my targets" and "Health Connect". | inference from the benchmark (§4) |
| N6 | **Edge-to-edge:** the bar and any bottom buttons clear the system gesture area, and nothing swipeable sits in the gesture insets. | Gesture navigation on; swipe up from each screen. | guideline: edge-to-edge |

Nokaru today (internal, main): four tabs (Today, Move, Progress, Recipes) shared by `BottomTabs` and `NavRail`. The rail takes over at `WIDE_BREAKPOINT` 600 dp without remounting the navigator (`app/src/app/(tabs)/_layout.tsx`, `app/src/ui/navItems.ts`). Settings is not a tab.

**Rail on the cover?** Android's nav-pattern page says a rail "might be more ergonomic on a cover screen". Its compact-width rules, and the default adaptive navigation, say use a bar. On a 360 dp portrait cover a rail costs about 80 dp of width. **Score the bar as correct**; don't flag the missing rail (inference).

### F. Fold, unfold and continuity

| Id | Check | How to test | Source |
|---|---|---|---|
| F1 | **State survives fold and unfold:** scroll position, typed text, the open sheet, the keyboard, a running rest timer, and the gym day in progress. | Scroll, type in two fields, start a rest timer; fold, unfold, fold again. | guideline: Tier 3 `Config_Changes`, `Config_Combinations`; vendor-doc: Samsung app continuity |
| F2 | **The inner screen adds, never removes:** the same content as the cover, plus complementary content. No stretched full-width buttons, sheets or text fields. | Compare each screen folded and unfolded. | guideline: foldables; Tier 2 `UI_Secondary_Elements` |
| F3 | **No letterboxing or clipping** at either size, in portrait or landscape. | Rotate on both screens. | guideline: Tier 3; vendor-doc: Samsung layouts |
| F4 | **Layout follows the window, not the device:** split-screen on the inner screen gets the compact layout. | Open Nokaru in split-screen, unfolded. | guideline: window size classes |
| F5 | (Nice to have) **Tabletop / Flex mode** on the gym screen: content on the upright half, controls on the flat half, nothing on the crease. | Half-fold during a gym day. | guideline: Tier 1 foldables; vendor-doc: Samsung Flex mode |

F5 is Tier 1 ("differentiated"). Score it, but a 0 is S3 unless the owner wants Flex mode (open question 2).

### T. Touch targets and reach

| Id | Check | How to test | Source |
|---|---|---|---|
| T1 | Every control has a **touch area of at least 48 × 48 dp**, with **8 dp** between areas. Small icons get a larger hit area. | Accessibility Scanner on each screen; spot-check icons and chips. | guideline: Android touch targets; Tier 2 `Touch_Targets`. 48 dp also clears WCAG 2.5.8 (24 px) and 2.5.5 (44 px) |
| T2 | **Gym-mode primary actions are at least 56 dp** (log set, skip rest, next exercise). | Measure in the gym day screen. | internal: gym mode spec; inference (sweaty hands, moving) |
| T3 | **Primary actions sit in the lower-middle band** of the cover, above the gesture area. Nothing frequent sits in the top quarter. | One-thumb test: hold the phone in one hand and do the screen's main task. | vendor-doc: Samsung One UI viewing and interaction areas; guideline (older blog): reach on large screens. No official thumb-zone map exists, so this is **inference** |
| T4 | **Gestures always have a button too:** swipe-to-delete also has a delete or menu option, and drag has a TalkBack action. | Do every swipe and drag action without swiping. | guideline: Android accessibility design; WCAG 2.5.7 |

### Y. Type and text size

| Id | Check | How to test | Source |
|---|---|---|---|
| Y1 | At **200% text** on the cover, **no key number is clipped or overlapped**: kcal left, protein, weight, reps, rest time. Rows wrap rather than truncate. | Pass 2 on every screen. | guideline: Android 14 nonlinear font scaling; WCAG 1.4.4 |
| Y2 | **Text scaling is capped only where a full-size alternative exists** (for example a chart label backed by "Show as list"). Each cap needs a reason. | Compare 100% and 200% on capped elements. | guideline: font scaling; internal: [accessible-charts.md](accessible-charts.md) |
| Y3 | **No body text below 12 sp.** 11 sp is allowed only for non-essential captions, never for a number the user needs mid-set. | Check the smallest text on each screen. | guideline: Android accessibility design (12 sp); M3 type scale (`labelSmall` is 11 sp) |
| Y4 | **A clear hierarchy:** one display-size number per screen at most, with titles, body and labels from the type scale. No ad-hoc sizes. | Code check: sizes outside `type.ts`. | guideline: M3 type scale; internal: `app/src/theme/type.ts` |

Nokaru today (internal):
- The scale is 88 / 56 / 40 / 26 / 18 / 15 / 13 / 12, with 12 as the minimum. That fits Y3.
- **About 104 places** in `app/src` (outside tests) set `maxFontSizeMultiplier` or `allowFontScaling`. Each one is a Y2 candidate for QA to check at 200%.

### C. Colour and dark theme

| Id | Check | How to test | Source |
|---|---|---|---|
| C1 | **Text contrast is at least 4.5:1**, or 3:1 for text that's at least 24 sp regular or 19 sp bold, in both themes. | Contrast checker on token pairs and on any text over colour. | guideline: WCAG 1.4.3. Android's own threshold is 18 sp; we use WCAG's stricter one |
| C2 | **Non-text contrast is at least 3:1:** input borders, toggles, focus rings, progress tracks and fills, chart lines. | Same, for UI parts and chart series. | guideline: WCAG 1.4.11 |
| C3 | **Colour is never the only cue:** over or under target, macro series, PR gold, errors and selected states also have text, an icon or a pattern. | Greyscale pass. | guideline: WCAG 1.4.1 |
| C4 | **Dark surfaces show depth by tone** (darker page, lighter cards and sheets), and each colour has a matching "on" colour. | Look at stacked surfaces: page, card, sheet, menu. | guideline: M3 colour roles and tonal elevation |
| C5 | **No red "over" states** on targets. Going over uses a neutral fill and plain words (§4 pattern P9). | Log over a target on a test account. | vendor-doc: MacroFactor (adherence neutral); internal: [health-copy.md](health-copy.md) |

Nokaru today (internal): the dark `bg` is `#0A0E0D`, a near-black tint, with three lighter surfaces, which fits C4. Gym mode uses pure black (`gymBg` `#000000`). Older Material guidance prefers dark grey so elevation stays visible, but there's a real OLED and glare argument for black at the gym. **Record it as a judgement call, not a fail** (inference). `inputBorder` is already documented as 3:1 for C2.

### A. TalkBack and accessibility

| Id | Check | How to test | Source |
|---|---|---|---|
| A1 | **Every control has a short, unique label that says what it does** ("Log set 3", not "Button"). Decorative icons are hidden. | Swipe through each screen with TalkBack. | guideline: Android labels; WCAG 4.1.2 |
| A2 | **Section titles are headings,** so users can jump between them. | TalkBack heading navigation. | guideline: semantics |
| A3 | **Focus order matches reading order,** including side-by-side cards and the macro row. | Swipe order versus visual order. | guideline: traversal |
| A4 | **Status changes are announced without moving focus:** "Set logged", "Meal saved", errors. **No ticking announcements** for the rest timer; announce only its start and end. | Log a set and a meal with TalkBack. | guideline: live regions; WCAG 4.1.3 |
| A5 | **Errors name the field and say how to fix it,** in text. | Submit an empty or invalid form. | guideline: WCAG 3.3.1, 3.3.3 |
| A6 | **Charts and rings have a spoken summary and a list view.** | Per [accessible-charts.md](accessible-charts.md). | internal |
| A7 | **Reduce motion is respected:** with "Remove animations" on, nothing important relies on animation. | Turn on Remove animations; repeat the main tasks. | vendor-doc: React Native `AccessibilityInfo`; community (no official Android page found) |
| A8 | **Undo stays reachable for TalkBack users:** a snackbar lasts at least the user's accessibility timeout, and the action can also be undone from the item. | Delete something with TalkBack on. | vendor-doc: RN `getRecommendedTimeoutMillis`; inference |

### E. Entry speed and feedback

| Id | Check | How to test | Source |
|---|---|---|---|
| E1 | **Numeric fields open a number pad** (decimal where needed) with a Next or Done key, and the field and its Save stay visible above the keyboard on the cover. | Every numeric field, folded. | guideline: keyboard input style |
| E2 | **Sensible prefill:** last time's weight and reps, the usual serving, today's date and time. | Start a set and a meal you've logged before. | vendor-doc: Hevy, Strong, MacroFactor; no official Android page (inference) |
| E3 | **Reversible actions happen at once with Undo.** Confirm dialogs only for irreversible or bulk actions. | Delete a set, a meal item, a water entry. | guideline: snackbar; legacy Material guidance |
| E4 | **AI and voice results are drafts you confirm,** never saved silently, with an obvious edit before saving. | Photo estimate, text estimate, voice log. | vendor-doc / store-listing: Cronometer, MacroFactor |
| E5 | **Logging gives one clear confirmation:** a visible state change, an announcement (A4) and, optionally, one short confirm haptic. Never haptics alone, and never a long buzz. | Log a set, a meal, water. | guideline: haptics principles |
| E6 | **The task targets in §3 are met** or within one tap. | §3. | inference from the benchmark |

Nokaru today (internal): no `expo-haptics` use was found in `app/src`. E5's haptic part is a gap to decide (open question 3), not an automatic fail.

### K. Tone and trust

| Id | Check | How to test | Source |
|---|---|---|---|
| K1 | **Neutral, no-guilt words:** no "you failed", no "make up for it", no streak-loss pressure. Missed days are fine. | Read every empty state, summary and notification. | internal: [health-copy.md](health-copy.md), [coming-back.md](coming-back.md); vendor-doc: MacroFactor |
| K2 | **No medical claims;** estimates are labelled as estimates. | Read the copy on estimates, targets and trends. | internal: [health-copy.md](health-copy.md), [estimate-accuracy.md](estimate-accuracy.md) |
| K3 | **The dense view stays available.** No redesign hides detail behind "View all" without a way to keep it open. | Today and History. | review / community: complaints about one app's 2026 redesign |

## 3. Task benchmarks (count taps on the cover)

Count taps from the app's **Today screen**, already signed in, on the cover. Typing counts as one tap per field. The targets are inference from the benchmark (§4). The vendors measure differently, and nobody has published a neutral timed study (not collected).

| Task | Target | Why this target |
|---|---|---|
| 1. Log a meal you've had before | **3 or fewer** | Recents and the time-of-day history make it "open, tap, confirm" (MacroFactor, Cronometer, MFP) |
| 2. Log a new meal by photo or text estimate and confirm it | **5 or fewer**, plus the camera or typing | Draft, then confirm (E4) |
| 3. Log one gym set with last time's numbers | **1–2** | Hevy and Strong: pre-fill plus one tick that starts the rest timer |
| 4. Log water | **1–2** | A quick-add-style action |
| 5. See what's left today (kcal and protein) | **0**: visible on Today without scrolling at 100% text, and after at most one scroll at 200% | The benchmark dashboards lead with what's left |
| 6. Change a target | **4 or fewer** from Today | MacroFactor and Cronometer: targets one level inside settings |
| 7. Find a high-protein dinner under 30 minutes | **4 or fewer** from the Recipes tab, with no scrolling past recipes that don't match | §6: Meal ▾ › Dinner, High protein, 30 min or less, sorted by protein per 100 kcal |

QA records the real count and the path. Anything over the target is an S2 finding under E6.

## 4. Benchmark: six comparable apps

All read 2026-12-03, public pages only. Each bullet's label is the source type.

### MyFitnessPal (nutrition)
- **Navigation:** since an April 2026 redesign, **Today** is home, with a centre **"+"** in the bottom bar that reaches every log method, plus Plans and Progress (vendor-doc, read through search summaries because the help pages blocked automated reading). The full tab list and settings layout were not collected.
- **Logging:** a Log button per meal opens recents, frequents, Quick Add and search. Barcode, meal photo and voice are reached from "+" and are Premium; barcode moved to Premium in 2022 (vendor-doc, review).
- **Watch out:** reviewers and users said the 2026 Today tab added taps and put the dense diary behind "View All", with no way back (review, community).

### Cronometer (nutrition)
- **Navigation:** tabs include Diary, Discover and **More** (settings). A **"+" menu** holds the logging options, and users can **reorder or remove its items**. It was redesigned in November 2026 (vendor-doc).
- **Logging:** search with multi-add; barcode is free; AI photo and voice are paid and **reviewed before saving**. **Copy Previous Day** and **Copy to Today** work for a day, a group or single items (vendor-doc, store-listing).
- **Today:** energy circles and macro bars that toggle **Remaining or Consumed**; an "Energy Remaining" Android widget (vendor-doc).
- **Accessibility:** Light, Dark or System theme, and an **in-app font size from 0.75× to 1.5×**, the only one in this set (vendor-doc).

### MacroFactor (nutrition)
- **Navigation:** Dashboard, Food Log, Strategy and More, with a large **"+"** on every main page (review; the tab list wasn't confirmed by the vendor). A **user-configurable shortcut toolbar** above the bar gives one-tap barcode, search or top favourites (vendor-doc).
- **Logging:**
  - a **plate** that builds the meal;
  - **multi-add without leaving search**;
  - a **banner of what's left that stays visible while logging**;
  - a **24-hour timeline** that suggests your usual foods for the current hour and remembers servings (vendor-doc).
- **Speed claim:** it calls itself the fastest logger, based on its own index that counts taps, not seconds. We report the claim and don't endorse it; it hasn't been independently repeated (vendor-doc).
- **Tone:** **"adherence neutral"**: no red numbers, and a grey target line that fills when you reach a target (vendor-doc, store-listing).

### Lose It! (nutrition)
- Public material is thin. There's a Log tab and "Application Preferences" in settings. Quick Add and previous meals are surfaced, and barcode, photo and voice are Premium (vendor-doc, store-listing).
- Its App Store page declares **no accessibility features** (store-listing). Users report ads for subscribers and a 2026 header showing only about three macros (community, unverified).
- Dark mode, streaks and the full tab list: not collected.

### Hevy (gym)
- **Navigation:** three tabs. **Home is a social feed**; Workout holds empty workouts and routines; Profile holds history, stats and settings (vendor-doc).
- **Logging a set:** the app pre-fills from last time and shows a **"previous" column**. You can choose whether that means any workout or this routine. **One checkmark completes the set and starts the rest timer.** Swipe to delete; tap the set number to mark warm-up or drop sets (vendor-doc). It claims "2 tap" set logging (vendor comparison page).
- **Plate calculator:** on the number keyboard, but **off by default** (vendor-doc). There's also a Wear OS tile (store-listing).

### Strong (gym)
- **Navigation:** Profile, History, Start Workout and Exercises (from Hevy's own comparison page; not confirmed by Strong).
- **Logging:** a dense, spreadsheet-like set grid; tick a set to complete it. The **rest timer auto-starts** with separate warm-up and working defaults per exercise, and can go **full screen with Skip** (vendor-doc).
- **Plate calculator:** on the keyboard, but **paid** (vendor-doc).

### Patterns worth copying (P)

| # | Pattern | Who | Rubric link |
|---|---|---|---|
| P1 | **One obvious log entry point** on every main screen, in thumb reach | MFP, MacroFactor, Cronometer | N3, T3 |
| P2 | **User-chosen shortcuts** for the most-used log method | MacroFactor, Cronometer | E6 |
| P3 | **History that predicts the next entry** (time of day, last serving) | MacroFactor; recents in MFP and Cronometer | E2, task 1 |
| P4 | **Add several items without leaving search,** with what's left always visible | MacroFactor, Cronometer | task 2 |
| P5 | **Copy a day, meal or item** | Cronometer; saved meals in MFP | task 1 |
| P6 | **Quick add** of calories and macros, which is also where AI estimates land | all four nutrition apps | task 2 |
| P7 | **AI drafts, the user confirms** | Cronometer, MacroFactor | E4 |
| P8 | **A remembered "left / eaten" toggle** | MacroFactor, Cronometer | task 5 |
| P9 | **Neutral over-target visuals and words** | MacroFactor | C5, K1 |
| P10 | **A set in about two taps:** pre-fill, a "previous" column, one tick that starts the rest timer | Hevy, Strong | T2, task 3 |
| P11 | **Tools on the number pad** (plate calculator, serving keypad), shown by default | Hevy, Strong, MacroFactor | E1 |
| P12 | **Glanceable surfaces outside the app:** widget, tile, full-screen rest timer | Cronometer, MFP, Hevy, Strong | inference: suits the cover screen |

### Patterns to avoid (X)

| # | Anti-pattern | Seen in | Rubric link |
|---|---|---|---|
| X1 | **Paywalled basics** (barcode, plate calculator, AI logging) | MFP, Lose It!, Strong, Cronometer | n/a; Nokaru has no paywall (internal) |
| X2 | **Ads in or near logging** | free tiers of MFP and Cronometer; reports for Lose It! | n/a |
| X3 | **A redesign that adds taps or hides the dense view** | MFP 2026; Lose It! header (reports) | K3 |
| X4 | **Red "over" states and make-up nudges** | named by MacroFactor as common elsewhere (not checked per app) | C5, K1 |
| X5 | **A feed or content tab as home** | Hevy, Cronometer's Discover | N1 |
| X6 | **Too many competing entry points** on a small screen | MacroFactor, MFP (inference) | N3 |
| X7 | **Useful helpers off by default** | Hevy's plate calculator | E1 |
| X8 | **Silence on accessibility and foldables** | Lose It! declares none; none of the six publishes anything on foldables | A1–A8, F1–F5 |

None of the six publishes anything about foldables or cover screens (not collected). Good cover-screen support would set Nokaru apart (inference).

## 5. What the code already suggests (for QA to confirm)

These are leads from main, not findings. QA confirms them on device before they enter the report.
- **Y2:** about 104 font-scale caps in `app/src`, outside tests. Many are probably fine (chart labels backed by a list), but each needs a reason.
- **E5:** no haptics. A decision for the owner (open question 3), not a defect.
- **C4:** gym mode's pure black is a deliberate judgement call. It needs a note, not a score.
- **N1:** the bar-to-rail switch at 600 dp already matches the guidance.
- **T2:** gym mode's header promises 56 dp or larger targets (`GymDayScreen.tsx`). QA confirms on device.

## 6. Recipe browsing at 150+ recipes

**The question:** the recipe library is growing from about 25 recipes to 150–175 or more, and lazy loading is coming. How do comparable apps handle filters, sorting, search, favourites and "recently made", and how do they fit filters on a small screen? What should Nokaru's Recipes screen offer?

**The short answer:**
- **Build option B:**
  - a search bar that matches titles and ingredients;
  - one sideways-scrolling row of quick chips: Meal, High protein, 30 min or less, Fits today, Meal prep, Favourites, Made before;
  - a **Filters** sheet with a "Show N recipes" button;
  - a **Sort** menu led by protein per 100 kcal;
  - compact, virtualised list rows.
- **Everything except equipment and "keeps N days"** works from the data we already have:
  - protein density is worked out from calories and protein;
  - "made before" comes from the meals already logged on the phone, which store the recipe id.
- **Filter on the device, not the server,** at this size. The list keeps working offline as it does today. "Lazy loading" means a virtualised list and images loaded on demand, not filtering page by page (inference).
- **Size:** M for App 3. Server S, and only for a later `find_recipes` tool.

### What the app does today (main)

- The Recipes tab has two segments, **Recipes** and **My usuals** (internal: `RecipesScreen.tsx`).
- **Above the list:** New recipe and Import buttons, a "kcal and protein left today" line, and the Fill button.
- **Chips:** **8 chips in a wrapping row**: Fits today, then the seven tags Breakfast, Lunch, Dinner, Snack, Quick, Meal prep, Protein powder.
  - Several tags must **all** match, so Breakfast + Lunch shows only recipes tagged both.
  - On a 360 dp cover the chips wrap to about three rows before the first recipe (inference from 48 dp chips with 8 dp gaps).
- **Sort:** A–Z, or most protein first when Fits today is on. There's **no sort control and no search**.
- **Rows:** title, then "min · kcal · protein" and "Fits" or "Over by N kcal". Favourites show a star, but there's **no favourites filter**. "Not for me" recipes are left out.
- **The list renders every recipe inside a `ScrollView`.** At 175 rows it should be a virtualised list (FlatList or FlashList) (inference).
- **Recipe data** (`server/src/api/recipe` schema):
  - title, summary, ingredients, steps, prep minutes, servings, kcal and protein per serving;
  - tags, from a fixed enum of the 7 above (`RecipeTag` in `server/src/shared/schemas.ts`).
  - No equipment, cuisine, "keeps N days" or freezer fields.
- **Personal data we already have:**
  - favourite and hidden recipes on the profile (`prefs.ts`);
  - logged meals carry the recipe id (`recipe` column in `app/src/data/schema.ts`), so "made before" and "times made" can be worked out on the device.
- **MCP:** no recipe tools on main yet. A `recipes` area was decided in #575, for create and edit tools.

### What comparable apps do

All read 2026-12-03. Eight apps:
- trackers and planners: MyFitnessPal, Eat This Much, Fitia;
- large libraries: Samsung Food, NYT Cooking;
- personal recipe managers near our scale: Paprika, Plan to Eat;
- Cronometer, as a counter-example.

Swapped out: Mealime closed in October 2026 (vendor-doc). MacroFactor has no browsable library (vendor-doc).

- **Common filters:** meal type, diet and allergens, time (as buckets), cuisine, ingredient search, favourites and folders (vendor-doc, store-listing; Samsung Food, NYT Cooking, Fitia, Plan to Eat, Paprika).
- **Protein is rare as a browse filter, even in fitness apps:**
  - Fitia has a "High in Protein" tag and four time buckets (vendor-doc, read through a search summary);
  - Eat This Much's website sorts by any nutrient (vendor-doc);
  - MyFitnessPal and Eat This Much handle macros mostly inside the meal planner, not in browsing (vendor-doc, review).
- **Meal prep isn't a browse filter anywhere:** Eat This Much has leftovers only as a paid planner setting (vendor-doc). This is a gap Nokaru can fill (inference).
- **Equipment:** Fitia offers cooking-tool filters (air fryer, no-cook) (store-listing). Eat This Much says it has no appliance filter and suggests title keywords instead (vendor-doc).
- **Sort:**
  - Paprika sorts by name, rating, most recent, prep, cook or total time, and servings, each either way.
  - Plan to Eat adds **"times planned"**, a sort by your own habits.
  - Both are vendor-doc.
- **Search:** Paprika and Plan to Eat search ingredients as well as titles. Paprika saves **advanced searches as named presets** (vendor-doc).
- **Small-screen filter UI:**
  - Plan to Eat puts a Filter button beside the search bar that opens a panel with Sort and Filter tabs.
  - Choices in one group match any; across groups they must all match.
  - Filters are applied with one tap and **stay set when you switch tabs**.
  - (All vendor-doc.)
- **Recently made:** NYT Cooking users can mark a recipe cooked but can't filter on it, which reviewers wished for (review, from a store user review). Plan to Eat's "times planned" is the nearest documented sort (vendor-doc).
- **Anti-patterns:**
  - MyFitnessPal's recipe discovery has no search, per its community forum (community).
  - Cronometer's recipes are a flat list with no tags or nutrient filters, a common forum complaint (community).
  - Samsung Food's filters felt "overwhelming at first" to a reviewer (review).
  - Basic narrowing is paywalled in Samsung Food+ and Cronometer Gold (store-listing, community).

### Guidance that applies

- **Material 3 chips:**
  - **filter chips** for toggles, with a checkmark when on;
  - **input chips** with an ✕ for applied values the user can remove;
  - assist chips are being folded into buttons.
  - Source: guideline, Android chip page.
- **Search bar:** the trailing icon slot is the documented place for filter and sort, and large result lists go in a lazy list (guideline, Android search bar page).
- **Mobile filters (NN/g, Baymard):**
  - apply in a batch with one button that shows the count ("Show 42 recipes");
  - show applied filters as removable chips above the results, not as "3 filters applied";
  - promote 2–3 key filters as a sideways-scrolling chip row, with the last chip visibly cut off;
  - the same filters also stay in the full sheet;
  - use preset ranges, not sliders, which are imprecise one-handed;
  - never leave a dead-end empty state.
  - Source: review, NN/g and Baymard public articles (independent UX research firms, not platform standards).

### Rubric checks: R. Recipe browsing

| Id | Check | How to test | Source |
|---|---|---|---|
| R1 | **A search field** finds a recipe by title **or ingredient** within the first screen on the cover. | Search an ingredient that's not in any title. | vendor-doc: Paprika, Plan to Eat; guideline: search bar |
| R2 | **At most one row of quick chips** above the list on the cover. It scrolls sideways with the last chip visibly cut off, and the first recipe shows without scrolling at 100% text. | Open Recipes, folded. | review: Baymard promoted filters |
| R3 | **A full filter sheet** with groups (choices in a group match any; groups must all match), preset ranges instead of sliders, and an apply button showing the count. | Open Filters; combine two groups. | review: NN/g, Baymard; vendor-doc: Plan to Eat |
| R4 | **Applied filters are visible and removable** above the list, with **Clear all** and a result count. | Apply three filters; remove one. | review: Baymard applied filters; guideline: M3 input chips |
| R5 | **A sort control** whose current order is named ("Sort: Most protein per 100 kcal"). | Change the sort; check TalkBack reads it. | vendor-doc: Paprika, Plan to Eat |
| R6 | **No dead ends:** zero results name the filters and offer to remove the most restrictive one. | Combine filters until nothing matches. | review: NN/g no-results |
| R7 | **Filters and sort survive** switching tabs, opening a recipe and coming back, and fold/unfold. | Filter, open a recipe, go back, fold. | vendor-doc: Plan to Eat; guideline: Tier 3 `Config_Changes` |
| R8 | **Scrolls smoothly at 175+ recipes:** no jank, and position is kept after opening a recipe. | Seed a large library on the emulator; fling. | inference; guideline: lazy lists |
| R9 | **Personal shortcuts:** filters for Favourites and "Made before", and a sort for times made or recently made. | Favourite one recipe, log another; filter for each. | vendor-doc: Plan to Eat; review: NYT Cooking users |

### Proposal: Nokaru's Recipes screen at 150+

**On the cover, top to bottom (Recipes segment):**
1. **Search bar:** "Search recipes or ingredients". On the right, a **Filters** button with a text label, showing a count badge when sheet filters are on.
2. **Quick chips**, one sideways-scrolling row:
   - **Meal ▾** opens a small menu: Breakfast, Lunch, Dinner, Snack;
   - then **High protein**, **30 min or less**, **Fits today** (only when targets exist), **Meal prep**, **Favourites**, **Made before**.
   - Each chip is 48 dp tall, with a checkmark and the "on" colour when selected, so state never relies on colour alone.
3. **Status line:** "**42 recipes** · Sort: Most protein per 100 kcal ▾". Sheet filters show as input chips with ✕, plus **Clear all**.
4. **List:** compact rows, as today: title (up to 2 lines), then "25 min · 480 kcal · 38 g protein", then Fits or Over by. Add a small ★ for favourites and "Made 3×" for made before. No photos in the list for now; the library has none (internal).
5. **Above the list,** New recipe and Import move into an overflow (⋯) in the header, so the first recipe shows sooner. **Fill stays visible** with the "left today" line, because it's the daily entry point (decided, R-Q3).

**The Filters sheet** (modal bottom sheet; button: **Show N recipes**):
- **Meal type:** Breakfast, Lunch, Dinner, Snack (match any).
- **Time:** 15 min or less, 30 or less, 45 or less, any.
- **Calories per serving:** up to 300, 300–500, 500–700, 700+.
- **Protein per serving:** 20 g or more, 30 or more, 40 or more.
- **High protein:** at least 8 g of protein per 100 kcal (decided, R-Q1).
- **Includes:** ingredients typed as chips, for example "chicken". **Leave out:** the same. Matched against ingredient names. The taste profile's dislikes ([food-ideas.md](food-ideas.md)) can pre-fill "Leave out" later.
- **Good for:** Meal prep, Protein powder.
- **Mine:** Favourites, Made before, My recipes.
- **Equipment** and **Keeps N days / freezes well:** later. They need new recipe fields and tagging all 150+ recipes (open question R-Q2).

**The Sort menu:**
- **Best fit for today:** today's order when Fits today is on;
- **Most protein per 100 kcal** (the default when there are no targets);
- **Most protein;**
- **Fewest kcal;**
- **Quickest;**
- **Made most;**
- **Recently made;**
- **A–Z.**

**Behaviour:**
- **Matching:** choices in a group match any; across groups they must all match. This fixes today's "all tags" rule for meal types (inference; vendor-doc: Plan to Eat).
- **What's kept where:**
  - the chips, sheet filters and search are kept while the app runs, and across fold and unfold;
  - the chosen sort is remembered on the device (device kv, never synced, like other display preferences) (inference).
- **Empty state:** "No recipes match High protein + Snack + 15 min or less." with a button **Remove "15 min or less"**, the filter that frees the most recipes.
- **TalkBack:**
  - each chip reads its name and "selected" or "not selected";
  - the count is announced politely when it changes ("42 recipes");
  - the rows keep today's single label.
- **200% text:** the chip row still scrolls sideways; the status line wraps; rows grow taller rather than truncating numbers.
- **Inner screen:** list on the left and the recipe on the right (a list-detail pane), or the sheet as a side panel; nothing full width (F2).

**Data and loading:**
- Keep caching the full list of recipe summaries on the phone, as today, and filter, sort and search there. At about 175 recipes the list fields (title, tags, minutes, kcal, protein, ingredient names) are small (inference). That keeps offline browsing and instant results.
- Make the list virtualised and load details on open.
- Move filtering to the server only if the library passes about 1,000 recipes, or when community recipes arrive.
- **Protein density** = protein ÷ kcal × 100, in `@nokaru/shared`, so the app and a later MCP tool agree.
- **Made before / times made / recently made:** a local query over logged meals with `recipe` set, on the device. Nothing new is stored or sent.

### Permissions, privacy and MCP

- **Permissions:** none. **Play policy:** no change.
- **Privacy:**
  - "Made before" uses meal logs already on the phone, and the sort preference stays on the device. Nothing new reaches the server or the site privacy page.
  - Equipment and "keeps N days" would be recipe content, not user data.
- **MCP parity:** favourites and hidden recipes are already profile fields. Proposed:
  - **`find_recipes`**, a **read** in the `recipes` area (#575), with the same filters, sort and search;
  - "made before" only when `meals` is also granted (the `get_today` pattern).
- **Security's conditions for `find_recipes`** (#598 review):
  - **a read in the `recipes` area,** so it's `NOT_IN_LEGACY`, defaults to none, and needs re-consent with that area's wording;
  - **"made before" and "times made" only when `meals` is also granted.** Without `meals` the fields are left out, not zeroed;
  - **My recipes' titles and ingredients are user text,** marked `TEXT_NOTE` in output as `list_meals` does. Hidden recipes stay hidden;
  - **bounded input:** the search string is length-capped plain text (no patterns), filter values use the app's own enums and ranges, and results are owner-scoped and paginated;
  - **it never calls the estimator.**
  - A later move of filtering to the server is its own review: a bounded, validated query, with no free-text filter in a GET path.
  - Saving searches isn't proposed, so there's nothing new to write (inference).

### Options

| Option | What the user sees | For | Against | Owner session | Size |
|---|---|---|---|---|---|
| A. Today's chips plus search | Search bar above today's wrapping chips; favourites chip | Smallest change | Chips still wrap to about 3 rows; no sort; no ranges | App 3 | S |
| **B. Search, quick chips, filter sheet, sort** | The proposal above | Fits the cover; covers protein, time, kcal, ingredients, made before; matches NN/g and Baymard | Needs a sheet, a sort menu and a list rewrite | App 3 (+ `@nokaru/shared` helper); Server S for `find_recipes` later | M |
| C. Full faceted browse page | A separate Browse screen with every facet listed, Samsung Food style | Room for cuisine, equipment, diet | Overwhelming at 175 recipes; most facets have no data | App 3 + Server + content | L |

**Recommended: B.** Ship equipment and "keeps N days" as a second step, only if the owner wants the content work (R-Q2).

## Open questions for the PM, then the owner

**Decided (2026-12-03), the PM:** Q1, rank by severity, then by how often the screen is used; Q4, keep the tap targets (now seven); R-Q1, "High protein" is at least 8 g of protein per 100 kcal; R-Q3, New recipe and Import go in the header overflow while Fill stays visible. The owner questions (Q2, Q3, Q5, R-Q2) go to the owner with the findings report.

1. **(routine)** Should the PM's report rank by severity first, then by screen frequency (gym and Today first), as §1 proposes?
2. **(owner)** Is **Flex mode** (half-folded, phone on a bench) worth designing for on the gym screen? It's Tier 1 and optional, so F5 is scored S3 unless the owner wants it.
3. **(owner)** Should logging a set or a meal give **one short confirm haptic** (off in settings)? Android supports it if subtle; today there's none.
4. **(routine)** Are the §3 tap targets right for the report, or should QA just record counts without targets?
5. **(owner)** Would an **in-app text size** setting (like Cronometer's) help, given the system font setting already scales? We lean no: the system setting is enough if Y1 passes (inference).
6. **(routine) R-Q1:** the "High protein" threshold for recipes (§6). Decided: at least 8 g per 100 kcal.
7. **(owner) R-Q2:** add equipment and "keeps N days / freezes well" to recipes (§6)?
8. **(routine) R-Q3:** move New recipe, Import and Fill into a header overflow on Recipes (§6)? Decided: New recipe and Import only; Fill stays visible.

## Sources

All read 2026-12-03.

| Source | Label |
|---|---|
| Android: navigation bar, https://developer.android.com/develop/ui/compose/components/navigation-bar | guideline |
| Android: layout and nav patterns, https://developer.android.com/design/ui/mobile/guides/layout-and-content/layout-and-nav-patterns | guideline |
| Android: build adaptive navigation, https://developer.android.com/develop/ui/compose/layouts/adaptive/build-adaptive-navigation | guideline |
| Android: Material 3 in Compose (type scale, colour roles, tonal elevation), https://developer.android.com/develop/ui/compose/designsystems/material3 | guideline |
| Android: FAB, https://developer.android.com/develop/ui/compose/components/fab | guideline |
| Android: predictive back, https://developer.android.com/guide/navigation/custom-back/predictive-back-gesture | guideline |
| Android: edge-to-edge, https://developer.android.com/develop/ui/views/layout/edge-to-edge | guideline |
| Android: window size classes, https://developer.android.com/develop/ui/compose/layouts/adaptive/use-window-size-classes | guideline |
| Android: adaptive app quality (tiers), https://developer.android.com/docs/quality-guidelines/adaptive-app-quality | guideline |
| Android: Tier 3, https://developer.android.com/docs/quality-guidelines/adaptive-app-quality/tier-3 | guideline |
| Android: Tier 2, https://developer.android.com/docs/quality-guidelines/adaptive-app-quality/tier-2 | guideline |
| Android: Tier 1 foldables, https://developer.android.com/docs/quality-guidelines/adaptive-app-quality/experiences/foldables | guideline |
| Android: learn about foldables, https://developer.android.com/develop/ui/compose/layouts/adaptive/foldables/learn-about-foldables | guideline |
| Android: make your app fold aware, https://developer.android.com/develop/ui/compose/layouts/adaptive/foldables/make-your-app-fold-aware | guideline |
| Android Developers blog: reach on large screens (Nov 2022), https://android-developers.googleblog.com/2022/11/reach-your-users-on-large-screens.html | guideline (older) |
| Android: accessibility in apps (labels, 48 dp, contrast), https://developer.android.com/guide/topics/ui/accessibility/apps | guideline |
| Android: accessibility design, https://developer.android.com/design/ui/mobile/guides/foundations/accessibility | guideline |
| Android: accessibility testing, https://developer.android.com/guide/topics/ui/accessibility/testing | guideline |
| Android Accessibility Help: touch target size, https://support.google.com/accessibility/android/answer/7101858 | guideline |
| Android: semantics, https://developer.android.com/develop/ui/compose/accessibility/semantics | guideline |
| Android: traversal order, https://developer.android.com/develop/ui/compose/accessibility/traversal | guideline |
| Android 14 nonlinear font scaling, https://developer.android.com/about/versions/14/features#non-linear-font-scaling | guideline |
| Android: dark theme, https://developer.android.com/develop/ui/views/theming/darktheme | guideline |
| Android: keyboard input style, https://developer.android.com/develop/ui/views/touch-and-input/keyboard-input/style | guideline |
| Android: snackbar, https://developer.android.com/develop/ui/compose/components/snackbar | guideline |
| Android: haptics principles, https://developer.android.com/develop/ui/views/haptics/haptics-principles | guideline |
| Material (M2) dark theme and confirmation pages | not collected (pages render client-side; search summaries only) |
| m3.material.io pages | not collected (render client-side); figures taken from developer.android.com restatements |
| WCAG 2.2: 2.5.8 target size minimum, https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html | guideline |
| WCAG 2.2: 2.5.5 target size enhanced, https://www.w3.org/WAI/WCAG22/Understanding/target-size-enhanced.html | guideline |
| WCAG 2.2: 1.4.3 contrast, https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html | guideline |
| WCAG 2.2: 1.4.11 non-text contrast, https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html | guideline |
| WCAG 2.2: 1.4.1 use of colour, https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html | guideline |
| WCAG 2.2: 4.1.3 status messages, https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html | guideline |
| WCAG 2.2: 3.3.1 error identification, https://www.w3.org/WAI/WCAG22/Understanding/error-identification.html | guideline |
| WCAG 2.2: 1.4.4 resize text, 2.5.7 dragging movements, 4.1.2 name, role, value, https://www.w3.org/TR/WCAG22/ | guideline (cited by number; Understanding pages not re-read) |
| Samsung: app continuity, https://developer.samsung.com/one-ui/foldable-and-largescreen/app-cont-and-multi.html | vendor-doc |
| Samsung: designing for foldables, https://developer.samsung.com/one-ui/largescreen-and-foldable/designing_for_foldable.html | vendor-doc |
| Samsung: Flex mode, https://developer.samsung.com/one-ui/foldable-and-largescreen/foldable-excl-flex.html | vendor-doc |
| Samsung: One UI basic layout, https://developer.samsung.com/one-ui/layout/basic.html | vendor-doc (search summary) |
| React Native: accessibility, https://reactnative.dev/docs/accessibility | vendor-doc |
| React Native: AccessibilityInfo, https://reactnative.dev/docs/accessibilityinfo | vendor-doc |
| Reduced motion on Android, https://dev.to/eevajonnapanula/android-animations-and-reduced-motion-2em2 | community |
| Google Play listings: MyFitnessPal, Cronometer, MacroFactor, Lose It!, Hevy, Strong, https://play.google.com/store/apps/details?id=… (`com.myfitnesspal.android`, `com.cronometer.android.gold`, `com.sbs.diet`, `com.fitnow.loseit`, `com.hevy`, `io.strongapp.strong`) | store-listing |
| Lose It! App Store listing, https://apps.apple.com/us/app/-/id297368629 | store-listing |
| MyFitnessPal support (Today tab, "+"), https://support.myfitnesspal.com/hc/en-us/articles/39985611667341 | vendor-doc (search summary; page blocked) |
| MyFitnessPal barcode to Premium (2022), https://www.droid-life.com/2022/08/24/myfitnesspal-puts-barcode-scanner-behind-premium-paywall/ | review |
| MyFitnessPal 2026 redesign complaints, https://piunikaweb.com/2026/04/24/myfitnesspal-new-update-complaints/ | review |
| Cronometer changelog, https://cronometer.com/blog/cronometer-updates-whats-new-improved | vendor-doc |
| Cronometer support: copy and paste, https://support.cronometer.com/hc/en-us/articles/360018695932-Mobile-Copy-Paste | vendor-doc (search summary) |
| Cronometer support: diary and display settings, https://support.cronometer.com/hc/en-us/articles/360020863072 | vendor-doc (search summary) |
| MacroFactor: new food logger, https://macrofactor.com/new-food-logger/ | vendor-doc |
| MacroFactor: dashboard revamp, https://macrofactor.com/dashboard-revamp/ | vendor-doc |
| MacroFactor help: dashboard, https://help.macrofactorapp.com/en/articles/22-get-to-know-your-dashboard | vendor-doc |
| MacroFactor help: shortcuts toolbar, https://help.macrofactorapp.com/en/articles/112-how-to-configure-your-shortcuts-and-toolbar | vendor-doc |
| MacroFactor: logging speed index, https://macrofactor.com/fastest-food-logger-2025/ | vendor-doc (vendor's own method) |
| MacroFactor beginner's guide, https://feastgood.com/?p=41479 | review |
| Lose It! help (recipes, notes), https://loseit.zendesk.com/hc/en-us/articles/47345201948052-Using-Recipes-in-Lose-It | vendor-doc (search summary) |
| Lose It! user reviews, https://www.trustpilot.com/review/www.loseit.com | community |
| Hevy: track workouts, https://www.hevyapp.com/features/track-workouts/ | vendor-doc |
| Hevy: social features, https://www.hevyapp.com/features/social-features/ | vendor-doc |
| Hevy vs Strong comparison, https://www.hevyapp.com/?p=17803 | vendor-doc (Hevy's own page, comparing itself with Strong) |
| Strong help: first workout, https://help.strongapp.io/article/229-my-first-workout | vendor-doc |
| Strong help: rest timer, https://help.strongapp.io/article/231-rest-timer | vendor-doc |
| Strong help: plate calculator, https://help.strongapp.io/article/169-plate-calculator | vendor-doc |
| Strong help: Strong PRO, https://help.strongapp.io/article/132-strong-pro | vendor-doc |
| Nokaru: tabs, rail, theme and type tokens, gym mode (`app/src/app/(tabs)/_layout.tsx`, `app/src/ui/navItems.ts`, `app/src/theme/tokens.ts`, `app/src/theme/type.ts`, `app/src/features/gym/GymDayScreen.tsx`) | internal |
| Recipe benchmark: MyFitnessPal recipes and Saved Recipes, https://support.myfitnesspal.com/hc/en-us/articles/360035864331 | vendor-doc (search summary; page blocked) |
| MyFitnessPal community, recipes, https://community.myfitnesspal.com/en/discussions/tagged/Recipes | community (search summary) |
| Eat This Much: how-to, https://www.eatthismuch.com/how-to/ | vendor-doc |
| Eat This Much: filtering by cooking method, https://help.eatthismuch.com/help/can-i-filter-out-recipes-by-cooking-method-or-appliance | vendor-doc |
| Eat This Much: leftovers, https://help.eatthismuch.com/help/how-do-i-automate-leftovers | vendor-doc (search summary) |
| Fitia advanced recipe search, https://fitia.app/cr/search/recipes/ | vendor-doc (search summary; page 404 on direct read) |
| Fitia App Store story, https://apps.apple.com/bz/iphone/story/id1743249591 | store-listing |
| Samsung Food App Store listing, https://apps.apple.com/us/app/-/id1133637674 | store-listing |
| Samsung Food review, https://www.androidauthority.com/samsung-food-3517054/ | review |
| NYT Cooking App Store listing, https://apps.apple.com/us/app/nyt-cooking/id911422904 | store-listing |
| Paprika help: recipes, https://paprikaapp.com/help/v4/ios/recipes/ | vendor-doc |
| Plan to Eat: filter and search, https://learn.plantoeat.com/doc/app-filter-search-for-recipes | vendor-doc |
| Cronometer support: food search filters, https://support.cronometer.com/hc/en-us/articles/360018955211 | vendor-doc (search summary) |
| Mealime, https://www.mealime.com/ | vendor-doc (app closed October 2026) |
| MacroFactor features, https://macrofactor.com/10-macrofactor-features/ | vendor-doc |
| Android: chips, https://developer.android.com/develop/ui/compose/components/chip | guideline |
| Android: search bar, https://developer.android.com/develop/ui/compose/components/search-bar | guideline |
| Android: bottom sheets, https://developer.android.com/develop/ui/compose/components/bottom-sheets | guideline |
| NN/g: filters vs facets, https://www.nngroup.com/articles/filters-vs-facets/ | review |
| NN/g: applying filters, https://www.nngroup.com/articles/applying-filters/ | review |
| NN/g: mobile faceted search, https://www.nngroup.com/articles/mobile-faceted-search/ | review |
| NN/g: filter categories and values, https://www.nngroup.com/articles/filter-categories-values/ | review |
| NN/g: sliders, https://www.nngroup.com/articles/gui-slider-controls/ | review |
| NN/g: no-results pages, https://www.nngroup.com/articles/search-no-results-serp/ | review (search summary) |
| Baymard: applied filters, https://baymard.com/blog/how-to-design-applied-filters | review |
| Baymard: filter UI, https://baymard.com/blog/ecommerce-filter-ui | review |
| Baymard: promoted filters, https://baymard.com/research-articles/promoting-product-filters | review |
| Nokaru: Recipes screen, recipe logic and prefs, recipe schema, meal schema (`app/src/features/recipes/RecipesScreen.tsx`, `logic.ts`, `prefs.ts`, `server/src/api/recipe/content-types/recipe/schema.json`, `server/src/shared/schemas.ts`, `app/src/data/schema.ts`) | internal |
