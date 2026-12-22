/**
 * Reminder notifications under the reminder budget (expo-notifications, local only; no FCM;
 * docs/reference/reminder-budget.md, #495):
 *
 * - **One pending notification per window** (`reminder-morning`, `-afternoon`, `-evening`): the
 *   window's next occurrence with anything due, several reminders combined into one (schedule.ts).
 *   So at most 3 a day, and a new one in a window replaces the last (the same identifier) instead
 *   of stacking. Re-planned whenever what decides them changes (start, resume, a meal, day-off,
 *   water, weight or session write or pull, a pref).
 * - **One Android channel per kind** (#495 §3 rule 6), so each can be silenced on its own; water's is
 *   low importance (no sound). A combined one uses its leading kind's channel. The evening check
 *   keeps the old `reminders` channel (Android never changes a channel's importance after creation).
 * - **The calm-cadence offer** (§3 rule 8): a window that fired and wasn't tapped, with the app not
 *   opened within 3 hours, counts as ignored for its kinds; 3 in a row and the next open offers
 *   fewer (ReminderSync). Nothing is ever turned off by itself.
 * - While the app is open a reminder is not shown (PM ruling): the handler hides reminders only and
 *   hands every other notification to the gym's own `foregroundBehavior` unchanged; a received-
 *   listener dismisses one that arrives while the app is active anyway.
 * - **Never a health value** in the text (health-copy.md §7). Every call fails soft.
 */
import { pausedOn } from '@nokaru/shared';
import { and, desc, eq, isNull } from 'drizzle-orm';
import * as Notifications from 'expo-notifications';
import Storage from 'expo-sqlite/kv-store';
import { AppState, Platform } from 'react-native';

import type { Db } from '@/data/db';
import { dayOffOn } from '@/data/queries';
import { mealEntries, weightEntries } from '@/data/schema';
import { workoutSessions } from '@/features/gym/schema';
import { livePauses } from '@/features/pauses/data';
import { waterEntries } from '@/features/water/schema';
import { CHECKIN_UI_ENABLED } from '@/features/checkin/flags';
import { foregroundBehavior } from '@/features/gym/notify';
import { reminderCopy, reminderTitle } from './copy';
import { PUSH_KINDS, resetReminderPrefs, useReminderPrefs, WINDOW_KEYS, type PushKind, type WindowKey } from './prefs';
import { HORIZON_DAYS, phoneDate, planWindows, type PlannedWindow, type TodayFacts } from './schedule';

/** The evening check's channel (the one channel before the budget; its settings are kept). */
export const REMINDER_CHANNEL = 'reminders';
export const CHANNELS: Record<PushKind, { id: string; importance: 'default' | 'low' }> = {
  evening: { id: REMINDER_CHANNEL, importance: 'default' },
  checkin: { id: 'reminders-checkin', importance: 'default' },
  water: { id: 'reminders-water', importance: 'low' },
  weighIn: { id: 'reminders-weighin', importance: 'default' },
  gym: { id: 'reminders-gym', importance: 'default' },
};
/** `data.kind` of every reminder, so handlers can tell them apart. */
export const REMINDER_KIND = 'reminder';
/** The notification identifier of a window's reminder (one each, so a new one replaces the last). */
export const windowId = (w: WindowKey) => `reminder-${w}`;

const PENDING_KEY = 'reminders.pending';
const IGNORED_KEY = 'reminders.ignored';
const OFFER_KEY = 'reminders.offer';
const TAPPED_KEY = 'reminders.tapped';
/** A reminder the app is opened within this long after counts as seen, not ignored. */
export const SEEN_WITHIN_MS = 3 * 3600_000;
/** Ignored this many times in a row, a kind gets the "Fewer reminders?" offer. */
export const OFFER_AFTER = 3;

