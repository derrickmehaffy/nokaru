/** Water entries on the phone: log, remove, and a day's list and total (offline-first, the outbox syncs them). */
import { and, asc, eq, isNull } from 'drizzle-orm';
import { localDateOf, MAX_WATER_ENTRIES_PER_DAY } from '@nokaru/shared';

import type { Db } from '@/data/db';
import { newClientId } from '@/data/ids';
import { now } from '@/data/clock';
import { enqueue } from '@/data/outbox';
import { waterWrite } from '@/features/health/recordWrite/store';
import { waterEntries, type WaterEntryRow } from './schema';
import { roundMl } from './units';

/** A day already holds the most drinks the server keeps (MAX_WATER_ENTRIES_PER_DAY, `too_many_water_entries`). */
export class WaterDayFullError extends Error {
  constructor() {
    super('too_many_water_entries');
  }
}

const dayFull = (db: Db, localDate: string) => waterOn(db, localDate).length >= MAX_WATER_ENTRIES_PER_DAY;

/** Logs a drink of `ml` at `at` (epoch ms) in `tz`. Returns its clientId. Refused (WaterDayFullError) at the day's cap. */
export async function logWater(db: Db, p: { ml: number; tz: string; at: number }): Promise<string> {
  const clientId = newClientId();
  const at = new Date(p.at);
  if (dayFull(db, localDateOf(at, p.tz))) throw new WaterDayFullError();
  await enqueue(db, {
    entity: 'water_entries',
    clientId,
    op: 'create',
    payload: { loggedAt: at.toISOString(), localDate: localDateOf(at, p.tz), amountMl: roundMl(p.ml), source: 'manual', timeZone: p.tz },
  });
  // "Save water to Health Connect" (#957): logged on this phone while on
  waterWrite.markMine(clientId, new Date(now()).toISOString());
  return clientId;
}

/** Removes a drink (a tombstone, synced like every delete). */
export function removeWater(db: Db, clientId: string): Promise<void> {
  return enqueue(db, { entity: 'water_entries', clientId, op: 'delete' });
}

/** Puts a removed drink back (Undo): the same amount and time, as a new entry. */
export async function relogWater(db: Db, row: Pick<WaterEntryRow, 'amountMl' | 'loggedAt' | 'localDate' | 'timeZone'>): Promise<string> {
  if (dayFull(db, row.localDate)) throw new WaterDayFullError();
  const clientId = newClientId();
  await enqueue(db, {
    entity: 'water_entries',
    clientId,
    op: 'create',
    payload: { loggedAt: row.loggedAt, localDate: row.localDate, amountMl: row.amountMl, source: 'manual', timeZone: row.timeZone ?? null },
  });
  waterWrite.markMine(clientId, new Date(now()).toISOString());
  return clientId;
}

/** A day's live drinks, in the order they were logged. */
export function waterOn(db: Db, localDate: string): WaterEntryRow[] {
  return db
    .select()
    .from(waterEntries)
    .where(and(eq(waterEntries.localDate, localDate), isNull(waterEntries.deletedAt)))
    .orderBy(asc(waterEntries.loggedAt))
    .all();
}

export const totalMl = (rows: readonly { amountMl: number }[]): number => roundMl(rows.reduce((a, r) => a + r.amountMl, 0));
