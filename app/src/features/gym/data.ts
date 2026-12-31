/**
 * Gym data helpers over the local SQLite db. Every save is the local row plus a
 * `workout_sessions` create in the outbox, in one transaction (docs/contracts/gym.md).
 */
import { useSyncExternalStore } from 'react';
import { and, desc, eq, isNull, max, sql } from 'drizzle-orm';

import { exerciseLoad, highestPlanSequenceNo, topWorkingWeight, weekOf, type CardioSpeedUnit, type SessionSuperset, type SlotOutcome, type WeightUnit } from '@nokaru/shared';

import { ApiError } from '@/api/client';
import type { Db } from '@/data/db';
import { validateInput } from '@/data/inputValidators';
import { serverHasGymRepeats } from '@/features/appConfig/appConfig';
import { emitEnqueued, enqueueInTx } from '@/data/outbox';
import { gyms } from '@/features/gyms/schema';
import { markMineToWrite } from '@/features/health/gymWrite/store';
import { atGymWhere, nokaruFirst, type GymKey } from './lastUsed';
import { isProgressSet } from './setCount';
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
  /** A done set may carry `doneAt` and a timed cardio block `startedAt` (ISO with offset); never null from the app. */
  sets: WorkoutSet[];
  cardio: WorkoutCardio[];
  notes?: string | null;
  /**
   * The gym it was at: a gym's clientId (or documentId). Flush sends the documentId,
   * waiting behind the gym's create while it is queued (src/data/refs.ts).
   */
  gymId?: string | null;
  /**
   * A repeat ("Do this again", gym-repeats.md §1): the clientId of the saved session it repeats.
   * Absent on a plan session. Stored on this phone always; sent only with `gymRepeats` (sync.ts).
   */
  repeatOf?: string;
  /**
   * The added lifts' outcomes (lift library, gym.md "Added lifts in `slots`"); absent with none, so
   * a plan-only session keeps its old body. Not stored on this phone: a pull never asks for it, and
   * a later edit's PUT leaves it out, which keeps it on the server.
   */
  slots?: SlotOutcome[];
  /**
   * A custom training plan's session (training-plans.md §5): the plan's documentId, the day's key,
   * the plan's revision and week, all four or none. Absent on a built-in plan session. Stored on this
   * phone always; sent only with `trainingPlans` (sync.ts FLAGGED_FIELDS).
   */
  planId?: string;
  planDay?: string;
  planRevision?: number;
  planWeekNo?: number;
  /** supersets.md §3 (#956): the groups done this session, pruned to done lifts; absent with none. Sent only with `supersets` (sync.ts). */
  supersets?: SessionSuperset[];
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
  // A plan session keeps its body too: no repeat or routine keys, not even null.
  for (const k of ['repeatOf', 'routineId', 'routineName', 'planId', 'planDay', 'planRevision', 'planWeekNo', 'supersets'] as const) if (payload[k] == null) delete payload[k];
  const issues = validateInput('workout_sessions', payload, 'create');
  if (issues && issues.length > 0) throw new ApiError('invalid', { message: 'Invalid workout session', issues });
  db.transaction((tx) => {
    enqueueInTx(tx as unknown as Db, { entity: 'workout_sessions', clientId: input.clientId, op: 'create', payload });
  });
  // Created here, so this device is the one that writes it to Health Connect (gym.md), if the
  // setting is on and was on when the session started
  markMineToWrite(input.clientId, input.startedAt);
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
    .orderBy(nokaruFirst, desc(workoutSessions.sequenceNo), desc(workoutSessions.startedAt))
    .limit(limit)
    .all();
}

/** A strength session: at least one DONE working (non-warm-up) set (gym vectors, A1). */
export const strengthWhere = and(
  isNull(workoutSessions.deletedAt),
  sql`exists (select 1 from json_each(${workoutSessions.sets}) where coalesce(json_extract(value, '$.warmup'), 0) = 0 and json_extract(value, '$.done') = 1)`,
);

