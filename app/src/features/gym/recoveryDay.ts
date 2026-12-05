/**
 * The recovery hint's choices for one day (P11, design §6): "Go lighter today" and "Not today".
 * One kv-store value, keyed by the profile's date (profileToday), on this device only: never
 * synced, never an outbox op, never a server field. A value for another date counts for nothing,
 * so both choices end with the day and the line can show again the next day.
 *
 * - `lighter`: a session started today (initDraft, and the plan preview) is the plan's lighter
 *   version (createDraft's `lighter`). The open gym day sets the draft and this together.
 * - `notToday`: the line is hidden for the rest of the day, on Today and the gym day alike.
 *
 * Account data (it follows the health hint), so an account wipe clears it (accountState.ts).
 */
import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';

export const RECOVERY_DAY_KEY = 'gym.recoveryDay';

export interface RecoveryDay {
  /** The profile's date the choices are for (YYYY-MM-DD). */
  date: string;
  lighter: boolean;
  notToday: boolean;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const NONE: RecoveryDay = { date: '', lighter: false, notToday: false };

function read(): RecoveryDay {
  try {
    const raw = Storage.getItemSync(RECOVERY_DAY_KEY);
    if (!raw) return NONE;
    const v = JSON.parse(raw) as Record<string, unknown>;
    if (typeof v.date !== 'string' || !DATE.test(v.date)) return NONE;
    return { date: v.date, lighter: v.lighter === true, notToday: v.notToday === true };
  } catch {
    return NONE;
  }
}

const useStore = create<RecoveryDay>()(() => read());

/** The day's choices for `today` (both false when the stored ones are for another day). */
export function recoveryDayFor(today: string, d: RecoveryDay = useStore.getState()): { lighter: boolean; notToday: boolean } {
  return d.date === today ? { lighter: d.lighter, notToday: d.notToday } : { lighter: false, notToday: false };
}

function write(today: string, patch: Partial<Pick<RecoveryDay, 'lighter' | 'notToday'>>): void {
  const next: RecoveryDay = { date: today, ...recoveryDayFor(today), ...patch };
  try {
    Storage.setItemSync(RECOVERY_DAY_KEY, JSON.stringify(next));
  } catch {
    // Kept in memory for this run.
  }
  useStore.setState(next);
}

/** Go lighter today (`on`), or back to the full session. */
export function setLighterToday(today: string, on: boolean): void {
  write(today, { lighter: on });
}

/** "Not today": the line is hidden until the profile's next day. */
export function dismissToday(today: string): void {
  write(today, { notToday: true });
}

/** The day's choices, live. */
export function useRecoveryDay(today: string): { lighter: boolean; notToday: boolean } {
  const d = useStore();
  return recoveryDayFor(today, d);
}

/** Account wipes (accountState.ts) and tests. */
export function clearRecoveryDay(): void {
  try {
    Storage.removeItemSync(RECOVERY_DAY_KEY);
  } catch {
    // ignore
  }
  useStore.setState(NONE);
}

/** Tests: re-read the stored value. */
export function resetRecoveryDayCache(): void {
  useStore.setState(read(), true);
}
