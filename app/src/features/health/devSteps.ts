/**
 * Developer options › "Insert sample steps" (__DEV__ builds only; L3/L4 device step). Writes 14
 * days of the check-in vectors' first stepsBaseline case (`dailySteps`, a 4,600 baseline), ending
 * today, on THIS DEVICE ONLY:
 * - the rows are inserted locally with no outbox op, so sync never sends them, and readSteps
 *   leaves the table alone while they are here (devSample.ts);
 * - a day that already has a row (a real one) is skipped, never overwritten;
 * - "Remove sample steps" deletes exactly the rows it wrote.
 *
 * Guarded three ways: DeveloperScreen requires the rows lazily under __DEV__ only (a release bundle
 * drops them), the rows render nothing outside __DEV__, and these functions throw outside __DEV__.
 */
import { and, eq, inArray, isNull } from 'drizzle-orm';
import Storage from 'expo-sqlite/kv-store';

import { nowIso } from '@/data/clock';
import type { Db } from '@/data/db';
import { newClientId } from '@/data/ids';
import { outbox } from '@/data/schema';
import { DEV_STEPS_KEY } from './devSample';
import { dailySteps } from './schema';

/** checkin-vectors.json `stepsBaseline[0].input.dailySteps` (tested equal). */
export const SAMPLE_DAILY_STEPS = [4200, 5100, 3900, 4800, 4500, 6100, 3600, 4400, 5000, 4700, 3800, 5200, 4900, 4300] as const;

function guard(): void {
  if (!__DEV__) throw new Error('Sample steps are a development tool only');
}

const DAY_MS = 86_400_000;
const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

function readRows(): string[] {
  try {
    const raw = Storage.getItemSync(DEV_STEPS_KEY);
    return raw ? ((JSON.parse(raw) as { rows?: string[] }).rows ?? []) : [];
  } catch {
    return [];
  }
}

export function hasSampleSteps(): boolean {
  guard();
  return Storage.getItemSync(DEV_STEPS_KEY) !== null;
}

/** Inserts the 14 sample days ending `today` (replacing an earlier sample). Local rows only, no ops. */
export function insertSampleSteps(db: Db, today: string): void {
  guard();
  removeSampleSteps(db);
  const at = nowIso();
  const rows: string[] = [];
  db.transaction((tx) => {
    SAMPLE_DAILY_STEPS.forEach((steps, i) => {
      const localDate = addDays(today, i - (SAMPLE_DAILY_STEPS.length - 1));
      const taken = tx
        .select({ clientId: dailySteps.clientId })
        .from(dailySteps)
        .where(and(eq(dailySteps.localDate, localDate), isNull(dailySteps.deletedAt)))
        .get();
      if (taken) return;
      const clientId = newClientId();
      tx.insert(dailySteps).values({ clientId, updatedAt: at, localDate, steps, source: 'health_connect' }).run();
      rows.push(clientId);
    });
  });
  Storage.setItemSync(DEV_STEPS_KEY, JSON.stringify({ rows }));
}

/** Deletes exactly the sample rows (and any op that names one). */
export function removeSampleSteps(db: Db): void {
  guard();
  const rows = readRows();
  if (rows.length) {
    db.transaction((tx) => {
      tx.delete(dailySteps).where(inArray(dailySteps.clientId, rows)).run();
      tx.delete(outbox).where(and(eq(outbox.entity, 'daily_steps'), inArray(outbox.clientId, rows))).run();
    });
  }
  Storage.removeItemSync(DEV_STEPS_KEY);
}
