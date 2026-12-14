/**
 * "Start my workout" by voice (docs/contracts/mcp-voice-control.md §3): the connector can't start a
 * session, so `start_workout` stores a start request the phone reads the next time it's opened. The
 * Move tab shows it as a card; nothing ever starts without the user's tap on it, and that tap goes
 * through the normal Start (the readiness check, the stop signs and the gym choice included).
 *
 * Asked for only with app-config `voiceControl: true`, on the foreground, with no session in progress.
 * Every error reads as "none": the card is a convenience, never a reason to fail.
 */
import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { z } from 'zod';

import { apiFetch } from '@/api/client';
import { ClientId, IsoDateTime } from '@nokaru/shared';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { loadDraft } from '../draft';

const StartRequestSchema = z.object({
  clientId: ClientId,
  kind: z.enum(['planned', 'repeat']),
  at: IsoDateTime,
  expiresAt: IsoDateTime,
});
export type StartRequest = z.infer<typeof StartRequestSchema>;

export interface StartRequestApi {
  /** GET /api/me/live-start-request → the request, or null (404: none, expired or its grant gone). */
  get(): Promise<StartRequest | null>;
  /** DELETE /api/me/live-start-request?clientId=… (only that request goes). */
  remove(clientId: string): Promise<void>;
}

export const startRequestApi: StartRequestApi = {
  async get() {
    try {
      return await apiFetch('/api/me/live-start-request', { schema: StartRequestSchema });
    } catch {
      return null;
    }
  },
  async remove(clientId) {
    try {
      await apiFetch(`/api/me/live-start-request?clientId=${encodeURIComponent(clientId)}`, { method: 'DELETE' });
    } catch {
      // Best effort: it expires in 30 minutes anyway (§3)
    }
  },
};

/**
 * The start request to show on the Move tab, while `focused`: read on focus and on every return to
 * the foreground, with the flag and no session in progress. `act` clears it (the card's Start or its
 * dismiss: either way the request is used, §3) and deletes it on the server.
 */
export function useStartRequest(focused: boolean, api: StartRequestApi = startRequestApi) {
  const flag = useAppConfig((s) => s.voiceControl);
  const [fetched, setFetched] = useState<StartRequest | null>(null);

  const read = useCallback(() => {
    // A session in progress (Resume) never gets the card: there's nothing to start
    if (!flag || loadDraft() !== null) return;
    // Expired by this clock (ahead of the server's): not shown
    void api.get().then((r) => setFetched(r && Date.parse(r.expiresAt) > Date.now() ? r : null));
  }, [flag, api]);

  useEffect(() => {
    if (focused) read();
  }, [focused, read]);

  useEffect(() => {
    if (!flag || !focused) return;
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') read();
    });
    return () => sub.remove();
  }, [flag, focused, read]);

  // Shown only with the flag, and while no session is in progress
  const request = flag && fetched && loadDraft() === null ? fetched : null;

  const act = useCallback(() => {
    const r = request;
    setFetched(null);
    if (r) void api.remove(r.clientId);
    return r;
  }, [request, api]);

  return { request, act };
}
