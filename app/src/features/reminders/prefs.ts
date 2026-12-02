/**
 * Reminder preferences under the reminder budget (docs/reference/reminder-budget.md, #495; PM,
 * 2026-12-02): at most 3 reminder notifications a day, one per window, combined when several fall in
 * the same window; quiet hours; every reminder off until the user turns it on.
 *
 * Kept in kv on the device, never an outbox op, but they belong to the signed-in account: sign-out
 * and an account wipe reset them (notify.ts clearReminders). The stored shape before the budget (one
 * time per reminder, water from/to every 2 h) is read and carried over: the evening time becomes the
 * evening window's time when it fits, the Monday check-in keeps its time's window, and water moves to
 * one reminder per window.
 */
import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';

/** The three reminder windows (#495 §3): each sends at most one notification a day. */
export type WindowKey = 'morning' | 'afternoon' | 'evening';
export const WINDOW_KEYS: readonly WindowKey[] = ['morning', 'afternoon', 'evening'];
export const WINDOWS: Record<WindowKey, { from: string; to: string; time: string }> = {
  morning: { from: '07:00', to: '11:00', time: '08:00' },
  afternoon: { from: '12:00', to: '17:00', time: '14:00' },
  // Ends 15 minutes before the default quiet hours, so no window time is quiet by default (QA 2 on #501)
  evening: { from: '18:00', to: '21:15', time: '20:00' },
};

/** The reminders that can push. Waist and photos never push: they're cards inside the check-in. */
export type PushKind = 'evening' | 'checkin' | 'water' | 'weighIn' | 'gym';
export const PUSH_KINDS: readonly PushKind[] = ['evening', 'checkin', 'water', 'weighIn', 'gym'];

export interface ReminderPrefs {
  /** The time each window's reminder comes, "HH:MM" within the window, phone-local. */
  times: Record<WindowKey, string>;
  /** No reminder at all in this span (it may cross midnight). */
  quiet: { from: string; to: string };
  /** Evening check, in the evening window, only if nothing is logged that day. */
  evening: { on: boolean };
  /** Monday check-in, in its window. */
  checkin: { on: boolean; window: WindowKey };
  /** Water: at most one per chosen window (at most 3 a day), skipped right after a drink. */
  water: { on: boolean; windows: WindowKey[] };
  /** Weigh-in: the morning window, skipped when a weight is in that day. */
  weighIn: { on: boolean };
  /** Gym day: on the chosen weekdays (0 Sunday to 6 Saturday), in its window, skipped after a session. */
  gym: { on: boolean; window: WindowKey; days: number[] };
  /** Inside the Monday check-in, never a push: waist every other week (P10), photos monthly. */
  waist: { on: boolean };
  photos: { on: boolean };
}

export const REMINDERS_KEY = 'reminders.v1';
export const DEFAULT_PREFS: ReminderPrefs = {
  times: { morning: WINDOWS.morning.time, afternoon: WINDOWS.afternoon.time, evening: WINDOWS.evening.time },
  quiet: { from: '21:30', to: '07:00' },
  evening: { on: false },
  checkin: { on: false, window: 'morning' },
  water: { on: false, windows: ['morning', 'afternoon', 'evening'] },
  weighIn: { on: false },
  gym: { on: false, window: 'morning', days: [1, 3, 5] },
  waist: { on: false },
  photos: { on: false },
};

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const isTime = (v: unknown): v is string => typeof v === 'string' && TIME.test(v);
const isWindow = (v: unknown): v is WindowKey => v === 'morning' || v === 'afternoon' || v === 'evening';

/** Whether `time` falls in a window (both ends included). */
export const inWindow = (w: WindowKey, time: string) => time >= WINDOWS[w].from && time <= WINDOWS[w].to;
/** The window a time of day falls in, or null between windows. */
export const windowOf = (time: string): WindowKey | null => WINDOW_KEYS.find((w) => inWindow(w, time)) ?? null;

