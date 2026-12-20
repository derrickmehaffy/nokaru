/**
 * The push-up rung's sync (profile.md `pushupRung`, #694), app side.
 *
 * - **Behind app-config `pushupRung: true`.** Without it (an older server) nothing here sends or
 *   reads anything: the rung stays on the phone only, as #689 built it.
 * - **With it, the server's value is the rung** and kv (`gym.pushupRung`) is the offline cache:
 *   - a pick or an answer (changeRung) marks the rung as waiting and sends **one `PATCH` with only
 *     `pushupRung`**, so it never overwrites another field's newer edit; offline, it waits for the
 *     next sync (useSyncTriggers' before-flush step);
 *   - a pulled profile (applyServerRung) sets kv, unless a change of the user's still waits;
 *   - **the first time the flag is seen**, a phone rung seeds a server `null` (sent once), and a
 *     server rung wins over the phone's.
 * - **Changed by Claude:** the server's `pushupRungBy: 'mcp'` is kept in kv for the push-up screen's
 *   line; the user's next pick or answer clears it. The app never sends the marker.
 * - The keys here go with the account (accountState): the account guard clears them when another
 *   account signs in.
 */
import Storage from 'expo-sqlite/kv-store';
import type { ProfilePatchInput } from '@nokaru/shared';

import { ApiError, apiFetch } from '@/api/client';
import { runGuarded, type Api } from '@/data/sync';
import { serverHasPushupRung } from '@/features/appConfig/appConfig';
import { useNetwork } from '@/state/network';
import { isRung, loadRung, PUSHUP_RUNG_KEY, saveRung, type RungId } from './pushupLadder';

/** '1' while a change of the user's waits to be sent. */
export const RUNG_PENDING_KEY = 'gym.pushupRungPending';
/** '1' once the first pull with the flag has been handled (the seed is sent at most once). */
export const RUNG_SEEDED_KEY = 'gym.pushupRungSeeded';
/** '1' while the server says Claude made the last change (`pushupRungBy: 'mcp'`). */
export const RUNG_BY_CLAUDE_KEY = 'gym.pushupRungByClaude';

function get(key: string): string | null {
  try {
    return Storage.getItemSync(key);
  } catch {
    return null;
  }
}
function set(key: string, on: boolean): void {
  try {
    if (on) Storage.setItemSync(key, '1');
    else Storage.removeItemSync(key);
  } catch {
    // kv unavailable: the next pull puts it right
  }
}

/** Whether the push-up screen says "Changed by Claude" (never without the flag: a stale marker stays quiet). */
export const rungByClaude = (): boolean => serverHasPushupRung() && get(RUNG_BY_CLAUDE_KEY) === '1';

/** A send through the app's guarded sync run (stops with sync on sign-out or a wipe). */
const guardedFlush = (): Promise<unknown> => runGuarded(apiFetch, (g) => flushRung(g)).catch(() => undefined);

function kick(api: Api | undefined): void {
  if (useNetwork.getState().online === false) return;
  void (api ? flushRung(api) : guardedFlush());
}

/** The user picked a surface or answered: kept on the phone, and with the flag, sent. */
export function changeRung(id: RungId, api?: Api): void {
  saveRung(id);
  set(RUNG_BY_CLAUDE_KEY, false);
  if (!serverHasPushupRung()) return;
  set(RUNG_PENDING_KEY, true);
  kick(api);
}

/** A profile from the server (`/api/me` or a PATCH answer): its rung and marker, when the flag is on. */
export function applyServerRung(profile: Record<string, unknown> | null | undefined, api?: Api): void {
  if (!serverHasPushupRung() || !profile || !('pushupRung' in profile)) return;
  const server = profile.pushupRung;
  if (server !== null && !isRung(server)) return;
  // The user's own change waits to be sent: it wins (last write), and its answer brings the marker
  if (get(RUNG_PENDING_KEY) === '1') return;
  if (get(RUNG_SEEDED_KEY) !== '1') {
    set(RUNG_SEEDED_KEY, true);
    // First time: a rung chosen on this phone seeds a server that has none, once
    if (server === null && isRung(get(PUSHUP_RUNG_KEY))) {
      set(RUNG_PENDING_KEY, true);
      kick(api);
      return;
    }
  }
  if (server === null) {
    try {
      Storage.removeItemSync(PUSHUP_RUNG_KEY);
    } catch {
      // nothing stored
    }
  } else saveRung(server);
  set(RUNG_BY_CLAUDE_KEY, profile.pushupRungBy === 'mcp');
}

let flight: Promise<void> | null = null;

/** Sends a waiting change: one PATCH with only `pushupRung`. Single-flight; never throws. */
export function flushRung(api: Api): Promise<void> {
  if (!flight) {
    flight = send(api).finally(() => {
      flight = null;
    });
  }
  return flight;
}

async function send(api: Api): Promise<void> {
  if (!serverHasPushupRung() || get(RUNG_PENDING_KEY) !== '1') return;
  const rung = loadRung();
  try {
    // Only the rung: the shared patch type (#704) keeps the body to fields the server takes
    const body: ProfilePatchInput = { pushupRung: rung };
    await api('/api/me/profile', { method: 'PATCH', body: JSON.stringify(body) });
  } catch (e) {
    // Refused (400, or no profile yet): drop the change; the phone keeps its rung, the next pull decides
    if (e instanceof ApiError && (e.kind === 'invalid' || e.status === 409)) {
      console.warn('gym: the push-up surface was refused', e.kind);
      if (loadRung() === rung) set(RUNG_PENDING_KEY, false);
    }
    // Anything else (offline, the server down, a sync stop): it waits for the next flush
    return;
  }
  // Sent. A newer change made meanwhile still waits (it's sent on the next flush)
  if (loadRung() === rung) set(RUNG_PENDING_KEY, false);
  set(RUNG_BY_CLAUDE_KEY, false);
}
