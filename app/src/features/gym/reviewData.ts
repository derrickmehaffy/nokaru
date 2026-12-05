/** Reads for the session review: one saved session, and a day's sessions for History. */
import { and, asc, eq, isNull } from 'drizzle-orm';

import type { Db } from '@/data/db';
import { workoutSessions, type WorkoutSessionRow } from './schema';

/** A live (not deleted) session by clientId, or null. */
export function sessionById(db: Db, clientId: string): WorkoutSessionRow | null {
  return (
    db
      .select()
      .from(workoutSessions)
      .where(and(eq(workoutSessions.clientId, clientId), isNull(workoutSessions.deletedAt)))
      .get() ?? null
  );
}

/** A day's live sessions, in the order they started. */
export function sessionsOn(db: Db, localDate: string): WorkoutSessionRow[] {
  return db
    .select()
    .from(workoutSessions)
    .where(and(eq(workoutSessions.localDate, localDate), isNull(workoutSessions.deletedAt)))
    .orderBy(asc(workoutSessions.startedAt), asc(workoutSessions.sequenceNo))
    .all();
}
