# Accessibility

Nokaru should be usable by everyone who wants to track their health calmly, including people who use
a screen reader, large text, or other access settings.

## Our commitment

- **The goal is WCAG 2.2 level AA** for the Android app and the nokaru.app website. For the app we
  apply WCAG through Android's own guidance (TalkBack, touch targets, font scaling, contrast).
- Accessibility problems are treated as bugs, not feature requests.
- This is a small project with one maintainer, so we can't promise a fix date. Every report is
  read and answered with what will happen next.

## Supported environments

**The app**

| | |
|---|---|
| Android | 8.0 and later (API 26, `minSdk 26`); built for foldables and phones, both postures |
| Screen reader | TalkBack |
| Text size | Android font size and display size up to **200%** |
| Themes | dark and light, following the system setting |
| Input | touch; most controls also have a text label for TalkBack |

**The website** is built for current versions of Chrome, Firefox, Safari and Edge (tested in Chrome), with keyboard
only, screen readers, browser zoom to 200%, dark and light (`prefers-color-scheme`) and reduced
motion (`prefers-reduced-motion`). It runs no JavaScript.

## What we check today

- **Website:** every page was checked with [axe-core](https://github.com/dequelabs/axe-core)
  against WCAG 2.2 A and AA in both themes, at phone and desktop widths, in the last site review,
  with no violations. Every link and button shows a visible focus ring. This check runs by hand,
  not yet in CI.
- **App:** the app uses the same colour tokens as the website, in dark and light. Interactive
  controls carry accessibility labels, and component tests find many controls by those labels.

## Known limitations

We'd rather tell you than have you find out. As of app version 1.7:

- **No full TalkBack audit yet.** Controls have labels, but no one has yet gone through every
  screen and flow with TalkBack from start to finish. Reading order, announcements of changes
  (such as an estimate filling in) and custom controls may be rough.
- **Some text stops growing before your font size does**, so large numbers and fixed-width layouts
  still fit. The main cases:
  - **1.3×:** tab and navigation rail labels, the small line above screen titles, small badges in
    Settings, and number cells and small labels in tables and editors (meal totals, the meal breakdown
    table and its column headings, the food and saved-meal editors, photo and barcode results, the recipe
    page's stats, and some chart labels);
  - **1.4×:** a few summary numbers (the Activity screen's time, a History day's total and the week
    summary tiles);
  - **1.5×:** a few small labels in gym set rows, the consistency card and the effort weeks;
  - **1.6×:** screen titles and the big numbers (Today's calories, protein and stat chips, Progress,
    the check-in stats, setup, and the gym timers and steppers), the meal log box, the sign-in code
    digits, and date and time pickers;
  - icons don't scale with text.

  Other text, such as body copy, lists and most labels, follows your font size. At 200%, the capped
  text is smaller than the text around it. This list covers the main cases rather than every
  screen.
- **Charts** on the Progress screen each have a summary sentence and a list of every value, read by
  TalkBack, but like the rest of the app they haven't had a full TalkBack pass.
- **Logging a meal from a photo** needs a photo; typing a meal always works instead.
- The app has not been tested with Switch Access or external keyboards.

If one of these stops you, tell us: reports decide what gets fixed first.

## Report a barrier

- **On GitHub:** [open a bug report](https://github.com/derrickmehaffy/nokaru/issues/new?template=bug_report.yml)
  and say it's an accessibility issue; a maintainer adds the `accessibility` label.

It helps to know the screen or page, what you were trying to do, what assistive technology or
settings you use (for example TalkBack, font size 200%), and your device and app version. Please
leave out passwords and your own health data.
