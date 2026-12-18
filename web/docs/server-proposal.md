# Nokaru web: hosting, auth and the server work it needs

**Status: proposal.** Nothing in `server/` or `app/` changes on the `web/app` branch, and nothing
deploys. Server builds whatever is agreed here as normal PRs off main, with QA and Security
review. Owner constraints (2026-12-17): client-side rendered only, hostable on GitHub Pages, one
site together with the marketing pages, no runtime server and no server functions.

Contents:
1. [One static site](#1-one-static-site) (URL map, routing, base path)
2. [API base and CORS](#2-api-base-and-cors)
3. [How the browser holds the session](#3-how-the-browser-holds-the-session) (for Security)
4. [Plans: the API contract](#4-plans-the-api-contract) (for Server)
5. [Smaller server asks](#5-smaller-server-asks)

---

## 1. One static site

### Build

`web/scripts/build-pages.mjs` builds one folder for GitHub Pages:

1. `site/` with Astro, exactly as today (`npm run build` in `site/`), into `site/dist`;
2. `web/` with Vite, with `base` set to the app's path (`/web/`, the owner's decision), into `web/dist`;
3. copies both into one output folder (`.scratch/site/pages-dist` locally), the app under `web/`;
4. checks the result: every marketing URL from a site-only build is present, and each marketing
   HTML file is **byte-identical** to the site-only build (so the privacy page is word for word the
   same), and nothing in the app folder loads from another host except the configured API.

The marketing site is unchanged: same URLs, the same pages and the same CSP. There's no
analytics, and fonts are self-hosted (the app bundles its own copies through `@fontsource`).

### URL map

| URL | What | Built by |
|---|---|---|
| `/` | home | Astro (`site/src/pages/index.astro`) |
| `/privacy/` | privacy policy | Astro |
| `/open-source/` | open-source notices | Astro |
| `/open-in-app/` | the app-link landing page | Astro |
| `/404.html` | not found | Astro |
| `/robots.txt`, `/sitemap.xml`, icons, `og.png`, `CNAME` | as today | `site/public` |
| `/web/` | the web app (one `index.html` plus hashed assets in `/web/assets/`) | Vite |
| `/web/#/`, `/web/#/food`, `/web/#/plans/…` | app screens | client-side routes |

`/web/` is left out of `sitemap.xml` and gets `noindex`: it's a signed-in app, not content. The home page `/` stays the marketing home page; nothing redirects to the app. No existing `site/` route or asset uses `/web` (checked against `site/src`, `site/public` and the live sitemap; `https://nokaru.app/web/` answers 404 today).

### Routing: hash routes (`/web/#/food`)

Pages has no rewrite rules, so a deep link like `/web/food` can only work with one of:
- **a `404.html` copy of `index.html`**: Pages serves it for any missing path, the app boots and
  reads the URL. But every deep link and every refresh then answers **HTTP 404** (link previews,
  uptime checks and some browsers treat it as an error), and the site already has its own
  `404.html`: the two would have to be merged into one page that decides at runtime which to be,
  with a script the marketing site's CSP doesn't allow.
- **hash routes**: the path is always `/web/`, which exists and answers 200. The route lives after
  `#`, which never reaches the server.

**Chosen: hash routes** (TanStack Router's `createHashHistory`). Deep links and refresh always
work, with no coupling to the marketing site's 404 page, at any base path and on any origin. The
cost is a `#` in app URLs, which doesn't matter for a signed-in app that isn't indexed. If the app
later moves to a host with rewrites, switching to browser history is a one-line change.

### Base path: decided, `/web/` on nokaru.app

**Owner decision (2026-12-17): the app lives at `https://nokaru.app/web/`**, the same origin as
the marketing site, with hash routes after it. The base stays build-time config (`WEB_BASE`, default
`/web/` in `build-pages.mjs`), and nothing in the app hardcodes it. The trade-off that was weighed
(the "same origin" column is what was chosen, so its last row is now a Security action):

| | `nokaru.app/web/` (same origin as marketing): **chosen** | its own origin (e.g. `app.nokaru.app`) |
|---|---|---|
| Hosting | the one Pages site the repo already has | a second Pages site: GitHub allows one Pages custom domain per repository, so it needs a second repo (or another static host) |
| Isolation | shares the origin with the marketing pages: one origin's storage, and a script bug on either side reaches both | its own storage and CSP; the marketing site can't touch the app's session |
| Session options (§3) | same-site with an `api.nokaru.app` API either way | same |
| CORS origin to allow | `https://nokaru.app` | `https://app.nokaru.app` |
| Links from the home page | relative (`/web/`) | absolute |
| Risk today | low: the marketing site is static, with no third-party script and a strict CSP | lowest |
| Server change | **pending server change** (Security's review, with the PM) before anything is deployed here | not needed |

### Content Security Policy for the app

The app's `index.html` carries its own CSP (Pages can't send headers):
`default-src 'self'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline';
img-src 'self' data: blob:; font-src 'self'; connect-src 'self' <API origin>;
base-uri 'self'; form-action 'none'; object-src 'none'`.
`style-src-attr` allows only style **attributes** (React's `style={…}` for chart sizes and
progress bars), never `<style>` blocks or script. `frame-ancestors` can't be set by a meta tag,
which is one reason to prefer a cookie session with a server-checked Origin (§3).

---

## 2. API base and CORS

**Decided:** the app is served from `https://nokaru.app/web/` (§1), so the web origin below is
`https://nokaru.app`.

- **API base:** build-time config `VITE_API_BASE`, for example `https://api.nokaru.app`. Unset
  (local development and the LAN preview) means relative `/api`, which the Vite server proxies to
  a local Strapi on `127.0.0.1`. The built bundle works against either.
- **No secrets in the bundle.** It holds only the public API URL. `scripts/check-bundle.mjs`
  greps the built files for anything that looks like a key or token and for any host other than
  the API's.
- **CORS on Strapi** (`config/middlewares.ts`, `strapi::cors`), for the web origin only (the
  phone app sends no Origin, so it's unaffected):
  - `origin`: exactly the web origin, `https://nokaru.app`, from an env var (`WEB_ORIGINS`), never `*`;
  - `methods`: `GET, POST, PUT`; `headers`: `authorization, content-type, x-nokaru-web`;
  - `expose`: `set-auth-token` (only for the Bearer option in §3);
  - `credentials: true` only for the cookie option;
  - `maxAge`: 600.
- **Better Auth** adds the same origin to its trusted origins, so sign-in passes its origin check.
- **Rate limits** stay as they are: the browser shares the app's per-IP sign-in limits.

---

## 3. How the browser holds the session

For Security to review. Two options, and the prototype runs option A against a local server only.

### A. Bearer token in `sessionStorage` (what the prototype does)

- Sign in with `POST /api/auth/sign-in/email`, read the `set-auth-token` header, and keep the token
  in `sessionStorage` (per tab, gone when the tab closes), then send `Authorization: Bearer` on
  every call. **No server change except CORS.**
- **Exposure:** any script running in the app's origin can read the token. The defences are the
  strict CSP (no inline or third-party script), React's escaping, no `dangerouslySetInnerHTML`,
  and no user-supplied URLs in `href` or `src`. A stolen token works from anywhere until it
  expires: today that's the app's 7-day session.
- **To narrow it:** mark sessions created with a web header (`X-Nokaru-Web: 1`) as `web` with a
  short lifetime (12 h idle, 7 days at most). List them in the app's sessions screen as
  "Web · <browser>", so they can be signed out.

### B. HttpOnly cookie on the API's own host (recommended for production)

- `nokaru.app` and `api.nokaru.app` are **same-site** (the same registrable domain), so a cookie
  set by `api.nokaru.app` with `SameSite=Lax; Secure; HttpOnly` is sent on the app's
  `fetch(…, { credentials: 'include' })`. Third-party cookie blocking doesn't apply. (With a
  Strapi Cloud `*.strapiapp.com` API host it would be cross-site and blocked: the API needs a
  custom domain under nokaru.app.)
- **Script can't read the session,** so an XSS bug can act as the user while the page is open,
  but can't take the session away.
- **Needs on the server:**
  1. a cookie session for an allow-list of per-user routes. Host-only (no `Domain`), `Path=/api`,
     `SameSite=Lax`, with the web lifetimes above;
  2. **CSRF:** every cookie-authenticated `POST`/`PUT` must carry `X-Nokaru-Web: 1` (a custom
     header can't be sent cross-origin without a CORS preflight, which only the web origin passes)
     **and** an `Origin` equal to an allowed web origin. Anything else is 403;
  3. a request carrying both a cookie and a Bearer token for different sessions is refused;
  4. sign-out clears the cookie and revokes the session.
- **App-only actions refused for web sessions,** server-side and not just hidden: password, email,
  two-step, account deletion and Claude access levels, until Security agrees otherwise.

**Decided by Security (2026-12-17): option B**, the HttpOnly cookie on the API's own host. Option A
is for local development only: `sessionStorage` (never `localStorage`), and never
`credentials: 'include'`.

**How the web builds it** (`src/data/api.ts`):
- **Hosted builds hold no session token in JavaScript at all:** no reading `set-auth-token`, no
  `Authorization` header and no in-memory token. The HttpOnly cookie is the only credential, sent
  with `fetch(…, { credentials: 'include' })` to the exact API origin only, with `X-Nokaru-Web: 1`
  on every write (the browser sets `Origin`).
- **Token mode (A) is a build-time constant** (`__NOKARU_TOKEN_AUTH__`), true only when the build
  has no `VITE_API_BASE`. `vite.config.ts` refuses to enable it for a hosted build, so the token
  code isn't in a hosted bundle at all. `check-bundle.mjs <dir> <API origin>` proves it: no
  `set-auth-token`, `sessionStorage` or `Bearer`, `credentials: 'include'` only in the API client's
  chunk, and `connect-src` exactly the API origin.
- **The cookie path is built against this contract now,** and tested once Server's web-session
  route exists. A hosted build can't deploy before that.
Security's full review is with the PM. A pending server change must land before anything is deployed
at `/web/`, and nothing deploys without Security's GO.

### Web-side hardening (done on `web/app`)

- **CSP** meta as the first element in `<head>`, with `connect-src` exactly the API origin and
  `worker-src 'none'; frame-src 'none'; media-src 'none'; manifest-src 'self'` added.
- **No framing:** the app refuses to render when `window.top !== window.self`.
- `<meta name="referrer" content="no-referrer">` and `noindex` on `/web/`.
- **No `dangerouslySetInnerHTML`,** no user value in `href`/`src`, no navigation to a computed URL,
  no service worker and no `credentials: 'include'`: `scripts/check-bundle.mjs` enforces all of
  these on the source and the built bundle.
- **The combined Pages output stays script-free outside `/web/`** (no script, frame or event
  handler, nothing registers a service worker, and the app writes nothing outside `/web/`):
  `scripts/build-pages.mjs` fails otherwise. The site's own `check-static.mjs` still runs in the
  site build.

### What the web app keeps in the browser (Security, PM; 2026-12-17)

- **Every key starts with `nokaru.web.`** (`src/data/localData.ts` lists them):
  - the local-only token, in sessionStorage (never in a hosted build);
  - a gym session in progress (`gymDraft.<user>`, localStorage);
  - the local-only plans mock (never in a hosted build; `check-bundle` fails a hosted bundle that
    contains it).
- **Sign-out clears all of them.** If a gym session is in progress, sign-out asks first: **End
  workout** (go and save it), **Keep it in this browser**, or **Discard and sign out**, the default.
  Only "Keep" leaves anything behind.
- **Sign-out ends the session on the server first.** Only the server can end the HttpOnly cookie,
  so if `POST /api/auth/sign-out` fails (offline, a 5xx), nothing is cleared, you stay signed in,
  and the app says "Couldn't sign out on the server. Try again." A 401 counts as already signed out.
- **The lifetimes in the line below are placeholders** (12 hours idle, 7 days at most) until Server
  ships the web session; Security compares them with the server config in the deploy PR.
- **Plans in a hosted build** use only the real `/api/training-plans`, and show only when the type
  answers 2xx (training-plans.md), not on the app-config flag.

**Proposed privacy line** (not added; Security checks the final wording in the deploy PR; the
lifetimes are whatever Server ships):

> If you use the web app at nokaru.app/web/, your session is a cookie that the page's scripts can't
> read. It ends when you sign out, after 12 hours without use, or after 7 days at most. While you
> log a gym session there, it's kept in that browser until you end or discard it. Signing out
> clears everything the web app kept in that browser; if a gym session is still open, it asks
> first, and keeps it only if you choose to. Plans you build there are stored on Nokaru's server.

### The Pages pipeline is now part of the trust boundary

Anyone who can deploy Pages can run script on the app's origin. Before `/web/` deploys:
- deploy only from `main`, through a workflow with SHA-pinned actions;
- use a protected `github-pages` environment;
- the owner verifies `nokaru.app` as a domain on the GitHub account (Settings › Pages), so a
  dropped CNAME can't be taken over.

The workflow itself is CI's to write; nothing on `web/app` deploys.

---

## 4. Plans: the API contract

**For Server, to build on main as normal PRs, with QA and Security review.** The web builds against
a typed mock of exactly this (`web/src/data/plans/contract.ts`, `mockApi.ts`, `templates.ts`), so
the UI and the server can be built in parallel. When the server ships, `contract.ts` moves to
`server/src/shared/gym/plans.ts` and the mock's four functions become `api()` calls.

### 4.1 What exists today (why a new type)

There is **no per-user plan**. The plan is one built-in program, bundled as shared code
(`EXERCISE_LIBRARY.program`, `rules.ts`: 12 weeks, 3 sessions a week, the same six slots each time).
The server stores only logged sessions (`workout-sessions`: `sequenceNo`, `planWeek` 1–12, `sets`,
`slots`, `cardio`, …), kept lifts and gyms. Plan slot ids (`SLOTS`) are hard-wired through the app's
draft, review, "last used", the MCP `get_next_session` and the voice tools. The `routines` type in
`docs/reference/routines.md` was never built; `routineId`/`routineName` exist on sessions only as a
snapshot label.

### 4.2 The `training-plans` collection

`/api/training-plans`, Bearer, role **Member**, following **every rule in `sync.md`**:
- the owner is the caller;
- `clientId` makes the create idempotent, and a duplicate is 409;
- keyset pull, and a tombstone for delete (`DELETE` answers 403);
- another user's row is 404, and Pending or anonymous callers get 403;
- registered in `PER_USER_UIDS` (roles, export, account deletion, the tombstone purge);
- `UID_AREA`: **gym** (so the Claude connector's Gym level governs it, read only at first).

Shared schemas: `TrainingPlanInput`, `TrainingPlan`.

| Field | Type | Rules |
|---|---|---|
| `clientId` | uuid v4 | fixed at create |
| `name` | string 1–60 | trimmed |
| `source` | `scratch`, `template` or `copy` | |
| `templateId` | string ≤ 64 or null | a `PLAN_TEMPLATES` id when `source: template` |
| `weeks` | int 1–24 | |
| `days` | 1–7 `PlanDay` | the order they're done in; one pass is one week |
| `weekdays` | null, or one int 0–6 per day | a suggestion only, never enforced |
| `lighterWeeks` | int[] (each 1–`weeks`) | one set fewer per lift, no optional sets |
| `weekSets` | `{ fromWeek 1–24, setsDelta −3…3 }[]` | the ramp (the built-in plan's week 1 is −1) |
| `active` | boolean | the plan the phone runs; at most one per user (below) |
| `documentId`, `updatedAt`, `deletedAt` | server | as on every per-user type |
| `revision` | int, server | starts at 1, +1 on every content change (not on `active` alone) |

`PlanDay`: `key` (`[a-z0-9-]{1,16}`, unique in the plan), `name` 1–40, `lifts` 1–14 `PlanLift`,
`warmupMin` 0–30, `finisherMin` 0–60. At most 60 sets a day (required plus optional).

`PlanLift`:
- `key`: unique in the plan, kept across edits;
- `exerciseId`: a library lift (main, swap or catalogue; `isPlanLift`), never free text, and not
  twice in one day;
- `sets` 1–10, plus `optionalSets` 0–3, and the two together at most 10 (`MAX_SETS_PER_LIFT`);
- `repMin` and `repMax`, each 1–50, with `repMax ≥ repMin`;
- `restSec` 15–600, `warmup` (boolean), and `progression`: `double`, `reps` or `none`;
- `startWeight`: `{ weight 0–2000, unit kg|lb }` or null, **in the lift's weight basis** (the
  owner's 2026-12-16 convention: one dumbbell for two-dumbbell lifts, the bar included, the pin on
  a stack, plates only when the sled is unknown, the total with the sled when it's known);
- `note`: ≤ 200, or null.

**Rules (server-side, each with a test):**
- **Validation** is the zod schema above. Errors name the field, never the value.
  `date_out_of_range` doesn't apply (no dates).
- **At most 20 live plans** per owner (`MAX_PLANS`). Over that, on create or on a restore
  (`deletedAt: null`), is 400 `too_many_plans`.
- **One active plan.** A create or `PUT` with `active: true` sets `active: false` on the owner's
  other live plans in the same step, **under the owner's lock** (`owner-lock.ts`, as kept lifts).
  Tests on SQLite and Postgres: parallel activations leave exactly one active.
- **Tombstoning the active plan** deactivates it. With no active plan, the phone runs the built-in
  plan, exactly as today.
- **`revision`** is the server's. A client-sent `revision` is ignored.

### 4.3 Templates

`PLAN_TEMPLATES` in `server/src/shared/gym/plan-templates.ts`: static and bundled, like the library.
The first one is the built-in plan expressed as a plan (`beginner-fatloss-machines`: three
identical days, 12 weeks, `weekSets` week 1 at −1). Starting from a template copies it into a new
`training-plans` row (`source: template`). There's no template endpoint, and no template is
stored. A test pins that every template parses as `TrainingPlanInput`.

### 4.4 Sessions done on a plan

`workout-sessions` gains four optional, nullable fields (additive; older apps ignore them):

| Field | Rule |
|---|---|
| `planId` | the plan's `documentId`; owner-scoped like `repeatOf`, so it's never checked on write and a foreign id simply finds nothing on read |
| `planDay` | the day's `key` |
| `planRevision` | the revision it was done on (the review can say "plan changed since") |
| `planWeekNo` | that plan's week, 1–24 |

- **Together or not at all:** all four set, or all null. 400 `plan_fields_mismatch` otherwise.
  A session is never a plan session **and** a repeat or routine.
- **`planWeek` keeps its meaning** (the built-in plan's week, 1–12), so older apps parse every
  pulled session. A custom-plan session copies the built-in `planWeek` of the `sequenceNo` it takes.
- **Numbering, as `gym-repeats.md` §2:** a custom-plan session is **off the built-in plan**. It
  takes the current highest built-in plan `sequenceNo` (1 before any), never +1. So the built-in
  plan never advances, on new apps or old ones, and switching back resumes it where it was.
  `isPlanSession` becomes "no `repeatOf`, no `routineId` and no `planId`".
- **The plan's own position** is counted from its sessions: `nextPlanDay(plan, n)`, where `n` is the
  number of live sessions with that `planId`. One pass through `days` is a week, and past `weeks`
  the plan repeats its last week ("Week 12+" style).

### 4.5 What happens to the phone, its current plan and an open session

- **Shipped apps (1.9 and older)** know nothing of plans. They keep running the built-in plan, and
  see custom-plan sessions in History as ordinary sessions (they're whole `workout-sessions`). The web
  says plainly: "Your phone runs this plan from Nokaru <version>. Until then it keeps the starter
  plan."
- **The app version that supports plans** gates on app-config **`trainingPlans: true`** (always
  sent once the server has the type, with no env var) and runs the active plan:
  - the next session is `nextPlanDay`;
  - set counts come from `setsInWeek`, and rest and rep ranges from the plan;
  - progression uses `progressionHint` with the lift's rep range (the `repRange` option proposed in
    `routines.md`).
- **An open session is never changed.** The phone's draft (and any live snapshot) keeps the sets it
  started with. Plan edits and activations apply from the **next Start**. The web shows "A workout
  is open on your phone. Changes apply from your next session." when the live session endpoint
  says one is open.
- **Editing the active plan mid-way:** day and lift `key`s are stable, so history still points at
  the right day. Removing days changes the position only through `n % days.length`, never by
  rewriting old sessions. `planRevision` records what each session was done on.
- **History, PBs and "last used"** stay per exercise id, across plans, as today.

### 4.6 The Claude connector, voice and older shapes

- **Read:** `get_gym` gains `activePlan: { name, week, nextDay: { name, lifts: [{ exerciseId, name, sets, reps }] } }`
  under the gym area, read-only. There's no plan write on the connector in this build.
- **`get_next_session`** answers from the active plan when there is one. `slotInWeek` becomes the
  day's position in the plan's week.
- **Voice tools** (`mcp-live-gym.md`, `mcp-voice-control.md`) key lifts by exercise id. A custom
  plan's lifts are its "plan lifts" for `skip_lift` and `end_workout` counting, and `add_lift`
  refuses a lift already in the plan's day. This needs a short addendum to `mcp-voice-control.md`,
  owned by Server.
- **Privacy:** plans are new user data (workout programming, no health values). Site adds a privacy
  line before the release that ships it.

### 4.7 Abuse and limits

- Payload at most 20 plans × 7 days × 14 lifts. The largest valid plan is about 40 KB of JSON:
  keep the default body limit.
- Writes count against the usual per-user write rate. There's no AI call and no cost.
- Exercise ids are a closed set, so nothing user-typed reaches another user's screen. Names and
  notes are the owner's own and are rendered as text.

### 4.8 Suggested PR order (Server)

1. **shared:** `plans.ts` (schema, `setsInWeek`, `nextPlanDay`, `isPlanLift`) and `plan-templates.ts`, with tests;
2. **server:** the `training-plans` type, its rules and app-config `trainingPlans: true`;
3. **server:** the session plan fields and the numbering rule, with backward-compatibility tests
   (an older app's pull parses a custom-plan session; the built-in plan doesn't advance);
4. **mcp:** `get_gym.activePlan`, `get_next_session`, and the voice addendum;
5. **app:** run the active plan (App 1), behind `trainingPlans`.

## 5. Smaller server asks

- **`GET /api/me/daily?from=&to=`** (owner-scoped, at most 366 days): one row per day with meal
  count, calories, protein, steps, water, the day's weigh-in, day off and gym day. Today, Food and
  Progress would read only this instead of pulling every row. Optional: the full pull works for
  months of data.
- **Range filters** on the per-user collections (`filters[localDate][$gte]`/`[$lte]`) under the
  keyset rules, so one day or week can be read without a full pull.
- **A dev-only `npm run user:seed -- <email>`** that signs up, verifies and approves an
  `@example.test` account in one step, refused outside development.
- **`docs/dev-environment.md`:** the local server accepts `http://localhost:<port>` as its origin,
  not `http://127.0.0.1:<port>`.
