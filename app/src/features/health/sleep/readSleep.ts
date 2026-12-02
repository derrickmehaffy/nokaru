/**
 * Reading sleep nights from Health Connect (P7, design 2026-12-02-sleep-app §3):
 *
 * - **Only when** the account owns the connection (canReadSteps), Sleep from your watch is on, the
 *   server keeps sleep nights (`sleepNights`), and READ_SLEEP is still granted.
 * - **Which nights:** the first read takes the last 30 wake-up dates; each later read the last 14.
 *   A late sync can rewrite a night (a value may go down), and a watch that hasn't synced for days
 *   brings its nights in late: QA 2 on #453. Unchanged nights write nothing, so re-reading is cheap.
 * - **Each night** is worked out by the pure rules in nights.ts and saved by saveNight (one row per
 *   date; unchanged nights write nothing). Health Connect's aggregate names the night's app only
 *   when more than one app wrote sleep that night.
 * - Foreground and Sync now only, after steps and weigh-ins (readStepsBeforeSync). **Never logged:**
 *   no minutes, times, apps or ids; an error's name only.
 */
import { localDateOf } from '@nokaru/shared';

import type { Db } from '@/data/db';
import { serverHasSleepNights } from '@/features/appConfig/appConfig';
import { canReadSteps } from '../connection';
import { hasSleepPermission, sleepAggregateOrigins, sleepSessions, zonedMidnightIso } from '../hc';
import { readHealthState, setHealthState } from '../healthState';
import { isOwnPackage } from '../ownPackage';
import { saveNight } from './data';
import { inWindow, nightFor, readSpan, type HcSleepSession } from './nights';

export const FIRST_READ_NIGHTS = 30;
export const REREAD_NIGHTS = 14;
const DAY_MS = 86_400_000;

const minusDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) - n * DAY_MS).toISOString().slice(0, 10);

/** The night window as instants: 18:00 the day before to 18:00 on the wake-up date, in the device zone. */
function windowOf(localDate: string, tz: string): { startIso: string; endIso: string } {
  const at18 = (d: string) => new Date(Date.parse(zonedMidnightIso(d, tz)) + 18 * 3600_000).toISOString();
  return { startIso: at18(minusDays(localDate, 1)), endIso: at18(localDate) };
}

const seen = (before: readonly string[], sessions: readonly HcSleepSession[]) =>
  [...new Set([...before, ...sessions.filter((s) => !isOwnPackage(s.origin)).map((s) => s.origin)])].sort().slice(0, 20);

export async function readSleep(db: Db, a: { now: Date; tz: string }): Promise<{ written: number }> {
  if (!canReadSteps() || !serverHasSleepNights()) return { written: 0 };
  const state = readHealthState();
  if (!state.sleepOn) return { written: 0 };
  if (!(await hasSleepPermission())) return { written: 0 };
  try {
    const today = localDateOf(a.now, a.tz);
    const count = state.lastSleepReadAt ? REREAD_NIGHTS : FIRST_READ_NIGHTS;
    const from = minusDays(today, count - 1);
    const span = readSpan(from, today);
    const sessions = await sleepSessions(span.startIso, span.endIso);
    let written = 0;
    for (let i = 0; i < count; i++) {
      const date = minusDays(today, i);
      const those = sessions.filter((s) => inWindow(s, date, a.tz, a.now.getTime()));
      const apps = new Set(those.filter((s) => !isOwnPackage(s.origin) || s.devSample).map((s) => s.origin));
      if (apps.size === 0) continue;
      const pinnedHere = state.sleepOrigin != null && apps.has(state.sleepOrigin);
      const w = windowOf(date, a.tz);
      const aggregate = apps.size > 1 && !pinnedHere ? await sleepAggregateOrigins(w.startIso, w.endIso) : [];
      const night = nightFor(date, those, a.tz, aggregate, state.sleepOrigin, a.now.getTime());
      if (!night) continue;
      try {
        if (saveNight(db, night)) written++;
      } catch (e) {
        // A night the shared rules refuse is skipped; the others are still saved. Its name only
        console.warn('health: skipped a sleep night', e instanceof Error ? e.name : 'error');
      }
    }
    setHealthState({ sleepOrigins: seen(state.sleepOrigins, sessions), lastSleepReadAt: a.now.toISOString() });
    return { written };
  } catch (e) {
    // A permission revoked mid-read (a SecurityException) or a quota: stop quietly, keep what's stored, try again next time. The error's name only
    console.warn('health: could not read sleep', e instanceof Error ? e.name : 'error');
    return { written: 0 };
  }
}

/** The user picked the app nights come from ("Sleep from"): the next read re-reads 30 nights with it. */
export function chooseSleepOrigin(origin: string | null): void {
  setHealthState({ sleepOrigin: origin, lastSleepReadAt: null });
}
