/**
 * The Period tag's days, on this phone only (owner decision 2026-12-03, #572): kv-store
 * `daytags.period`, never synced, never sent, never on the connector, never logged. Cleared with
 * the account's other device-only data (auth/accountDeviceState), so sign-out and every wipe
 * forget it. Small: at most PERIOD_KEEP_DAYS dates.
 */
import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';

export const PERIOD_KEY = 'daytags.period';
/** Dates kept: enough for the check-in window (21 days) with room. */
export const PERIOD_KEEP_DAYS = 60;

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function load(): string[] {
  try {
    const raw = Storage.getItemSync(PERIOD_KEY);
    const v: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? [...new Set(v.filter((d): d is string => typeof d === 'string' && DATE.test(d)))].sort().slice(-PERIOD_KEEP_DAYS) : [];
  } catch {
    return [];
  }
}

export const usePeriodDays = create<{ days: string[] }>()(() => ({ days: load() }));

function save(days: string[]): void {
  const next = [...new Set(days)].sort().slice(-PERIOD_KEEP_DAYS);
  try {
    Storage.setItemSync(PERIOD_KEY, JSON.stringify(next));
  } catch {
    // Kept in memory for this run. Never logged (health data).
  }
  usePeriodDays.setState({ days: next });
}

export const periodOn = (localDate: string): boolean => usePeriodDays.getState().days.includes(localDate);
export const setPeriod = (localDate: string, on: boolean): void => save(on ? [...usePeriodDays.getState().days, localDate] : usePeriodDays.getState().days.filter((d) => d !== localDate));

/** Forgets every Period day (sign-out, account wipes). */
export function clearPeriodDays(): void {
  try {
    Storage.removeItemSync(PERIOD_KEY);
  } catch {
    // Nothing stored
  }
  usePeriodDays.setState({ days: [] });
}

export function resetPeriodDaysForTests(): void {
  usePeriodDays.setState({ days: load() });
}
