/**
 * Reads steps from Health Connect into daily_steps (spec §11).
 *
 * - The first read after connecting (no `lastSyncAt`, or no stored day in the window) takes the
 *   last 30 days: Health Connect's history window from the first grant. Every read after that
 *   re-totals from 2 days before the last read's day (at least the last 3 days, because Samsung
 *   Health pushes late), so days the app wasn't opened on are never lost; at most 30 days back.
 * - One upsert per local day (saveDaySteps: update the live row, or create one), each a row plus
 *   its outbox op in one transaction. An unchanged or lower total on a Health Connect day writes
 *   nothing (two phones never ping-pong a day); 0 steps from Health Connect is "no data".
 * - Local dates are the phone's own days (PM ruling): the caller passes the device zone, which is
 *   also the zone Health Connect buckets in (hc.ts timezone caveat), so days are exact.
 * - Runs on foreground and Sync now only (useSyncTriggers, Settings), never in the background in
 *   this phase. No permission, or a read Health Connect refuses: nothing happens, nothing throws.
 * - Only for a signed-in member whose own connection it is (connect.ts canReadSteps): another
 *   account on the same phone never reads through it, whatever the OS permission says.
 * - Bounded: more than MAX_DAYS days back from one read throws (the iteration guard).
 */
import { and, gte, isNull, lte } from 'drizzle-orm';
import { localDateOf } from '@nokaru/shared';

import { now as clockNow } from '@/data/clock';
import type { Db } from '@/data/db';
import { deviceTimeZone } from '@/setup/profile';
import { saveDaySteps, stepsForDay } from './data';
import { sampleStepsHere } from './devSample';
import { hasStepsPermission, MAX_DAYS, stepsByLocalDay } from './hc';
import { canReadSteps } from './connection';
import { readHealthState, setHealthState } from './healthState';
import { dailySteps } from './schema';

/** The first read's window (Health Connect keeps 30 days of history from the first grant). */
export const FIRST_READ_DAYS = 30;
/** Every later read re-totals this many days. */
export const RETOTAL_DAYS = 3;

const DAY_MS = 86_400_000;
const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

function hasDaysSince(db: Db, from: string, to: string): boolean {
  return (
    db
      .select({ clientId: dailySteps.clientId })
      .from(dailySteps)
      .where(and(gte(dailySteps.localDate, from), lte(dailySteps.localDate, to), isNull(dailySteps.deletedAt)))
      .limit(1)
      .get() !== undefined
  );
}

export async function readSteps(db: Db, a: { now: Date; tz: string }): Promise<{ daysWritten: number }> {
  // Defence in depth (QA privacy blocker): a signed-in member, connected as this very account
  if (!canReadSteps()) return { daysWritten: 0 };
  if (!(await hasStepsPermission())) return { daysWritten: 0 };
  const today = localDateOf(a.now, a.tz);
  const firstFrom = addDays(today, -(FIRST_READ_DAYS - 1));
  const lastSyncAt = readHealthState().lastSyncAt;
  const first = lastSyncAt === null || !hasDaysSince(db, firstFrom, today);
  // Re-total from 2 days before the last read's day (or the last 3 days, whichever is earlier),
  // so days the app wasn't opened on are read too; never before the 30-day window
  let from = firstFrom;
  if (!first) {
    const lastDay = localDateOf(new Date(lastSyncAt), a.tz);
    const retotal = addDays(today, -(RETOTAL_DAYS - 1));
    const sinceLast = addDays(lastDay, -(RETOTAL_DAYS - 1));
    const start = sinceLast < retotal ? sinceLast : retotal;
    from = start > firstFrom ? start : firstFrom;
  }

  let days;
  try {
    days = await stepsByLocalDay(from, today, a.tz);
  } catch (e) {
    // A permission revoked between the check and the read, or a quota: try again next time
    console.warn('health: could not read steps', e);
    return { daysWritten: 0 };
  }
  if (days.length > MAX_DAYS) throw new Error(`readSteps: ${days.length} days is over the ${MAX_DAYS}-day limit`);

  let daysWritten = 0;
  let i = 0;
  for (const d of days) {
    if (++i > MAX_DAYS) throw new Error('readSteps: read loop over the limit');
    if (d.localDate < from || d.localDate > today) continue;
    // 0 steps is "no data": never a row, and never a reason to change one
    if (!(d.steps > 0)) continue;
    const steps = Math.min(Math.round(d.steps), 100_000);
    const before = stepsForDay(db, d.localDate);
    // Two connected phones can read different totals for one day (their Health Connect priority
    // lists differ): a Health Connect day only ever rises, so they never undo each other's write.
    // A typed-in day is replaced; a missing day is created.
    if (before && before.source === 'health_connect' && steps <= before.steps) continue;
    // The zone the days were bucketed in (the phone's): stored on the row and sent with it
    saveDaySteps(db, { localDate: d.localDate, steps, source: 'health_connect', timeZone: a.tz });
    daysWritten += 1;
  }
  // A completed read: Settings shows its time, and the next read only re-totals
  setHealthState({ lastSyncAt: a.now.toISOString() });
  return { daysWritten };
}

/**
 * The read the sync triggers run before a foreground flush and Sync now. Null when there is
 * nothing to read (not connected, or the developer sample steps are here), so the caller can flush
 * at once; otherwise a promise that never rejects (readSteps records `lastSyncAt` after a read).
 * Single-flight: a call while a read is running (a foreground and Sync now together) gets that
 * read's promise instead of starting a second one.
 */
let inFlight: Promise<void> | null = null;

export function readStepsBeforeSync(db: Db): Promise<void> | null {
  if (inFlight) return inFlight;
  if (!canReadSteps() || sampleStepsHere()) return null;
  const run = readSteps(db, { now: new Date(clockNow()), tz: deviceTimeZone() })
    .then(() => undefined)
    .catch((e: unknown) => console.warn('health: reading steps failed', e))
    .finally(() => {
      if (inFlight === run) inFlight = null;
    });
  inFlight = run;
  return run;
}
