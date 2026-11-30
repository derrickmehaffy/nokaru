/**
 * The rest timer's alerts outside the screen, in one place:
 * - the "Rest done" notification (notify.ts), on time when Alarms & reminders is allowed;
 * - the live countdown notification (restCountdown.ts), only while the app is backgrounded
 *   during rest, cleared on return, at the rest end, on skip, on session end and on unmount;
 * - the one-time ask for Alarms & reminders, the first time rest starts.
 *
 * Lifecycle (who clears the countdown):
 *   background during rest → show            active (return)        → clear
 *   rest end, foreground   → clear (ended)   rest end, background   → setTimeoutAfter (native)
 *   "Rest done" delivered  → clear           skip / finish / discard → clear (ended)
 *   unmount                → clear           background outside rest → nothing
 */
import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import { AppState, Modal, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body } from '@/theme/type';
import { copy, fmt } from './copy';
import { loadDraft, type RestState } from './draft';
import { rememberExactAsk, requestExactAlarm, shouldAskExactAlarm } from './exactAlarm';
import { ensurePermission, installForegroundHandler, onRestNotificationReceived, setRestNotification } from './notify';
import { clearRestCountdown, showRestCountdown } from './restCountdown';
import { GymButton } from './ui';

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
  /** A new rest began: schedule "Rest done"; the first time, maybe ask for on-time alerts. */
  started: (rest: RestState) => void;
  /** The end moved (+30 s): reschedule. */
  changed: (rest: RestState) => void;
  /** Rest is over (end, skip) or the session is (finish, discard): cancel and clear. */
  ended: () => void;
  /** The ask sheet; render it once in the screen. */
  sheet: ReactElement;
}

export function useRestAlerts(getRest: () => RestState | null, onActive?: () => void): RestAlerts {
  const getRestRef = useRef(getRest);
  const onActiveRef = useRef(onActive);
  useEffect(() => {
    getRestRef.current = getRest;
    onActiveRef.current = onActive;
  });
  const askedRef = useRef(false);
  const [askOpen, setAskOpen] = useState(false);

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
        void setRestNotification(r.endAt, doneTitle(), nextLine(r));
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
    // The notifier cancels any previous rest notification first.
    void setRestNotification(rest.endAt, doneTitle(), nextLine(rest));
    if (askedRef.current) return;
    askedRef.current = true;
    // One prompt at a time: the notification permission first (the same in-flight request
    // the scheduler awaits), and only after a yes the Alarms & reminders sheet. With
    // notifications denied there is nothing to deliver on time: skip it, kv left unset.
    void (async () => {
      if (!(await ensurePermission())) return;
      if (await shouldAskExactAlarm()) setAskOpen(true);
    })();
  }, []);

  const changed = useCallback((rest: RestState) => {
    void setRestNotification(rest.endAt, doneTitle(), nextLine(rest));
  }, []);

  const ended = useCallback(() => {
    void setRestNotification(null);
    clearRestCountdown();
  }, []);

  const notNow = useCallback(() => {
    rememberExactAsk('declined');
    setAskOpen(false);
  }, []);

  const allow = useCallback(() => {
    rememberExactAsk('asked');
    setAskOpen(false);
    void requestExactAlarm();
  }, []);

  return { started, changed, ended, sheet: <ExactAlarmSheet open={askOpen} onAllow={allow} onNotNow={notNow} /> };
}

/** The calm one-time ask. Dismissing it counts as "Not now". */
export function ExactAlarmSheet({
  open,
  onAllow,
  onNotNow,
}: {
  open: boolean;
  onAllow: () => void;
  onNotNow: () => void;
}) {
  const { t } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={onNotNow}>
      <Pressable
        accessibilityLabel={copy['rest.exact.notNow']}
        onPress={onNotNow}
        style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)' }}
      />
      <View
        testID="exact-alarm-sheet"
        accessibilityViewIsModal
        style={{
          backgroundColor: t.surface,
          borderTopLeftRadius: radii.lg,
          borderTopRightRadius: radii.lg,
          paddingBottom: insets.bottom + 20,
        }}
      >
        <View style={{ padding: 20, gap: 16, maxWidth: 640, width: '100%', alignSelf: 'center' }}>
          <Text style={[body, { color: t.text }]}>{copy['rest.exact.ask']}</Text>
          <GymButton testID="exact-alarm-allow" primary label={copy['rest.exact.allow']} onPress={onAllow} />
          <GymButton testID="exact-alarm-not-now" label={copy['rest.exact.notNow']} onPress={onNotNow} />
        </View>
      </View>
    </Modal>
  );
}
