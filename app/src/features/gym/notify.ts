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

import { copy } from './copy';
import { exactAlarmGranted } from './exactAlarm';
import {
  armRestAction,
  clearRestAction,
  LOG_PLANNED_ACTION,
  LOG_PLANNED_OPENS_APP,
  REST_DONE_CATEGORY,
  type RestActionData,
  type RestActionPlan,
} from './restAction';
import { clearRestCountdown } from './restCountdown';

const CHANNEL_ID = 'gym-timer';
const ASKED_KEY = 'gym.notifAsked';
/** "Not now" on the gym day's ask at Start: not offered again (the system settings still can). */
export const NOTIF_NOT_NOW_KEY = 'gym.notifNotNow';
const ID_KEY = 'gym.restNotifId';
/** Marks our rest notification so the foreground handler can tell it apart. */
export const REST_KIND = 'gym-rest';
/** Marks the desk break's walk-end notification: its own kind, so no rest handling (or action) touches it. */
export const WALK_KIND = 'gym-desk-walk';

let channelReady = false;
let handlerSet = false;

/**
 * While the app is open, hide only the rest-timer and desk-break walk notifications (the screen
 * shows the countdown and buzzes itself). Any other notification is shown as normal.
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

type NotificationLike = { request?: { content?: { data?: unknown; categoryIdentifier?: string | null } } };

/**
 * Our "Rest done": marked `kind` when it carries no action, else by its category (its data is then
 * only the action's three ids, Security's condition).
 */
export function isRestNotification(n: NotificationLike | null | undefined): boolean {
  const content = n?.request?.content;
  const data = content?.data as { kind?: string } | undefined;
  return data?.kind === REST_KIND || content?.categoryIdentifier === REST_DONE_CATEGORY;
}

export function foregroundBehavior(n: NotificationLike) {
  // Ours: "Rest done" (with or without its action) and the desk break's "Walk done" (#636).
  const ours = isRestNotification(n) || (n?.request?.content?.data as { kind?: string } | undefined)?.kind === WALK_KIND;
  return {
    shouldShowBanner: !ours,
    shouldShowList: !ours,
    shouldPlaySound: !ours,
    shouldSetBadge: false,
  };
}

let pendingPermission: Promise<boolean> | null = null;

/**
 * Whether we may post notifications now. Never asks: the rest timer's path (a set ticked, a rest
 * started) only checks, so the system dialog never comes up over a set (QA 2's audit). Fails soft.
 */
export async function mayNotify(): Promise<boolean> {
  try {
    return (await Notifications.getPermissionsAsync()).granted === true;
  } catch {
    return false;
  }
}

/**
 * Whether the gym day should offer the notification ask at Start (its in-app line, then the system
 * request): not when already granted, nor when the system won't ask again (permanently denied), nor
 * once it was asked (here or by another first use: the one "asked" flag) or put off with "Not now".
 */
export async function shouldAskNotifications(): Promise<boolean> {
  try {
    if (Storage.getItemSync(ASKED_KEY) || Storage.getItemSync(NOTIF_NOT_NOW_KEY)) return false;
    const current = await Notifications.getPermissionsAsync();
    return !current.granted && current.canAskAgain !== false;
  } catch {
    return false;
  }
}

/**
 * Settings › Gym › Rest-end notification (settings audit 2026-12-17, C): the way back after "Not
 * now". Granted: nothing to do. Android will still ask: the system dialog, at the user's tap (never
 * over a set). Otherwise Android won't ask again, so the caller opens the app's system settings.
 */
export async function reaskNotifications(): Promise<'granted' | 'denied' | 'settings'> {
  try {
    const current = await Notifications.getPermissionsAsync();
    if (current.granted) return 'granted';
    if (current.canAskAgain === false) return 'settings';
    const asked = await Notifications.requestPermissionsAsync();
    try {
      Storage.setItemSync(ASKED_KEY, '1');
      if (asked.granted) Storage.removeItemSync(NOTIF_NOT_NOW_KEY);
    } catch {
      // the answer still stands
    }
    return asked.granted ? 'granted' : 'denied';
  } catch {
    return 'denied';
  }
}

/** Whether Android will still show its dialog (false once the user denied it for good). Fails soft. */
export async function canAskNotifications(): Promise<boolean> {
  try {
    return (await Notifications.getPermissionsAsync()).canAskAgain !== false;
  } catch {
    return false;
  }
}

/** "Not now" on the ask at Start: remembered, so it isn't offered again. */
export function notificationsNotNow(): void {
  try {
    Storage.setItemSync(NOTIF_NOT_NOW_KEY, '1');
  } catch {
    // ignore
  }
}

/**
 * Ask once, at first use (the gym day's Start, after its in-app line; a workout's start). Returns
 * whether we may post notifications. Concurrent callers share one in-flight request, so the system
 * dialog never shows twice and every caller resolves only after the user has answered.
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

/** The pending "Rest done"'s identifier (its restNotifTag), or null: the session card's tag while it's out. */
export const pendingRestNotifId = (): string | null => readId();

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

/**
 * The action "Rest done" offers: its label is app copy. No unlock is asked for: expo-notifications
 * 58 ignores an action's authentication flag on Android, so none is set (restAction.ts, the lock
 * screen). Opening the app is the fallback flag.
 */
export function restDoneActions() {
  return [
    {
      identifier: LOG_PLANNED_ACTION,
      buttonTitle: copy['rest.action.logPlanned'],
      options: { opensAppToForeground: LOG_PLANNED_OPENS_APP },
    },
  ];
}

