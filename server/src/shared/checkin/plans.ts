import { CHECKIN_CONSTANTS as C } from './constants';

export type PlanArea = 'logging' | 'protein' | 'steps' | 'workouts';
export type PlanStatus = 'pending' | 'active' | 'habit' | 'dropped' | 'removed';

/** An if-then plan. `kind: 'barrier'` is the barrier version offered after a No (A32). */
export type IfThenPlan = {
  id: number;
  area: PlanArea;
  kind: 'plan' | 'barrier';
  status: PlanStatus;
  /** The tracking week of Try it. */
  createdWeek: number;
  /** The week of the Yes. */
  stuckWeek?: number;
  /** The week it graduated (A28). */
  habitWeek?: number;
  droppedReason?: 'didntStick' | 'unanswered';
};

export type IfThenEvent =
  | { week: number; type: 'checkIn'; safetyMessage?: boolean }
  | { week: number; type: 'tryIt'; area: PlanArea; kind?: 'plan' | 'barrier' }
  | { week: number; type: 'stuckYes' | 'stuckNo' | 'remove'; id: number };

export type IfThenResult =
  | { askDidItStick: number[]; canSuggest: boolean; graduated: number[] }
  | { created: number }
  | { error: 'maxActive' | 'notFound' }
  | { habitFromWeek: number }
  | { offerBarrierFor: number }
  | Record<string, never>;

/** "Did it stick?" is asked at the 1st and 2nd check-in after Try it; the 3rd drops it (A27). */
const STICK_ASKS = 2;

/** Counted plans (pending and active) take one of the 3 slots (A29). */
export const isCounted = (p: IfThenPlan): boolean => p.status === 'pending' || p.status === 'active';

/**
 * One if-then event applied to the plan list; pure, the input list is never changed. Replaying
 * the events from `[]` rebuilds the list.
 * - `checkIn`: active plans 8 weeks after the Yes become habits and free their slot (A28, listed
 *   in `graduated`); a pending plan is asked "Did it stick?" at the 1st and 2nd check-in after Try
 *   it, and at the 3rd it's dropped quietly (`unanswered`, A27). `canSuggest` is false with 3
 *   counted plans (A29) or in a week with a safety message (A30); stick questions still show.
 * - `tryIt`: a new pending plan (or barrier version, A32), refused with `maxActive` at 3 counted.
 * - `stuckYes`: active from this week; `habitFromWeek` is when it graduates.
 * - `stuckNo`: dropped (`didntStick`); the app offers a barrier version (`offerBarrierFor`).
 * - `remove`: removed, freeing its slot at once.
 * A27 counts check-ins by week (one check-in a week), so the plan list is the only state.
 */
export function ifThenReduce(plans: IfThenPlan[], event: IfThenEvent): { plans: IfThenPlan[]; result: IfThenResult } {
  const { week } = event;
  switch (event.type) {
    case 'checkIn': {
      const graduated: number[] = [];
      const askDidItStick: number[] = [];
      const next = plans.map((p): IfThenPlan => {
        if (p.status === 'active' && p.stuckWeek !== undefined && week >= p.stuckWeek + C.habitWeeks) {
          graduated.push(p.id);
          return { ...p, status: 'habit', habitWeek: week };
        }
        if (p.status === 'pending' && week > p.createdWeek) {
          if (week - p.createdWeek > STICK_ASKS) return { ...p, status: 'dropped', droppedReason: 'unanswered' };
          askDidItStick.push(p.id);
        }
        return p;
      });
      const canSuggest = !event.safetyMessage && next.filter(isCounted).length < C.maxActivePlans;
      return { plans: next, result: { askDidItStick, canSuggest, graduated } };
    }
    case 'tryIt': {
      if (plans.filter(isCounted).length >= C.maxActivePlans) return { plans, result: { error: 'maxActive' } };
      const id = plans.reduce((m, p) => Math.max(m, p.id), 0) + 1;
      const plan: IfThenPlan = { id, area: event.area, kind: event.kind ?? 'plan', status: 'pending', createdWeek: week };
      return { plans: [...plans, plan], result: { created: id } };
    }
    default: {
      const target = plans.find((p) => p.id === event.id);
      if (!target || !isCounted(target)) return { plans, result: { error: 'notFound' } };
      const update = (patch: Partial<IfThenPlan>) => plans.map((p) => (p.id === event.id ? { ...p, ...patch } : p));
      if (event.type === 'stuckYes') {
        return { plans: update({ status: 'active', stuckWeek: week }), result: { habitFromWeek: week + C.habitWeeks } };
      }
      if (event.type === 'stuckNo') {
        return { plans: update({ status: 'dropped', droppedReason: 'didntStick' }), result: { offerBarrierFor: event.id } };
      }
      return { plans: update({ status: 'removed' }), result: {} };
    }
  }
}

export type SuggestionInput = {
  loggedDays: number;
  proteinDays: number;
  stepsAvg: number | null;
  /** `null` during the baseline weeks: no steps gap then. */
  stepsTarget: number | null;
  /** Whether a workout plan is active. */
  planActive: boolean;
  /** Strength sessions done this week (out of 3). */
  strengthDone: number;
  /** Areas that already have a counted plan. */
  activeAreas: PlanArea[];
};

/**
 * A31: the week's gaps, in priority order (logging: under 5 logged days; protein: under 4 protein
 * days; steps: the average under the target, never in the baseline weeks; workouts: under 3 of 3
 * sessions while a plan is active), and the suggestion `area`: the first gap without a counted
 * plan, or `null`. Whether a suggestion shows at all is `canSuggest` from `ifThenReduce`.
 */
export function suggestionArea(input: SuggestionInput): { area: PlanArea | null; gaps: PlanArea[] } {
  const gaps: PlanArea[] = [];
  if (input.loggedDays < C.minLoggedDaysPerWeek) gaps.push('logging');
  if (input.proteinDays < 4) gaps.push('protein');
  if (input.stepsTarget !== null && input.stepsAvg !== null && input.stepsAvg < input.stepsTarget) gaps.push('steps');
  if (input.planActive && input.strengthDone < 3) gaps.push('workouts');
  return { area: gaps.find((g) => !input.activeAreas.includes(g)) ?? null, gaps };
}
