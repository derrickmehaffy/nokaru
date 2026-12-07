# Server changes the web app would need (proposal)

**Status: proposal only. Nothing in `server/` is changed on this branch.** This builds on the
existing design spec (`docs/superpowers/specs/2026-12-01-nokaru-web-design.md`, §2–§4), which has
the full reasoning and both security review rounds. This note lists only what the prototype
showed, in order of need.

## What the prototype needed: nothing

Locally the prototype reads a local Strapi through the Vite dev proxy, so the browser only ever
talks to its own origin. Two dev-only details make that work without touching the server:

- **Same origin through the proxy:** no CORS change.
- **The proxy presents the request as the server's own origin**, so Better Auth's origin check
  passes. This is local development only, against a local server. The real web app is served
  same-origin (below) and needs no such rewrite.

**Tried end to end on 2026-12-07** against a fresh local server (`scripts/local-env.sh`) with a
seeded `@example.test` Member. It needed no server change. Two things it found:

- **The local server trusts `http://localhost:<port>` as its own origin, not `http://127.0.0.1:<port>`.**
  Better Auth refuses a sign-in or sign-up with `MISSING_OR_NULL_ORIGIN` or an untrusted origin
  whenever fetch-metadata headers are present, and Node's `fetch` sends them too. The dev proxy and
  the seed script send the `localhost` form. Nothing to change on the server; worth one line in
  `docs/dev-environment.md`.
- **Seeding a test account takes three steps:** sign up, follow the link in `.tmp/emails`, then
  `npm run user:approve`. A dev-only `npm run user:seed -- <email>` that does all three, refused
  outside development, would save every session these steps. Optional.

**Auth is the app's Bearer flow:** sign in, read the `set-auth-token` header, then call the per-user
APIs with `Authorization: Bearer`. The token lives in memory only. That's fine for a prototype; the
real app shouldn't hold a token readable by script.

## W0: the foundation (needed before anyone but the owner uses it)

1. **Serve the built bundle from the server, on its own origin** (spec §2.2, option C plus the
   Security condition):
   - on the default server, a custom domain such as `app.nokaru.app` on the same Cloud project, so
     the web app never shares an origin with the Strapi admin (spec Q9);
   - on self-hosted servers, `WEB_ENABLED`, off by default.
2. **HttpOnly cookie sessions** for an allow-list of per-user routes:
   - `__Host-` prefix, `SameSite=Lax`;
   - the session row marked `web`, with a shorter server-side lifetime (12 hours idle, 7 days at
     most);
   - listed in the app's sessions screen, labelled "Web · <browser>".
3. **CSRF:**
   - every cookie-authenticated non-GET needs an `X-Nokaru-Web: 1` header, checked by one small
     middleware;
   - a request carrying both a cookie and a Bearer token for different sessions is refused.
4. **Security headers** set by the server: a strict CSP with no inline script and `frame-ancestors
   'none'`, plus HSTS. The bundle already loads nothing from third parties; fonts are bundled.
5. **App-only actions refused server-side for web sessions,** not just hidden: password, email,
   two-step, Claude access and account deletion.

## W1: reads the prototype does on the device today

The prototype pulls **every** row of each type with the keyset pull (`sync.md`) and adds them up in
the browser. That's fine for months of data, but a year of meals is thousands of rows. Proposed:

- **`GET /api/me/daily?from=&to=`**, owner-scoped and at most 366 days. One row per day:
  - meal count, calories and protein;
  - steps, water total, the day's weigh-in, and whether it was a day off or a gym day.

  It is the same arithmetic as the app's Today screen, done in SQL. Food, Progress and the Today
  week strip would read only this.
- **Range filters on the existing per-user collections** (`filters[localDate][$gte]`/`[$lte]`), so a
  day or a week can be read without a full pull. The keyset rules stay the same.
- **No photo route for cookie sessions** in v1 (spec Q5). The day view shows no thumbnails.

## W2 / W3: what the Plan page mocks

The Plan page's two builders work in memory and never save. To make them real (spec §1.3–§1.4,
§2.4–§2.5):

- **Menus:** a `menu` type (name, 1–14 days, slots holding usual, recipe or food entries with
  servings) and favourites.
- **Workout plans:**
  - `plan` and `plan-version` (weeks, each with its session templates and an optional label);
  - `session-template`: ordered slots of library exercise ids, sets, a rep range and rest;
  - validated against `EXERCISE_LIBRARY`, never free text;
  - publishing a version of the assigned plan asks for step-up (spec T13).
- **App side (W3b):** the app runs a published plan as it runs the built-in one. This is the
  biggest piece of work, and it isn't web work.

## Open server questions

- Should `/api/me/daily` exist for the app too (the phone's Today screen and widget), or stay
  web-only?
- Is a second custom domain on the Strapi Cloud project possible (spec Q9)? If not, the admin moves
  to its own host before W0 ships.
