/**
 * Rest-end local notification (expo-notifications).
 *
 * One pending notification at most: every change goes through a single
 * promise chain that cancels the previous id before scheduling the next, so a
 * fast double tap can't leave an orphan. The id is kept in kv so a relaunch
 * after an app kill can still cancel it. Every call fails soft: no permission
 * or no module means no notification, never a crash.
 *
 * On-time delivery: with Alarms & reminders granted (re-checked at every schedule)
 * the trigger uses `delivery: 'alarmClock'` (setAlarmClock, never deferred).
 * Without it, today's trigger: expo-notifications' inexact fallback.
 */
import * as Notifications from 'expo-notifications';
import Storage from 'expo-sqlite/kv-store';
import { Platform } from 'react-native';

import { exactAlarmGranted } from './exactAlarm';

const CHANNEL_ID = 'gym-timer';
const ASKED_KEY = 'gym.notifAsked';
const ID_KEY = 'gym.restNotifId';
/** Marks our rest notification so the foreground handler can tell it apart. */
export const REST_KIND = 'gym-rest';

let channelReady = false;
let handlerSet = false;

/**
 * While the app is open, hide only the rest-timer notification (the screen
 * shows the countdown). Any other notification is shown as normal.
 */
export function installForegroundHandler(): void {
  if (handlerSet) return;
  handlerSet = true;
  try {
    Notifications.setNotificationHandler({ handleNotification: async (n) => foregroundBehavior(n) });
  } catch {
    // ignore
  }
}

export function foregroundBehavior(n: { request?: { content?: { data?: unknown } } }) {
  const data = n.request?.content?.data as { kind?: string } | undefined;
  const ours = data?.kind === REST_KIND;
  return {
    shouldShowBanner: !ours,
    shouldShowList: !ours,
    shouldPlaySound: !ours,
    shouldSetBadge: false,
  };
}

let pendingPermission: Promise<boolean> | null = null;

/**
 * Ask once, at first use. Returns whether we may post notifications. Concurrent callers
 * share one in-flight request, so the system dialog never shows twice and every caller
 * resolves only after the user has answered.
 */
export function ensurePermission(): Promise<boolean> {
  if (!pendingPermission) {
    pendingPermission = askPermission().finally(() => {
      pendingPermission = null;
    });
  }
  return pendingPermission;
}

async function askPermission(): Promise<boolean> {
  try {
    const current = await Notifications.getPermissionsAsync();
    if (current.granted) return true;
    if (Storage.getItemSync(ASKED_KEY) || !current.canAskAgain) return false;
    Storage.setItemSync(ASKED_KEY, '1');
    const asked = await Notifications.requestPermissionsAsync();
    return asked.granted;
  } catch {
    return false;
  }
}

async function ensureChannel(): Promise<void> {
  if (channelReady || Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: 'Gym timers',
    // eslint-disable-next-line import/namespace -- re-exported enum the rule can't see
    importance: Notifications.AndroidImportance.HIGH,
    vibrationPattern: [0, 400, 200, 400],
    // No lockscreenVisibility: Android ignores it on a channel the app creates (QA read the
    // channel back as -1000, "no override"); only the user can change it in settings.
    // Privacy on the lock screen has to be set per notification, and expo-notifications
    // (58.x) has no Android visibility in its content input, so "Rest done" can't set it.
    // The rest countdown (modules/nokaru-rest-countdown) sets VISIBILITY_PRIVATE itself.
  });
  channelReady = true;
}

function readId(): string | null {
  try {
    return Storage.getItemSync(ID_KEY);
  } catch {
    return null;
  }
}

function writeId(id: string | null): void {
  try {
    if (id) Storage.setItemSync(ID_KEY, id);
    else Storage.removeItemSync(ID_KEY);
  } catch {
    // ignore
  }
}

let chain: Promise<void> = Promise.resolve();

/**
 * Set the one pending rest notification: `endAt` schedules it (replacing any
 * previous one), null just cancels. Returns the chain step, for tests.
 */
export function setRestNotification(endAt: number | null, title = '', body = ''): Promise<void> {
  chain = chain
    .then(async () => {
      const prev = readId();
      if (prev) {
        writeId(null);
        try {
          await Notifications.cancelScheduledNotificationAsync(prev);
        } catch {
          // ignore
        }
      }
      if (endAt === null || endAt <= Date.now()) return;
      if (!(await ensurePermission())) return;
      await ensureChannel();
      const exact = await exactAlarmGranted();
      // "Rest done" sets no lock-screen visibility of its own: expo-notifications 58 has no
      // Android per-notification visibility. Android's default is PRIVATE, and QA measured
      // vis=PRIVATE on the device. The content isn't sensitive. The PM decided on 2026-11-29
      // that neither a second notification path nor a native patch is worth it.
      const id = await Notifications.scheduleNotificationAsync({
        content: { title, body, data: { kind: REST_KIND } },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: new Date(endAt),
          channelId: CHANNEL_ID,
          ...(exact ? { delivery: 'alarmClock' as const } : {}),
        },
      });
      writeId(id);
    })
    .catch(() => undefined);
  return chain;
}

/**
 * Calls `fn` when our rest notification is delivered while the JS runtime is alive
 * (foreground, or backgrounded but not yet frozen). Returns the unsubscribe.
 */
export function onRestNotificationReceived(fn: () => void): () => void {
  try {
    const sub = Notifications.addNotificationReceivedListener((n) => {
      const data = n?.request?.content?.data as { kind?: string } | undefined;
      if (data?.kind === REST_KIND) fn();
    });
    return () => {
      try {
        sub?.remove();
      } catch {
        // ignore
      }
    };
  } catch {
    return () => undefined;
  }
}
