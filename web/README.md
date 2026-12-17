# Nokaru on the web

The whole Nokaru app in a browser, designed for the web: desktop, tablet and phone. It's a
client-side app (no server rendering, no runtime server), so it can be served from GitHub Pages
together with the marketing site, at **`nokaru.app/web/`** (owner decision, 2026-12-17).

**Nothing here deploys.** It runs locally against a local Nokaru server with a synthetic
`@example.test` account. Deploying needs Security's GO and a server change first (see
`docs/server-proposal.md`).

## What it does

| Area | What you can do |
|---|---|
| **Today** (`/`) | Calories left, protein, meals by slot with quick logging, water, steps, the weight trend, gym (next, open or done) and the week at a glance |
| **Food** (`/food`) | Day-by-day log; log a meal by description, from your usuals, leftovers or My foods; edit items, correct and re-estimate, portions, labels; usuals, leftovers and My foods |
| **Recipes** (`/recipes`) | The shared library and your own recipes: search, filters, favourites, hidden; a recipe page with a servings scaler and "I made this"; write, edit and import recipes |
| **Move** (`/move`) | The next session at your gym; the live gym day (warm-ups, up to 10 sets, "Done as", weight labels, rest timer, add a lift, keep it, end workout); other workouts; the lift library |
| **Plans** (`/plans`) | Every plan week by week; build one from scratch or a template; add, remove, reorder and swap lifts; sets, reps, rest, progression and start weights; move days; lighter weeks and the set ramp. **Mocked** until the server has plans |
| **History** (`/history`) | Every day as a sortable table or a calendar; a day's meals, water, weight and workouts; a session review with set editing; activities |
| **Progress** (`/progress`) | Weight trend and goal, calories and protein by week, steps, strength per lift, muscles worked, body measurements |
| **Settings** (`/settings`) | Profile, targets, appearance, gyms (equipment, plates, hours), added lifts, Claude access, food preferences, hidden recipes, account |

Everywhere: **Ctrl+K** (⌘K, or `/`) opens a command palette. It jumps to any screen, or logs in
one line: `water 300`, `weight 72.4`, `lunch: lentil soup`, `day off`.

**Weights follow the app's convention:** one dumbbell for two-dumbbell lifts, the barbell with
the bar, the pin on a stack, plates only when the sled is unknown, and the total with the sled
when it's known (`src/data/gym.ts`, from the app's `weightBasis.ts`).

## Run it locally

You need Node 24, a local Nokaru server (`docs/dev-environment.md` in the repo) and Chrome or
Chromium for the checks.

1. **Start the local server on its own port** (from `server/`). Check autoOpen first, since a
   start can open a browser tab otherwise:

   ```bash
   grep -n autoOpen config/admin.ts
   ```

   ```bash
   scripts/local-env.sh --port 1347 && npm run build && npm start
   ```

2. **Seed a synthetic account** (from `web/`). The password comes from the environment and is
   never printed:

   ```bash
   SEED_EMAIL=web-tester@example.test SEED_PASSWORD='<a test password>' node scripts/seed-local.mjs signup
   ```

   ```bash
   (cd ../server && npm run user:approve -- web-tester@example.test)
   ```

   ```bash
   SEED_EMAIL=web-tester@example.test SEED_PASSWORD='<a test password>' node scripts/seed-local.mjs data
   ```

3. **Start the app:**

   ```bash
   NOKARU_LOCAL_STRAPI=http://127.0.0.1:1347 npm run dev
   ```

   Open <http://127.0.0.1:5181> and sign in with the seeded account.

### The whole site on your home network (phone testing)

`scripts/build-pages.mjs` builds the marketing site and the app into one folder, the way Pages
would serve them. Then Vite's preview server serves that folder to your LAN, proxying `/api` to
the local server, which stays on 127.0.0.1:

```bash
node scripts/build-pages.mjs
```

```bash
NOKARU_LOCAL_STRAPI=http://127.0.0.1:1347 WEB_HOST=0.0.0.0 ./node_modules/.bin/vite preview --port 5182 --strictPort --outDir ../../../../.scratch/site/pages-dist
```

The marketing pages are at `http://<this machine's LAN IP>:5182/`, and the app at `/web/`.

