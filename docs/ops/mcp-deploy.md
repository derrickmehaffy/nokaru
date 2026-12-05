# Deploying the Claude connector (MCP)

The connector is the `end-users-mcp` plugin, served under **`/api/fitness/`**. It needs **no new
secret** and, on Strapi Cloud, **no new variable**: its tokens are random values stored hashed, it
signs nothing, and it reuses the server's own settings.

## The public URL (nothing to set on Cloud)

The issuer, the MCP resource URL and the allowed Host/Origin come from the server's public URL, as
do `server.url` (emailed links, App Links) and the CORS origin. It's read as **`NOKARU_PUBLIC_URL`,
else `CLOUD_APP_URL`, else `PUBLIC_URL`** (`server/src/lib/public-url.ts`).

- **On Strapi Cloud: make `api.nokaru.app` the project's default domain** (Settings › Domains; it is
  already). Cloud then sets `CLOUD_APP_URL=https://api.nokaru.app` by itself, and that's the whole
  setup. Cloud also replaces `server.url` with `CLOUD_APP_URL` at build time.
- **`NOKARU_PUBLIC_URL` is only an override**, for when the default domain can't be the right
  address. Leave it unset otherwise.
- **`PUBLIC_URL`** is the fallback for local and self-hosted servers.
- At boot the log says which one was used (`[public-url] from CLOUD_APP_URL`), by name only.
- In production, without an https public URL, every connector route answers **503** and the server
  logs an error once. The rest of the API keeps working (SEC-055).
- **Never add `config/env/production/server.ts`.** Cloud's build overwrites it, with `url` and
  `proxy: { koa: true }`. Strapi deep-merges that over `config/server.ts`, so our `PROXY_MAX_IPS`
  hop count (`proxy.koa.maxIpsCount`) still applies.

## Other variables (Strapi Cloud, Variables tab)

| Variable | Value | Needed? |
|---|---|---|
| `PROXY_MAX_IPS` | the real number of proxy hops in front of Strapi on Cloud | **Required for correct client IPs** (SEC-002): the per-IP limits on the OAuth endpoints and the sign-in page key on it. Set it to the measured hop count; until it's measured, leave the current value. |
| `MCP_ALLOWED_CLIENT_ID_HOSTS` | leave unset (default `claude.ai`) | No. Claude's client metadata document is on `claude.ai`. Only add a host if another client must connect. |
| `MCP_PRIVACY_POLICY_URL` | leave unset (default `https://nokaru.app/privacy#connector`) | No. |

Nothing else changes. `END_USERS_SECRET`, the database and the email settings stay as they are.

If the public address changes, also check:
- the domain is active on the Cloud project (Settings › Domains), serves https, and is the
  **default** one (or set `NOKARU_PUBLIC_URL`);
- the app's server URL points at the same address (emailed links and App Links are built from it
  too).

## The URLs, once deployed

- MCP endpoint (what you paste into Claude): `https://api.nokaru.app/api/fitness/mcp`
- Protected resource metadata: `https://api.nokaru.app/.well-known/oauth-protected-resource/api/fitness/mcp`
  (also at `/.well-known/oauth-protected-resource`)
- Authorization server metadata: `https://api.nokaru.app/.well-known/oauth-authorization-server`
- Authorize, token, register, revoke: under `https://api.nokaru.app/api/fitness/` (`/authorize`, `/token`, `/register`, `/revoke`)

Claude identifies itself by a **client ID metadata document** on `claude.ai` (CIMD). Dynamic client
registration also works, limited to `claude.ai` and `claude.com` redirects and loopback.

## Check after the deploy (read-only, from any machine)

```bash
curl -s https://api.nokaru.app/.well-known/oauth-authorization-server | head -c 400
```

```bash
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://api.nokaru.app/api/fitness/mcp
```

The first answers JSON with `"issuer":"https://api.nokaru.app"`. The second answers `401`, with a
`WWW-Authenticate` header pointing at the resource metadata. Then connect Claude as in
`docs/mcp-connect.md`.

## Turning it off

Set the plugin's `enabled` to `false` in `server/config/plugins.ts` and deploy. Existing grants
stay stored but can't be used. Each user can also disconnect on their own (see `docs/mcp-connect.md`).
