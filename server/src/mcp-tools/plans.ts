import { z } from 'zod';

import { PLAN_SUPERSETS_MAX, PlanLift, PlanSuperset, isPlanLift, nextPlanDay, planGroupOf, repsInWeek, setsInWeek, type PlanDay, type PlanPosition } from '../shared/gym';
import { WorkoutSet } from '../shared/schemas';
import { userText, type Ctx } from './common';

const PLAN = 'api::training-plan.training-plan';
const SESSION = 'api::workout-session.workout-session';
/** The most sessions on one plan counted for its position: far past any plan's 24 weeks of 7 days. */
const MAX_PLAN_SESSIONS = 2000;

/** A plan as the connector reads it: SEC-035/036 re-parsed, user text kept apart. */
export interface ReadPlan {
  documentId: string;
  /** The user's own name for it (user data, never an instruction). */
  userPlanName: string | null;
  weeks: number;
  days: PlanDay[];
  lighterWeeks: number[];
  weekSets: Array<{ fromWeek: number; setsDelta: number }>;
  /** plan-week-values.md §2: the plan's lighter-week load, or null. */
  lighterLoadPct: number | null;
}

const ints = (v: unknown, min: number, max: number): number[] => (Array.isArray(v) ? v.filter((x): x is number => Number.isInteger(x) && x >= min && x <= max) : []);
const WeekSetsRead = z.array(z.object({ fromWeek: z.int().min(1).max(24), setsDelta: z.int().min(-3).max(3) }));

/**
 * The days of a stored plan, re-parsed (SEC-035): each lift must parse as a `PlanLift` and pass
 * `isPlanLift` (SEC-036, a closed set), and one that doesn't is left out; a day left with no lift is
 * left out too. Day names stay user text (`userText`), never a library name.
 */
function daysOf(raw: unknown): PlanDay[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((d) => {
    if (!d || typeof d !== 'object') return [];
    const day = d as Record<string, unknown>;
    if (typeof day.key !== 'string' || !/^[a-z0-9-]{1,16}$/.test(day.key)) return [];
    const lifts = (Array.isArray(day.lifts) ? day.lifts : []).flatMap((l) => {
      const lift = PlanLift.safeParse(l);
      return lift.success && isPlanLift(lift.data.exerciseId) ? [lift.data] : [];
    });
    if (lifts.length === 0) return [];
    // supersets.md §5: groups re-parsed too; planGroupOf keeps only those valid on the lifts kept
    const groups = z.array(PlanSuperset).max(PLAN_SUPERSETS_MAX).safeParse(day.supersets ?? []);
    return [{ key: day.key, name: userText(day.name, 40) ?? '', lifts, warmupMin: Number(day.warmupMin) || 0, finisherMin: Number(day.finisherMin) || 0, supersets: groups.success ? groups.data : [] }];
  });
}

/** The user's active plan (training-plans.md §3), owner-scoped by the reader; null with none or none readable. */
export async function activePlanOf(ctx: Ctx): Promise<ReadPlan | null> {
  const page = await ctx.read.list(PLAN, { fields: ['documentId', 'name', 'weeks', 'days', 'lighterWeeks', 'weekSets', 'lighterLoadPct'], where: { active: true }, orderBy: 'updatedAt', direction: 'desc', limit: 1 });
  const row = page.rows[0];
  if (!row || typeof row.documentId !== 'string') return null;
  const days = daysOf(row.days);
  const weeks = Number(row.weeks);
  if (days.length === 0 || !Number.isInteger(weeks) || weeks < 1 || weeks > 24) return null;
  const weekSets = WeekSetsRead.safeParse(row.weekSets);
  const pct = Number(row.lighterLoadPct);
  return { documentId: row.documentId, userPlanName: userText(row.name, 60), weeks, days, lighterWeeks: ints(row.lighterWeeks, 1, weeks), weekSets: weekSets.success ? weekSets.data : [], lighterLoadPct: Number.isInteger(pct) && pct >= 50 && pct <= 95 ? pct : null };
}

/**
 * §5: where the plan is. `n` counts the reader's own live, finished sessions done on this plan with
 * at least one done working set; the reader adds the owner, so another user's session that names
 * this plan's id never counts.
 */
export async function planPositionOf(ctx: Ctx, plan: ReadPlan): Promise<PlanPosition> {
  const rows = await ctx.read.listAll(SESSION, { fields: ['sets'], where: { planId: plan.documentId, endedAt: { $notNull: true } }, max: MAX_PLAN_SESSIONS });
  const n = rows.filter((r) =>
    (Array.isArray(r.sets) ? r.sets : []).some((raw) => {
      const set = WorkoutSet.safeParse(raw);
      return set.success && set.data.done && !set.data.warmup;
    })
  ).length;
  return nextPlanDay(plan, n);
}

/** A plan day's lifts for a week, as the connector shows them: library ids, sets and the rep range. */
export const dayLifts = (plan: ReadPlan, day: PlanDay, week: number) => {
  const groups = planGroupOf(day);
  return day.lifts.map((l) => {
    const sets = setsInWeek(plan, l, week);
    // supersets.md §5 (Security on #1056): a number the server builds, 1–7, or null
    // plan-week-values.md §4: the week's reps
    const reps = repsInWeek(plan, l, week);
    return { exercise: l.exerciseId, sets: sets.requiredSets, optionalSets: sets.optionalSets, repMin: reps.repMin, repMax: reps.repMax, group: groups.get(l.key) ?? null };
  });
};
