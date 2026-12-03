# Accessible charts on the cover screen

**The question:** Progress already has weight, lift, steps and water charts and the staircase. 1.6 and 1.7 add more:
- weekly sets per muscle and a body outline (P5, muscle-map.md);
- weekly effort bars (P13, session-effort.md);
- a waist trend (P10, body-tracking.md).

How should every chart work on the Fold's **cover screen**, at **200% text**, and with **TalkBack**, so App 1 and App 2 build them once, the same way?

**The short answer:**
- **Keep today's base pattern:** each chart is one accessible image with a spoken summary. It's good.
- **Add three things everywhere:**
  1. a **visible text summary** under each chart;
  2. a **"Show as list"** view of the values, which scales to 200%;
  3. **no colour-only meaning.**
- **Put it in one shared `ChartFrame` component.** Chart label caps below 2× are acceptable only because the list carries the same values at full size.

Checked 2026-12-02. Labels:
- **standard:** W3C WCAG 2.2 and its Understanding pages and tutorials.
- **vendor-doc:** Android, React Native or library documentation.
- **review:** a reputable accessibility guide or library doc.
- **unverified:** an issue thread, source inspection or search snippet.
- **inference:** our own reasoning.

## 1. What the app does today (main)

| Chart | Accessibility today |
|---|---|
| Weight, daily bars (steps, water, nutrition), lifts | The `Svg` is `accessible`, with `accessibilityRole="image"` and a generated **spoken summary** (for example "Weigh-ins from … down to … since …; trend weight …"). Range switches are a radiogroup. The lift legend is hidden from TalkBack. |
| Staircase | `accessible` image with a spoken summary. Labels capped at `maxFontSizeMultiplier` 1.3 |
| Steps and water progress | rely on the shared daily-bars component's summary |

- **Font caps:** about 100 `maxFontSizeMultiplier` uses: hero numbers at 1.6, cells and chart labels at 1.3.
- **No visible list or table** behind any chart.
- **No accessibility lint rule.** React Native Testing Library is in use, with role queries in many tests.

## 2. The rules that apply (WCAG 2.2, read for apps)

| Rule | What it means for a chart | Source |
|---|---|---|
| **1.1.1 Non-text content** | A short text alternative, plus a **longer description or data** for complex images | standard (WCAG 2.2; WAI "Complex images" tutorial) |
| **1.3.1 Info and relationships** | The data the chart shows must be available in a structure a screen reader can navigate, such as a list or table. Chartability rates a missing table as **critical**. | standard; review (Chartability) |
| **1.4.1 Use of colour** | Colour can't be the only way to tell series, states or highlighted areas apart. Add labels, patterns, line styles or text. | standard (Understanding 1.4.1) |
| **1.4.3 / 1.4.11 Contrast** | Chart text needs **4.5:1**. Bars, lines, markers and highlighted regions need **3:1** against neighbours. | standard; vendor-doc (Android accessibility guide) |
| **1.4.4 Resize text / 1.4.10 Reflow** | Text must scale to 200% without losing content. Android 14+ scales fonts to 200% **nonlinearly**. Capping chart text below 2× **may fail 1.4.4** unless the same information is available at full size. The summary and list must reflow at a narrow (~320 dp) width. | standard (WCAG2ICT); vendor-doc (Android 14 features; RN `Text`) |
| **2.5.8 Target size** | At least 24 dp under WCAG. **Android's guidance is 48 dp**, Nokaru's rule. Bars or muscles too small to tap mean the chart is one control, and selection happens in the list. | standard; vendor-doc |
| **1.4.13 Content on hover or focus** | A tapped value bubble stays until dismissed and doesn't hide what it explains | standard |

## 3. The pattern: a shared `ChartFrame`

Every chart (P5, P10, P13 and the existing ones) renders inside one component:

```
[Section header]                      (accessibilityRole="header")
[Range switch, if any]                (radiogroup, as today)
[Chart drawing]                       accessible, role "image", label = summary;
                                      the raw SVG hidden (importantForAccessibility="no-hide-descendants")
[Summary sentence]                    visible Text, scales fully (no cap)
[Show as list ▸]                      48 dp button; opens the values as a plain list (or a sheet on the cover)
```

