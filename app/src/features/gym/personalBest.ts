/**
 * Personal bests (History and the session review): a session has a personal best for an exercise
 * when one of its done working sets beats every earlier session's sets for that exercise on
 * weight × reps. Weights are compared in kg (a set logged in lb and one in kg compare fairly).
 *
 * - Loaded moves only (`exerciseLoad` external): assisted weight is help, and bodyweight and band
 *   moves have no weight to multiply.
 * - The exercise is what was done: a swap is its own exercise (its own history, as progression).
 * - An exercise's first session is never a personal best: there is nothing earlier to beat.
 * - Strictly greater: matching the best isn't a new one.
 */
import { and, isNull, sql } from 'drizzle-orm';
import { personalBests as sharedPersonalBests } from '@nokaru/shared';

import type { Db } from '@/data/db';
import { workoutSessions, type WorkoutSessionRow } from './schema';

type Row = Pick<WorkoutSessionRow, 'clientId' | 'startedAt' | 'sequenceNo' | 'sets'>;

/**
 * For each session (clientId), the exercises it set a personal best on. Sessions without one aren't
 * keys. The rule is the shared one (server/src/shared/month-review.ts, #961), so the connector's
 * month review counts the same bests.
 */
export function personalBests(rows: readonly Row[]): Map<string, Set<string>> {
  // eased-sets.md §3: an eased set is never a best (the shared rule counts done working sets only)
  return sharedPersonalBests(rows.map((r) => (r.sets.some((s) => s.eased === true) ? { ...r, sets: r.sets.filter((s) => s.eased !== true) } : r)));
}

/** Every live strength session, for personalBests. */
export function strengthSessions(db: Db): Row[] {
  return db
    .select({ clientId: workoutSessions.clientId, startedAt: workoutSessions.startedAt, sequenceNo: workoutSessions.sequenceNo, sets: workoutSessions.sets })
    .from(workoutSessions)
    .where(and(isNull(workoutSessions.deletedAt), sql`json_array_length(${workoutSessions.sets}) > 0`))
    .all();
}

export const pbCopy = {
  badge: 'Personal best',
  a11y: 'personal best',
} as const;
