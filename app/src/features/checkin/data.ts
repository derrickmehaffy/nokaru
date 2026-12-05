/**
 * The weekly check-in's data API over the local `check_ins` table, and the CheckInHistory adapter
 * K2's assembleInputs reads (inputs.ts). Every write is the local row plus one outbox op, in one
 * transaction, and never awaits the network (offline-first). Nothing here is user-visible: PR 16
 * builds the sheet on it.
 *
 * Rows are addressed by `weekOf` (one live check-in a week), never by a remembered clientId: a
 * clash merge on pull (merge.ts) can replace this device's row with the server's for the week.
 */
import { and, asc, desc, eq, isNotNull, isNull, lt } from 'drizzle-orm';
import { localDateOf, type CheckInInput } from '@nokaru/shared';

import { ApiError } from '@/api/client';
import { nowIso } from '@/data/clock';
import type { Db } from '@/data/db';
import { newClientId } from '@/data/ids';
import { validateInput } from '@/data/inputValidators';
import { emitEnqueued, enqueueInTx, type OutboxOp } from '@/data/outbox';
import { outbox } from '@/data/schema';
import { profileTimeZone } from '@/features/gym/profileDate';
import type { CheckInHistory, PastCheckIn } from './inputs';
import { checkIns, type CheckInRow } from './schema';

export type { CheckInRow };

/**
 * A write to the week's check-in. `weekOf` picks the row; `weekNo` is needed when the row is new.
 * A field left out is unchanged; `null` clears it (an undone fast +200 is `adjustmentResponse:
 * null`). `ifThenEvents` is the week's whole list (a PUT replaces it).
 */
export type CheckInWrite = { weekOf: string; weekNo?: number } & Partial<Omit<CheckInInput, 'clientId' | 'weekOf' | 'weekNo'>>;

export interface SaveOptions {
  /**
   * Write the row only, keeping no outbox op (Developer options' sample weeks, devSample.ts):
   * it is never sent.
   */
  localOnly?: boolean;
}

/** The week's live check-in, if any. */
export function findCheckIn(db: Db, weekOf: string): CheckInRow | undefined {
  return db
    .select()
    .from(checkIns)
    .where(and(eq(checkIns.weekOf, weekOf), isNull(checkIns.deletedAt)))
    .get();
}

function refuse(message: string, issues: unknown[] = []): never {
  throw new ApiError('invalid', { message, issues });
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Creates the week's check-in (the row and its create op) or updates it (one update op with only
 * what changed; nothing at all when nothing did). Validated with the shared CheckInInput before
 * anything is written; an invalid write throws ApiError('invalid') and writes nothing.
 */
export function saveCheckIn(db: Db, write: CheckInWrite, opts: SaveOptions = {}): CheckInRow {
  const { weekOf, ...rest } = write;
  const fields: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rest)) if (v !== undefined) fields[k] = v;
  const row = findCheckIn(db, weekOf);

  let op: OutboxOp;
  if (!row) {
    if (fields.weekNo === undefined) refuse('A new check-in needs its weekNo', [{ code: 'custom', path: ['weekNo'], message: 'Required' }]);
    const payload = { stats: {}, safety: [], ifThenEvents: [], ...fields, weekOf };
    op = { entity: 'check_ins', clientId: newClientId(), op: 'create', payload };
  } else {
    const changed: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(fields)) if (!same(v, (row as Record<string, unknown>)[k])) changed[k] = v;
    if (Object.keys(changed).length === 0) return row;
    op = { entity: 'check_ins', clientId: row.clientId, op: 'update', payload: changed };
  }

  const body = op.op === 'create' ? { ...op.payload, clientId: op.clientId } : (op.payload ?? {});
  const issues = validateInput('check_ins', body, op.op === 'create' ? 'create' : 'update');
  if (issues && issues.length > 0) refuse(`Invalid check_ins ${op.op}`, issues);

  db.transaction((tx) => {
    enqueueInTx(tx as unknown as Db, op);
    // Local only (dev sample weeks): the row is written, its ops are not kept
    if (opts.localOnly) tx.delete(outbox).where(and(eq(outbox.entity, 'check_ins'), eq(outbox.clientId, op.clientId))).run();
  });
  if (!opts.localOnly) emitEnqueued();
  return findCheckIn(db, weekOf)!;
}

/**
 * Completes the week's check-in with its answers (creating it if it was never opened). The first
 * completion's time stands: completing again only saves the answers.
 */
export function completeCheckIn(db: Db, write: CheckInWrite, opts: SaveOptions = {}): CheckInRow {
  const completedAt = findCheckIn(db, write.weekOf)?.completedAt ?? nowIso();
  return saveCheckIn(db, { ...write, completedAt }, opts);
}

/**
 * The CheckInHistory (inputs.ts) over the `check_ins` table. `completedAt` becomes the local
 * date in `timeZone` (default: the profile's, like the check-in's week: profileDate.ts; the
 * device's without a profile), so a check-in completed on Thursday morning dates from that
 * Thursday wherever UTC is.
 * Tombstones are never history. A null JSON column (a pulled row) reads as empty.
 */
export function checkInHistory(db: Db, opts: { timeZone?: string } = {}): CheckInHistory {
  const zone = () => opts.timeZone ?? profileTimeZone();
  return {
    before(weekOf: string): readonly PastCheckIn[] {
      const tz = zone();
      return db
        .select({
          weekOf: checkIns.weekOf,
          weekNo: checkIns.weekNo,
          completedAt: checkIns.completedAt,
          adjustmentResponse: checkIns.adjustmentResponse,
          stepsChange: checkIns.stepsChange,
          ifThenEvents: checkIns.ifThenEvents,
        })
        .from(checkIns)
        .where(and(lt(checkIns.weekOf, weekOf), isNull(checkIns.deletedAt)))
        .orderBy(asc(checkIns.weekOf))
        .all()
        .map((r) => ({
          weekOf: r.weekOf,
          weekNo: r.weekNo,
          completedOn: r.completedAt ? localDateOf(new Date(r.completedAt), tz) : null,
          adjustmentResponse: r.adjustmentResponse ?? null,
          stepsChange: r.stepsChange ?? null,
          ifThenEvents: Array.isArray(r.ifThenEvents) ? r.ifThenEvents : [],
        }));
    },
    lastCompletedWeekOf(): string | null {
      const r = db
        .select({ weekOf: checkIns.weekOf })
        .from(checkIns)
        .where(and(isNotNull(checkIns.completedAt), isNull(checkIns.deletedAt)))
        .orderBy(desc(checkIns.weekOf))
        .limit(1)
        .get();
      return r?.weekOf ?? null;
    },
  };
}
