/**
 * Gym data helpers over the local SQLite db. Writes are local-only here; the
 * sync wiring (outbox op for workout_sessions) is Track 1's.
 */
import { and, desc, isNull, max } from 'drizzle-orm';

import type { Db } from '@/data/db';
import { planWeek, type WeightUnit } from './plan';
import {
  WorkoutSessionInput,
  workoutSessions,
  type WorkoutCardio,
  type WorkoutSessionRow,
  type WorkoutSet,
} from './schema';

export { WorkoutSessionInput };

export interface SessionDraftInput {
  clientId: string;
  localDate: string;
  startedAt: string;
  endedAt: string;
  sequenceNo: number;
  sets: WorkoutSet[];
  cardio: WorkoutCardio[];
  notes?: string | null;
}

// Tiny change feed so MoveSummary refreshes after a save without a live query.
const listeners = new Set<() => void>();
export function onSessionsChanged(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Validate and insert a finished session. Throws on a contract violation. */
export function saveSession(db: Db, draft: SessionDraftInput): WorkoutSessionRow {
  const input = WorkoutSessionInput.parse({
    ...draft,
    planWeek: planWeek(draft.sequenceNo),
    notes: draft.notes ?? null,
  });
  const row = {
    ...input,
    notes: input.notes ?? null,
    endedAt: input.endedAt ?? null,
    updatedAt: input.endedAt ?? input.startedAt,
    deletedAt: null,
    documentId: null,
  };
  db.insert(workoutSessions).values(row).onConflictDoNothing().run();
  listeners.forEach((l) => l());
  return row;
}

/** Most recent non-deleted sessions, newest first. */
export function listSessions(db: Db, limit = 3): WorkoutSessionRow[] {
  return db
    .select()
    .from(workoutSessions)
    .where(isNull(workoutSessions.deletedAt))
    .orderBy(desc(workoutSessions.sequenceNo), desc(workoutSessions.startedAt))
    .limit(limit)
    .all();
}

/** The next session's sequence number (1 for the first). */
export function nextSequenceNo(db: Db): number {
  const [row] = db
    .select({ n: max(workoutSessions.sequenceNo) })
    .from(workoutSessions)
    .where(and(isNull(workoutSessions.deletedAt)))
    .all();
  return (row?.n ?? 0) + 1;
}

export interface LastWeight {
  /** Top working weight of the last session that used this variant. */
  weight: number;
  unit: WeightUnit;
  /** Reps of the done working sets, in order. */
  reps: (number | null)[];
  sequenceNo: number;
  /** All of that session's sets for this variant (for the progression hint). */
  sets: WorkoutSet[];
  /** Top done working weight of the session before that, if any (back-off rule). */
  previousTop: { weight: number; unit: WeightUnit } | null;
}

/** How far back lastWeights looks for a variant it hasn't found yet. */
const LOOKBACK = 30;

const KG_PER_LB = 0.45359237;
const kg = (s: Pick<WorkoutSet, 'weight' | 'unit'>) => (s.unit === 'kg' ? s.weight : s.weight * KG_PER_LB);

function topWorking(sets: WorkoutSet[]): WorkoutSet | null {
  const working = sets.filter((x) => x.done && !x.warmup);
  if (working.length === 0) return null;
  return working.reduce((a, b) => (kg(b) > kg(a) ? b : a));
}

/**
 * Per variant: the last session with a done working set. The key is the swap
 * id for a swapped set, otherwise the machine's exercise id, so each variant
 * prefills from its own history (A5). The weight is the top working weight (A7).
 */
export function lastWeights(db: Db): Record<string, LastWeight> {
  const out: Record<string, LastWeight> = {};
  for (const s of listSessions(db, LOOKBACK)) {
    const byVariant = new Map<string, WorkoutSet[]>();
    for (const set of s.sets) {
      const key = set.swapId ?? set.exerciseId;
      byVariant.set(key, [...(byVariant.get(key) ?? []), set]);
    }
    for (const [key, sets] of byVariant) {
      const top = topWorking(sets);
      if (!top) continue;
      const found = out[key];
      if (!found) {
        const working = sets.filter((x) => x.done && !x.warmup).sort((a, b) => a.setIndex - b.setIndex);
        out[key] = {
          weight: top.weight,
          unit: top.unit,
          reps: working.map((x) => x.reps),
          sequenceNo: s.sequenceNo,
          sets,
          previousTop: null,
        };
      } else if (found.previousTop === null && s.sequenceNo < found.sequenceNo) {
        found.previousTop = { weight: top.weight, unit: top.unit };
      }
    }
  }
  return out;
}
