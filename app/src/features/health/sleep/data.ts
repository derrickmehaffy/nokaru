/**
 * Sleep nights on this device (P7, sleep.md §1): one live row per wake-up date. A read saves each
 * night it found (saveNight): a new night is a create; a re-read that differs updates every value
 * together (a value may go down: a late sync rewrote the night), so the cross-field rules always
 * hold on the row as sent. An unchanged night writes nothing. Never logged.
 */
import { and, asc, between, eq, isNull } from 'drizzle-orm';

import { ApiError } from '@/api/client';
import type { Db } from '@/data/db';
import { newClientId } from '@/data/ids';
import { validateInput } from '@/data/inputValidators';
import { emitEnqueued, enqueueInTx, type OutboxOp } from '@/data/outbox';
import type { SleepNightRow } from './nights';
import { sleepNights, type SleepNightRowDb } from './schema';

export function storedNight(db: Db, localDate: string): SleepNightRowDb | undefined {
  return db
    .select()
    .from(sleepNights)
    .where(and(eq(sleepNights.localDate, localDate), isNull(sleepNights.deletedAt)))
    .get();
}

/** Live nights with wake-up dates from..to inclusive, oldest first. */
export function nightsBetween(db: Db, from: string, to: string): SleepNightRowDb[] {
  return db
    .select()
    .from(sleepNights)
    .where(and(isNull(sleepNights.deletedAt), between(sleepNights.localDate, from, to)))
    .orderBy(asc(sleepNights.localDate))
    .all();
}

const VALUES = ['minutesAsleep', 'minutesInBed', 'sleepStart', 'staged', 'timeZone'] as const;

/** sleepStart as the server returns it may differ only in format: compare instants. */
const same = (k: (typeof VALUES)[number], a: unknown, b: unknown) =>
  k === 'sleepStart' && typeof a === 'string' && typeof b === 'string' ? Date.parse(a) === Date.parse(b) : a === b;

/**
 * Creates the night or updates it when the read differs; returns whether anything was written.
 * Validated with the shared SleepNightInput and its cross-field rules first: an invalid night
 * throws ApiError('invalid') and writes nothing.
 */
export function saveNight(db: Db, night: SleepNightRow): boolean {
  const row = storedNight(db, night.localDate);
  const values = { minutesAsleep: night.minutesAsleep, minutesInBed: night.minutesInBed, sleepStart: night.sleepStart, staged: night.staged, timeZone: night.timeZone };
  let op: OutboxOp;
  if (!row) {
    op = { entity: 'sleep_nights', clientId: newClientId(), op: 'create', payload: { localDate: night.localDate, source: 'health_connect', ...values } };
  } else {
    if (VALUES.every((k) => same(k, row[k], values[k]))) return false;
    op = { entity: 'sleep_nights', clientId: row.clientId, op: 'update', payload: values };
  }
  const body = op.op === 'create' ? { ...op.payload, clientId: op.clientId } : { ...op.payload, localDate: night.localDate };
  const issues = validateInput('sleep_nights', body, op.op === 'create' ? 'create' : 'update');
  // Zod's messages name the field and the bound, never the value (health data)
  if (issues && issues.length > 0) throw new ApiError('invalid', { message: `Invalid sleep_nights ${op.op}`, issues });
  db.transaction((tx) => enqueueInTx(tx as unknown as Db, op));
  emitEnqueued();
  return true;
}
