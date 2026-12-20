import type { FormulaBasis, Goal } from '../targets';
import { CHECKIN_CONSTANTS as C, MAINTAIN_CONSTANTS as M, roundToStep } from './constants';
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
  /**
   * #1049 (PM, 2026-12-20): the eating-disorder setting. On, the check-in never offers eating less,
   * moving more to lose, or going back to losing: no `offer.slow` (its steps-only form included), no
   * `decreaseKcal`, no `restartLoss`. Raises, holds, `offer.maintain` and the safety messages are
   * unchanged. Optional: left out (an older caller), it's off.
   */
  eatingDisorderSafe?: boolean;
  /**
   * pauses.md §3a (#981): the check-in's rate window overlaps a planned break (`overlapsPause` over
   * the window). On, no offer of any kind is made (reason `paused`), after `tooEarly`/`notEnoughData`
   * and `safetyFirst`; the safety messages still run. Optional: left out (an older caller), it's off.
   */
  paused?: boolean;
};

/**
 * maintenance.md §3 (#958): the inputs of `goalCheckInDecision`, the check-in with the goal. The app
 * calls it only with app-config `maintenanceGoal`; `checkInDecision` stays exactly as before, its
 * types included, so a screen that reads it never meets a new kind.
 */
export type GoalCheckInInput = CheckInDecisionInput & {
  /** The profile's goal (absent or null reads as `'lose'`). */
  goal: Goal | null;
  /** The steady band's centre, in kg (maintain). */
  maintainWeightKg?: number | null;
  /** The trend at `statsTo − 7` days, from the same series as `trendKg`; null when there's none there. */
  prevTrendKg?: number | null;
  /** The tracking day of the switch to maintain (`maintainSince`), or null. */
  maintainSinceDay?: number | null;
};

export type SafetyMessage =
  | { key: 'safety.fast'; offer: { kind: 'increaseKcal'; newTarget: number } }
  | { key: 'safety.fast.med' | 'safety.doctor' | 'safety.doctor.med' | 'safety.lowWeek' | 'safety.lowIntake.doctor' };

export type OfferOption =
  | { kind: 'decreaseKcal'; newTarget: number; delta: number }
  | { kind: 'increaseSteps'; newStepsTarget: number; delta: number };
/** maintenance.md §3: `goalCheckInDecision`'s options, the old ones and three more. */
export type GoalOfferOption =
  | OfferOption
  | { kind: 'increaseKcal'; newTarget: number; delta: number }
  | { kind: 'startMaintenance'; newTarget: number; centreKg: number }
  | { kind: 'restartLoss'; newTarget: number };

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
/**
 * maintenance.md §3b: `steady`, the trend in the band (or out of it on only one check-in).
 * #1049: `eatingDisorderSafe`, the setting held back an offer to eat less or to lose again.
 * `checkInDecision`, with its older types, reports that as `noOptionLeft`.
 */
export type GoalNoOfferReason = NoOfferReason | 'steady' | 'eatingDisorderSafe' | 'paused';

