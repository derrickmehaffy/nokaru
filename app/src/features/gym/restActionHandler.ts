/**
 * "Log as planned" pressed (restAction.ts): the one handler, for the background task
 * (restActionTask.ts), the foreground response listener and the gym day's fallback (a response the
 * app was opened with). Only `gym-rest-done` / `log-planned` is handled; every other category or
 * action is left alone, untouched and not dismissed.
 *
 * A signed-out phone refuses (the nonce is used up, as for every refusal). Quiet by rule (Security): no network, no error notification, no logging of ids or numbers (one
 * fixed line if something throws). It never creates or starts a session: with no matching draft it
 * does nothing. Ours is always dismissed after handling, whatever the outcome (one tick per
 * notification).
 */
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { AppState } from 'react-native';

import { now as clockNow } from '@/data/clock';
import { copy, fmt } from './copy';
import { loadDraft, saveDraft, type GymDraft } from './draft';
import { setRestNotification } from './notify';
import {
  clearRestAction,
  currentAccount,
  emitRestActionTicked,
  isLogPlanned,
  logPlannedTick,
  parseResponse,
  readRestAction,
  restActionPlan,
  TOKEN_KEY,
} from './restAction';
import { showRestCard } from './restAlerts';

export type RestActionOutcome = 'ignored' | 'refused' | 'ticked';

/**
 * Someone is signed in: the session token is in SecureStore, as the API client reads it. Sign-out
 * keeps the draft and auth.userId (the same account comes back to them), so this is what tells a
 * signed-out phone apart. Only whether it exists; the token itself isn't used. A failed read is
 * signed out.
 */
async function signedIn(): Promise<boolean> {
  try {
    return !!(await SecureStore.getItemAsync(TOKEN_KEY));
  } catch {
    return false;
  }
}

async function dismiss(identifier: string | null): Promise<void> {
  if (!identifier) return;
  try {
    await Notifications.dismissNotificationAsync(identifier);
  } catch {
    // ignore
  }
}

/**
 * Handle one notification response (see the top of this file). The read, the checks and the write
 * are synchronous, so a second delivery of the same press (the task and a listener both hear it)
 * finds the nonce consumed and does nothing.
 */
export async function handleRestActionResponse(raw: unknown): Promise<RestActionOutcome> {
  const r = parseResponse(raw);
  if (!isLogPlanned(r)) return 'ignored';
  let ticked: GymDraft | null = null;
  try {
    // Read first: from here to the save nothing awaits, so a second delivery of this press finds
    // the nonce used up.
    const session = await signedIn();
    const pending = readRestAction();
    if (pending && r.data && r.data.nonce === pending.nonce) {
      // Single use: consumed by this press, whatever the checks say.
      clearRestAction();
      ticked = logPlannedTick(loadDraft(), pending, r.data, { now: clockNow(), wallNow: Date.now(), account: currentAccount(), signedIn: session });
    }
    if (ticked) {
      saveDraft(ticked);
      emitRestActionTicked(ticked);
      // The next rest, as after a tap: "Rest done" for it, with a new nonce for the set after.
      const rest = ticked.rest!;
      const next = fmt('rest.notif.next', { exercise: rest.nextLabel });
      // Awaited: the background task's process may go once the task resolves.
      await setRestNotification(rest.endAt, copy['rest.notif.title'], next, restActionPlan(ticked, rest));
      // The session card for the next rest, under its "Rest done"'s tag (Research 38, item 2)
      if (AppState.currentState !== 'active') showRestCard(rest, ticked);
    }
  } catch {
    console.warn('gym: "Log as planned" could not be handled');
    ticked = null;
  }
  await dismiss(r.identifier);
  return ticked ? 'ticked' : 'refused';
}

let listening: { remove: () => void } | null = null;

/** The foreground (and backgrounded, still running) path: one response listener for the app. Idempotent. */
export function installRestActionListener(): void {
  if (listening) return;
  try {
    listening = Notifications.addNotificationResponseReceivedListener((resp) => void handleRestActionResponse(resp));
  } catch {
    listening = null;
  }
}

/** Tests: forget the listener. */
export function resetRestActionListener(): void {
  try {
    listening?.remove();
  } catch {
    // ignore
  }
  listening = null;
}

/**
 * The response the app was opened with, if it's ours (the fallback flag: the action opens the app):
 * the same handler, once. A plain tap on the notification has the default action id, so opening the
 * app never ticks by itself. Other responses (a reminder's) are left for their own code.
 */
export async function handleLastRestActionResponse(): Promise<RestActionOutcome> {
  try {
    const last = await Notifications.getLastNotificationResponseAsync();
    if (!isLogPlanned(parseResponse(last))) return 'ignored';
    const out = await handleRestActionResponse(last);
    await Notifications.clearLastNotificationResponseAsync();
    return out;
  } catch {
    return 'ignored';
  }
}