1. **The summary describes the trend, not every point:**
   - "Waist down 2.5 cm over 4 weeks"
   - "Back 12 sets, the most this week; glutes 3, the fewest"
   - "Effort about your usual week"

   It's the chart's `accessibilityLabel` **and** a visible line. The same text means one source of truth (review, UK Government Analysis Function; Highcharts; Fossheim).
2. **"Show as list"** shows the values as rows (date or label, then value and unit). These are real `Text`, uncapped, so they scale to 200% and TalkBack reads them in order. This satisfies 1.1.1 and 1.3.1, and makes the drawing's capped labels acceptable (inference).
3. **No colour-only meaning:**
   - **Line charts:** raw dots vs the trend line differ by **shape** (dots vs a solid line), not only colour.
   - **Bars:** a **value label** at the end of each bar where it fits; otherwise the list carries it.
   - **Series:** **direct labels** instead of legends (review, Fossheim; GSS).
   - **The muscle map's shades** (primary solid, secondary light) are colour plus lightness. The **text list beside it** ("Back · Chest · Front shoulders") is what makes it pass 1.4.1, so it's required, not optional (inference from Understanding 1.4.1).
4. **Contrast:** check bar, line and region colours at 3:1 against the surface in **both themes**. The design tokens' `muted` text on `surface` must reach 4.5:1 for chart labels.
5. **Stepping through points (optional):** for the weight and waist trends, `accessibilityRole="adjustable"` with `accessibilityValue.text` ("12 Nov, 96.5 cm") and increment and decrement actions. TalkBack users then step through points with a swipe up or down. **Not needed for bar charts**, where the list is enough (vendor-doc, React Native accessibility).
6. **Taps:** if a chart supports tapping a bar or point, the value shows in a bubble that stays until dismissed (1.4.13). The same value is always in the list, never only in the bubble.
7. **Hints:** keep `accessibilityHint` short or omit it; TalkBack always reads hints on Android (vendor-doc, React Native).

**react-native-svg:**
- Its docs list no accessibility props, and individual shapes aren't documented as TalkBack targets (vendor-doc).
- The `Svg` root passes view props through to the native view: source inspection, unverified. Today's code relies on that.
- **Safer:** put `accessible`, the role and the label on a wrapping `View`, and hide the `Svg`'s descendants (unverified pattern from other libraries, inference).

## 4. Testing (QA 1 and QA 2, then the owner)

