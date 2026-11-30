# Connected apps (Claude connector)

Owner: Server session. Changes go through the PM.

Settings › Connected apps, and the separate "share my data with connected apps" consent (spec §14,
Phase 5 plan D7). All under `/api`, Bearer, role **Member** (a Pending user gets 403). Shapes:
`McpSharingInput` and `ConnectedApp` in `server/src/shared/schemas.ts`.

## Endpoints

| Route | Answer |
|---|---|
| `GET /api/me/connected-apps` | `200 { sharing: boolean, apps: ConnectedApp[] }`: live grants only, most recently used first. Never a token, code or hash. |
| `PUT /api/me/mcp-sharing` `{ enabled: boolean }` | `200 { sharing, revoked }`. **Off revokes every grant and token at once.** A body that isn't `{ enabled: boolean }` is 400. |
| `DELETE /api/me/connected-apps/:id` | `204`. Revokes that app's grant and every token of it; the others keep working. Another user's id, or an unknown one, is 404. |
| `POST /api/me/connected-apps/revoke-all` | `200 { revoked }`: every grant and token. |

`ConnectedApp`: `id` (the grant's documentId), `clientHost` (what the consent screen named),
`verified` (a client ID metadata document, not a dynamic registration), `scopes`,
`includeHealthConnect`, `connectedAt`, `lastUsedAt` (null before the first use).

## The sharing consent

- `profile.mcpSharing` (in `GET /api/me`) is **read-only** there: `PUT /api/me/profile` never
  changes it. It is off for every account until the user turns it on.
- While it's off, the authorize page shows a **required, unchecked** "Let apps I connect read my
  data" box (copy TODO-OWNER). Allow without the tick gives no code; with the tick, sharing turns
  on. The app can also turn it on with `PUT /api/me/mcp-sharing`.
- Revoking is immediate: the app's next tool call is a 401, and its refresh token is dead.
- Deleting the account deletes every grant and token; the MCP audit rows are kept, anonymised.
