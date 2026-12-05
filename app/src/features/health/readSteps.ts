/**
 * Reads steps from Health Connect into daily_steps (spec §11).
 *
 * - The first read after connecting (no `lastSyncAt`, or no stored day in the window) takes the
 *   last 30 days: Health Connect keeps all its data, but an app may only read 30 days back from
 *   before its first grant (later data it can read in full). Every read after that
 *   re-totals from 2 days before the last read's day (at least the last 3 days, because Samsung
 *   Health pushes late), so days the app wasn't opened on are never lost; at most 30 days back.
 * - One upsert per local day (saveDaySteps: update the live row, or create one), each a row plus
 *   its outbox op in one transaction. An unchanged total writes nothing; 0 steps from Health
 *   Connect is "no data". A lower total writes nothing when the stored day came from another
 *   phone (two phones never ping-pong a day: between devices a day only rises), but a re-total
 *   from the phone that wrote the stored total may lower it (a duplicate source removed, or the
 *   priority list changed, in Health Connect): this phone remembers what it last wrote per day
 *   (healthState `written`), and only a stored total equal to that is its own.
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
import { readWeights } from './readWeights';
import { readRecovery } from './recovery/readRecovery';
import { readSleep } from './sleep/readSleep';
import { dailySteps } from './schema';

/**
 * The first read's window: Health Connect keeps all its data, but reads of data from before the
 * app's first grant are limited to 30 days back (best-practices §11).
 */
export const FIRST_READ_DAYS = 30;
/** Every later read re-totals this many days. */
export const RETOTAL_DAYS = 3;
/** How long this phone remembers what it wrote for a day (past any re-total window). */
export const WRITTEN_KEEP_DAYS = 40;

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
  const written: Record<string, number> = { ...readHealthState().written };
  for (const d of days) {
    if (++i > MAX_DAYS) throw new Error('readSteps: read loop over the limit');
    if (d.localDate < from || d.localDate > today) continue;
    // 0 steps is "no data": never a row, and never a reason to change one
    if (!(d.steps > 0)) continue;
    const steps = Math.min(Math.round(d.steps), 100_000);
    const before = stepsForDay(db, d.localDate);
    // Two connected phones can read different totals for one day (their Health Connect priority
    // lists differ): between devices a Health Connect day only rises, so they never undo each
    // other's write. This phone's own day may go down: its stored total is still exactly what this
    // phone last wrote (a duplicate source removed, or the priority changed). A typed-in day is
    // replaced; a missing day is created.
    if (before && before.source === 'health_connect') {
      if (steps === before.steps) continue;
      const own = written[d.localDate] === before.steps;
      if (steps < before.steps && !own) continue;
    }
    // The zone the days were bucketed in (the phone's): stored on the row and sent with it
    saveDaySteps(db, { localDate: d.localDate, steps, source: 'health_connect', timeZone: a.tz });
    written[d.localDate] = steps;
    daysWritten += 1;
  }
  // Remember recent days only
  const keepFrom = addDays(today, -WRITTEN_KEEP_DAYS);
  for (const k of Object.keys(written)) if (k < keepFrom) delete written[k];
  // A completed read: Settings shows its time, and the next read only re-totals
  setHealthState({ lastSyncAt: a.now.toISOString(), written });
  return { daysWritten };
}

/**
 * The reads the sync triggers run before a foreground flush and Sync now (steps, weigh-ins, sleep). Null when there is
 * nothing to read (not connected, or the developer sample steps are here), so the caller can flush
 * at once; otherwise a promise that never rejects (readSteps records `lastSyncAt` after a read).
 * Single-flight: a call while a read is running (a foreground and Sync now together) gets that
 * read's promise instead of starting a second one.
 */
let inFlight: Promise<void> | null = null;

export function readStepsBeforeSync(db: Db): Promise<void> | null {
  if (inFlight) return inFlight;
  if (!canReadSteps() || sampleStepsHere()) return null;
  const at = { now: new Date(clockNow()), tz: deviceTimeZone() };
  // Steps, then scale weigh-ins (P3), sleep nights (P7) and the recovery hint's nights (P11, after
  // sleep so its nights are there to tie to); each a no-op unless its switch is on
  const run = readSteps(db, at)
    .then(() => readWeights(db, at))
    .then(() => readSleep(db, at))
    .then(() => readRecovery(db, at))
    .then(() => undefined)
    .catch((e: unknown) => console.warn('health: reading steps failed', e))
    .finally(() => {
      if (inFlight === run) inFlight = null;
    });
  inFlight = run;
  return run;
}
