# Web session (the web app at `/web/`)

Status: **draft**, for review by Security, Site and App 1. Nothing is built against it yet.

Owner: Server session. Source: Security's web app review §2 (option B, decided 2026-12-17) and
`web/docs/server-proposal.md` §3 on `web/app`.

The web app holds its session in an **HttpOnly cookie that the page's scripts can't read**. The
cookie is a **web session**: a kind of its own, with shorter lifetimes, accepted only from the web
origin, and refused for the actions only the phone may take. Everything else in
`auth-endpoints.md` is unchanged: the phone keeps its Bearer token, and the connector's authorize
page keeps its own cookie.

## 0. Deploy prerequisite (not a server change)

The cookie is set by the API's own host and has to be **same-site** with `https://nokaru.app`, so
the API must answer on a custom domain under `nokaru.app` (for example `api.nokaru.app`). From a
`*.strapiapp.com` host the cookie would be cross-site, and browsers drop it. Until that domain
exists, `/web/` can't deploy; the server change itself is safe to ship before it.

Because every host under `nokaru.app` is same-site with the API, **no `nokaru.app` subdomain may
serve user-supplied content** (Security). A page there could send the cookie along.

## 1. Web origins

- **`WEB_ORIGINS` = `['https://nokaru.app']`**, a constant in `server/src/lib/site.ts` next to
  `SITE_ORIGIN`. It's not an environment variable: there's nothing to switch on at deploy.
- A web origin is trusted **only** for the routes in §3 and §5. It doesn't join `TRUSTED_ORIGINS`,
  so it gets no say over the phone's or the connector page's cookies.
- **CORS:** the web origins are allowed with credentials, each by exact match, answered with
  `Access-Control-Allow-Origin: <that origin>` and `Vary: Origin` (never `*`). `X-Nokaru-Web` joins
  the allowed request headers. `set-auth-token` is **not** exposed to a web origin.

## 2. The session

