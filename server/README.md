# Nokaru server

Strapi 5 on the experimental core build
(`0.0.0-experimental.1677faee8a888398519c2e721228bb596101efc9`), with the end-users plugin
(Better Auth) vendored at `src/plugins/end-users/` (see its `VENDORED.md`). It serves the app's
auth, its synced data (meals, weights, saved meals, days off, workout sessions), the recipe library, and the
Claude meal estimates. `src/shared/` is pure TypeScript that the app imports as `@nokaru/shared`.

Contracts: [`docs/contracts/auth-endpoints.md`](../docs/contracts/auth-endpoints.md) and the
roadmap's app↔server contract.

## Run it locally

Node 24 (`nvm use 24`).

```bash
cd server
scripts/local-env.sh      # a fresh dev-only .env: new secrets, AI_FAKE=1, SQLite here (--port N, --force)
npm install
npm run develop           # http://localhost:1337/admin
```

- `npm run develop` builds the vendored plugin first (`npm run build:plugins`, skipped when up to
  date).
- Strapi never opens a browser on start (`admin.autoOpen: false` in `config/admin.ts`). On a fresh
  local database, a super admin is seeded from `DEV_ADMIN_EMAIL` / `DEV_ADMIN_PASSWORD` when
  `SEED_DEV_ADMIN=true` (set in `.env.example`), `NODE_ENV=development` and the database is SQLite or
  localhost; it is skipped once any admin exists, and never runs in production or on a remote
  database (`src/bootstrap/dev-admin.ts`). For a one-off run without a `.env`:
  `SEED_DEV_ADMIN=true DEV_ADMIN_EMAIL=… DEV_ADMIN_PASSWORD=… npm run develop`.