/**
 * The next session's sequence number (1 for the first): the highest sequenceNo among
 * live strength sessions, plus one. Pulled sessions from other devices count the same
 * as local ones, so the plan carries across devices. Only strength sessions advance
 * the sequence (gym vectors, A1): a session counts when it has at least one DONE working
 * (non-warm-up) set, so finishing with nothing ticked doesn't advance the plan. sequenceNo is not unique (the server doesn't enforce it); two
 * devices that both logged session N offline simply continue from N + 1.
 *
 * With the server's `gymRepeats` (gym-repeats.md §2), only plan sessions count (shared
 * highestPlanSequenceNo): a repeat, routine or custom-plan session (training-plans.md §5) never
 * advances the built-in plan, even if one were ever numbered above the plan. Without it, phase 1's rule: every strength session counts, and a
 * repeat (which reuses the highest number) gives the same answer.
 */
export function nextSequenceNo(db: Db): number {
  if (serverHasGymRepeats()) {
    const rows = db
      .select({ sequenceNo: workoutSessions.sequenceNo, repeatOf: workoutSessions.repeatOf, routineId: workoutSessions.routineId, planId: workoutSessions.planId })
      .from(workoutSessions)
      .where(and(strengthWhere, isNull(workoutSessions.importedFrom)))
      .all();
    return highestPlanSequenceNo(rows) + 1;
  }
  // An import (sequenceNo 1, a placeholder) never counts toward the plan (#955)
  const [row] = db.select({ n: max(workoutSessions.sequenceNo) }).from(workoutSessions).where(and(strengthWhere, isNull(workoutSessions.importedFrom))).all();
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
  /**
   * That session's custom plan week (`planWeekNo`), or null (the built-in plan, a repeat, an import):
   * the block-change rule reads the range it was done under (plan-week-values.md §2a, #1003).
   */
  planWeekNo?: number | null;
}

/** A session with sets (not a bonus walk). */
export const hasSets = sql`json_array_length(${workoutSessions.sets}) > 0`;

/** How far back lastWeights looks for a variant it hasn't found yet (sessions with sets). */
const LOOKBACK = 30;



/** Per variant, the last session's sets, plus `ref`: the gym that session was at (see refOf). */
type Found = LastWeight & { ref: string | null };

/**
 * Per variant: the newest of `rows` with a done working set. The key is the swap id for a
 * swapped set, otherwise the machine's exercise id, so each variant prefills from its own
 * history (A5). The weight is the top working weight (A7). `previousTop` is the top of the
 * next older session with one; with `refOf`, only an older session at the same gym counts.
 */
function collect(rows: WorkoutSessionRow[], refOf?: (s: WorkoutSessionRow) => string | null): Record<string, Found> {
  const out: Record<string, Found> = {};
  for (const s of rows) {
    const byVariant = new Map<string, WorkoutSet[]>();
    for (const set of s.sets) {
      const key = set.swapId ?? set.exerciseId;
      byVariant.set(key, [...(byVariant.get(key) ?? []), set]);
    }
    const ref = refOf ? refOf(s) : null;
    for (const [key, sets] of byVariant) {
      // The hardest completed working set: the heaviest, or the least help when assisted (#75).
      const top = topWorkingWeight(sets, exerciseLoad(key));
      if (!top) continue;
      const found = out[key];
      if (!found) {
        const working = sets.filter(isProgressSet).sort((a, b) => a.setIndex - b.setIndex);
        out[key] = {
          weight: top.weight,
          unit: top.unit,
          reps: working.map((x) => x.reps),
          sequenceNo: s.sequenceNo,
          sets,
          previousTop: null,
          planWeekNo: s.planWeekNo ?? null,
          ref,
        };
      } else if (found.previousTop === null && s.sequenceNo <= found.sequenceNo && (!refOf || ref === found.ref)) {
        // Rows are newest first (sequenceNo, then startedAt): a row after `found` with the same
        // number is an earlier session sharing it (a repeat, "Do this again"), so it counts too.
        found.previousTop = { weight: top.weight, unit: top.unit };
      }
    }
  }
  return out;
}

const plain = ({ ref: _ref, ...w }: Found): LastWeight => w;

/** Last time for one variant, by gym (brief §3.2, D8). */
export interface LastWeightAt {
  /** At this gym (the null gym included), when it has any. */
  here: LastWeight | null;
  /**
   * Only when `here` is null: the newest at any gym, and that gym (its clientId when this
   * device knows it, else the ref the session stored; null for the null gym).
   */
  elsewhere: (LastWeight & { gymRef: string | null }) | null;
}

