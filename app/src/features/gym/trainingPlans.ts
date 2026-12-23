/**
 * Custom training plans on the phone (docs/contracts/training-plans.md): the web and the phone's
 * editor (planEditor.ts, §7a) build and edit them; the phone runs the active one from the next Start
 * and switches which one is active. The plan library (planLibrary.ts) starts one from a template,
 * unedited.
 *
 * - Only while the server announces `trainingPlans` (§7). Off, there is no active plan: the built-in
 *   plan runs exactly as before.
 * - A row is run only once the shared schemas accept its content (runnablePlan). One this build
 *   can't read is listed but never run, so a newer web's plan can't break the gym day.
 * - One active plan: the server keeps at most one (§3). Between a switch here and the next pull two
 *   rows can both say active; the latest `updatedAt` wins, which is the switch just made (the outbox
 *   stamps the row it updates).
 * - The plan's position (§5): `n` is the owner's live, finished sessions on that plan with a done
 *   working set. Every session on this phone is the owner's, pulled or local, so no other check is
 *   needed here (the server filters by owner first).
 */
import { and, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { nextPlanDay, TrainingPlanFieldsSchema, type PlanDay, type PlanPosition } from '@nokaru/shared';

import { ApiError } from '@/api/client';
import type { Db } from '@/data/db';
import { validateInput } from '@/data/inputValidators';
import { useLive } from '@/data/live';
import { emitEnqueued, enqueueInTx } from '@/data/outbox';
import { serverHasTrainingPlans, useAppConfig } from '@/features/appConfig/appConfig';
import { strengthWhere } from './data';
import { workoutSessions } from './schema';
import { trainingPlans, type TrainingPlanRow } from './trainingPlansSchema';

export type { TrainingPlanRow } from './trainingPlansSchema';

/** A plan the phone can run: its content parsed with the shared schemas, and the server's ids. */
export interface RunnablePlan {
  clientId: string;
  /** The server's id: what a session's `planId` holds. */
  documentId: string;
  /** User-written: shown as text, never read as anything else. */
  name: string;
  revision: number;
  weeks: number;
  days: PlanDay[];
  lighterWeeks: number[];
  weekSets: { fromWeek: number; setsDelta: number }[];
  /** A suggestion only (0 = Sunday … 6 = Saturday, one per day), or null. */
  weekdays: number[] | null;
  /** plan-week-values.md §2: the plan's lighter-week load (50–95), or null (sets-only lighter weeks). */
  lighterLoadPct: number | null;
  updatedAt: string;
}

const PlanContent = TrainingPlanFieldsSchema.pick({ weeks: true, days: true, lighterWeeks: true, weekSets: true, weekdays: true, lighterLoadPct: true });

/**
 * The plan as the phone runs it, or null when it can't be run: no server id yet, a revision that
 * isn't a whole number from 1, or content the shared schemas refuse (a newer web's field, a lift
 * this build's library doesn't have).
 */
export function runnablePlan(row: TrainingPlanRow): RunnablePlan | null {
  if (row.deletedAt !== null || !row.documentId || !Number.isInteger(row.revision) || row.revision < 1) return null;
  const parsed = PlanContent.safeParse({ weeks: row.weeks, days: row.days, lighterWeeks: row.lighterWeeks, weekSets: row.weekSets, weekdays: row.weekdays ?? null, lighterLoadPct: row.lighterLoadPct ?? null });
  if (!parsed.success) return null;
  const c = parsed.data;
  return {
    clientId: row.clientId,
    documentId: row.documentId,
    name: row.name,
    revision: row.revision,
    weeks: c.weeks,
    days: c.days,
    lighterWeeks: c.lighterWeeks,
    weekSets: c.weekSets,
    weekdays: c.weekdays ?? null,
    lighterLoadPct: c.lighterLoadPct ?? null,
    updatedAt: row.updatedAt,
  };
}

/** Every live plan row, by name, then clientId (stable). */
export function planRowsAll(db: Db): TrainingPlanRow[] {
  return db
    .select()
    .from(trainingPlans)
    .where(isNull(trainingPlans.deletedAt))
    .orderBy(sql`${trainingPlans.name} collate nocase`, trainingPlans.clientId)
    .all();
}

/** The live row that is active (the latest `updatedAt` if two say so), or null. Ignores the flag. */
export function activePlanRow(db: Db): TrainingPlanRow | null {
  return (
    db
      .select()
      .from(trainingPlans)
      .where(and(isNull(trainingPlans.deletedAt), eq(trainingPlans.active, true)))
      .orderBy(desc(trainingPlans.updatedAt), desc(trainingPlans.clientId))
      .get() ?? null
  );
}

/**
 * The plan the next Start runs: the active one, when the server announces `trainingPlans` and the
 * plan can be run. Null: the built-in plan.
 */
export function activePlan(db: Db): RunnablePlan | null {
  if (!serverHasTrainingPlans()) return null;
  const row = activePlanRow(db);
  return row ? runnablePlan(row) : null;
}

/**
 * §5 `n`: the live, finished sessions done on the plan (`planId` = its documentId) with at least one
 * done working set. A repeat of a plan session has no planId, so it never counts.
 */
export function planSessionsDone(db: Db, documentId: string): number {
  const [row] = db
    .select({ n: sql<number>`count(*)` })
    .from(workoutSessions)
    .where(and(strengthWhere, eq(workoutSessions.planId, documentId), isNotNull(workoutSessions.endedAt)))
    .all();
  return Number(row?.n ?? 0);
}

/** Where the plan is: the next day to do and its week (§5 nextPlanDay), and `n`. */
export function planPosition(db: Db, plan: RunnablePlan): PlanPosition & { done: number } {
  const done = planSessionsDone(db, plan.documentId);
  return { ...nextPlanDay(plan, done), done };
}

/**
 * Switches the active plan: `clientId` becomes active (the server turns the others off in the same
 * write, §3), or with null every active plan is turned off and the built-in plan runs. Applies from
 * the next Start: an open session keeps what it started with (§7). Only while the server announces
 * `trainingPlans`; a plan that isn't live, or has no server id yet, isn't switched to.
 */
export function setActivePlan(db: Db, clientId: string | null): void {
  if (!serverHasTrainingPlans()) return;
  const live = planRowsAll(db);
  const ops: { clientId: string; active: boolean }[] = [];
  if (clientId === null) {
    for (const r of live) if (r.active) ops.push({ clientId: r.clientId, active: false });
  } else {
    const target = live.find((r) => r.clientId === clientId);
    if (!target?.documentId) return;
    // Already the one in effect: nothing to send
    if (activePlanRow(db)?.clientId === clientId) return;
    ops.push({ clientId, active: true });
  }
  if (ops.length === 0) return;
  for (const o of ops) {
    const issues = validateInput('training_plans', { active: o.active }, 'update');
    if (issues && issues.length > 0) throw new ApiError('invalid', { message: 'Invalid training_plans update', issues });
  }
  db.transaction((tx) => {
    for (const o of ops) enqueueInTx(tx as unknown as Db, { entity: 'training_plans', clientId: o.clientId, op: 'update', payload: { active: o.active } });
  });
  emitEnqueued();
}

/** Every live plan with whether it can be run, re-read whenever plans change: the plan view. */
export function useTrainingPlans(db: Db): { row: TrainingPlanRow; plan: RunnablePlan | null }[] {
  return useLive(() => planRowsAll(db).map((row) => ({ row, plan: runnablePlan(row) })), [db], ['training_plans']);
}

/**
 * The plan the next Start runs and where it is, re-read when plans or sessions change. Null: the
 * built-in plan (no active plan, one that can't be run, or a server without `trainingPlans`).
 */
export function useActivePlan(db: Db): { plan: RunnablePlan; position: PlanPosition & { done: number } } | null {
  const on = useAppConfig((s) => s.trainingPlans);
  return useLive(
    () => {
      const plan = on ? activePlan(db) : null;
      return plan ? { plan, position: planPosition(db, plan) } : null;
    },
    [db, on],
    ['training_plans', 'workout_sessions'],
  );
}

const DaysSchema = TrainingPlanFieldsSchema.shape.days;

/**
 * A saved session's plan day as this phone knows it (training-plans.md §5): the plan by the session's
 * `planId` (its documentId), a removed plan included, then its day by `planDay`. Null when the session
 * isn't a custom-plan one, the plan isn't on this phone, or its content can't be read. The plan may
 * have been edited since; a day key is stable (§5), so the name and lifts are the day's as it is now.
 */
export function savedPlanDay(db: Db, row: { planId?: string | null; planDay?: string | null }): PlanDay | null {
  if (!row.planId || !row.planDay) return null;
  const plan = db.select({ days: trainingPlans.days }).from(trainingPlans).where(eq(trainingPlans.documentId, row.planId)).get();
  if (!plan) return null;
  const days = DaysSchema.safeParse(plan.days);
  return days.success ? (days.data.find((d) => d.key === row.planDay) ?? null) : null;
}
