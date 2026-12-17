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
2. `web/` with Vite, with `base` set to the app's path (default `/app/`), into `web/dist`;
3. copies both into one output folder (`.scratch/site/pages-dist` locally), the app under `app/`;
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
| `/app/` | the web app (one `index.html` plus hashed assets in `/app/assets/`) | Vite |
| `/app/#/`, `/app/#/food`, `/app/#/move/plan/…` | app screens | client-side routes |

`/app/` is left out of `sitemap.xml` and gets `noindex`: it's a signed-in app, not content.

### Routing: hash routes (`/app/#/food`)

Pages has no rewrite rules, so a deep link like `/app/food` can only work with one of:
- **a `404.html` copy of `index.html`**: Pages serves it for any missing path, the app boots and
  reads the URL. But every deep link and every refresh then answers **HTTP 404** (link previews,
  uptime checks and some browsers treat it as an error), and the site already has its own
  `404.html`: the two would have to be merged into one page that decides at runtime which to be,
  with a script the marketing site's CSP doesn't allow.
- **hash routes**: the path is always `/app/`, which exists and answers 200. The route lives after
  `#`, which never reaches the server.

**Chosen: hash routes** (TanStack Router's `createHashHistory`). Deep links and refresh always
work, with no coupling to the marketing site's 404 page, at any base path and on any origin. The
cost is a `#` in app URLs, which doesn't matter for a signed-in app that isn't indexed. If the app
later moves to a host with rewrites, switching to browser history is a one-line change.

### Base path: `/app/` on nokaru.app, or its own origin

The base is build-time config (`WEB_BASE`, default `/app/`), and nothing in the app hardcodes it.
**The owner decides**; the trade-off:

| | `nokaru.app/app/` (same origin as marketing) | its own origin (e.g. `app.nokaru.app`) |
|---|---|---|
| Hosting | the one Pages site the repo already has | a second Pages site: GitHub allows one Pages custom domain per repository, so it needs a second repo (or another static host) |
| Isolation | shares the origin with the marketing pages: one origin's storage, and a script bug on either side reaches both | its own storage and CSP; the marketing site can't touch the app's session |
| Session options (§3) | same-site with an `api.nokaru.app` API either way | same |
| CORS origin to allow | `https://nokaru.app` | `https://app.nokaru.app` |
| Links from the home page | relative (`/app/`) | absolute |
| Risk today | low: the marketing site is static, with no third-party script and a strict CSP | lowest |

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

- **API base:** build-time config `VITE_API_BASE`, for example `https://api.nokaru.app`. Unset
  (local development and the LAN preview) means relative `/api`, which the Vite server proxies to
  a local Strapi on `127.0.0.1`. The built bundle works against either.
- **No secrets in the bundle.** It holds only the public API URL. `scripts/check-bundle.mjs`
  greps the built files for anything that looks like a key or token and for any host other than
  the API's.
- **CORS on Strapi** (`config/middlewares.ts`, `strapi::cors`), for the web origin only (the
  phone app sends no Origin, so it's unaffected):
  - `origin`: exactly the web origin (`https://nokaru.app`, or `https://app.nokaru.app`), from an
    env var (`WEB_ORIGINS`), never `*`;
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

**Recommendation:** B for anything beyond the owner, A only for local development. Security
decides.

---

## 4. Plans: the API contract

*(Written after the plan-model research; see below.)*

---

## 5. Smaller server asks

- **`GET /api/me/daily?from=&to=`** (owner-scoped, at most 366 days): one row per day with meal
  count, calories, protein, steps, water, the day's weigh-in, day off and gym day. Today, Food and
  Progress would read only this instead of pulling every row. Optional: the full pull works for
  months of data.
- **Range filters** on the per-user collections (`filters[localDate][$gte]`/`[$lte]`) under the
  keyset rules, so one day or week can be read without a full pull.
- **A dev-only `npm run user:seed -- <email>`** that signs up, verifies and approves an
  `@example.test` account in one step, refused outside development.
- **`docs/dev-environment.md`:** the local server trusts `http://localhost:<port>` as its origin,
  not `http://127.0.0.1:<port>`.
