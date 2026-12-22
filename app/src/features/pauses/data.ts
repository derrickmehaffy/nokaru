/**
 * Planned breaks on the phone (pauses.md §1, #981): the live rows, the rules checked before a write
 * (the server checks them again), and the writes through the outbox. Dates only; nothing logged.
 */
import { MAX_OPEN_PAUSES, overlapsPause, PAUSE_AHEAD_DAYS, PAUSE_BACKDATE_DAYS, PAUSE_MAX_DAYS, pauseAddDays, pauseLengthDays } from '@nokaru/shared';
import { asc, isNull } from 'drizzle-orm';

import type { Db } from '@/data/db';
import { newClientId } from '@/data/ids';
import { enqueue } from '@/data/outbox';

import { pauses, type PauseRow } from './schema';

/** Live breaks, earliest first. */
export function livePauses(db: Db): PauseRow[] {
  return db.select().from(pauses).where(isNull(pauses.deletedAt)).orderBy(asc(pauses.fromDate)).all();
}

export type PauseProblem = 'endsBefore' | 'tooLong' | 'tooFarBack' | 'tooFarAhead' | 'overlap' | 'tooMany';

/**
 * What stops this break, or null (pauses.md §1). `editing` is the row being changed: it doesn't
 * overlap itself or count toward the open ones, and its unchanged `fromDate` may be older than 14 days
 * (so a long-running break can be ended early).
 */
export function pauseProblem(p: { fromDate: string; toDate: string }, all: readonly PauseRow[], today: string, editing?: PauseRow): PauseProblem | null {
  if (p.toDate < p.fromDate) return 'endsBefore';
  if (pauseLengthDays(p.fromDate, p.toDate) > PAUSE_MAX_DAYS) return 'tooLong';
  if (p.fromDate !== editing?.fromDate && p.fromDate < pauseAddDays(today, -PAUSE_BACKDATE_DAYS)) return 'tooFarBack';
  if (p.fromDate > pauseAddDays(today, PAUSE_AHEAD_DAYS)) return 'tooFarAhead';
  const others = all.filter((x) => !x.deletedAt && x.clientId !== editing?.clientId);
  if (overlapsPause(others, p.fromDate, p.toDate)) return 'overlap';
  const open = others.filter((x) => x.toDate >= today).length;
  if (!editing && p.toDate >= today && open >= MAX_OPEN_PAUSES) return 'tooMany';
  return null;
}

/** Plans a break; throws (nothing written) when a rule stops it. */
export async function addPause(db: Db, p: { fromDate: string; toDate: string }, today: string): Promise<string> {
  const problem = pauseProblem(p, livePauses(db), today);
  if (problem) throw new Error(problem);
  const clientId = newClientId();
  await enqueue(db, { entity: 'pauses', clientId, op: 'create', payload: { fromDate: p.fromDate, toDate: p.toDate } });
  return clientId;
}

/** Changes a break's last day (ending one early, or making it longer); throws when a rule stops it. */
export async function changePauseEnd(db: Db, row: PauseRow, toDate: string, today: string): Promise<void> {
  const problem = pauseProblem({ fromDate: row.fromDate, toDate }, livePauses(db), today, row);
  if (problem) throw new Error(problem);
  await enqueue(db, { entity: 'pauses', clientId: row.clientId, op: 'update', payload: { toDate } });
}

/** Removes a break (a tombstone; an unsent create is cancelled outright). */
export function removePause(db: Db, clientId: string): Promise<void> {
  return enqueue(db, { entity: 'pauses', clientId, op: 'delete' });
}

/** Whether a break is running today, still ahead, or over. */
export const pauseState = (p: Pick<PauseRow, 'fromDate' | 'toDate'>, today: string): 'now' | 'ahead' | 'over' =>
  p.toDate < today ? 'over' : p.fromDate > today ? 'ahead' : 'now';
