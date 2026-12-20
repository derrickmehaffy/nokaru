import type { FormulaBasis } from '../targets';
import { CHECKIN_CONSTANTS as C, roundToStep } from './constants';
import type { ContextTag } from './context-tag';

/** The rate facts the check-in reads: a `lossRateExact` result, or just its status and rates. */
export type CheckInRate = {
  status: 'ok' | 'tooEarly' | 'notEnoughData';
  lossPctPerWeek?: number;
  lossKgPerWeek?: number;
};

export type CheckInDecisionInput = {
  completeWeeks: number;
  /** The check-in's tracking day. */
  asOfDay: number;
  /** The first tracking day of the rate window. */
  windowFromDay: number;
  formulaBasis: FormulaBasis;
  /** The current daily calorie target. */
  target: number;
  tdee: number;
  /** The current steps target; `null` while there's none yet. */
  stepsTarget: number | null;
  medicationMode: boolean;
  /** Logged days (a day off counts, A15) in each window week. */
  loggedDaysPerWeek: number[];
  /** A16: the 7-day average over logged, non-day-off days; `null` with fewer than 3 such days. */
  last7AvgKcal: number | null;
  prev7AvgKcal: number | null;
  rate: CheckInRate;
  /** The tracking day of the last accepted target change, if any. */
  lastTargetChangeDay: number | null;
  /** The tracking day of the last declined offer, if any. */
  lastDeclineDay: number | null;
  /**
   * A33: this check-in's steps ramp action (the `stepRamp` result's `action`). Steps are offered
   * only when it is `'hold'`. Optional for older callers: left out, no steps option is offered.
   */
  stepRampAction?: 'raise' | 'hold' | 'offerStepBack';
  /**
   * A33: the day-weighted 2-week steps average (the `stepRamp` result's `twoWeekAvg`), or `null`.
   * Steps are offered only when it is at least `stepsTarget`. Left out or `null`: no steps option.
   */
  stepsTwoWeekAvg?: number | null;
  /**
   * The goal weight and the current weight trend, in kg (Research #525, A1): with the trend at or
   * below the goal, a slow or gaining week offers no cut. Optional for older callers: left out, the
   * check-in behaves as before.
   */
  goalWeightKg?: number | null;
  trendKg?: number | null;
  /**
   * Day tags (day-tags.md §3): the water-shift tag that holds this check-in's slow offer, from
   * `contextTagFor`. Optional for older callers: left out or `null`, no tag holds anything.
   */
  contextTag?: ContextTag | null;
};

export type SafetyMessage =
  | { key: 'safety.fast'; offer: { kind: 'increaseKcal'; newTarget: number } }
  | { key: 'safety.fast.med' | 'safety.doctor' | 'safety.doctor.med' | 'safety.lowWeek' | 'safety.lowIntake.doctor' };

export type OfferOption =
  | { kind: 'decreaseKcal'; newTarget: number; delta: number }
  | { kind: 'increaseSteps'; newStepsTarget: number; delta: number };

export type NoOfferReason =
  | 'tooEarly'
  | 'notEnoughData'
  | 'safetyFirst'
  | 'notEnoughLogging'
  | 'changeTooRecent'
  | 'declinedRecently'
  | 'onTrack'
  | 'atGoal'
  | 'noOptionLeft'
  | 'contextTag';

export type CheckInDecision = {
  messages: SafetyMessage[];
  offer: { key: 'offer.slow'; options: OfferOption[] } | null;
  noOfferReason: NoOfferReason | null;
};

/**
 * The safety messages, always first and in this order:
 * - **fast**: `lossPctPerWeek > 1.0` → `safety.fast` with +200 kcal, capped at TDEE rounded to 10
 *   (A10); in medication mode `safety.fast.med` and no offer (A13);
 * - **doctor**: `lossPctPerWeek > 1.5` **or** `lossKgPerWeek > 1.5` (A8: the 3-week slope at this
 *   check-in is "for 3 weeks"), `safety.doctor.med` in medication mode;
 * - **low intake**: this week's average under 1,200 → `safety.lowWeek`; last week's too →
 *   `safety.lowIntake.doctor` (A16: any week, any basis, `null` averages never fire).
 * A7: the rate rules need an `ok` rate, so they first run at the week-4 check-in.
 */
function safetyMessages(input: CheckInDecisionInput): { messages: SafetyMessage[]; fast: boolean } {
  const messages: SafetyMessage[] = [];
  const { rate, medicationMode } = input;
  let fast = false;
  if (rate.status === 'ok') {
    const pct = rate.lossPctPerWeek ?? 0;
    const kg = rate.lossKgPerWeek ?? 0;
    if (pct > C.fastPct) {
      fast = true;
      if (medicationMode) messages.push({ key: 'safety.fast.med' });
      else {
        const newTarget = Math.min(input.target + C.fastKcalDelta, roundToStep(input.tdee, 10));
        messages.push({ key: 'safety.fast', offer: { kind: 'increaseKcal', newTarget } });
      }
    }
    if (pct > C.doctorPct || kg > C.doctorKg) messages.push({ key: medicationMode ? 'safety.doctor.med' : 'safety.doctor' });
  }
  const low = (avg: number | null) => avg !== null && avg < C.lowIntakeKcal;
  if (low(input.last7AvgKcal)) {
    messages.push({ key: 'safety.lowWeek' });
    if (low(input.prev7AvgKcal)) messages.push({ key: 'safety.lowIntake.doctor' });
  }
  return { messages, fast };
}

