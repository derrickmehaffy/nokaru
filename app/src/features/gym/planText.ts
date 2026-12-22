/**
 * The words of the read-only plan view (training-plans.md §2, §2a): one plan lift in one week. Only
 * numbers and library names go into copy strings; plan and day names never do (they're the user's
 * own text and are shown in their own Text).
 */
import { repsInWeek, setsInWeek, type PlanLift } from '@nokaru/shared';

import { serverHasPlanWeekReps } from '@/features/appConfig/appConfig';

import { fmt, plural } from './copy';
import { liftName } from './library';
import type { RunnablePlan } from './trainingPlans';

/** Rest as the plan view shows it: "45 s", "1 min", "1:30". */
export function restText(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return r === 0 ? `${m} min` : `${m}:${String(r).padStart(2, '0')}`;
}

/** "8–12 reps", or "10 reps" when the range is one number. */
export function repsText(min: number, max: number): string {
  return min === max ? fmt('plans.repsOne', { n: min }) : fmt('plans.reps', { min, max });
}

export interface PlanLiftLine {
  key: string;
  /** The library's name for the lift (a slot, a swap or a catalogue lift). */
  name: string;
  /** "3 sets + 1 optional · 8–12 reps · 1:30 rest". */
  detail: string;
  requiredSets: number;
  optionalSets: number;
}

/**
 * One plan lift in a week: its library name and its sets (§2a, scheduled lighter weeks included), reps
 * and rest. The reps are the week's (`repsInWeek`, plan-week-values.md §1) while the server announces
 * `planWeekReps`, as the session card takes them at Start (draftPlanOf); else the lift's own range.
 */
export function planLiftLine(
  plan: Pick<RunnablePlan, 'weeks' | 'weekSets' | 'lighterWeeks'>,
  lift: PlanLift,
  week: number,
  weekReps: boolean = serverHasPlanWeekReps(),
): PlanLiftLine {
  const s = setsInWeek(plan, lift, week);
  const reps = weekReps ? repsInWeek(plan, lift, week) : { repMin: lift.repMin, repMax: lift.repMax };
  const sets = fmt('plans.sets', { n: s.requiredSets, setsWord: plural(s.requiredSets, 'set', 'sets') });
  const withOptional = s.optionalSets > 0 ? `${sets} ${fmt('plans.optional', { n: s.optionalSets })}` : sets;
  const detail = [withOptional, repsText(reps.repMin, reps.repMax), fmt('plans.rest', { rest: restText(lift.restSec) })].join(' · ');
  return { key: lift.key, name: liftName(lift.exerciseId), detail, requiredSets: s.requiredSets, optionalSets: s.optionalSets };
}

/** Whether `week` (clamped to the plan, §2a step 0) is a scheduled lighter week. */
export function isLighterWeek(plan: Pick<RunnablePlan, 'weeks' | 'lighterWeeks'>, week: number): boolean {
  return plan.lighterWeeks.includes(Math.min(Math.max(1, week), plan.weeks));
}
