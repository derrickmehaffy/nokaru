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
import { exerciseLoad, lbToKg } from '@nokaru/shared';

import type { Db } from '@/data/db';
import { workoutSessions, type WorkoutSessionRow, type WorkoutSet } from './schema';

type Row = Pick<WorkoutSessionRow, 'clientId' | 'startedAt' | 'sequenceNo' | 'sets'>;

const score = (s: WorkoutSet) => (s.unit === 'kg' ? s.weight : lbToKg(s.weight)) * (s.reps ?? 0);

/** For each session (clientId), the exercises it set a personal best on. Sessions without one aren't keys. */
export function personalBests(rows: readonly Row[]): Map<string, Set<string>> {
  const sorted = [...rows].sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.sequenceNo - b.sequenceNo);
  const best = new Map<string, number>();
  const out = new Map<string, Set<string>>();
  for (const row of sorted) {
    const top = new Map<string, number>();
    for (const s of row.sets ?? []) {
      // Done working sets only (the same rule as the set count: warm-ups never count)
      if (!s.done || s.warmup || s.reps == null) continue;
      const id = s.swapId ?? s.exerciseId;
      if (exerciseLoad(id) !== 'external') continue;
      top.set(id, Math.max(top.get(id) ?? 0, score(s)));
    }
    for (const [id, value] of top) {
      const before = best.get(id);
      if (before !== undefined && value > before + 1e-9) out.set(row.clientId, new Set([...(out.get(row.clientId) ?? []), id]));
      if (before === undefined || value > before) best.set(id, value);
    }
  }
  return out;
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
