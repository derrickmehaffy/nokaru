/**
 * Connected apps (docs/contracts/connected-apps.md): the Claude connector's grants and the
 * "share my data with connected apps" consent. Member only. The answers never carry a token,
 * code or hash, and the app parses only the fields it shows: nothing else can reach the screen.
 */
import { z } from 'zod';

import { apiFetch } from '@/api/client';

const ConnectedAppSchema = z.object({
  id: z.string().min(1),
  clientHost: z.string().min(1).max(253),
  verified: z.boolean(),
  scopes: z.array(z.string()),
  includeHealthConnect: z.boolean(),
  connectedAt: z.string(),
  lastUsedAt: z.string().nullable(),
});
export type ConnectedApp = z.infer<typeof ConnectedAppSchema>;

const ListSchema = z.object({ sharing: z.boolean(), apps: z.array(z.unknown()) });

export interface ConnectedApps {
  sharing: boolean;
  apps: ConnectedApp[];
}

/** GET /api/me/connected-apps: live grants, most recently used first. A malformed app is dropped. */
export async function fetchConnectedApps(): Promise<ConnectedApps> {
  const body = await apiFetch('/api/me/connected-apps', { schema: ListSchema });
  const apps: ConnectedApp[] = [];
  for (const a of body.apps) {
    const r = ConnectedAppSchema.safeParse(a);
    if (r.success) apps.push(r.data);
  }
  return { sharing: body.sharing, apps };
}

/** PUT /api/me/mcp-sharing. Off revokes every grant and token at once (contract). */
export async function setSharing(enabled: boolean): Promise<{ sharing: boolean; revoked: number }> {
  return apiFetch('/api/me/mcp-sharing', {
    method: 'PUT',
    body: JSON.stringify({ enabled }),
    schema: z.object({ sharing: z.boolean(), revoked: z.number().int().nonnegative() }),
  });
}

/** DELETE /api/me/connected-apps/:id: that app only; the others keep working. */
export async function disconnectApp(id: string): Promise<void> {
  await apiFetch(`/api/me/connected-apps/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

/** POST /api/me/connected-apps/revoke-all: every grant and token. */
export async function disconnectAll(): Promise<{ revoked: number }> {
  return apiFetch('/api/me/connected-apps/revoke-all', {
    method: 'POST',
    schema: z.object({ revoked: z.number().int().nonnegative() }),
  });
}
