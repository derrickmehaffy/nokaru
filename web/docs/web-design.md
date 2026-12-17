# Nokaru on the web: design and build rules

The web version is the whole app in a browser, built for the web: not a stretched phone screen.
It talks to a local Nokaru server through the same API the app uses, and writes to it.

## Look

- **The app's "Instrument" tokens** (`src/styles.css`): calm, matte, low-chroma, dark first.
  Colour only where there is data: `--accent` (calories, primary actions), `--protein`, `--steps`,
  `--water`, `--gold` (personal bests). Light theme comes from the same tokens.
- **Type:** Inter for text; Space Grotesk (`.num`, `.t-display`, `.t-hero`, `.t-headline`) for
  every number, tabular. Sentence case everywhere. No all-caps labels except the existing
  `.t-section` (use sparingly).
- **One bold moment per page, everything else quiet.** No gradient washes, no decorative shadows,
  no "card for everything": use cards to group, plain rows and tables for lists.

## Layout: what makes it a web app

- **Widths:** phone < 600 (bottom tabs), tablet 600–1023 (rail), desktop ≥ 1024 (sidebar).
  `.main` is up to 1360px wide.
- **Desktop uses the width.** Two or three columns where the content has two or three parts
  (for example, a list on the left and its detail or summary on the right). Lists of records are
  tables (`table.data`) on desktop with sortable or scannable columns; on a phone they become rows.
- **Detail and editing open in a `Panel`** (`ui/kit.tsx`, native `<dialog>`): from the right on
  desktop and tablet, a sheet from the bottom on a phone. The page underneath keeps its place.
  Don't navigate away just to edit one thing.
- **Inline where it's quick:** a set's reps and weight, a glass of water, a day off are edited in
  place, not in a panel.
- **Keyboard:** everything reachable with Tab; Enter submits forms; Esc closes panels (free with
  `Panel`). Quick-add buttons have visible labels, not icons alone.

## Accessibility (must pass `scripts/check-pages.mjs`)

- axe clean at 390, 820 and 1440 px, no horizontal overflow, no console errors.
- Every control has a visible label or an `aria-label`. Use `Field` for form fields (it wires
  `label`, hint and error).
- Targets at least 44px. Focus visible (the global `:focus-visible` does it; don't remove outlines).
- Numbers that change after an action are announced: use `useToast()` for confirmations ("Water
  logged", with Undo where the action can be undone).
- Charts have a text alternative (a caption, a summary line or a visually hidden table).
- Respect `prefers-reduced-motion`.

## Copy

- Plain, short, active. A button says what it does ("Log meal", "Save sets", "End workout"); the
  toast uses the same verb ("Meal logged").
- Health wording follows `docs/reference/health-copy.md` in the main checkout
  (`/home/dmehaffy/Documents/Lifestyle/docs/reference/health-copy.md`): describe, don't judge;
  compare only with the user's own past; no red/amber/green or target gauges for health numbers.
- Reuse the app's own strings where a screen exists in the app (`app/src/features/**/copy.ts`), so
  the web and the phone say the same thing.

## Data

- **Read** rows with `useStore()` / `useRows(type)` (`src/data/store.tsx`). They are the server's
  own shapes (`server/src/shared/schemas.ts`, imported as `@nokaru/shared/schemas`).
- **Write** with `create(type, data)`, `update(type, documentId, patch)`, `remove(type, documentId)`.
  They are optimistic and roll back on error; catch the promise and call `useToast().fail(e)`.
- **Other endpoints** (profile, app-config, connected apps, recipes, the exercise library): call
  `api(method, path, body)` from `src/data/api.ts`. Public recipes: `api('GET', '/api/recipes…',
  undefined, { auth: false })`.
- **Dates:** `localDate` is the user's calendar day (`src/data/dates.ts`); `today` comes from the
  store. Times are ISO with offset (`new Date().toISOString()` is fine for UTC).
- **Capability flags:** read `appConfig` from the store; a feature that needs a flag shows only when
  it's the literal `true`, as in the app.
- **Shared logic:** import from `@nokaru/shared/*` (targets, trend, gym library, rules, live).
  The app's pure TypeScript under `app/src` can be read for behaviour, but the web doesn't import
  React Native code. Copy small pure helpers into your area if you need them, with a comment
  naming the app file they came from.
- Synthetic data only. Never production.