- `.env.example` leaves `DEV_ADMIN_EMAIL` / `DEV_ADMIN_PASSWORD` blank on purpose: every local run
  (the server's own, QA's and security's) sets them in its own **untracked** `.env`, never in a
  committed file. With either one blank, the seed logs a warning and creates nothing.
- In development, emails are not sent. Each one is a JSON file in `.tmp/emails/`: open the newest
  one to follow a verification or reset link.
- Meal estimates need `ANTHROPIC_API_KEY`. Without it, meals still save, with
  `estimateStatus: "failed"`.
- The phone on the same Wi-Fi reaches the server at `http://<your LAN IP>:1337`. The emulator
  reaches it at `http://10.0.2.2:1337`.

## Tests

```bash
npm test             # everything (boots Strapi per test file on a fresh SQLite DB)
npm run test:tz      # the shared library under America/Chicago, UTC and Pacific/Auckland
npm run typecheck
npm run lint
npm run golden       # the estimation golden set; calls the real Claude API and costs money
```

Tests run on SQLite. To run them on Postgres (the Cloud database), point them at a database
they may write to; each Jest worker gets a fresh schema of its own:

```bash
DATABASE_CLIENT=postgres DATABASE_URL=postgres://user:pass@localhost:5432/nokaru_test npm test
```

Tests never call Claude: they swap in a fake estimator. They need no `.env`, because the harness
generates its own secrets.

## Public recipes

The recipe library is **public read**: `GET /api/recipes` and `/api/recipes/:id` work with no
token (and with any token, Pending included), and answer `Cache-Control: public, max-age=300`. The
app fetches them without `Authorization`. Recipes are edited only in the admin; API writes get 403.
Everything per-user still needs a Member token.

## Approve a new user

Everyone who signs up gets the **Pending** role. Pending users can only see the "waiting for
approval" screen (`GET /api/me`) and the public recipe library, so they can't log anything or
spend the AI budget. To approve one:

1. Sign in to the admin (`/admin`).
2. Open **Content Manager → End users → User** and select the person.
3. In **Roles**, remove **Pending** and add **Member**. Save.

They're a Member the next time the app asks (`GET /api/me` → `role: "Member"`).

**From the command line**, for local end-to-end runs or for test users you created:

```bash
npm run user:approve -- sam.sample@example.test            # Pending → Member
npm run user:approve -- sam.sample@example.test --role Pending
```

It boots Strapi without its HTTP server (as `strapi console` does), against the database in your
`.env`. It sets the user's role through the end-users services and prints the change. It refuses
`NODE_ENV=production` unless you add `--force`.

Roles and their permissions are set by code on every start (`src/bootstrap/roles.ts`), and so are
the sign-in settings that matter (`src/bootstrap/auth-settings.ts`: open sign-up, email
verification required). Changes made to them in the admin are reset on the next deploy. Change the
code instead.

## Deploy to Strapi Cloud

Step-by-step checklist (secrets, variables, first admin, approving yourself, checks):
[`docs/deploy-strapi-cloud.md`](../docs/deploy-strapi-cloud.md). In short:


- **Project:** connect the GitHub repo, **base directory `server/`**, Node 24, top tier.
- **Build:** Cloud runs `npm install` and `npm run build`. `prebuild` builds the vendored plugin,
  so its rollup toolchain is in `dependencies`, not `devDependencies`.
- **Environment variables** (Cloud → Settings → Variables). Every variable is listed in
  [`.env.example`](.env.example). At minimum:
  - Strapi's secrets: `APP_KEYS`, `API_TOKEN_SALT`, `ADMIN_JWT_SECRET`, `TRANSFER_TOKEN_SALT`,
    `JWT_SECRET`, `ENCRYPTION_KEY`;
  - `END_USERS_SECRET` (long and random; the server refuses to start without it);
  - the public URL: nothing on Cloud, where `CLOUD_APP_URL` is the project's default domain
    (`https://api.nokaru.app`). It's read as `NOKARU_PUBLIC_URL` (an override), else
    `CLOUD_APP_URL`, else `PUBLIC_URL` (local and self-hosted);
  - email: **`EMAIL_PROVIDER=strapi-cloud`** (the production setting for now). Nokaru then
    configures no email provider at all, so Strapi Cloud's built-in sender is used; Cloud's docs
    describe "a basic email provider out of the box" and say a configured provider replaces it. The
    sender address and domain are Cloud's, and Cloud's docs give no daily limit. **Later**, to send
    from `nokaru.app`: `EMAIL_PROVIDER=resend` with `RESEND_API_KEY`, or `EMAIL_PROVIDER=nodemailer` with
    `EMAIL_SMTP_*`, plus `EMAIL_FROM` (production refuses to start without a real provider);
  - estimation: `ANTHROPIC_API_KEY`, optionally `AI_MODEL_TEXT` (default `claude-sonnet-5-5`),
    `AI_EFFORT_TEXT` (default `low`), `AI_MODEL_PHOTO` and `AI_EFFORT_PHOTO` (photos; default
    `claude-sonnet-5-5`, `low`) and `AI_MONTHLY_BUDGET_USD` (default 20; at the default model
    an estimate costs about $0.004);
  - App Links: `ANDROID_APP_ID` (default `app.nokaru`) and `ANDROID_CERT_SHA256` (release and
    debug fingerprints).
- **Domain:** the API runs on the Cloud project URL for now, and may move to a custom domain
  (`api.nokaru.app`). Nothing in the code names a host: emailed links and App Links come from
  the public URL (`NOKARU_PUBLIC_URL`, else `CLOUD_APP_URL`, else `PUBLIC_URL`; `server.url`), so a
  move only changes the default domain on Cloud and the app's server URL.
- **One instance** on the first deploy, so the plugin's migrations run once.
- After the deploy, run `scripts/smoke-cloud.sh <PUBLIC_URL>` (needs `curl` and `jq`). It's
  read-only and makes no estimate. It checks health, assetlinks (package and fingerprints), public
  recipes, that per-user routes refuse requests without a token, the auth routes and the origin
  checks. Add `--with-account` to also check the constant sign-up answer; that creates one Pending
  `@example.test` user, to delete in the admin. Then work through
  [`docs/qa/prototype-acceptance.md`](../docs/qa/prototype-acceptance.md) on the phone.
- The build loads the config, so the production env vars (`EMAIL_PROVIDER`, `END_USERS_SECRET`
  and the rest) must be set for the **build** as well as at runtime.

## Performance

- Pulls are keyset-paged: `start=0`, `limit` ≤ 200, no total count, with a compound
  `(updatedAt, documentId)` cursor. Indexes and limits are in
  [`docs/contracts/sync.md`](../docs/contracts/sync.md#performance).
- **Compression:** `strapi::compression` (gzip/br) compresses responses over 1 KB when the
  client sends `Accept-Encoding`. Whether Strapi Cloud's proxy also compresses isn't documented;
  either way it's harmless, because a response that already carries `Content-Encoding` isn't
  encoded twice by standard proxies.

## Client IPs behind Strapi Cloud's proxies

The auth rate limits are per client IP (`ctx.request.ip`). Koa reads it from `X-Forwarded-For`,
trusting only the last **`PROXY_MAX_IPS`** entries, the ones Cloud's proxies append. Any entry the
client wrote itself is never read (SEC-001: a spoofed header used to bypass the limits).

- **Default: 1.** Strapi Cloud's edge (Koyeb) appends the connecting address, so the last entry
  can't be spoofed. If another proxy sits in front (Cloudflare on a custom domain), 1 reads that
  proxy's address: buckets get coarser, but never spoofable.
- **Set it to N** in Cloud's Variables if you measure more proxies; that needs a restart, not a
  code change. Set it to `off` for a server reached directly, with no proxy in front.

**To measure:** send one request with **one** fake entry and an admin token:

```bash
curl -H "Authorization: Bearer <admin token>" -H "X-Forwarded-For: 203.0.113.7" <PUBLIC_URL>/admin-debug/xff
```

The hop count is `xffEntries - 1`. The route answers counts only, never addresses. It's temporary
(`src/plugins/nokaru-ops`).

## Photos

Meal photos, nutrition labels and scale reads are documented in
[`docs/contracts/photo.md`](../docs/contracts/photo.md).
- **Upload cap:** every multipart upload is capped at **4 MB** (`config/middlewares.ts`), the admin's
  media library included.
- **Storage:** the full image is never stored. Meal thumbnails (512 px, no metadata) live in the
  private `meal-photo` type, never in the media library.
- **Temp files:** a Content API request's upload temp files are deleted when the request ends
  (`upload-cleanup`).

## Layout

| Path | What |
|---|---|
| `src/api/` | Content types and routes: `me`, `health`, the per-user types, `recipe`, `ai-usage` (private), `estimator` (service holder) |
| `src/bootstrap/` | Roles, sign-in settings and the recipe seed, applied on every start |
| `src/middlewares/` | `strip-owner`, `meal-estimate`, `well-known` (route/global) and `document/` (owner, clientId → 409) |
| `src/services/estimator/` | The Claude estimator: prompt, client, prices |
| `src/shared/` | Pure TS shared with the app: targets, trend, units, dates, zod schemas |
| `src/lib/` | Server helpers; `image.ts` checks and re-encodes uploaded photos (JPEG/PNG only, no metadata kept) |
| `src/plugins/end-users/` | Vendored plugin, never edited |
| `providers/email-file/` | The development email provider |
| `data/recipes.json` | The seed recipe library |
| `scripts/` | Plugin build, golden set |

## License

AGPL-3.0 (repository root). The vendored plugin keeps its MIT license.