type Pending = Partial<Record<WindowKey, { at: string; kinds: PushKind[] }>>;

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = Storage.getItemSync(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function writeJson(key: string, v: unknown): void {
  try {
    Storage.setItemSync(key, JSON.stringify(v));
  } catch {
    // ignore
  }
}
const readPending = (): Pending => {
  const p = readJson<Record<string, unknown>>(PENDING_KEY, {});
  // Entries from before the budget (evening/checkin/water with an id) are dropped (cancelled on sync)
  return Object.fromEntries(Object.entries(p).filter(([k, v]) => (WINDOW_KEYS as readonly string[]).includes(k) && !!v && Array.isArray((v as { kinds?: unknown }).kinds))) as Pending;
};

export const isReminder = (n: { request?: { content?: { data?: unknown } } }): boolean =>
  (n.request?.content?.data as { kind?: string } | undefined)?.kind === REMINDER_KIND;

/** The foreground decision: reminders are never shown in the app; everything else as the gym decides. */
export function reminderAwareBehavior(n: { request?: { content?: { data?: unknown } } }) {
  if (isReminder(n)) return { shouldShowBanner: false, shouldShowList: false, shouldPlaySound: false, shouldSetBadge: false };
  return foregroundBehavior(n);
}

/** A tapped reminder: remembered, so the offer counts it as seen. */
function noteTapped(n: { request: { content: { data?: unknown } } }): void {
  const d = n.request.content.data as { window?: string; at?: string } | undefined;
  if (!d?.window || !d.at) return;
  const tapped = readJson<string[]>(TAPPED_KEY, []);
  writeJson(TAPPED_KEY, [...tapped, `${d.window}@${d.at}`].slice(-12));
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
        noteTapped(r.notification as never);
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
 * A reminder tapped while the app was closed started it: route it once (the check-in; the others
 * open Today, which is where the app starts anyway). Fails soft.
 */
export async function openColdStartReminder(open: (url: string) => void): Promise<void> {
  try {
    const r = await Notifications.getLastNotificationResponseAsync();
    if (!r || !isReminder(r.notification)) return;
    noteTapped(r.notification as never);
    const url = (r.notification.request.content.data as { url?: string } | undefined)?.url;
    if (url === '/checkin') open(url);
    await Notifications.clearLastNotificationResponseAsync();
  } catch {
    // no module or no response: nothing to route
  }
}

const channelsReady = new Set<string>();
async function ensureChannel(kind: PushKind): Promise<string> {
  const c = CHANNELS[kind];
  if (Platform.OS !== 'android' || channelsReady.has(c.id)) return c.id;
  await Notifications.setNotificationChannelAsync(c.id, {
    name: reminderCopy[`channel.${kind}`],
    // eslint-disable-next-line import/namespace -- re-exported enum the rule can't see
    importance: c.importance === 'low' ? Notifications.AndroidImportance.LOW : Notifications.AndroidImportance.DEFAULT,
  });
  channelsReady.add(c.id);
  return c.id;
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

const liveOn = (db: Db, table: typeof weightEntries | typeof workoutSessions, date: string) =>
  !!db
    .select({ clientId: table.clientId })
    .from(table)
    .where(and(eq(table.localDate, date), isNull(table.deletedAt)))
    .limit(1)
    .get();

/** Today's facts for the skip rules (the phone's day). */
export function todayFacts(db: Db, nowMs: number): TodayFacts {
  const date = phoneDate(nowMs);
  return { logged: loggedOn(db, date), lastDrinkAt: lastDrinkAt(db), weighed: liveOn(db, weightEntries, date), trained: liveOn(db, workoutSessions, date), pausedDates: pausedDatesFrom(db, nowMs) };
}

/** The phone days inside a live break from today through the planning horizon (pauses.md §3c). */
export function pausedDatesFrom(db: Db, nowMs: number): string[] {
  const breaks = livePauses(db);
  if (breaks.length === 0) return [];
  const out: string[] = [];
  for (let i = 0; i <= HORIZON_DAYS; i++) {
    const d = phoneDate(nowMs + i * 86_400_000);
    if (pausedOn(breaks, d)) out.push(d);
  }
  return out;
}

// ── The calm-cadence offer (#495 §3 rule 8) ─────────────────────────────────────────────────────

/** The kind waiting for a "Fewer reminders?" offer, if any. */
export function pendingOffer(): PushKind | null {
  const k = readJson<string | null>(OFFER_KEY, null);
  return (PUSH_KINDS as readonly string[]).includes(k ?? '') ? (k as PushKind) : null;
}

/** The offer was answered (any answer): its count starts again. */
export function answerOffer(kind: PushKind): void {
  writeJson(OFFER_KEY, null);
  const counts = readJson<Partial<Record<PushKind, number>>>(IGNORED_KEY, {});
  writeJson(IGNORED_KEY, { ...counts, [kind]: 0 });
}

/**
 * Windows that already fired: seen (tapped, or the app opened within 3 hours) resets its kinds'
 * counts; ignored adds one. The first kind to reach 3 is offered "Fewer reminders?" next time.
 */
export function noteFired(pending: Pending, nowMs: number): void {
  const counts = readJson<Partial<Record<PushKind, number>>>(IGNORED_KEY, {});
  const tapped = new Set(readJson<string[]>(TAPPED_KEY, []));
  let changed = false;
  for (const w of WINDOW_KEYS) {
    const e = pending[w];
    if (!e || Date.parse(e.at) > nowMs) continue;
    const seen = tapped.has(`${w}@${e.at}`) || nowMs - Date.parse(e.at) <= SEEN_WITHIN_MS;
    for (const k of e.kinds) counts[k] = seen ? 0 : (counts[k] ?? 0) + 1;
    delete pending[w];
    changed = true;
  }
  if (!changed) return;
  writeJson(IGNORED_KEY, counts);
  if (!pendingOffer()) {
    const due = PUSH_KINDS.find((k) => (counts[k] ?? 0) >= OFFER_AFTER);
    if (due) writeJson(OFFER_KEY, due);
  }
}

/**
 * The account is signing out or being wiped: cancel what is scheduled and forget the choices, so a
 * signed-out phone never nudges and the next account opts in itself (all off again). Synchronous
 * for the callers; the cancels run in the background and fail soft.
 */
export function clearReminders(): void {
  for (const key of [PENDING_KEY, IGNORED_KEY, OFFER_KEY, TAPPED_KEY]) {
    try {
      Storage.removeItemSync(key);
    } catch {
      // ignore
    }
  }
  resetReminderPrefs();
  void Notifications.cancelAllScheduledNotificationsAsync().catch(() => undefined);
}

let chain: Promise<void> = Promise.resolve();
const serial = (step: () => Promise<void>): Promise<void> => {
  chain = chain.then(step).catch(() => undefined);
  return chain;
};

/** Where a tapped window's reminder leads: the check-in when it leads, else Today. */
const urlOf = (kinds: readonly PushKind[]) => (kinds[0] === 'checkin' ? '/checkin' : '/');

async function cancelWindow(w: WindowKey): Promise<void> {
  try {
    await Notifications.cancelScheduledNotificationAsync(windowId(w));
  } catch {
    // ignore
  }
}

/** Cancels whatever the app scheduled before the budget (its own ids, and the weekly check-in). */
async function cancelOldStyle(): Promise<void> {
  const raw = readJson<Record<string, { id?: string } | undefined>>(PENDING_KEY, {});
  for (const k of ['evening', 'checkin', 'water']) {
    const id = raw[k]?.id;
    if (id) await Notifications.cancelScheduledNotificationAsync(id).catch(() => undefined);
  }
}

/** Re-plans every window from the prefs and today's log. Returns the chain step. */
export function syncReminders(db: Db, now: () => number = Date.now): Promise<void> {
  return serial(async () => {
    const { prefs } = useReminderPrefs.getState();
    await cancelOldStyle();
    const t = now();
    const pending = readPending();
    noteFired(pending, t);
    const anyOn = PUSH_KINDS.some((k) => prefs[k].on);
    const allowed = anyOn && (await granted());
    // Every kind's channel up front, so Android's settings list each one before it first fires (QA 2 on #501)
    if (allowed) for (const k of PUSH_KINDS) await ensureChannel(k);
    const planned: PlannedWindow[] = allowed ? planWindows(t, prefs, todayFacts(db, t), { checkinEnabled: CHECKIN_UI_ENABLED }) : [];
    const next: Pending = {};
    for (const w of WINDOW_KEYS) {
      const plan = planned.find((p) => p.window === w);
      const prev = pending[w];
      if (!plan) {
        await cancelWindow(w);
        continue;
      }
      const at = new Date(plan.at).toISOString();
      next[w] = { at, kinds: plan.kinds };
      if (prev && prev.at === at && prev.kinds.join() === plan.kinds.join()) continue;
      const channelId = await ensureChannel(plan.kinds[0]);
      // The same identifier replaces the window's previous one (pending or shown), never stacks
      await Notifications.scheduleNotificationAsync({
        identifier: windowId(w),
        content: {
          title: reminderTitle(plan.kinds),
          data: { kind: REMINDER_KIND, window: w, at, kinds: plan.kinds, url: urlOf(plan.kinds) },
        },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: plan.at, channelId },
      });
    }
    writeJson(PENDING_KEY, next);
  });
}