export type CheckInDecision = {
  messages: SafetyMessage[];
  offer: { key: 'offer.slow'; options: OfferOption[] } | null;
  noOfferReason: NoOfferReason | null;
};
export type GoalCheckInDecision = {
  messages: SafetyMessage[];
  offer: { key: 'offer.slow' | 'offer.maintain' | 'offer.steady'; options: GoalOfferOption[] } | null;
  noOfferReason: GoalNoOfferReason | null;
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
function safetyMessages(input: CheckInDecisionInput & { goal?: Goal | null }): { messages: SafetyMessage[]; fast: boolean } {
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
        // maintenance.md §3b: a maintain target already is TDEE, so its cap is TDEE + 200 (a real +200)
        const cap = roundToStep(input.tdee, 10) + (input.goal === 'maintain' ? M.fastCapAboveTdeeKcal : 0);
        const newTarget = Math.min(input.target + C.fastKcalDelta, cap);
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
 * 2a. `paused` (pauses.md §3a, `goalCheckInDecision` only; `noOptionLeft` in the older types): the
 *    rate window overlaps a planned break. It holds every offer, `offer.maintain` and `offer.steady`
 *    included;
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
  // Without a goal, decide() never answers a goal kind, key or reason (maintenance.md §3); the one
  // newer reason it can reach (#1049's) reads as noOptionLeft in these older types
  const d = decide({ ...input, goal: undefined });
  // pauses.md §3a: `paused` too reads as noOptionLeft in these older types
  return (d.noOfferReason === 'eatingDisorderSafe' || d.noOfferReason === 'paused' ? { ...d, noOfferReason: 'noOptionLeft' } : d) as CheckInDecision;
}

/**
 * maintenance.md §3 (#958): the check-in with the goal: lose mode as `checkInDecision`, plus
 * `offer.maintain` after 2 check-ins at goal (§3a), and maintain mode (§3b).
 */
export function goalCheckInDecision(input: GoalCheckInInput): GoalCheckInDecision {
  return decide({ ...input, goal: input.goal === 'maintain' ? 'maintain' : 'lose' });
}

type DecideInput = CheckInDecisionInput & Partial<Omit<GoalCheckInInput, 'goal'>> & { goal?: Goal };

function decide(input: DecideInput): GoalCheckInDecision {
  const { messages, fast } = safetyMessages(input);
  const none = (noOfferReason: GoalNoOfferReason): GoalCheckInDecision => ({ messages, offer: null, noOfferReason });

  const { rate } = input;
  if (rate.status !== 'ok') return none(rate.status);
  if (fast) return none('safetyFirst');
  // pauses.md §3a: a planned break in the window holds every offer; the safety messages still show
  if (input.paused === true) return none('paused');
  if (input.loggedDaysPerWeek.some((d) => d < C.minLoggedDaysPerWeek)) return none('notEnoughLogging');
  if (input.lastTargetChangeDay !== null && input.windowFromDay <= input.lastTargetChangeDay) return none('changeTooRecent');
  if (input.lastDeclineDay !== null && input.asOfDay - input.lastDeclineDay < C.declineCooldownDays) {
    return none('declinedRecently');
  }
  if (input.goal === 'maintain') return maintainDecision(input, messages, none);
  if ((rate.lossPctPerWeek ?? 0) >= C.slowPct) return none('onTrack');
  if (typeof input.goalWeightKg === 'number' && typeof input.trendKg === 'number' && input.trendKg <= input.goalWeightKg) {
    // maintenance.md §3a: two check-ins in a row at goal offer maintaining (never automatic; not in medication mode)
    const twice = typeof input.prevTrendKg === 'number' && input.prevTrendKg <= input.goalWeightKg;
    if (input.goal === 'lose' && twice && !input.medicationMode) {
      return { messages, offer: { key: 'offer.maintain', options: [{ kind: 'startMaintenance', newTarget: maintainTarget(input), centreKg: input.trendKg }] }, noOfferReason: null };
    }
    return none('atGoal');
  }

  // #1049: the slow offer asks to eat less or move more to lose; with the setting on it's never made
  if (input.eatingDisorderSafe === true) return none('eatingDisorderSafe');
  const options = slowOptions(input);
  if (options.length === 0) return none('noOptionLeft');
  if (input.contextTag) return none('contextTag');
  return { messages, offer: { key: 'offer.slow', options }, noOfferReason: null };
}

/** maintenance.md §2: the maintain calories, round10(max(TDEE, floor)). */
const maintainTarget = (input: DecideInput) => roundToStep(Math.max(input.tdee, C.calorieFloor[input.formulaBasis]), 10);
/** The lose-mode target (computeTargets): round10(max(TDEE − 500, floor)). */
const loseTarget = (input: DecideInput) => roundToStep(Math.max(input.tdee - M.loseDeficitKcal, C.calorieFloor[input.formulaBasis]), 10);

/**
 * maintenance.md §3b, after the shared reasons 1–5: the spacing rule, then the band. Above it on 2
 * check-ins in a row: a 100 kcal step down (never below the floor), and going back to losing when 3 kg
 * or more above. Below it on 2 in a row: a 100 kcal step up (never past TDEE + 300). Medication mode
 * offers no calorie or goal option. A water-shift tag holds the offer, as it holds `offer.slow`.
 */
function maintainDecision(input: DecideInput, messages: SafetyMessage[], none: (r: GoalNoOfferReason) => GoalCheckInDecision): GoalCheckInDecision {
  const since = Math.max(input.lastTargetChangeDay ?? -Infinity, input.maintainSinceDay ?? -Infinity);
  if (Number.isFinite(since) && input.asOfDay - since < M.nudgeSpacingDays) return none('changeTooRecent');
  const centre = input.maintainWeightKg;
  const trend = input.trendKg;
  const prev = input.prevTrendKg;
  if (typeof centre !== 'number' || typeof trend !== 'number' || typeof prev !== 'number') return none('steady');
  const above = trend > centre + M.bandKg && prev > centre + M.bandKg;
  const below = trend < centre - M.bandKg && prev < centre - M.bandKg;
  if (!above && !below) return none('steady');
  // #1049: above the band the options are to eat less or lose again; with the setting on, none
  if (above && input.eatingDisorderSafe === true) return none('eatingDisorderSafe');
  const options: GoalOfferOption[] = [];
  if (!input.medicationMode) {
    const floor = C.calorieFloor[input.formulaBasis];
    if (above) {
      if (input.target > floor) {
        const newTarget = Math.max(input.target - M.stepKcal, floor);
        options.push({ kind: 'decreaseKcal', newTarget, delta: newTarget - input.target });
      }
      if (trend >= centre + M.restartKg) options.push({ kind: 'restartLoss', newTarget: loseTarget(input) });
    } else {
      const cap = roundToStep(input.tdee, 10) + M.maxAboveTdeeKcal;
      if (input.target < cap) {
        const newTarget = Math.min(input.target + M.stepKcal, cap);
        options.push({ kind: 'increaseKcal', newTarget, delta: newTarget - input.target });
      }
    }
  }
  if (options.length === 0) return none('noOptionLeft');
  if (input.contextTag) return none('contextTag');
  return { messages, offer: { key: 'offer.steady', options }, noOfferReason: null };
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
