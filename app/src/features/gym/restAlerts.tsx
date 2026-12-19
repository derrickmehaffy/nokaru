/**
 * The rest timer's alerts outside the screen, in one place:
 * - the "Rest done" notification (notify.ts), on time when Alarms & reminders is allowed;
 * - the session card (sessionCard.ts, Research 38 item 2): while the app is backgrounded with a
 *   session open, a countdown during rest (under "Rest done"'s tag, which replaces it at the end)
 *   or "Up next" between sets; cleared on return, at the rest end, on skip, on session end and on unmount;
 * The asks (notifications, then Alarms & reminders) are at the gym day's Start, never on a rest
 * (QA 2's audit; the device pass on the first rest's sheet): a rest never opens a prompt.
 *
 * Lifecycle (who clears the countdown):
 *   background during rest → show            active (return)        → clear
 *   rest end, foreground   → clear (ended)   rest end, background   → setTimeoutAfter (native)
 *   "Rest done" delivered  → clear           skip / finish / discard → clear (ended)
 *   unmount                → clear           background outside rest → "Up next" (a session open)
 */
import { useCallback, useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import { copy, fmt } from './copy';
import { loadDraft, type GymDraft, type RestState } from './draft';
import { installForegroundHandler, onRestNotificationReceived, pendingRestNotifId, restNotifTag, setRestNotification } from './notify';
import type { RestActionPlan } from './restAction';
import { clearRestCountdown, showRestCountdown } from './restCountdown';
import { cardTitle, showUpNextCard } from './sessionCard';

const doneTitle = () => copy['rest.notif.title'];

/** The card for a rest: the set it's for, "Rest", and a countdown under "Rest done"'s tag. */
export function showRestCard(r: RestState, d: GymDraft | null = loadDraft()): void {
  const title = (d && cardTitle(d, r)) ?? copy['rest.title'];
  showRestCountdown(r.endAt, title, copy['card.rest'], { publicTitle: copy['card.public.rest'], tag: restNotifTag(r.endAt) });
}

/**
 * The tag a card may be under, so a clear takes it too: the pending "Rest done"'s (read before its
 * cancel runs), else the draft's rest's.
 */
const pendingTag = (): string | null => {
  const r = loadDraft()?.rest;
  return pendingRestNotifId() ?? (r ? restNotifTag(r.endAt) : null);
};
const nextLine = (r: RestState) => fmt('rest.notif.next', { exercise: r.nextLabel });

/**
 * Clear a countdown left behind (the app was swiped away mid-rest, so nothing cleared it),
 * unless a rest is running and the app is in the background, where it belongs. Called on
 * app launch (rest read from the persisted draft) and on gym-day mount. Returns whether it cleared.
 */
export function clearStaleRestCountdown(
  state: string | null | undefined = AppState.currentState,
  rest: RestState | null = loadDraft()?.rest ?? null,
  now = Date.now(),
): boolean {
  if (state === 'background' && rest && rest.endAt > now) return false;
  clearRestCountdown(rest ? restNotifTag(rest.endAt) : null);
  return true;
}

export interface RestAlerts {
  /** A new rest began: schedule "Rest done". Never asks anything. */
  started: (rest: RestState) => void;
  /** The end moved (+30 s): reschedule. */
  changed: (rest: RestState) => void;
  /** Rest is over (end, skip) or the session is (finish, discard): cancel and clear. */
  ended: () => void;
}

/**
 * `getAction`: the "Log as planned" the gym day offers on "Rest done" for this rest (restAction.ts
 * restActionPlan), or null; without it the notification has no action. Every (re)schedule makes a
 * new nonce, and every cancel clears it (notify.ts setRestNotification).
 */
export function useRestAlerts(
  getRest: () => RestState | null,
  onActive?: () => void,
  getAction?: (rest: RestState) => RestActionPlan | null,
): RestAlerts {
  const getRestRef = useRef(getRest);
  const onActiveRef = useRef(onActive);
  const getActionRef = useRef(getAction);
  useEffect(() => {
    getRestRef.current = getRest;
    onActiveRef.current = onActive;
    getActionRef.current = getAction;
  });

  useEffect(() => {
    installForegroundHandler();
    clearStaleRestCountdown(AppState.currentState, getRestRef.current());
    const sub = AppState.addEventListener('change', (state) => {
      const r = getRestRef.current();
      if (state === 'active') {
        onActiveRef.current?.();
        clearRestCountdown(pendingTag());
        // The screen shows the timer: drop the pending notification.
        void setRestNotification(null);
      } else if (state === 'background' && r && r.endAt > Date.now()) {
        void setRestNotification(r.endAt, doneTitle(), nextLine(r), getActionRef.current?.(r) ?? null);
        showRestCard(r);
      } else if (state === 'background') {
        // Between sets with a session open: "Up next" (nothing after the session is saved or discarded)
        const d = loadDraft();
        if (d) showUpNextCard(d);
      }
    });
    const offReceived = onRestNotificationReceived(() => clearRestCountdown());
    return () => {
      sub.remove();
      offReceived();
      clearRestCountdown(pendingTag());
    };
  }, []);

  const started = useCallback((rest: RestState) => {
    // The notifier cancels any previous rest notification first. Nothing is asked here.
    void setRestNotification(rest.endAt, doneTitle(), nextLine(rest), getActionRef.current?.(rest) ?? null);
  }, []);

  // +30 s, −15 s or a rename: a new notification, and a new nonce (the old one is dead).
  const changed = useCallback((rest: RestState) => {
    void setRestNotification(rest.endAt, doneTitle(), nextLine(rest), getActionRef.current?.(rest) ?? null);
  }, []);

  const ended = useCallback(() => {
    void setRestNotification(null);
    clearRestCountdown(pendingTag());
  }, []);

  return { started, changed, ended };
}