/**
 * Per variant: its last session with a done working set (any gym). With `gym`, by gym:
 * the last sets at that gym when there are any, else the newest anywhere; each one's
 * previousTop comes from the same gym as its sets (the back-off rule).
 */
export function lastWeights(db: Db): Record<string, LastWeight>;
export function lastWeights(db: Db, opts: { gym: GymKey | null }): Record<string, LastWeightAt>;
export function lastWeights(db: Db, opts?: { gym: GymKey | null }): Record<string, LastWeight> | Record<string, LastWeightAt> {
  // Sessions with sets only: a run of bonus walks (no sets) never pushes lifts out of the lookback.
  const any = db
    .select()
    .from(workoutSessions)
    .where(and(isNull(workoutSessions.deletedAt), hasSets))
    .orderBy(nokaruFirst, desc(workoutSessions.sequenceNo), desc(workoutSessions.startedAt))
    .limit(LOOKBACK)
    .all();
  if (!opts) return Object.fromEntries(Object.entries(collect(any)).map(([k, v]) => [k, plain(v)]));
  const here = collect(
    db
      .select()
      .from(workoutSessions)
      .where(and(isNull(workoutSessions.deletedAt), hasSets, atGymWhere(opts.gym)))
      .orderBy(nokaruFirst, desc(workoutSessions.sequenceNo), desc(workoutSessions.startedAt))
      .limit(LOOKBACK)
      .all(),
  );
  // One gym can be named by its clientId or its documentId: compare by clientId.
  const byDoc = new Map<string, string>();
  for (const g of db.select({ c: gyms.clientId, d: gyms.documentId }).from(gyms).all()) if (g.d) byDoc.set(g.d, g.c);
  const refOf = (s: WorkoutSessionRow) => {
    const r = s.gymId ?? s.gymClientId ?? null;
    return r ? (byDoc.get(r) ?? r) : null;
  };
  const anywhere = collect(any, refOf);
  const out: Record<string, LastWeightAt> = {};
  for (const key of new Set([...Object.keys(here), ...Object.keys(anywhere)])) {
    const h = here[key];
    const e = anywhere[key];
    out[key] = h ? { here: plain(h), elsewhere: null } : { here: null, elsewhere: { ...plain(e), gymRef: e.ref } };
  }
  return out;
}

/** The sets a prefill or hint uses: here, else elsewhere (brief §3.2). */
export function nearestLast(at: Record<string, LastWeightAt>): Record<string, LastWeight> {
  const out: Record<string, LastWeight> = {};
  for (const [k, v] of Object.entries(at)) {
    const w = v.here ?? v.elsewhere;
    if (w) out[k] = w;
  }
  return out;
}

/**
 * The speed of the latest treadmill warm-up or finisher with one recorded (owner feedback
 * 2026-12-30: the walk's speed prefills from the last one, so nothing is typed mid-walk). The
 * newest of the last 30 live sessions, as the treadmill showed it; null when none has a speed.
 * Sessions from before this never recorded one, so they're simply skipped.
 *
 * `unit` is the unit the speed would be shown in now: a last speed saved in the other unit is
 * none (3.1 mph is no 3.1 km/h; Security on #1200). One saved with no unit (before `speedUnit`)
 * counts as the same.
 */
export function lastCardioSpeed(db: Db, unit: CardioSpeedUnit): number | null {
  const rows = db
    .select({ cardio: workoutSessions.cardio })
    .from(workoutSessions)
    .where(isNull(workoutSessions.deletedAt))
    .orderBy(desc(workoutSessions.startedAt))
    .limit(30)
    .all();
  for (const r of rows) {
    const blocks = Array.isArray(r.cardio) ? r.cardio : [];
    // The finisher is the later walk of the two
    for (const kind of ['finisher', 'warmup'] as const) {
      const b = blocks.find((c) => c && c.kind === kind && typeof c.speed === 'number' && Number.isFinite(c.speed));
      if (b) return b.speedUnit == null || b.speedUnit === unit ? b.speed! : null;
    }
  }
  return null;
}
