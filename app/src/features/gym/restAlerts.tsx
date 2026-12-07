/**
 * The rest timer's alerts outside the screen, in one place:
 * - the "Rest done" notification (notify.ts), on time when Alarms & reminders is allowed;
 * - the live countdown notification (restCountdown.ts), only while the app is backgrounded
 *   during rest, cleared on return, at the rest end, on skip, on session end and on unmount;
 * The asks (notifications, then Alarms & reminders) are at the gym day's Start, never on a rest
 * (QA 2's audit; the device pass on the first rest's sheet): a rest never opens a prompt.
 *
 * Lifecycle (who clears the countdown):
 *   background during rest → show            active (return)        → clear
 *   rest end, foreground   → clear (ended)   rest end, background   → setTimeoutAfter (native)
 *   "Rest done" delivered  → clear           skip / finish / discard → clear (ended)
 *   unmount                → clear           background outside rest → nothing
 */
import { useCallback, useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import { copy, fmt } from './copy';
import { loadDraft, type RestState } from './draft';
import { installForegroundHandler, onRestNotificationReceived, setRestNotification } from './notify';
import type { RestActionPlan } from './restAction';
import { clearRestCountdown, showRestCountdown } from './restCountdown';

const doneTitle = () => copy['rest.notif.title'];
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
  clearRestCountdown();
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
        clearRestCountdown();
        // The screen shows the timer: drop the pending notification.
        void setRestNotification(null);
      } else if (state === 'background' && r && r.endAt > Date.now()) {
        void setRestNotification(r.endAt, doneTitle(), nextLine(r), getActionRef.current?.(r) ?? null);
        showRestCountdown(r.endAt, copy['rest.title'], nextLine(r));
      }
    });
    const offReceived = onRestNotificationReceived(() => clearRestCountdown());
    return () => {
      sub.remove();
      offReceived();
      clearRestCountdown();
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
    clearRestCountdown();
  }, []);

  return { started, changed, ended };
}
