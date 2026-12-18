/**
 * The session review's "Next time" line per exercise: what progression suggests after this
 * session, read-only. The same rule and words as the gym day's card (progress.ts): this session's
 * sets for the exercise are "last time", and the most recent earlier session with that exercise
 * gives the earlier top (the back-off rule). A swap has its own history (keyed by the swap).
 */
import { and, isNull, sql } from 'drizzle-orm';
import { exerciseLoad, topWorkingWeight, type PlanDay } from '@nokaru/shared';

import type { Db } from '@/data/db';
import type { LastWeight } from './data';
import { hintFor, nextTimeText, type HintOpts } from './progress';
import { workoutSessions, type WorkoutSessionRow, type WorkoutSet } from './schema';

type Row = Pick<WorkoutSessionRow, 'clientId' | 'startedAt' | 'sequenceNo' | 'sets'>;

const byVariant = (sets: readonly WorkoutSet[]) => {
  const m = new Map<string, WorkoutSet[]>();
  for (const s of sets) {
    const key = s.swapId ?? s.exerciseId;
    m.set(key, [...(m.get(key) ?? []), s]);
  }
  return m;
};

/** A lift's line, written ("95 lb") and spoken ("95 pounds"). */
export interface NextTimeLine {
  text: string;
  spoken: string;
}

/** Per exercise done in `session` (the swap when swapped), its "Next time" line. No line without a done working set. */
export function nextTimeLines(session: Row, others: readonly Row[], planDay: Pick<PlanDay, 'lifts'> | null = null): Map<string, NextTimeLine> {
  const earlier = others
    .filter((o) => o.clientId !== session.clientId && (o.startedAt < session.startedAt || (o.startedAt === session.startedAt && o.sequenceNo < session.sequenceNo)))
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt) || b.sequenceNo - a.sequenceNo);
  const out = new Map<string, NextTimeLine>();
  for (const [variant, sets] of byVariant(session.sets ?? [])) {
    const load = exerciseLoad(variant);
    const top = topWorkingWeight(sets, load);
    if (!top) continue;
    let previousTop: LastWeight['previousTop'] = null;
    for (const o of earlier) {
      const theirs = byVariant(o.sets ?? []).get(variant);
      const t = theirs ? topWorkingWeight(theirs, load) : null;
      if (t) {
        previousTop = t;
        break;
      }
    }
    const working = sets.filter((s) => s.done && !s.warmup).sort((a, b) => a.setIndex - b.setIndex);
    const last: LastWeight = { weight: top.weight, unit: top.unit, reps: working.map((s) => s.reps), sequenceNo: session.sequenceNo, sets, previousTop };
    // A custom plan session's lift (savedPlanDay): its plan lift's rep range and progression (training-plans.md §6)
    const lift = planDay?.lifts.find((l) => l.exerciseId === sets[0]?.exerciseId);
    const opts: HintOpts = lift ? { repRange: { min: lift.repMin, max: lift.repMax }, progression: lift.progression } : {};
    if (opts.progression === 'none') continue;
    const hint = hintFor(last, variant, opts);
    if (hint.type === 'firstTime') continue;
    out.set(variant, { text: nextTimeText(hint, variant), spoken: nextTimeText(hint, variant, true) });
  }
  return out;
}

/** Every live strength session (for the earlier tops). */
export function strengthRows(db: Db): Row[] {
  return db
    .select({ clientId: workoutSessions.clientId, startedAt: workoutSessions.startedAt, sequenceNo: workoutSessions.sequenceNo, sets: workoutSessions.sets })
    .from(workoutSessions)
    .where(and(isNull(workoutSessions.deletedAt), sql`json_array_length(${workoutSessions.sets}) > 0`))
    .all();
}