The emulator can't drive TalkBack gestures, so the QA lanes check the **accessibility tree** instead, and real reading goes on the owner's list (corrected after QA 3 on #503). All adb goes through `app/scripts/adb-emu.sh` (COMMON §7), with `ADB_EMU_SERIAL` set to your own emulator: the default, emulator-5554, may be another lane's, and these settings persist.

**On the emulator, folded to the cover screen:**

1. **Make the text and display bigger:**
   - `ADB_EMU_SERIAL=emulator-<port> app/scripts/adb-emu.sh shell settings put system font_scale 2.0`;
   - `ADB_EMU_SERIAL=emulator-<port> app/scripts/adb-emu.sh shell wm density` to note the current value, then `ADB_EMU_SERIAL=emulator-<port> app/scripts/adb-emu.sh shell wm density <about 1.2× that>`.
2. **Read the tree:** `ADB_EMU_SERIAL=emulator-<port> app/scripts/adb-emu.sh exec-out uiautomator dump /dev/tty` on each Progress screen. Check:
   - **one node per chart**, with the summary as its content description, and no nodes for the SVG's parts;
   - the **visible summary** is its own text node, and nothing is cut off at 200% (compare with a screenshot);
   - **"Show as list"** is a clickable node at least **48 dp** in both directions (its bounds in px ÷ density/160);
   - after opening the list, **every value is its own text node**, in order.
3. **Contrast,** in place of Accessibility Scanner (a Play app the QA AVDs can't install): check the chart colours in the design tokens, **in both themes**, at **3:1** for bars, lines and regions against the surface, and **4.5:1** for chart text.
4. **Put it back:** `ADB_EMU_SERIAL=emulator-<port> app/scripts/adb-emu.sh shell settings put system font_scale 1.0` and `ADB_EMU_SERIAL=emulator-<port> app/scripts/adb-emu.sh shell wm density reset` (emulator settings persist between runs).

**Automated** (runnable as written):
- RNTL: `getByRole('image', { name: /…/ })` for the summary, plus the list rows by text;
- a test that the summary `Text` has **no** `maxFontSizeMultiplier`.

**The owner's post-install list** (on the real Fold, cover screen, TalkBack on, largest font):
- each chart reads its summary as one stop;
- "Show as list" is reachable and reads every value in order;
- nothing is cut off.

## 5. Proposal summary

| Item | Value |
|---|---|
| **What changes** | A shared `ChartFrame` (header, chart as one image, a visible uncapped summary, "Show as list"); direct labels; no colour-only meaning; a required text list beside the muscle map; optional point stepping on trend lines. |
| **Where first** | New charts from 1.7 (muscle map, effort, waist) use it from the start (§6). Existing Progress charts move to it next. |
| **Data and permissions** | None. |
| **Owners** | App 2 (Progress: `ChartFrame`, the existing charts, effort, waist) and App 1 (the session-review muscle outline). QA 1 and QA 2 test per §4. |
| **Size** | **S–M**: the component S; migrating the existing charts S; QA checks per chart. |

## 6. Decisions (PM, 2026-12-02)

1. **`ChartFrame` is required** for every new chart from **1.7**.
2. **Point stepping** (adjustable) on the weight and waist trends: **later**.
3. **eslint-plugin-react-native-a11y:** goes to the CI and tooling lane.

## Sources (read 2026-12-02)

| Kind | Source |
|---|---|
| standard | WCAG 2.2: https://www.w3.org/TR/WCAG22/ · WCAG2ICT (applying WCAG to apps): https://www.w3.org/TR/wcag2ict-22/ · WAI complex images tutorial: https://www.w3.org/WAI/tutorials/images/complex/ |
| standard | Understanding 1.4.1 Use of colour: https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html · 1.4.11 Non-text contrast: https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html · 2.5.8 Target size: https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html |
| vendor-doc | Android: custom-view accessibility, https://developer.android.com/guide/topics/ui/accessibility/views/custom-views · making apps accessible, https://developer.android.com/guide/topics/ui/accessibility/apps · Android 14 nonlinear font scaling, https://developer.android.com/about/versions/14/features |
| vendor-doc | React Native: accessibility, https://reactnative.dev/docs/accessibility · Text (`allowFontScaling`, `maxFontSizeMultiplier`), https://reactnative.dev/docs/text · react-native-svg usage, https://github.com/software-mansion/react-native-svg/blob/main/USAGE.md |
| vendor-doc | Google: TalkBack, https://support.google.com/accessibility/android/answer/6283677 · Accessibility Scanner (not used: a Play app), https://support.google.com/accessibility/android/answer/6376570 |
| review | UK Government Analysis Function, data visualisation (charts): https://analysisfunction.civilservice.gov.uk/policy-store/data-visualisation-charts/ · Highcharts accessibility module: https://www.highcharts.com/docs/accessibility/accessibility-module · Chartability: https://chartability.github.io/POUR-CAF/ · Fossheim, accessible data visualisation: https://fossheim.io/writing/posts/accessible-dataviz-design/ |
| review | React Native Testing Library queries: https://oss.callstack.com/react-native-testing-library/docs/api/queries · eslint-plugin-react-native-a11y: https://github.com/FormidableLabs/eslint-plugin-react-native-a11y |
| unverified | react-native-svg `Svg.tsx` (props passed to the native root), issue #1404 (no `<title>` support) |
| not collected | Material Design 3 data-visualization pages (404); the TalkBack gestures page; WCAG2ICT's 2.5.8 and 1.4.13 sections (page cut off) |
| internal | `app/src/features/progress/` (WeightChart, DailyBars, LiftChart, Staircase, chart.ts), the font-scale constants (`HERO_MAX_SCALE`, `LABEL_MAX_SCALE`, `CELL_MAX_SCALE`), muscle-map.md, session-effort.md, body-tracking.md |
