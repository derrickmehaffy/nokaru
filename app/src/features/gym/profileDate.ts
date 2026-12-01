/**
 * The gym's calendar day: the profile's time zone, like Today, History, the review and the meals
 * (useLocalDate in features/today/useTodayData.ts). A session's `localDate`, the readiness date and
 * its re-check, the gym pick and trip, and the incline walk's days all use it, so a session at
 * 00:05 UTC with a UTC profile is on the UTC day even when the phone is set to Pacific time.
 * Without a profile (not set up yet) it is the device's zone, which is what the profile defaults to.
 *
 * Daily steps are the exception and stay device-local (PM ruling): they use localToday and
 * useDeviceToday, not this.
 */
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { localDateOf } from '@nokaru/shared';

import { now as clockNow } from '@/data/clock';
import { deviceTimeZone } from '@/setup/profile';
import { useProfile } from '@/state/profile';

/** How often a screen re-checks the gym's day while it is open (a midnight rollover). */
export const PROFILE_DATE_CHECK_MS = 60_000;

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** The profile's time zone, else the device's. */
export function profileTimeZone(): string {
  const tz = useProfile.getState().profile?.timezone;
  return typeof tz === 'string' && tz ? tz : deviceTimeZone();
}

/** The calendar date (YYYY-MM-DD) of `now` in the profile's time zone. */
export function profileToday(now: number = clockNow(), tz: string = profileTimeZone()): string {
  return localDateOf(new Date(now), tz);
}

/** The calendar date after `date` (pure date arithmetic, no zone). */
function dayAfter(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

/**
 * An instant on the profile's next day: about this time tomorrow, nudged by up to two hours when a
 * daylight-saving change would otherwise land it on today or the day after.
 */
export function profileNextDay(now: number, tz: string = profileTimeZone()): number {
  const target = dayAfter(profileToday(now, tz));
  const at = now + DAY_MS;
  for (const shift of [0, -HOUR_MS, HOUR_MS, -2 * HOUR_MS, 2 * HOUR_MS]) {
    if (profileToday(at + shift, tz) === target) return at + shift;
  }
  return at;
}

/**
 * The gym's day, re-checked when the app comes to the foreground, every minute and when the
 * profile's zone changes, so a card switches to the new day by itself.
 */
export function useProfileToday(): string {
  const tz = useProfile((s) => s.profile?.timezone);
  const [today, setToday] = useState(() => profileToday());
  useEffect(() => {
    const check = () => setToday(profileToday());
    check();
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') check();
    });
    const timer = setInterval(check, PROFILE_DATE_CHECK_MS);
    return () => {
      sub.remove();
      clearInterval(timer);
    };
  }, [tz]);
  return today;
}
