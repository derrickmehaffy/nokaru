/**
 * Kept lifts: the lifts the user chose to keep for later sessions (lift library, docs/contracts/
 * gym.md "Kept lifts"). Each keep is its own synced row, so two phones that keep or remove lifts
 * offline merge cleanly. The gym day's "Keep it" (App 1) and Settings › Gym › Added lifts both write
 * here; nothing else does.
 *
 * - One live row per lift: keeping a lift that is already kept returns the row and writes nothing.
 * - At most MAX_KEPT_LIFTS live rows, as the server checks.
 * - "Stop adding this" tombstones the row (the outbox's delete op). Undo keeps it again as a new row
 *   with the same `addedAt`, so it returns to its place in the order (the outbox never updates a
 *   tombstoned row; the contract allows a new row).
 */
import { and, asc, eq, isNull } from 'drizzle-orm';
import { isCatalogLift, MAX_KEPT_LIFTS } from '@nokaru/shared';

import { ApiError } from '@/api/client';
import { nowIso } from '@/data/clock';
import type { Db } from '@/data/db';
import { newClientId } from '@/data/ids';
import { validateInput } from '@/data/inputValidators';
import { useLive } from '@/data/live';
import { emitEnqueued, enqueueInTx } from '@/data/outbox';
import { keptLifts, type KeptLiftRow } from './keptLiftsSchema';

export type { KeptLiftRow } from './keptLiftsSchema';

/** The server's cap on live kept lifts per user (gym.md `MAX_KEPT_LIFTS`), from the shared schema. */
export { MAX_KEPT_LIFTS };

/** Thrown by keepLift at MAX_KEPT_LIFTS live rows (the server's 400 `too_many_kept_lifts`). */
export class TooManyKeptLifts extends Error {
  constructor() {
    super('too_many_kept_lifts');
    this.name = 'TooManyKeptLifts';
  }
}

/**
 * Every live kept row, oldest kept first, including an id the catalogue no longer has (Settings
 * lists those so they can be removed; the cap counts them, as the server does).
 */
export function keptRowsAll(db: Db): KeptLiftRow[] {
  return db.select().from(keptLifts).where(isNull(keptLifts.deletedAt)).orderBy(asc(keptLifts.addedAt), asc(keptLifts.clientId)).all();
}

/**
 * The kept lifts a session appends, oldest kept first: catalogue lifts only. An id the catalogue no
 * longer has is skipped, never thrown on or deleted, so a catalogue change can't break the gym day
 * (the connector's get_gym leaves those out the same way).
 */
export function liveKeptLifts(db: Db): KeptLiftRow[] {
  return keptRowsAll(db).filter((r) => isCatalogLift(r.exerciseId));
}

/** The live row for a lift, if it is kept. */
export function keptRowFor(db: Db, exerciseId: string): KeptLiftRow | undefined {
  return db
    .select()
    .from(keptLifts)
    .where(and(eq(keptLifts.exerciseId, exerciseId), isNull(keptLifts.deletedAt)))
    .get();
}

export const isKept = (db: Db, exerciseId: string): boolean => keptRowFor(db, exerciseId) !== undefined;

/**
 * Keeps a catalogue lift for later sessions. Already kept: that row, nothing written. Otherwise a
 * new row and its create op. Throws TooManyKeptLifts at the cap, and ApiError('invalid') for an id
 * that isn't in the catalogue (the outbox validator's check; nothing written either way).
 */
export function keepLift(db: Db, exerciseId: string, addedAt: string = nowIso()): KeptLiftRow {
  const existing = keptRowFor(db, exerciseId);
  if (existing) return existing;
  if (keptRowsAll(db).length >= MAX_KEPT_LIFTS) throw new TooManyKeptLifts();
  const clientId = newClientId();
  const payload = { exerciseId, addedAt };
  const issues = validateInput('kept_lifts', { ...payload, clientId }, 'create');
  if (issues && issues.length > 0) throw new ApiError('invalid', { message: 'Invalid kept_lifts create', issues });
  db.transaction((tx) => enqueueInTx(tx as unknown as Db, { entity: 'kept_lifts', clientId, op: 'create', payload }));
  emitEnqueued();
  return keptRowFor(db, exerciseId)!;
}

/** "Stop adding this": tombstones the kept row. Returns it (for Undo), or null when it isn't live. */
export function stopKeeping(db: Db, clientId: string): KeptLiftRow | null {
  const row = db
    .select()
    .from(keptLifts)
    .where(and(eq(keptLifts.clientId, clientId), isNull(keptLifts.deletedAt)))
    .get();
  if (!row) return null;
  db.transaction((tx) => enqueueInTx(tx as unknown as Db, { entity: 'kept_lifts', clientId, op: 'delete', payload: {} }));
  emitEnqueued();
  return row;
}

/** Undo of stopKeeping: keeps the lift again, in its old place (its `addedAt`). */
export function restoreKept(db: Db, removed: Pick<KeptLiftRow, 'exerciseId' | 'addedAt'>): KeptLiftRow {
  return keepLift(db, removed.exerciseId, removed.addedAt);
}

/** Every live kept row (keptRowsAll), re-read whenever the table changes: Settings › Added lifts. */
export function useKeptLifts(db: Db): KeptLiftRow[] {
  return useLive(() => keptRowsAll(db), [db], ['kept_lifts']);
}