/** Stored prefs, falling back to the defaults field by field (a bad value never throws). */
export function parsePrefs(raw: string | null): ReminderPrefs {
  let v: unknown = null;
  try {
    v = raw ? JSON.parse(raw) : null;
  } catch {
    v = null;
  }
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, Record<string, unknown> | undefined>;
  const on = (k: string) => o[k]?.on === true;

  // Window times: the budget's own, else carried over from the old per-reminder times when they fit
  const times = { ...DEFAULT_PREFS.times };
  const storedTimes = (o.times ?? {}) as Record<string, unknown>;
  for (const w of WINDOW_KEYS) {
    if (isTime(storedTimes[w]) && inWindow(w, storedTimes[w] as string)) times[w] = storedTimes[w] as string;
  }
  if (!o.times) {
    const oldEvening = o.evening?.time;
    if (isTime(oldEvening) && inWindow('evening', oldEvening)) times.evening = oldEvening;
    const oldCheckin = o.checkin?.time;
    const w = isTime(oldCheckin) ? windowOf(oldCheckin) : null;
    if (w && w !== 'evening' && isTime(oldCheckin)) times[w] = oldCheckin;
  }

  const q = (o.quiet ?? {}) as Record<string, unknown>;
  const quiet = isTime(q.from) && isTime(q.to) && q.from !== q.to ? { from: q.from, to: q.to } : DEFAULT_PREFS.quiet;

  const oldCheckinTime = o.checkin?.time;
  const checkinWindow = isWindow(o.checkin?.window) ? o.checkin.window : (isTime(oldCheckinTime) && windowOf(oldCheckinTime)) || DEFAULT_PREFS.checkin.window;

  const waterWindows = Array.isArray(o.water?.windows) ? WINDOW_KEYS.filter((w) => (o.water?.windows as unknown[]).includes(w)) : DEFAULT_PREFS.water.windows;

  const gymDays = Array.isArray(o.gym?.days) ? [...new Set((o.gym?.days as unknown[]).filter((d): d is number => Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 6))].sort() : DEFAULT_PREFS.gym.days;

  return {
    times,
    quiet,
    evening: { on: on('evening') },
    checkin: { on: on('checkin'), window: checkinWindow },
    water: { on: on('water'), windows: waterWindows.length ? waterWindows : DEFAULT_PREFS.water.windows },
    weighIn: { on: on('weighIn') },
    gym: { on: on('gym'), window: isWindow(o.gym?.window) ? o.gym.window : DEFAULT_PREFS.gym.window, days: gymDays.length ? gymDays : DEFAULT_PREFS.gym.days },
    waist: { on: on('waist') },
    photos: { on: on('photos') },
  };
}

function read(): ReminderPrefs {
  try {
    return parsePrefs(Storage.getItemSync(REMINDERS_KEY));
  } catch {
    return DEFAULT_PREFS;
  }
}

export const useReminderPrefs = create<{ prefs: ReminderPrefs }>()(() => ({ prefs: read() }));

function save(prefs: ReminderPrefs): ReminderPrefs {
  useReminderPrefs.setState({ prefs });
  try {
    Storage.setItemSync(REMINDERS_KEY, JSON.stringify(prefs));
  } catch {
    // keep the in-memory value for this run
  }
  return prefs;
}

type KindKey = Exclude<keyof ReminderPrefs, 'times' | 'quiet'>;

/** Updates one reminder (a window or weekday list is checked; a bad one is ignored). */
export function setReminderPref<K extends KindKey>(key: K, patch: Partial<ReminderPrefs[K]>): ReminderPrefs {
  const cur = useReminderPrefs.getState().prefs;
  const next = { ...cur[key], ...patch } as ReminderPrefs[K];
  if ('window' in next && !isWindow((next as { window: unknown }).window)) return cur;
  if (key === 'water' && (next as ReminderPrefs['water']).windows.length === 0) return cur;
  if (key === 'gym' && (next as ReminderPrefs['gym']).days.length === 0) return cur;
  return save({ ...cur, [key]: next });
}

/** Sets a window's time (refused outside the window). */
export function setWindowTime(w: WindowKey, time: string): ReminderPrefs {
  const cur = useReminderPrefs.getState().prefs;
  if (!isTime(time) || !inWindow(w, time)) return cur;
  return save({ ...cur, times: { ...cur.times, [w]: time } });
}

/** Sets quiet hours (refused when both ends are the same time). */
export function setQuietHours(patch: Partial<ReminderPrefs['quiet']>): ReminderPrefs {
  const cur = useReminderPrefs.getState().prefs;
  const quiet = { ...cur.quiet, ...patch };
  if (!isTime(quiet.from) || !isTime(quiet.to) || quiet.from === quiet.to) return cur;
  return save({ ...cur, quiet });
}

/** Every reminder off again, as on a new install (sign-out, account wipe). */
export function resetReminderPrefs(): void {
  try {
    Storage.removeItemSync(REMINDERS_KEY);
  } catch {
    // ignore
  }
  useReminderPrefs.setState({ prefs: DEFAULT_PREFS });
}

/** Re-read from kv (tests, and after an account clear). */
export function reloadReminderPrefs(): void {
  useReminderPrefs.setState({ prefs: read() });
}

/** "8:00 PM" for "20:00". */
export function timeLabel(time: string): string {
  const [h, m] = time.split(':').map(Number);
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/** Every 15 minutes from `from` to `to` (inclusive). */
export function timesBetween(from: string, to: string): string[] {
  const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  const out: string[] = [];
  for (let m = mins(from); m <= mins(to); m += 15) out.push(`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
  return out;
}

/** The times a window's reminder can be set to, in 15-minute steps. */
export const windowTimes = (w: WindowKey) => timesBetween(WINDOWS[w].from, WINDOWS[w].to);

/** Any time of day in 15-minute steps (the quiet-hours pickers). */
export const TIME_CHOICES: string[] = timesBetween('00:00', '23:45');
