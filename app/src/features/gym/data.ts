/**
 * Gym data helpers over the local SQLite db. Every save is the local row plus a
 * `workout_sessions` create in the outbox, in one transaction (docs/contracts/gym.md).
 */
import { useSyncExternalStore } from 'react';
import { and, desc, eq, isNull, max, sql } from 'drizzle-orm';

import { weekOf, type WeightUnit } from '@nokaru/shared';

import { ApiError } from '@/api/client';
import type { Db } from '@/data/db';
import { validateInput } from '@/data/inputValidators';
import { emitEnqueued, enqueueInTx } from '@/data/outbox';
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
  /**
   * The gym it was at: a gym's clientId (or documentId). Flush sends the documentId,
   * waiting behind the gym's create while it is queued (src/data/refs.ts).
   */
  gymId?: string | null;
}

// Tiny change feed so MoveSummary refreshes after a save without a live query.
const listeners = new Set<() => void>();
let sessionsVersion = 0;
export function onSessionsChanged(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function emitSessionsChanged(): void {
  sessionsVersion++;
  listeners.forEach((l) => l());
}

/**
 * A number that changes whenever sessions change (save, pull). Use it as a memo
 * dependency for reads of the table: the React Compiler memoizes plain calls such
 * as nextSequenceNo(db) on `db` alone, so a bare re-render would not re-read.
 */
export function useSessionsVersion(): number {
  return useSyncExternalStore(onSessionsChanged, () => sessionsVersion, () => sessionsVersion);
}

/**
 * Validate and save a finished session: the local row and its outbox create are
 * written in one transaction (so a crash never leaves one without the other), then
 * sync is nudged. Throws (ApiError 'invalid' or a ZodError) on a contract violation,
 * writing nothing. Idempotent per clientId: saving a draft that is already stored
 * (a kill between the save and clearing the draft) returns the stored row.
 */
export function saveSession(db: Db, draft: SessionDraftInput): WorkoutSessionRow {
  const existing = db.select().from(workoutSessions).where(eq(workoutSessions.clientId, draft.clientId)).get();
  if (existing) return existing;
  const input = WorkoutSessionInput.parse({
    ...draft,
    planWeek: weekOf(draft.sequenceNo).planWeek,
    notes: draft.notes ?? null,
  });
  const payload: Record<string, unknown> = { ...input, notes: input.notes ?? null, endedAt: input.endedAt ?? null };
  // A session with no gym keeps the phase 1 body: gymId is sent only when there is one.
  if (payload.gymId == null) delete payload.gymId;
  const issues = validateInput('workout_sessions', payload, 'create');
  if (issues && issues.length > 0) throw new ApiError('invalid', { message: 'Invalid workout session', issues });
  db.transaction((tx) => {
    enqueueInTx(tx as unknown as Db, { entity: 'workout_sessions', clientId: input.clientId, op: 'create', payload });
  });
  emitEnqueued();
  emitSessionsChanged();
  return db.select().from(workoutSessions).where(eq(workoutSessions.clientId, input.clientId)).get()!;
}

/** Tell the Move summary that sessions changed (sync calls it after a pull). */
export function notifySessionsChanged(): void {
  emitSessionsChanged();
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

/**
 * The next session's sequence number (1 for the first): the highest sequenceNo among
 * live strength sessions, plus one. Pulled sessions from other devices count the same
 * as local ones, so the plan carries across devices. Only strength sessions advance
 * the sequence (gym vectors, A1): a session counts when it has at least one DONE working
 * (non-warm-up) set, so finishing with nothing ticked doesn't advance the plan. sequenceNo is not unique (the server doesn't enforce it); two
 * devices that both logged session N offline simply continue from N + 1.
 */
export function nextSequenceNo(db: Db): number {
  const [row] = db
    .select({ n: max(workoutSessions.sequenceNo) })
    .from(workoutSessions)
    .where(
      and(
        isNull(workoutSessions.deletedAt),
        sql`exists (select 1 from json_each(${workoutSessions.sets}) where coalesce(json_extract(value, '$.warmup'), 0) = 0 and json_extract(value, '$.done') = 1)`,
      ),
    )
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
