# Deploying the Claude connector (MCP)

The connector is the `end-users-mcp` plugin. It needs **no new secret**, but `NOKARU_PUBLIC_URL` must be set: its tokens are random
values stored hashed, and it signs nothing. It reuses the server's own settings.

## What the owner sets in Strapi Cloud (Variables tab)

| Variable | Value | Needed? |
|---|---|---|
| `NOKARU_PUBLIC_URL` | `https://api.nokaru.app` | **Required.** The issuer, the MCP resource URL and the allowed Host/Origin all come from it, as do `server.url` (emailed links, App Links) and the CORS origin. **Strapi Cloud manages its own `PUBLIC_URL`**, which can't be set to our domain, so ours is read first and `PUBLIC_URL` is only the fallback. In production, without an https public URL, every connector route answers **503** and the server logs an error once. The rest of the API keeps working (SEC-055). At boot the log says which variable was used (`[public-url] from NOKARU_PUBLIC_URL`), by name only. |
| `PROXY_MAX_IPS` | the real number of proxy hops in front of Strapi on Cloud | **Required for correct client IPs** (SEC-002): the per-IP limits on the OAuth endpoints and the sign-in page key on it. Set it to the measured hop count; until it's measured, leave the current value. |
| `MCP_ALLOWED_CLIENT_ID_HOSTS` | leave unset (default `claude.ai`) | No. Claude's client metadata document is on `claude.ai`. Only add a host if another client must connect. |
| `MCP_PRIVACY_POLICY_URL` | leave unset (default `https://nokaru.app/privacy#connector`) | No. |

Nothing else changes. `END_USERS_SECRET`, the database and the email settings stay as they are.

If `NOKARU_PUBLIC_URL` changes, also check:
- the custom domain `api.nokaru.app` is active on the Cloud project (Settings › Domains) and serves
  https;
- the app's server URL points at the same address (emailed links and App Links are built from
  `NOKARU_PUBLIC_URL` too).

## The URLs, once deployed

- MCP endpoint (what you paste into Claude): `https://api.nokaru.app/api/end-users-mcp/mcp`
- Protected resource metadata: `https://api.nokaru.app/.well-known/oauth-protected-resource/api/end-users-mcp/mcp`
  (also at `/.well-known/oauth-protected-resource`)
- Authorization server metadata: `https://api.nokaru.app/.well-known/oauth-authorization-server`
- Authorize, token, register, revoke: under `https://api.nokaru.app/api/end-users-mcp/`

Claude identifies itself by a **client ID metadata document** on `claude.ai` (CIMD). Dynamic client
registration also works, limited to `claude.ai` and `claude.com` redirects and loopback.

## Check after the deploy (read-only, from any machine)

```bash
curl -s https://api.nokaru.app/.well-known/oauth-authorization-server | head -c 400
```

```bash
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://api.nokaru.app/api/end-users-mcp/mcp
```

The first answers JSON with `"issuer":"https://api.nokaru.app"`. The second answers `401`, with a
`WWW-Authenticate` header pointing at the resource metadata. Then connect Claude as in
`docs/mcp-connect.md`.

## Turning it off

Set the plugin's `enabled` to `false` in `server/config/plugins.ts` and deploy. Existing grants
stay stored but can't be used. Each user can also disconnect on their own (see `docs/mcp-connect.md`).
