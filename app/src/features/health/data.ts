/**
 * Daily steps over the local `daily_steps` table. Every write is the row plus one outbox op, in
 * one transaction, and never awaits the network. Rows are addressed by `localDate` (one live row
 * a day), never by a remembered clientId: a clash merge on pull can replace this device's row
 * with the server's for the day.
 */
import { and, between, eq, isNull } from 'drizzle-orm';

import { ApiError } from '@/api/client';
import type { Db } from '@/data/db';
import { newClientId } from '@/data/ids';
import { validateInput } from '@/data/inputValidators';
import { emitEnqueued, enqueueInTx, type OutboxOp } from '@/data/outbox';
import { outbox } from '@/data/schema';
import type { StepsSource } from '@/features/checkin/inputs';
import { dailySteps, type DailyStepsRow, type StepsOrigin } from './schema';

export interface DayStepsWrite {
  localDate: string;
  steps: number;
  source: StepsOrigin;
  /** The phone's IANA zone the day was counted in (readSteps). Left out: none is sent or changed. */
  timeZone?: string;
}

/** The day's live row, if any (one row: a narrow query). */
export function stepsForDay(db: Db, localDate: string): DailyStepsRow | undefined {
  return db
    .select()
    .from(dailySteps)
    .where(and(eq(dailySteps.localDate, localDate), isNull(dailySteps.deletedAt)))
    .get();
}

/** Live days in `from..to` inclusive (date-bounded), oldest first. */
export function stepsBetween(db: Db, from: string, to: string): { localDate: string; steps: number }[] {
  return db
    .select({ localDate: dailySteps.localDate, steps: dailySteps.steps })
    .from(dailySteps)
    .where(and(between(dailySteps.localDate, from, to), isNull(dailySteps.deletedAt)))
    .orderBy(dailySteps.localDate)
    .all();
}

/** The check-in's StepsSource (checkin/inputs.ts) over the table. */
export function dailyStepsSource(db: Db): StepsSource {
  return { daysBetween: (from, to) => stepsBetween(db, from, to) };
}

/**
 * Creates the day (row and create op) or updates its total (one update op with what changed;
 * nothing at all when nothing did). Validated with the shared DailyStepsInput first: an invalid
 * day throws ApiError('invalid') and writes nothing. `localOnly`: the row only, no op (the
 * developer sample steps, never sent).
 */
export function saveDaySteps(db: Db, write: DayStepsWrite, opts: { localOnly?: boolean } = {}): DailyStepsRow {
  const row = stepsForDay(db, write.localDate);
  let op: OutboxOp;
  if (!row) {
    op = { entity: 'daily_steps', clientId: newClientId(), op: 'create', payload: { ...write } };
  } else {
    const changed: Record<string, unknown> = {};
    if (row.steps !== write.steps) changed.steps = write.steps;
    if (row.source !== write.source) changed.source = write.source;
    // The zone rides along with every change (the zone this total was counted in); it never makes
    // one on its own, so an older row keeps its null zone until its total changes
    if (Object.keys(changed).length === 0) return row;
    if (write.timeZone !== undefined) changed.timeZone = write.timeZone;
    op = { entity: 'daily_steps', clientId: row.clientId, op: 'update', payload: changed };
  }
  const body = op.op === 'create' ? { ...op.payload, clientId: op.clientId } : (op.payload ?? {});
  const issues = validateInput('daily_steps', body, op.op === 'create' ? 'create' : 'update');
  if (issues && issues.length > 0) throw new ApiError('invalid', { message: `Invalid daily_steps ${op.op}`, issues });

  db.transaction((tx) => {
    enqueueInTx(tx as unknown as Db, op);
    // Local only (developer sample steps): the row is written, its op is not kept
    if (opts.localOnly) tx.delete(outbox).where(and(eq(outbox.entity, 'daily_steps'), eq(outbox.clientId, op.clientId))).run();
  });
  if (!opts.localOnly) emitEnqueued();
  return stepsForDay(db, write.localDate)!;
}
