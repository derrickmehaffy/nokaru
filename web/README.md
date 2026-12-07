# Nokaru on the web: a local prototype

A browser version of Nokaru for **phone, tablet and desktop**, to click through locally. It is
**not deployed** and nothing here publishes: no PR, no workflow, no Pages, no release. All the data
is synthetic unless you point it at your own local server.

![Today on a desktop](screenshots/desktop-today.png)

## Run it

You need Node 24 (the repo's `.nvmrc`) and a local Chrome or Chromium for the screenshots.

```bash
cd web
npm ci
npm run dev
```

Then open <http://127.0.0.1:5181>. It starts on **sample data**, a made-up person generated in the
browser, so there's nothing else to set up.

Other commands:
- `npm run build`: typecheck, then build the bundle to `dist/`;
- `npm run screenshots`: with `npm run dev` running, saves every page at three widths to
  `screenshots/`, and fails loudly on overflow, console errors or axe violations.

### Against a local Nokaru server (optional)

1. Start the server locally as in `docs/dev-environment.md` (port 1337).
2. Use a throwaway `@example.test` account.
3. In the web app, go to **Settings › Data › Use my local server**.

The dev server forwards `/api` to `http://localhost:1337`. To use another port, set
`NOKARU_LOCAL_STRAPI=http://localhost:<port>` in `web/.env.local`. **Any target that isn't localhost
is refused** when Vite starts, and **any email that isn't `@example.test` is refused** at sign-in,
so the prototype can't reach production or a real account.

## What's built

| Page | Phone | Tablet and desktop |
|---|---|---|
| **Today** | Calories ring, protein, steps and water; today's meals; weight trend; the week's calories; last gym session | Same, three columns |
| **Food** | 7, 30 or 90 days: averages, calories and protein charts, day-by-day table with CSV download, how meals were logged, most-eaten meals | Charts side by side |
| **Food › a day** | Every meal by slot, each item with amount, calories and protein, where the numbers came from (estimated, recipe, usual, label, photo) and whether you edited them | A sticky day-total panel |
| **Progress** | Weight trend over weigh-ins with the goal line, rate, weeks to goal; steps and water bars; week-by-week table | Wide charts |
| **Gym** | Stats, a month calendar of sessions, hard sets by muscle this week, lift progress per exercise, sessions a week, all sessions | Two-column |
| **Gym › a session** | Each exercise's sets (warm-ups marked), "up from last time", cardio, effort, note | A sticky summary panel |
| **Plan › Workout plan** | A 12-week map of which session runs when, week labels, "copy down", session templates (exercise, sets, order), weekly sets per muscle with a warning over 20 | Built for this width |
| **Plan › Menus** | Days of breakfast, lunch, dinner and snack from your usuals, recipes and past meals; favourites; live totals against your targets; the recipes to cook | Three days across |
| **Settings** | Theme (dark, light, match device), sample or local data, and what stays in the app | |

**Charts:**
- the weight trend and the muscle counts are **the app's own code** from `server/src/shared`
  (`emaTrend`, `weeklySetsByMuscle`, `EXERCISE_LIBRARY`), not copies, so the web and the phone
  always agree;
- each chart is plain SVG with a table near it.

## What's mocked

- **All data on first load:** about 200 days of a synthetic, metric, mostly vegetarian profile on
  the built-in three-day machine plan (`src/data/sample.ts`). It's seeded, so every load and every
  screenshot is the same.
- **The Plan page saves nothing.** Both builders live in the tab's memory; "Send to the app" and "Use
  in the app" are disabled, since those need new server types (`docs/server-proposal.md`).
- **Local-server mode is read-only, and partial:**
  - it reads meals, weigh-ins, steps, water, workouts, gyms, days off and `/api/me`, mapped to the
    shared schemas' field names;
  - targets come from the profile's own numbers, or `computeTargets` when it has none, as in the
    app;
  - figures always show in kg, even for an account set to imperial;
  - two-step sign-in isn't supported;
  - **it hasn't yet been tried against a running local server**: an approved `@example.test`
    Member account is needed for that.

## Design choices

- **The web reads and plans; the phone logs.** This follows the design spec
  (`docs/superpowers/specs/2026-12-01-nokaru-web-design.md`, §1.1):
  - meals, weigh-ins, water, live workouts, photos, Health Connect and account security stay in
    the app;
  - every place you might expect an edit says "this happens in the app" instead;
  - the web adds what a big screen is good at: long ranges, tables, CSV, and building plans and
    menus.
- **One layout for three form factors.** The DOM is the same and CSS chooses:
  - **phone (under 600 px):** bottom tabs, like the app's cover screen;
  - **tablet (600–1023 px):** an icon rail, like the app's wide layout;
  - **desktop (1024 px and up):** a labelled sidebar, with a 12-column grid from 1200 px.
- **The app's look, "Instrument":**
  - the same tokens (`app/src/theme/tokens.ts`), radii, type scale, and Inter with Space Grotesk
    for numbers;
  - dark first;
  - colour only where there's data: mint for calories and progress, orange for protein, blue for
    steps, gold only for the goal;
  - the Step mark from `design/brand`.
- **Nothing from third parties:**
  - fonts are bundled from npm, and the icons are drawn inline;
  - no analytics;
  - nothing in localStorage or cookies; the theme and any local session live in memory.
- **Stack:** React 19 and React Router 7 on Vite. It's a static bundle the server could serve
  itself (spec §2.2, option C). I didn't reuse the Expo app through react-native-web:
  - the app leans on native modules (Health Connect, SecureStore, the camera, notifications);
  - the phone's layouts would fight a desktop table-and-chart layout.

  Sharing `server/src/shared` gives the parts that matter (the models) without that weight.
- **Accessible by default:**
  - a skip link and labelled landmarks;
  - tables have captions and header cells, charts have text labels, meters have values;
  - focus rings follow the accent colour;
  - the screenshot script runs axe (WCAG 2.2 AA plus best practice) on every page at every width:
    currently 0 violations.

## Screenshots

`screenshots/<width>-<page>.png`:
- **widths:** `mobile` (390 px), `tablet` (820 px) and `desktop` (1440 px);
- **pages:** `today`, `food`, `food-day`, `progress`, `gym`, `gym-session`, `plan`, `settings`;
- **light theme:** also `today-light` and `progress-light` at each width.

They're full-page captures. On the phone and tablet shots, the bottom tabs or rail appear once,
where the viewport ended.

## Open questions for the owner

1. **Phone browsers:** read and plan only, as built? Or should mobile web also log the quick things
   (water, a weigh-in, a day off)? The spec keeps logging in the app.
2. **Plans first or menus first?** Both are mocked. Workout plans are the bigger job because the
   app has to run them (W3b); menus are smaller (W2).
3. **Where it lives:** `app.nokaru.app` as a second domain on the same server (recommended, spec
   Q3/Q9), so it never shares an origin with the Strapi admin.
4. **Who gets it first:** only you behind a flag, then all Members (spec Q1)?
5. **Meal photos on the web:** keep them app-only for v1 (recommended, spec Q5)?
6. **Export:** CSV per table is in the prototype. Do you also want a full JSON export of your data
   (behind your password)?
7. **Theme:** dark by default like the app, with light and "match device" in Settings. OK?

## Files

```
web/
  src/data/        types, the sample generator, local-server reads, derived read models
  src/ui/          shell (nav per width), charts, icons, small parts
  src/pages/       Today, Food (+ day), Progress, Gym (+ session), Plan, Settings
  scripts/         screenshots.mjs (puppeteer-core + axe-core, local only)
  docs/            server-proposal.md
  screenshots/     the captures above
```
