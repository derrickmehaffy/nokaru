/**
 * Reminder preferences: on/off and a time for each of the two reminders (spec §8.1 step 5,
 * §7). Kept in kv on the device, never an outbox op, but they belong to the signed-in account:
 * sign-out and an account wipe reset them (notify.ts clearReminders). Both are off by default.
 */
import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';

export type ReminderKey = 'evening' | 'checkin';
export interface ReminderPref {
  on: boolean;
  /** "HH:MM", 24 h, in the phone's time zone. */
  time: string;
}
export type ReminderPrefs = Record<ReminderKey, ReminderPref>;

export const REMINDERS_KEY = 'reminders.v1';
export const DEFAULT_PREFS: ReminderPrefs = {
  evening: { on: false, time: '20:00' },
  checkin: { on: false, time: '09:00' },
};

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Stored prefs, falling back to the defaults field by field (a bad value never throws). */
export function parsePrefs(raw: string | null): ReminderPrefs {
  let v: unknown = null;
  try {
    v = raw ? JSON.parse(raw) : null;
  } catch {
    v = null;
  }
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, { on?: unknown; time?: unknown } | undefined>;
  const one = (k: ReminderKey): ReminderPref => ({
    on: o[k]?.on === true,
    time: typeof o[k]?.time === 'string' && TIME.test(o[k]?.time as string) ? (o[k]?.time as string) : DEFAULT_PREFS[k].time,
  });
  return { evening: one('evening'), checkin: one('checkin') };
}

function read(): ReminderPrefs {
  try {
    return parsePrefs(Storage.getItemSync(REMINDERS_KEY));
  } catch {
    return DEFAULT_PREFS;
  }
}

export const useReminderPrefs = create<{ prefs: ReminderPrefs }>()(() => ({ prefs: read() }));

/** Updates one reminder in the store and in kv (a storage failure only loses persistence). */
export function setReminderPref(key: ReminderKey, patch: Partial<ReminderPref>): ReminderPrefs {
  const prefs = { ...useReminderPrefs.getState().prefs, [key]: { ...useReminderPrefs.getState().prefs[key], ...patch } };
  useReminderPrefs.setState({ prefs });
  try {
    Storage.setItemSync(REMINDERS_KEY, JSON.stringify(prefs));
  } catch {
    // keep the in-memory value for this run
  }
  return prefs;
}

/** Both off again, as on a new install (sign-out, account wipe). */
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

/** The times a reminder can be set to: 5:00 AM to 11:00 PM in 15-minute steps (quiet hours). */
export const TIME_CHOICES: string[] = Array.from({ length: (23 - 5) * 4 + 1 }, (_, i) => {
  const mins = 5 * 60 + i * 15;
  return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
});
