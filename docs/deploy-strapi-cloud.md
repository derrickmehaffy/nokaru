# Deploy the Nokaru server to Strapi Cloud

A checklist for the owner. It takes about 20 minutes, most of it waiting for builds. No secret
passes through anyone else: you generate them on your own machine and paste them into Cloud.

Checked against `main` on 2026-11-28, in production mode on a local Postgres, with these steps:
`npm run build` and `npm start`, then health, assetlinks, sign-up, sign-in, `/api/me`, meal create
and estimate, and the 409 on a duplicate.

## 1. Generate the secrets (on your machine)

Run this in a terminal. It prints every random value as `NAME=value`:

```bash
for k in API_TOKEN_SALT ADMIN_JWT_SECRET TRANSFER_TOKEN_SALT JWT_SECRET ENCRYPTION_KEY; do echo "$k=$(openssl rand -base64 32)"; done; echo "APP_KEYS=$(openssl rand -base64 32),$(openssl rand -base64 32)"; echo "END_USERS_SECRET=$(openssl rand -base64 48)"
```

- Keep the output open until step 3, then close the terminal. Don't save it in a file in the
  repository.
- Keep these values for good. Changing `END_USERS_SECRET` later signs everyone out. Changing
  `APP_KEYS`, `ADMIN_JWT_SECRET` or `ENCRYPTION_KEY` invalidates the admin's sessions and anything
  encrypted with them.

## 2. Create the project

In Strapi Cloud, **Create project** → GitHub → repository `derrickmehaffy/nokaru`, branch `main`.
Then, under **Show advanced settings**:

| Setting | Value |
|---|---|
| Base directory | `server` |
| Node version | **24** (`server/package.json` says `engines: 24.x`; another version fails the build) |
| Region, plan | your choice. Run **one instance** for the first deploy, so the plugin's migrations run once |

**There are no build or start commands to set.** Cloud runs `npm install`, then `npm run build`,
then starts the app. `prebuild` and `prestart` build the vendored end-users plugin, and its build
tools are in `dependencies`.

**The build needs none of the variables in step 3** (with server PR #18 merged). `strapi build`
loads the config, so before #18 a build without `EMAIL_PROVIDER` failed. Now the check runs when the
server starts: a missing or invalid `EMAIL_PROVIDER` fails the **start**, with a log line that names
it, and never the build. Checked: a production build with no variables at all succeeds. If #18
isn't merged yet, add the variables before the first build (at project creation), not after.

## 3. Environment variables

Add these under **Environment variables** while creating the project (or later in **Settings →
Variables**, then **Save & deploy**). If the Variables tab already lists one of the Strapi
secrets as a default, keep Cloud's value and skip it.

| Name | Value |
|---|---|
| `APP_KEYS` | from step 1 |
| `API_TOKEN_SALT` | from step 1 |
| `ADMIN_JWT_SECRET` | from step 1 |
| `TRANSFER_TOKEN_SALT` | from step 1 |
| `JWT_SECRET` | from step 1 |
| `ENCRYPTION_KEY` | from step 1 |
| `END_USERS_SECRET` | from step 1. **The server refuses to start without it** |
| `PUBLIC_URL` | the project's `https://….strapiapp.com` address. You only see it after the project is created: add it then (step 4). Emailed links and App Links are built from it |
| `TRUSTED_ORIGINS` | leave **empty** (the app uses Bearer tokens, not cookies) |
| `EMAIL_PROVIDER` | `strapi-cloud` (Cloud's built-in sender; the server refuses to start in production without a provider setting) |
| `ANTHROPIC_API_KEY` | a key from the Anthropic console. Give it a monthly spend limit there too |
| `AI_MONTHLY_BUDGET_USD` | `20` (the server's own cap over all users; an estimate costs about $0.004) |
| `ANDROID_APP_ID` | `app.nokaru` |
| `ANDROID_CERT_SHA256` | the signing certificate's SHA-256 fingerprint. For the prototype, it's the debug keystore's; the App session provides it (`AA:BB:…`, comma-separated if there are several) |

**Don't add:**
- **any variable starting with `DATABASE_`.** Cloud then assumes an external database and stops
  injecting its own Postgres;
- `HOST`, `PORT` or `NODE_ENV`, which Cloud sets;
- a `.env` file in git. Cloud would read it, and `server/.env` is git-ignored for that reason.

Optional, with their defaults:
- `AI_MODEL_TEXT=claude-sonnet-5-5` and `AI_EFFORT_TEXT=low`;
- `AUTH_RATE_LIMIT_ENABLED=true`;
- `LOG_LEVEL=http`.

## 4. First deploy

1. Create the project. The first build takes a few minutes.
2. Copy the project's URL from the dashboard, set **`PUBLIC_URL`** to it (with `https://` and no
   trailing slash), and **Save & deploy**.
3. Wait for that deploy to finish before anyone signs up: a verification email sent before it has
   a broken link.

## 5. Check it's up

```bash
curl https://YOUR-PROJECT.strapiapp.com/api/health
```

That should answer `{"ok":true,"strapiVersion":"0.0.0-experimental.…","serverTime":"…"}`.

```bash
curl https://YOUR-PROJECT.strapiapp.com/.well-known/assetlinks.json
```

That should answer a JSON array with `"package_name":"app.nokaru"` and your fingerprint(s).

If either fails, look at **Deployments → the latest one → Logs**. A missing `END_USERS_SECRET` or
`EMAIL_PROVIDER` stops the start there, with a message that names the variable. So does a
`PUBLIC_URL` that isn't a full URL (with #18: `PUBLIC_URL is not a URL`).

## 6. Create the admin

Open `https://YOUR-PROJECT.strapiapp.com/admin` and create the first administrator with your own
email and a password from your password manager. This is the admin panel account, separate from
your app account.

## 7. Sign up in the app and approve yourself

1. Point the app at `https://YOUR-PROJECT.strapiapp.com` and sign up.
2. Open the verification email and tap the link. Cloud's sender uses Cloud's own address, so
   check spam if it doesn't arrive.
3. Sign in. The app shows "waiting for approval": every new account starts as **Pending**.
4. In the admin: **Content Manager → End users → User** → your user → **Roles**: remove
   **Pending**, add **Member** → **Save**.
5. Reopen the app (it checks `GET /api/me`). It now shows you as a Member.

`npm run user:approve` is for local and test databases only. Cloud has no shell to run it in, and
its database isn't reachable from outside.

## 8. Check estimation

Log one meal by typing it, for example "two eggs and toast". Within a few seconds it should show
items and calories.

If it shows "estimate failed" instead, check the deploy logs for `[estimator] model call failed:`:
- `AuthenticationError (HTTP 401)`: `ANTHROPIC_API_KEY` is wrong;
- `HTTP 429` or `529`: Anthropic is busy, so try again.

Fix the key promptly. Each failed attempt keeps its reserved cost (about $0.31) in the monthly
ledger, so many failures would use up `AI_MONTHLY_BUDGET_USD`.

## Later

- **Custom domain** (`api.nokaru.app`): change `PUBLIC_URL` and the app's server URL. Nothing else
  names a host.
- **Email from `nokaru.app`:** set `EMAIL_PROVIDER=resend` with `RESEND_API_KEY` (or `nodemailer`
  with `EMAIL_SMTP_*`), plus `EMAIL_FROM`.
- **Release signing:** add the release certificate's fingerprint to `ANDROID_CERT_SHA256`, comma
  separated.
