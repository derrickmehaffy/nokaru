/**
 * Training plans: the shared contract (docs/contracts/training-plans.md), from @nokaru/shared since
 * #833. The web keeps these local names so its pages don't change.
 */
export {
  isPlanLift,
  MAX_PLANS,
  nextPlanDay,
  PLAN_CONTENT_FIELDS as REVISION_FIELDS,
  PLAN_WARMUP_SETS,
  planIssues,
  PlanDay,
  PlanLift,
  setsInWeek,
  TrainingPlanPatch,
  type TrainingPlan,
} from '@nokaru/shared/gym/plans';
export { MAX_SETS_PER_LIFT } from '@nokaru/shared/gym/rules';
import type { z } from 'zod';
import { MAX_DAY_LIFTS, MAX_PLAN_DAYS, MAX_PLAN_WEEKS, TrainingPlanInput as Schema } from '@nokaru/shared/gym/plans';

/** The schema, and the parsed plan the web works with (defaults filled in: lighterWeeks, weekSets, active). */
export const TrainingPlanInput = Schema;
export type TrainingPlanInput = z.output<typeof Schema>;

export const MAX_DAYS = MAX_PLAN_DAYS;
export const MAX_LIFTS_PER_DAY = MAX_DAY_LIFTS;
export const MAX_WEEKS = MAX_PLAN_WEEKS;
