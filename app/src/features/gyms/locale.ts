/**
 * What the gym screens take from the device's region settings (expo-localization): the
 * currency a typed cost defaults to (brief §1.7), the first day of the week and the
 * 12/24-hour clock (the hours editor, group F). Each has a fallback, so a device that
 * reports nothing still works.
 */
import { getCalendars, getLocales } from 'expo-localization';

export type IsoWeekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

/** The device locale's ISO 4217 currency, else USD. */
export function deviceCurrency(): string {
  try {
    const code = getLocales()[0]?.currencyCode;
    return code && /^[A-Z]{3}$/.test(code) ? code : 'USD';
  } catch {
    return 'USD';
  }
}

/**
 * The first day of the week as an ISO weekday (1 = Monday … 7 = Sunday), else Monday.
 * expo-localization counts from Sunday = 1, so it is converted here.
 */
export function firstWeekday(): IsoWeekday {
  try {
    const d = getCalendars()[0]?.firstWeekday;
    if (typeof d !== 'number' || d < 1 || d > 7) return 1;
    return (d === 1 ? 7 : d - 1) as IsoWeekday;
  } catch {
    return 1;
  }
}

/** Whether the device shows a 24-hour clock; false when it doesn't say. */
export function uses24hClock(): boolean {
  try {
    return getCalendars()[0]?.uses24hourClock === true;
  } catch {
    return false;
  }
}