let categoryReady = false;
/** Registers the "Rest done" category once per process. False when it can't: no action then. */
export async function ensureRestDoneCategory(): Promise<boolean> {
  if (categoryReady) return true;
  try {
    await Notifications.setNotificationCategoryAsync(REST_DONE_CATEGORY, restDoneActions());
    categoryReady = true;
  } catch {
    // no module: the notification goes out without the action
  }
  return categoryReady;
}

/** Tests: register the category again next time. */
export function resetRestDoneCategory(): void {
  categoryReady = false;
}

let chain: Promise<void> = Promise.resolve();

/**
 * "Rest done"'s identifier for a rest ending at `endAt`: known before it's scheduled, so the session
 * card (restCountdown.ts) can be posted under the same tag and be replaced by it in place at the end.
 */
export const restNotifTag = (endAt: number): string => `gym-rest-${Math.round(endAt)}`;

/**
 * Set the one pending rest notification: `endAt` schedules it (replacing any
 * previous one), null just cancels. Returns the chain step, for tests.
 *
 * `action`: "Log as planned" for the set it names (restAction.ts). Every call first clears the
 * pending action, at once (a press of the notification already out does nothing from here: a
 * rescheduled, skipped or ended rest), and a new nonce is made only for the one scheduled now.
 */
export function setRestNotification(endAt: number | null, title = '', body = '', action: RestActionPlan | null = null): Promise<void> {
  clearRestAction();
  chain = chain
    .then(async () => {
      clearRestAction();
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
      // Only checked here, never asked: the ask is at Start (shouldAskNotifications).
      if (!(await mayNotify())) return;
      await ensureChannel();
      const exact = await exactAlarmGranted();
      // "Rest done" sets no lock-screen visibility of its own: expo-notifications 58 has no
      // Android per-notification visibility. Android's default is PRIVATE, and QA measured
      // vis=PRIVATE on the device. The content isn't sensitive. The PM decided on 2026-11-29
      // that neither a second notification path nor a native patch is worth it.
      // With the action, the data is only its three ids (no weight or reps: Security's condition).
      const armed: RestActionData | null = action && (await ensureRestDoneCategory()) ? armRestAction(action, endAt) : null;
      const id = await Notifications.scheduleNotificationAsync({
        identifier: restNotifTag(endAt),
        content: armed ? { title, body, data: { ...armed }, categoryIdentifier: REST_DONE_CATEGORY } : { title, body, data: { kind: REST_KIND } },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: new Date(endAt),
          channelId: CHANNEL_ID,
          ...(exact ? { delivery: 'alarmClock' as const } : {}),
        },
      });
      writeId(id);
    })
    // A failure after arming (the schedule refused, no module): no armed nonce outlives it, so no
    // press can tick for a notification that never went out (QA 1's M17 on #637).
    .catch(() => clearRestAction());
  return chain;
}

let walkChain: Promise<boolean> = Promise.resolve(false);
let walkId: string | null = null;

/**
 * The desk break walk's end, for when the screen is off and the JS timer is paused: `endAt`
 * schedules "Walk done" on the gym-timer channel (the rest timer's vibration), replacing any
 * earlier one; null cancels it. Only checks permission, never asks. No category and no action,
 * and its own kind and id, apart from the rest notification. The id stays in memory only (nothing
 * written): after an app kill the walk is over anyway. Resolves whether one is now pending.
 */
export function setWalkNotification(endAt: number | null, title = '', body = ''): Promise<boolean> {
  walkChain = walkChain
    .then(async () => {
      const prev = walkId;
      walkId = null;
      if (prev) {
        try {
          await Notifications.cancelScheduledNotificationAsync(prev);
        } catch {
          // ignore
        }
      }
      if (endAt === null || endAt <= Date.now()) return false;
      if (!(await mayNotify())) return false;
      await ensureChannel();
      const exact = await exactAlarmGranted();
      walkId = await Notifications.scheduleNotificationAsync({
        content: { title, body, data: { kind: WALK_KIND } },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: new Date(endAt),
          channelId: CHANNEL_ID,
          ...(exact ? { delivery: 'alarmClock' as const } : {}),
        },
      });
      return true;
    })
    .catch(() => false);
  return walkChain;
}

/**
 * Calls `fn` when our rest notification is delivered while the JS runtime is alive
 * (foreground, or backgrounded but not yet frozen). Returns the unsubscribe.
 */
export function onRestNotificationReceived(fn: () => void): () => void {
  try {
    const sub = Notifications.addNotificationReceivedListener((n) => {
      if (isRestNotification(n)) fn();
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

/**
 * Every sign-out (auth/state.ts clearLocalSession, forced ones too): the "Rest done" is cancelled if
 * still to come and taken off the shade if already shown, and its "Log as planned" nonce is cleared
 * at once, so a signed-out phone isn't offered the button (Security on the device pass of 5c93c5a4;
 * the press was already refused). The draft stays, for the same account's return. Never throws.
 */
export async function cancelRestNotificationForSignOut(): Promise<void> {
  const shown = readId();
  // The session card too (Research 38, item 2): our own id, and under "Rest done"'s tag
  clearRestCountdown(shown);
  try {
    await setRestNotification(null);
    if (shown) await Notifications.dismissNotificationAsync(shown);
  } catch {
    // ignore
  }
}
