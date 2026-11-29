/**
 * Gym data helpers over the local SQLite db. Writes are local-only here; the
 * sync wiring (outbox op for workout_sessions) is Track 1's.
 */
import { and, desc, isNull, max } from 'drizzle-orm';
import { z } from 'zod';

import type { Db } from '@/data/db';
import { planWeek, type WeightUnit } from './plan';
import { workoutSessions, type WorkoutCardio, type WorkoutSessionRow, type WorkoutSet } from './schema';

const iso = z.iso.datetime({ offset: true });

/** Local mirror of the contract's WorkoutSessionInput (shared schema to come). */
export const workoutSessionInput = z.object({
  clientId: z.uuid(),
  localDate: z.iso.date(),
  startedAt: iso,
  endedAt: iso.nullable(),
  sequenceNo: z.number().int().min(1),
  planWeek: z.number().int().min(1).max(12),
  sets: z
    .array(
      z.object({
        exerciseId: z.string().min(1),
        swapId: z.string().min(1).optional(),
        setIndex: z.number().int().min(0),
        warmup: z.boolean(),
        weight: z.number().min(0),
        unit: z.enum(['lb', 'kg']),
        reps: z.number().int().min(0).max(50).nullable(),
        done: z.boolean(),
      }),
    )
    .max(60),
  cardio: z
    .array(
      z.object({
        kind: z.enum(['warmup', 'finisher', 'incline_walk']),
        minutes: z.number().min(0).max(90),
        inclinePct: z.number().min(0).max(8).optional(),
        speed: z.number().min(0).optional(),
      }),
    )
    .max(4),
  notes: z.string().max(500).nullable().optional(),
});

export type WorkoutSessionInput = z.infer<typeof workoutSessionInput>;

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
  const input = workoutSessionInput.parse({
    ...draft,
    planWeek: planWeek(draft.sequenceNo),
    notes: draft.notes ?? null,
  });
  const row = {
    ...input,
    notes: input.notes ?? null,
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
  weight: number;
  unit: WeightUnit;
  /** Reps of the done working sets, in order. */
  reps: (number | null)[];
  sequenceNo: number;
}

/** How far back lastWeights looks for an exercise it hasn't found yet. */
const LOOKBACK = 30;

/**
 * Per exercise, the weight of its last done working set in the most recent
 * session that has one. Swapped sets don't count toward the machine.
 */
export function lastWeights(db: Db): Record<string, LastWeight> {
  const out: Record<string, LastWeight> = {};
  for (const s of listSessions(db, LOOKBACK)) {
    const byExercise = new Map<string, WorkoutSet[]>();
    for (const set of s.sets) {
      if (set.warmup || !set.done || set.swapId) continue;
      byExercise.set(set.exerciseId, [...(byExercise.get(set.exerciseId) ?? []), set]);
    }
    for (const [exerciseId, sets] of byExercise) {
      if (out[exerciseId]) continue;
      const ordered = [...sets].sort((a, b) => a.setIndex - b.setIndex);
      const last = ordered[ordered.length - 1];
      out[exerciseId] = {
        weight: last.weight,
        unit: last.unit,
        reps: ordered.map((x) => x.reps),
        sequenceNo: s.sequenceNo,
      };
    }
  }
  return out;
}
