/**
 * "Remove imported sessions" (#955, the PM's undo): tombstones every live session imported from one
 * source, through the normal delete (gym.md: deleting imports uses the ordinary per-session delete).
 * Nokaru's own sessions are never touched. Importing the same file again brings them back (the
 * server answers `restored`).
 */
import { and, eq, isNull } from 'drizzle-orm';

import type { Db } from '@/data/db';
import { emitEnqueued, enqueueInTx } from '@/data/outbox';

import { workoutSessions } from '../schema';
import type { ImportSource } from './formats';

/** How many live sessions came from `source` (for the confirm: "Remove 42 sessions imported from Strong?"). */
export function importedCount(db: Db, source: ImportSource): number {
  return db
    .select({ id: workoutSessions.clientId })
    .from(workoutSessions)
    .where(and(eq(workoutSessions.importedFrom, source), isNull(workoutSessions.deletedAt)))
    .all().length;
}

/** Tombstones them, in one local transaction. Returns how many. */
export function removeImported(db: Db, source: ImportSource): number {
  const ids = db
    .select({ id: workoutSessions.clientId })
    .from(workoutSessions)
    .where(and(eq(workoutSessions.importedFrom, source), isNull(workoutSessions.deletedAt)))
    .all()
    .map((r) => r.id);
  if (!ids.length) return 0;
  db.transaction((tx) => {
    for (const clientId of ids) enqueueInTx(tx as unknown as Db, { entity: 'workout_sessions', clientId, op: 'delete', payload: {} });
  });
  emitEnqueued();
  return ids.length;
}

/** The start times of Nokaru's own live sessions (for the overlap rule). */
export function nokaruStarts(db: Db): number[] {
  return db
    .select({ s: workoutSessions.startedAt })
    .from(workoutSessions)
    .where(and(isNull(workoutSessions.importedFrom), isNull(workoutSessions.deletedAt)))
    .all()
    .map((r) => Date.parse(r.s))
    .filter((n) => Number.isFinite(n));
}