## Stack, and why

- **Vite, React 19, TypeScript.** A static client-side bundle, as GitHub Pages needs.
- **TanStack, adopted where it earns its place** (owner request, 2026-12-17; versions pinned):
  - **Router 1.171:**
    - type-safe routes and search params (`/food?date=…`, `/history?view=calendar`);
    - code splitting per area with `lazyRouteComponent`;
    - **hash history** (`/web/#/food`), since Pages has no rewrites (`docs/server-proposal.md` §1).
    - It replaced React Router.
  - **Query 5.108:** server state for every per-user collection, with optimistic writes that roll
    back on error, retries, and refetch on focus (`src/data/store.tsx`).
  - **Form 1.33:** the bigger editors with arrays (the plan editor and the recipe editor). Small
    forms stay plain React.
  - **Table 9.3 and Virtual 3.15:** History's day table (sortable and virtualised), My usuals, My
    foods and the lift library.
  - **Not TanStack Start:** this app needs no server functions or SSR. Start's SPA mode would add a
    framework layer without changing what ships, and Astro already builds the marketing pages
    cleanly.
- **Shared code, not copies:**
  - the models come straight from `server/src/shared` as `@nokaru/shared`: schemas, targets, trend,
    the exercise library, the gym rules and equipment;
  - the app's small pure helpers are ported with a comment naming their source.
  - The web doesn't import React Native code.
- **Bundle:** vendor code is split into `react`, `tanstack` and `zod` chunks, and each area loads
  when first visited. The lift library data (about 150 KB) is the largest single piece.

## Security model (Security review, 2026-12-17)

- **Hosted builds hold no session token in JavaScript.** The API's HttpOnly cookie is the only
  credential, sent with `credentials: 'include'` to the exact API origin. Writes carry
  `X-Nokaru-Web: 1`.
- **Token mode (a Bearer token in sessionStorage) is for local builds only.** It's a build-time
  constant that a hosted build can't turn on.
- **A strict CSP** is the first element in `<head>`, with `connect-src` exactly the API. The app
  refuses to render in a frame, sends no referrer, and is `noindex`.
- `scripts/check-bundle.mjs` enforces the rules above, plus no `dangerouslySetInnerHTML`, no
  computed URLs in `href`/`src` and no service worker.
- `scripts/build-pages.mjs` fails if any page outside `/web/` gets script, or if the privacy
  page's words differ from the live page.

## Checks

| Command | What it checks |
|---|---|
| `./node_modules/.bin/tsc --noEmit -p .` | types |
| `node scripts/check-bundle.mjs [<built dir> [<API origin>]]` | the security rules above, on the source and a built bundle |
| `node scripts/check-pages.mjs <routes…>` | signs in, opens each route at 390, 820 and 1440 px: axe, overflow, console and `/api` errors, screenshots |
| `node scripts/build-pages.mjs` | the one-site build and its checks |

On this machine, browser checks run one at a time under
`flock /home/dmehaffy/Documents/Lifestyle/.scratch/web-checks.lock`, and builds under `heavy.lock`.

## What's mocked or missing

- **Plans** use a typed mock of the proposed `training-plans` API (`src/data/plans/`), kept in the
  browser's localStorage. The contract is `docs/server-proposal.md` §4, for Server to build.
- **Claude access** and **food preferences** can't be exercised against a local server: it has no
  connected app and no food-profile flag.
- **Left out on the web:** meal photos, label photos and barcodes, Health Connect, eased sets,
  "Do this again", voice, notifications, and the app's "Fill" tool.
- **Sign-in:** two-step sign-in isn't supported yet. Password, email, two-step and account
  deletion stay in the phone app.

## Files

```
web/
  src/data/     api client (cookie or local token), TanStack Query store, gym helpers, plans contract + mock + templates
  src/ui/       shell, kit (panel, fields, toasts), command palette, charts, icons
  src/pages/    today, food, recipes, move, plans, history, progress, settings (each owns its routes)
  scripts/      seed-local, check-pages, check-bundle, build-pages
  docs/         server-proposal.md (Pages, auth, CORS, plans API), web-design.md, builder-brief.md
```