/**
 * The slow offer's options (up to 2):
 * - `decreaseKcal`: `max(target − 150, floor)`; A11: within 150 of the floor it's clamped to it,
 *   at the floor it's left out; A13: never in medication mode;
 * - `increaseSteps`: steps target + 3,000, up to 15,000 (A12: past the 8,000 ramp cap is fine);
 *   A33: only when this check-in's ramp holds (no raise, no step back) and the 2-week average is
 *   at or above the current steps target. A caller that passes neither gets no steps option.
 */
function slowOptions(input: CheckInDecisionInput): OfferOption[] {
  const options: OfferOption[] = [];
  const floor = C.calorieFloor[input.formulaBasis];
  if (!input.medicationMode && input.target > floor) {
    const newTarget = Math.max(input.target + C.slowKcalDelta, floor);
    options.push({ kind: 'decreaseKcal', newTarget, delta: newTarget - input.target });
  }
  const stepsHolding =
    input.stepRampAction === 'hold' &&
    typeof input.stepsTwoWeekAvg === 'number' &&
    input.stepsTarget !== null &&
    input.stepsTwoWeekAvg >= input.stepsTarget;
  if (stepsHolding && input.stepsTarget !== null && input.stepsTarget < C.stepsOfferMax) {
    const newStepsTarget = Math.min(input.stepsTarget + C.slowStepsDelta, C.stepsOfferMax);
    options.push({ kind: 'increaseSteps', newStepsTarget, delta: newStepsTarget - input.stepsTarget });
  }
  return options;
}

/**
 * The weekly check-in: safety messages first, then the adaptive offer. The first matching reason
 * is the `noOfferReason`:
 * 1. `tooEarly` / `notEnoughData`: the rate isn't `ok`;
 * 2. `safetyFirst`: A9, a fast-loss message showed;
 * 3. `notEnoughLogging`: A15, a window week has fewer than 5 logged days (a day off counts);
 * 4. `changeTooRecent`: A14, the window doesn't start after the last accepted change;
 * 5. `declinedRecently`: A14, declined under 14 days ago (Later needs no state);
 * 6. `onTrack`: `lossPctPerWeek ≥ 0.25`;
 * 7. `atGoal` (Research #525, A1): the trend is at or below the goal weight, so a slow or gaining
 *    week never offers eating less or more steps. The safety messages above still run;
 * 8. `noOptionLeft`: slow (gaining included), but no option remains;
 * 9. `contextTag` (day-tags.md §3): a water-shift tag holds the offer that would be made. It only
 *    ever replaces an offer: the safety messages and every reason above still win;
 * 10. otherwise → `offer.slow`.
 * Pass the unrounded rate (`lossRateExact`): thresholds compare raw values (A5).
 */
export function checkInDecision(input: CheckInDecisionInput): CheckInDecision {
  const { messages, fast } = safetyMessages(input);
  const none = (noOfferReason: NoOfferReason): CheckInDecision => ({ messages, offer: null, noOfferReason });

  const { rate } = input;
  if (rate.status !== 'ok') return none(rate.status);
  if (fast) return none('safetyFirst');
  if (input.loggedDaysPerWeek.some((d) => d < C.minLoggedDaysPerWeek)) return none('notEnoughLogging');
  if (input.lastTargetChangeDay !== null && input.windowFromDay <= input.lastTargetChangeDay) return none('changeTooRecent');
  if (input.lastDeclineDay !== null && input.asOfDay - input.lastDeclineDay < C.declineCooldownDays) {
    return none('declinedRecently');
  }
  if ((rate.lossPctPerWeek ?? 0) >= C.slowPct) return none('onTrack');
  if (typeof input.goalWeightKg === 'number' && typeof input.trendKg === 'number' && input.trendKg <= input.goalWeightKg) return none('atGoal');

  const options = slowOptions(input);
  if (options.length === 0) return none('noOptionLeft');
  if (input.contextTag) return none('contextTag');
  return { messages, offer: { key: 'offer.slow', options }, noOfferReason: null };
}

/**
 * A17: a target the user types is rounded to 10 (half up), then clamped up to the formula basis's
 * floor; `clamped` says the floor applied. 1,344 → 1,340 → 1,350 on the average basis.
 */
export function clampManualTarget(input: { formulaBasis: FormulaBasis; requested: number }): {
  target: number;
  clamped: boolean;
} {
  const rounded = roundToStep(input.requested, 10);
  const floor = C.calorieFloor[input.formulaBasis];
  return { target: Math.max(rounded, floor), clamped: rounded < floor };
}
