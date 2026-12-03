/**
 * The app's four live endpoints (docs/contracts/mcp-live-gym.md §2–§3), an app session only. Each
 * throws ApiError as apiFetch does: `conflict` with the 409's code, `offline`, and so on.
 */
import { z } from 'zod';

import { apiFetch } from '@/api/client';
import type { LiveCommandResult, LiveSnapshot } from '@nokaru/shared';

export interface LiveApi {
  /** PUT /api/me/live-session → `{ voice }`. */
  put(snapshot: LiveSnapshot): Promise<{ voice: boolean }>;
  /** DELETE /api/me/live-session?session=… (only that session's snapshot goes). */
  remove(sessionClientId: string): Promise<void>;
  /** GET /api/me/live-commands?session=…&status=pending → the raw commands (each checked by the caller). */
  pending(sessionClientId: string): Promise<unknown[]>;
  /** POST /api/me/live-commands/:clientId/result. */
  result(clientId: string, result: LiveCommandResult): Promise<void>;
}

const PutAnswer = z.object({ voice: z.boolean() });
const PendingAnswer = z.object({ commands: z.array(z.unknown()) });
const q = encodeURIComponent;

export const liveApi: LiveApi = {
  async put(snapshot) {
    return apiFetch('/api/me/live-session', { method: 'PUT', body: JSON.stringify(snapshot), schema: PutAnswer });
  },
  async remove(session) {
    await apiFetch(`/api/me/live-session?session=${q(session)}`, { method: 'DELETE' });
  },
  async pending(session) {
    const body = await apiFetch(`/api/me/live-commands?session=${q(session)}&status=pending`, { schema: PendingAnswer });
    return body.commands;
  },
  async result(clientId, result) {
    await apiFetch(`/api/me/live-commands/${q(clientId)}/result`, { method: 'POST', body: JSON.stringify(result) });
  },
};

/**
 * The same endpoints for sign-out (auth/client.ts signOut): a 401 or 403 is only an error here,
 * never the app's sign-out handling, which would run the forced path in the middle of a chosen one.
 */
export const signOutLiveApi: LiveApi = {
  async put(snapshot) {
    return apiFetch('/api/me/live-session', { method: 'PUT', body: JSON.stringify(snapshot), schema: PutAnswer, handleAuthErrors: false });
  },
  async remove(session) {
    await apiFetch(`/api/me/live-session?session=${q(session)}`, { method: 'DELETE', handleAuthErrors: false });
  },
  async pending(session) {
    const body = await apiFetch(`/api/me/live-commands?session=${q(session)}&status=pending`, { schema: PendingAnswer, handleAuthErrors: false });
    return body.commands;
  },
  async result(clientId, result) {
    await apiFetch(`/api/me/live-commands/${q(clientId)}/result`, { method: 'POST', body: JSON.stringify(result), handleAuthErrors: false });
  },
};
