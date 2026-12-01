/**
 * Reminder notifications (expo-notifications, local only; no FCM).
 *
 * - Its own channel, `reminders` (default importance), apart from the gym's `gym-timer` and the
 *   rest countdown, which the gym code owns and this file never touches.
 * - The evening check is one pending one-off notification, re-scheduled by `syncEvening`
 *   whenever what decides it changes (start, resume, a meal or day-off write or pull, a pref).
 * - The Monday check-in is a weekly trigger.
 * - While the app is open a reminder is not shown (PM ruling): the handler hides `reminders`
 *   only and hands every other notification to the gym's own `foregroundBehavior` unchanged;
 *   and if the gym's handler replaces this one later, a received-listener dismisses a reminder
 *   that arrives while the app is active.
 * Every call fails soft: no permission or no module means no reminder, never a crash.
 */
import { and, desc, eq, isNull } from 'drizzle-orm';
import * as Notifications from 'expo-notifications';
import Storage from 'expo-sqlite/kv-store';
import { AppState, Platform } from 'react-native';

import type { Db } from '@/data/db';
import { dayOffOn } from '@/data/queries';
import { mealEntries } from '@/data/schema';
import { waterEntries } from '@/features/water/schema';
import { CHECKIN_UI_ENABLED } from '@/features/checkin/flags';
import { foregroundBehavior } from '@/features/gym/notify';
import { reminderCopy } from './copy';
import { resetReminderPrefs, useReminderPrefs, type ReminderKey } from './prefs';
import { mondayTrigger, nextEveningAt, nextWaterAt, phoneDate } from './schedule';

export const REMINDER_CHANNEL = 'reminders';
/** `data.kind` of every reminder, so handlers can tell them apart. */
export const REMINDER_KIND = 'reminder';
const PENDING_KEY = 'reminders.pending';

/** Where a tapped reminder leads. */
export const REMINDER_URL: Record<ReminderKey, string> = { evening: '/', checkin: '/checkin' };

type PendingKey = ReminderKey | 'water';
type Pending = Partial<Record<PendingKey, { id: string; at: string }>>;
function readPending(): Pending {
  try {
    const raw = Storage.getItemSync(PENDING_KEY);
    return raw ? (JSON.parse(raw) as Pending) : {};
  } catch {
    return {};
  }
}
function writePending(p: Pending): void {
  try {
    Storage.setItemSync(PENDING_KEY, JSON.stringify(p));
  } catch {
    // ignore
  }
}

export const isReminder = (n: { request?: { content?: { data?: unknown } } }): boolean =>
  (n.request?.content?.data as { kind?: string } | undefined)?.kind === REMINDER_KIND;

/** The foreground decision: reminders are never shown in the app; everything else as the gym decides. */
export function reminderAwareBehavior(n: { request?: { content?: { data?: unknown } } }) {
  if (isReminder(n)) return { shouldShowBanner: false, shouldShowList: false, shouldPlaySound: false, shouldSetBadge: false };
  return foregroundBehavior(n);
}

let installed = false;
/** Installs the foreground handling and the tap routing once (the root layout calls it). */
export function installReminderHandling(open: (url: string) => void): () => void {
  if (installed) return () => undefined;
  installed = true;
  const subs: { remove: () => void }[] = [];
  try {
    Notifications.setNotificationHandler({ handleNotification: async (n) => reminderAwareBehavior(n) });
    subs.push(
      Notifications.addNotificationReceivedListener((n) => {
        // Backstop: if another handler showed it while the app is open, take it away again
        if (isReminder(n) && AppState.currentState === 'active') {
          void Notifications.dismissNotificationAsync(n.request.identifier).catch(() => undefined);
        }
      }),
      Notifications.addNotificationResponseReceivedListener((r) => {
        if (!isReminder(r.notification)) return;
        const url = (r.notification.request.content.data as { url?: string } | undefined)?.url;
        if (url === '/' || url === '/checkin') open(url);
      }),
    );
  } catch {
    // no module: no reminders
  }
  return () => {
    subs.forEach((s) => s.remove());
    installed = false;
  };
}

/**
 * A reminder tapped while the app was closed started it: route it once (the check-in; the
 * evening check opens Today, which is where the app starts anyway). Fails soft.
 */
export async function openColdStartReminder(open: (url: string) => void): Promise<void> {
  try {
    const r = await Notifications.getLastNotificationResponseAsync();
    if (!r || !isReminder(r.notification)) return;
    const url = (r.notification.request.content.data as { url?: string } | undefined)?.url;
    if (url === '/checkin') open(url);
    await Notifications.clearLastNotificationResponseAsync();
  } catch {
    // no module or no response: nothing to route
  }
}