- **Kind.** Every session gets a server-set `kind`: `app` (the default, as today), `connector`
  (signed in on the connector's authorize page) or `web`. It's stored on the session row, set when
  the session is created, never changed, and never taken from the request body or a header the
  client chooses.
- **A session is `web` when** it's created by a sign-in route of §3 whose request `Origin` is
  exactly one of `WEB_ORIGINS`: the same scheme, host and port, compared as a string, with no
  prefix, suffix or subdomain match. `http://nokaru.app`, `https://www.nokaru.app`,
  `https://nokaru.app.example.test` and `https://nokaru.app:8443` are not web origins. No other way
  makes a web session.
- **Lifetimes, enforced by the server on every request:**
  - **12 hours idle:** `lastActiveAt` (written at most every 5 minutes) older than 12 h ends it;
  - **7 days at most** from `createdAt`, whatever the use.

  An ended web session is revoked (its row deleted) and answers 401, and its cookie is cleared.
- **The rules follow the session, not how it's carried** (QA 3, Security). The lifetimes and §6 are
  checked on the session row, on every route that resolves one (`get-session` included).
- **A web session is usable only through the web cookie.** Its token on **any other carrier** (a
  Bearer, or Better Auth's own session cookie under any name or prefix; it should never reach a
  client, §3) answers **401** on every route under `/api`, `/api/auth` and the connector included
  (QA 3 and Security on #856). So no credential can carry a web session past §5 and §6.
- **Backstops** (Security on #856), so this doesn't rest on the middleware alone:
  - the engine's session lookup (the content-API strategy, the two-step check, the sessions list,
    the connector's pages) refuses a `web` session unless the request is on the web path, and
    fails closed (no request context is refused);
  - a Better Auth hook does the same for Better Auth's own endpoints, and revokes an expired web
    session wherever it's sent.
- **Listed in the app** (`GET /api/me/sessions`) with `kind: 'web'` and `device` as
  `Web · <browser>` (for example `Web · Firefox on Linux`). It can be revoked from the app like any
  other. The list gains `kind` for every item. The browser part of the label comes from the
  user agent, cut to 40 characters, printable ASCII only.

## 3. Signing in and out from the web

The web calls the same Better Auth routes as the phone, from a web origin:

| Route | From a web origin |
|---|---|
| `POST /api/auth/sign-in/email` | allowed: creates a `web` session, or the two-step challenge |
| `POST /api/auth/two-factor/verify-totp`, `…/verify-backup-code` | allowed: completes a web sign-in started from a web origin; the session is `web` |
| `POST /api/auth/sign-in/email-otp` | **not allowed** (403): the web signs in with a password |
| `POST /api/auth/sign-out` | allowed: revokes the web session and clears the cookie (§4) |
| `GET /api/auth/get-session` | allowed: answers the web session |
| any other `/api/auth/*` | **403 `WEB_NOT_ALLOWED`** |

- **No answer to a web session carries its token** (Security). The answers of a web sign-in and of a
  web two-step verify set the web cookie (§4) and **no** other session cookie, and have no
  `set-auth-token` header and no `token` in the body. `get-session` for a web session answers the
  user and the session **without `session.token`** (and without `set-auth-token`). The same holds
  for **any answer a web session receives**: no body or header carries the session token. Nothing
  the page's scripts can read carries the session.
- **A two-step challenge keeps the kind it was started with** (QA 3): the challenge records whether
  `sign-in/email` came from a web origin. A verify must come from the same kind of origin: a
  challenge started from the web and verified with no `Origin` (or the server's own), or started
  from the phone and verified from a web origin, gets **403 `WEB_NOT_ALLOWED`** and no session. So
  neither side can turn the other's challenge into its own kind of session.
- **Two-step** applies exactly as on the phone (`auth-endpoints.md`, "Two-step"). The challenge
  cookie is the one the phone flow already uses; it's short-lived and can't act as a session. Rate
  limits and lockout are unchanged. The answers, from a web origin with `credentials: 'include'`:
  - `sign-in/email` with two-step on: `200 { twoFactorRedirect: true, twoFactorMethods: ["totp"] }`
    and the challenge cookie (10 minutes); no session yet;
  - `verify-totp { code }` / `verify-backup-code { code }` right: **200** with the user in the body,
    the web cookie set, and nothing else (no token, no other session cookie);
  - a wrong code: **401**; more than 5 tries on one challenge: 400
    `TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE` (sign in again); 10 wrong codes across challenges: **429**
    `{ code: "ACCOUNT_TEMPORARILY_LOCKED", retryAfter }`, `retryAfter` in whole seconds left;
  - a wrong password at sign-in: 401; locked out: 403 `ACCOUNT_LOCKED`, as on the phone.

## 4. The cookie

- **Name `__Host-nokaru.web`**: `Secure; HttpOnly; SameSite=Strict; Path=/`, no `Domain`, so it's
  host-only and the `__Host-` prefix makes the browser refuse any other form. `Strict` (Security):
  `nokaru.app` and the API host are same-site, so the web's own `fetch` sends it, and no
  cross-site navigation ever does. (`__Host-` requires
  `Path=/`; the server reads it only under `/api`.) Its value is the session token, signed.
- **Max-Age** is the time left to the 7-day limit. The 12-hour idle limit is the server's, not the
  cookie's.
- **Only the content API (§5), `get-session` and sign-out read it.** Better Auth's other routes,
  `/mcp`, the connector's OAuth authorize, consent and token routes, and the Strapi admin ignore it:
  to them a request with only the web cookie is signed out.
- **Sign-out** (`POST /api/auth/sign-out` with the web cookie) follows the write rules of §5: it
  needs `X-Nokaru-Web: 1` and a web `Origin`, or 403 and nothing is revoked. It deletes the session row and answers
  `Set-Cookie: __Host-nokaru.web=; Max-Age=0; …`. A web cookie for a session that's already gone
  answers 200 and clears it too, so the web can always finish signing out.

## 5. Which credential counts, and CSRF

On the content API (the end-users strategy), in this order:

1. **The web cookie and a Bearer token together:** a Bearer that names a `web` session is 401
   (§2), whatever cookie rides along, on every route under `/api` (`/api/auth` included). Any other
   Bearer with the web cookie is 400 `SESSION_MISMATCH`.
2. **The web cookie** counts only if its session is `web`, live (§2) and the request passes CSRF. A
   validly signed `__Host-nokaru.web` whose session is `app` or `connector` is refused with 401 and
   cleared, never accepted:
   - **writes** (`POST`, `PUT`, `PATCH`, `DELETE`): `X-Nokaru-Web: 1` **and** an `Origin` exactly
     in `WEB_ORIGINS`. A missing or `null` `Origin`, another origin, or no header: 403
     `ORIGIN_NOT_TRUSTED`. (Strapi parses form bodies, so the header is what stops a cross-site
     form.)
   - **reads:** with an `Origin`, it must be in `WEB_ORIGINS`, or 403 `ORIGIN_NOT_TRUSTED`.
   A read without `Origin` passes. With `SameSite=Strict` no cross-site request carries the cookie,
   but the rule stands on its own: **no `GET` under `/api` changes anything**, and a review of any
   new route checks it.
3. **Better Auth's own session cookie** (the connector's authorize-page cookie) from a web origin:
   **403 `ORIGIN_NOT_TRUSTED`**, so that cookie never acts for `/web/`. Its other rules are
   unchanged.

## 6. App-only actions: refused for a web session

**The whole API is deny by default for a web session** (Security):
- `/api/auth/*` answers only §3's routes;
- `/api/me/*` answers only the routes named as allowed below;
- everywhere else, only the route families of the project's own APIs (`server/src/api/*`: meals,
  gym, plans, recipes, app-config and the rest), read from Strapi's route table. **Every plugin
  route** (the end-users plugin's own account routes such as `/api/end-users/users/me/profile`,
  upload, i18n, and any plugin added later) is refused.

Anything refused answers **403 `WEB_NOT_ALLOWED`**. **One guard test covers the whole route table**
(QA 3, Security): every family of the project's APIs must be in the test's explicit web list (a new
family fails until it's decided), every `/api/me` route must be allowed below or named refused, and
one route of every plugin family is called with a web session and must be refused. The refused
`/api/me` routes today:

- **Account:** password, email, two-step (enable, disable, backup codes), profile changes through
  `update-user`, and `DELETE /api/me` (account deletion).
- **Sessions:** `GET /api/me/sessions`, `DELETE /api/me/sessions/:id`,
  `POST /api/me/sessions/revoke-others`, and Better Auth's own session routes. (Signing itself out
  is §3.)
- **Claude access:** every `/api/me/connected-apps*` route and `PUT /api/me/mcp-sharing`. The
  connector's authorize and consent pages read only Better Auth's own cookie, so a web session can
  never approve a connector grant.
- **The rest of `/api/me`,** refused by default: `PUT /api/me/profile` (the whole-profile replace
  onboarding uses), `DELETE /api/me/food-profile`, and the phone's live-gym link
  (`/api/me/live-session`, `/api/me/live-commands*`, `/api/me/live-start-request`).
- **Data export,** once it exists.

What a web session **may** do: every per-user content route the phone uses (meals, gym, plans,
weights and the rest), app-config, and `GET /api/auth/get-session`. Named, since they're close to
the list above (Site):
- `GET /api/me` (the user's name, email and profile, read-only), `PATCH /api/me/profile` (units,
  targets, theme) and `GET`/`PATCH /api/me/food-profile` (there's no `PUT`): the user's own settings,
  not the account. "Profile changes through `update-user`" means only Better Auth's
  `POST /api/auth/update-user` (name, image);
- `POST /api/estimate/photo` and `POST /api/recipes/import`, with their usual caps;
- "Recent changes by Claude" (`GET /api/me/claude-changes`) and its undo: the user's data.

The web shows **no Claude access data**: it calls none of those routes and says the setting is in
the phone app, as it does for the account (Security: Claude access stays app-only).

## 7. Tests (with the server PR)

Each item above, through the HTTP API:
- a sign-in from `https://nokaru.app` makes a `web` session: the cookie set as in §4, no
  `set-auth-token`, no token in the body, no Better Auth session cookie; from no `Origin` it's
  `app`;
- two-step from the web: the challenge, then verify, gives a `web` session;
- the 12-hour idle and 7-day limits (time moved in the test), each answering 401 and clearing the
  cookie;
- CSRF: a write without the header, with a `null`, missing or other `Origin`, and a
  `form-urlencoded` POST with the cookie and no header: each 403; a read with another `Origin`: 403;
- the web cookie with a Bearer for another session: 400 `SESSION_MISMATCH`;
- Better Auth's own session cookie from `https://nokaru.app` on a content write: 403;
- every route of §6 with a web session: 403 `WEB_NOT_ALLOWED`; the connector's consent with only
  the web cookie doesn't see a signed-in user;
- sign-out revokes the row and clears the cookie; a second sign-out still answers 200;
- `GET /api/me/sessions` from the phone lists the web session as `kind: 'web'`, `Web · <browser>`,
  and revoking it there ends it;
- CORS: a preflight from `https://nokaru.app` with `X-Nokaru-Web` passes; `set-auth-token` isn't
  exposed. From any other origin, a preflight or a credentialed request gets no
  `Access-Control-Allow-Origin` for it and no `Access-Control-Allow-Credentials`;
- §3 refusals from a web origin: `sign-in/email-otp`, and sign-up, password reset and change-email
  (the "any other" row), each 403;
- exact origins: each origin §2 names as not a web origin makes no `web` session on sign-in, and a
  write with it is 403;
- a validly signed web cookie for an `app` session (made by a test helper): 401, cleared;
- two-step mixes: a web challenge verified with no `Origin`, and a phone challenge verified from
  the web origin, each 403 with no session;
- the positive paths: a web session with the header and `Origin` creates and updates a meal and
  reads it back, lists "Recent changes by Claude" and undoes one, and reads app-config;
- lifetimes on `get-session` too: after the idle and the 7-day limits it's 401, the cookie is
  cleared and the row is gone; the sign-in cookie's `Max-Age` is at most 7 days and shrinks with
  the session's age;
- sign-out without the header or with another `Origin`: 403, the session still live;
- no token reaches the web: the test walks the whole JSON body of the sign-in, two-step verify and
  `get-session` answers for a web session and finds no `token` key at any depth and no value equal
  to the session's token (raw or signed), and no `set-auth-token` header;
- a web session's token as a Bearer: 401 on a content route, a §6 route and `get-session`;
- the whole-table guard of §6: every project API family is in the explicit web list, every
  `/api/me` route is classified, and one route of every plugin family (the end-users account
  routes, upload, i18n…) answers a web session 403 `WEB_NOT_ALLOWED`; `/api/auth` answers only
  §3's routes (the refused ones sampled above);
- a web session's token as Better Auth's session cookie (`strapi.session_token`,
  `__Secure-strapi.session_token`): 401 on `/api/me/sessions`, a content read and write,
  `get-session`, `change-password`, `update-user` and the connector, also after 12 h idle; the
  backstops refuse it with the middleware's check removed, and revoke an expired one;
- a web session's token as a Bearer **with a web cookie riding along** (its own, or another web
  session's): 401 on `/api/auth` (`change-password`, `update-user`) and on a content route;
- the cookie is `SameSite=Strict`; a request with only the web cookie is signed out on `/mcp`, the
  OAuth authorize and consent routes, and the admin;
- CORS answers `Vary: Origin`; the device label is cut to 40 printable characters.

## 8. For the app (App 1)

The sessions screen may show `kind`: `web` as "Web · <browser>". Nothing else changes for the
phone, and no flag is needed: an older app ignores the field.
