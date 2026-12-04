# UI/UX audit rubric and benchmark (before 1.8)

**The question:** before 1.8, the owner wants a UI/UX deep dive. This doc covers:
- what Android, Material 3 and WCAG guidance applies to Nokaru;
- how comparable nutrition and fitness apps organise logging, navigation and settings;
- a rubric QA can score our screens against.

QA 2's screen captures (kept private in `docs/research/ux-audit/screens/`) are scored against this rubric. The PM then combines both into the ranked findings report for the owner.

**The short answer:**
- **Score every screen against 41 checks in 8 groups** (§2):
  - navigation;
  - fold and continuity;
  - targets and reach;
  - type;
  - colour and dark theme;
  - TalkBack;
  - entry speed and feedback;
  - tone.
- **Test the cover screen first:** folded, one hand, dark theme, then at 200% text and with TalkBack. Then test unfolded.
- **Time six common tasks in taps** (§3) and compare them with the targets drawn from the benchmark.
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
  - 121 places cap text scaling;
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
- **121 places** in `app/src` set `maxFontSizeMultiplier` or `allowFontScaling`. Each one is a Y2 candidate for QA to check at 200%.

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
- **Navigation:** Profile, History, Start Workout and Exercises (from a competitor's comparison page; not confirmed by Strong).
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
- **Y2:** 121 font-scale caps in `app/src`. Many are probably fine (chart labels backed by a list), but each needs a reason.
- **E5:** no haptics. A decision for the owner (open question 3), not a defect.
- **C4:** gym mode's pure black is a deliberate judgement call. It needs a note, not a score.
- **N1:** the bar-to-rail switch at 600 dp already matches the guidance.
- **T2:** gym mode's header promises 56 dp or larger targets (`GymDayScreen.tsx`). QA confirms on device.

## Open questions for the PM, then the owner

1. **(routine)** Should the PM's report rank by severity first, then by screen frequency (gym and Today first), as §1 proposes?
2. **(owner)** Is **Flex mode** (half-folded, phone on a bench) worth designing for on the gym screen? It's Tier 1 and optional, so F5 is scored S3 unless the owner wants it.
3. **(owner)** Should logging a set or a meal give **one short confirm haptic** (off in settings)? Android supports it if subtle; today there's none.
4. **(routine)** Are the §3 tap targets right for the report, or should QA just record counts without targets?
5. **(owner)** Would an **in-app text size** setting (like Cronometer's) help, given the system font setting already scales? We lean no: the system setting is enough if Y1 passes (inference).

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
| Hevy vs Strong comparison, https://www.hevyapp.com/?p=17803 | review (written by a competitor) |
| Strong help: first workout, https://help.strongapp.io/article/229-my-first-workout | vendor-doc |
| Strong help: rest timer, https://help.strongapp.io/article/231-rest-timer | vendor-doc |
| Strong help: plate calculator, https://help.strongapp.io/article/169-plate-calculator | vendor-doc |
| Strong help: Strong PRO, https://help.strongapp.io/article/132-strong-pro | vendor-doc |
| Nokaru: tabs, rail, theme and type tokens, gym mode (`app/src/app/(tabs)/_layout.tsx`, `app/src/ui/navItems.ts`, `app/src/theme/tokens.ts`, `app/src/theme/type.ts`, `app/src/features/gym/GymDayScreen.tsx`) | internal |