let channelReady = false;
async function ensureChannel(): Promise<void> {
  if (channelReady || Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(REMINDER_CHANNEL, {
    name: reminderCopy['channel.name'],
    // eslint-disable-next-line import/namespace -- re-exported enum the rule can't see
    importance: Notifications.AndroidImportance.DEFAULT,
  });
  channelReady = true;
}

/**
 * Asks for the notification permission when the user turns a reminder on. True when granted;
 * false when refused or not askable again (the row then explains it).
 */
export async function askReminderPermission(): Promise<boolean> {
  try {
    const current = await Notifications.getPermissionsAsync();
    if (current.granted) return true;
    if (!current.canAskAgain) return false;
    return (await Notifications.requestPermissionsAsync()).granted;
  } catch {
    return false;
  }
}

async function granted(): Promise<boolean> {
  try {
    return (await Notifications.getPermissionsAsync()).granted;
  } catch {
    return false;
  }
}

async function cancel(key: PendingKey, p: Pending): Promise<void> {
  const prev = p[key];
  if (!prev) return;
  delete p[key];
  writePending(p);
  try {
    await Notifications.cancelScheduledNotificationAsync(prev.id);
  } catch {
    // ignore
  }
}

/** Whether the phone's today has a live meal or a day off. */
export function loggedOn(db: Db, date: string): boolean {
  const meal = db
    .select({ clientId: mealEntries.clientId })
    .from(mealEntries)
    .where(and(eq(mealEntries.localDate, date), isNull(mealEntries.deletedAt)))
    .limit(1)
    .get();
  return !!meal || !!dayOffOn(db, date);
}

/** When the latest live drink was logged (epoch ms), or null with none. */
export function lastDrinkAt(db: Db): number | null {
  const row = db
    .select({ at: waterEntries.loggedAt })
    .from(waterEntries)
    .where(isNull(waterEntries.deletedAt))
    .orderBy(desc(waterEntries.loggedAt))
    .limit(1)
    .get();
  return row ? Date.parse(row.at) : null;
}

/**
 * The account is signing out or being wiped: cancel what is scheduled and forget the choices,
 * so a signed-out phone never nudges and the next account opts in itself (both off again).
 * Synchronous for the callers; the cancels run in the background and fail soft.
 */
export function clearReminders(): void {
  const p = readPending();
  try {
    Storage.removeItemSync(PENDING_KEY);
  } catch {
    // ignore
  }
  resetReminderPrefs();
  for (const entry of Object.values(p)) {
    if (entry) void Notifications.cancelScheduledNotificationAsync(entry.id).catch(() => undefined);
  }
}

let chain: Promise<void> = Promise.resolve();
const serial = (step: () => Promise<void>): Promise<void> => {
  chain = chain.then(step).catch(() => undefined);
  return chain;
};

/** Re-schedules (or cancels) both reminders from the prefs and today's log. Returns the chain step. */
export function syncReminders(db: Db, now: () => number = Date.now): Promise<void> {
  return serial(async () => {
    const { prefs } = useReminderPrefs.getState();
    const p = readPending();
    const allowed = (prefs.evening.on || prefs.checkin.on || prefs.water.on) && (await granted());

    // Evening check: the next evening with nothing logged
    if (!prefs.evening.on || !allowed) await cancel('evening', p);
    else {
      const t = now();
      const fire = nextEveningAt(t, prefs.evening.time, loggedOn(db, phoneDate(t)));
      const at = new Date(fire).toISOString();
      if (p.evening?.at !== at) {
        await cancel('evening', p);
        await ensureChannel();
        const id = await Notifications.scheduleNotificationAsync({
          content: {
            title: reminderCopy['evening.preview'],
            data: { kind: REMINDER_KIND, reminder: 'evening', url: REMINDER_URL.evening },
          },
          trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: fire, channelId: REMINDER_CHANNEL },
        });
        p.evening = { id, at };
        writePending(p);
      }
    }

    // Monday check-in: weekly, while the check-in exists
    if (!prefs.checkin.on || !allowed || !CHECKIN_UI_ENABLED) await cancel('checkin', p);
    else if (p.checkin?.at !== prefs.checkin.time) {
      await cancel('checkin', p);
      await ensureChannel();
      const id = await Notifications.scheduleNotificationAsync({
        content: {
          title: reminderCopy['checkin.preview'],
          data: { kind: REMINDER_KIND, reminder: 'checkin', url: REMINDER_URL.checkin },
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.WEEKLY,
          ...mondayTrigger(prefs.checkin.time),
          channelId: REMINDER_CHANNEL,
        },
      });
      p.checkin = { id, at: prefs.checkin.time };
      writePending(p);
    }

    // Water: the next 2-hourly slot in his window, skipped right after a drink
    const fire = prefs.water.on && allowed ? nextWaterAt(now(), prefs.water.from, prefs.water.to, lastDrinkAt(db)) : null;
    if (fire == null) await cancel('water', p);
    else {
      const at = new Date(fire).toISOString();
      if (p.water?.at !== at) {
        await cancel('water', p);
        await ensureChannel();
        const id = await Notifications.scheduleNotificationAsync({
          content: {
            // Words only: no amounts, goal or health values on a lock screen
            title: reminderCopy['water.preview'],
            data: { kind: REMINDER_KIND, reminder: 'water', url: REMINDER_URL.evening },
          },
          trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: fire, channelId: REMINDER_CHANNEL },
        });
        p.water = { id, at };
        writePending(p);
      }
    }
  });
}
