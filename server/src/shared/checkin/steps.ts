import { CHECKIN_CONSTANTS as C, roundToStep } from './constants';

/** The fewest days with step data that set a baseline (A18). */
const MIN_BASELINE_DAYS = 7;
/** A week with fewer days of step data holds the ramp (A21). */
const MIN_RAMP_DAYS_PER_WEEK = 4;
/** The target must have been in place this many full weeks before it rises (A19). */
const WEEKS_BETWEEN_RAISES = 2;
/** No raise before this many complete weeks: the baseline weeks (A19). */
const BASELINE_WEEKS = 2;

export type StepsBaselineResult =
  | { status: 'ok'; stepsTarget: number; daysWithData: number }
  | { status: 'notEnoughData'; daysWithData: number };

/**
 * A18 (rolling, 1.1): the starting steps target is the mean of the days with step data in the last 2
 * complete weeks, tracking days `7(n−2)+1`–`7n` for `completeWeeks` n (default 2: weeks 1–2),
 * rounded to the nearest 100. `dailySteps` starts at tracking day 1 (`null` is no data); days
 * outside the window don't count. It needs at least 7 days with data; when short, the next check-in
 * tries again on its own last 2 weeks, so old gaps drop out. A baseline above the 8,000 cap is kept
 * as it is (the ramp then holds at `atCap`).
 */
export function stepsBaseline(input: { dailySteps: Array<number | null>; completeWeeks?: number }): StepsBaselineResult {
  const n = input.completeWeeks ?? BASELINE_WEEKS;
  const window = input.dailySteps.slice(Math.max(0, 7 * (n - BASELINE_WEEKS)), 7 * n);
  const days = window.filter((s): s is number => s !== null);
  if (days.length < MIN_BASELINE_DAYS) return { status: 'notEnoughData', daysWithData: days.length };
  const mean = days.reduce((a, b) => a + b, 0) / days.length;
  return { status: 'ok', stepsTarget: roundToStep(mean, 100), daysWithData: days.length };
}

export type StepWeek = { avg: number; daysWithData: number };

export type StepRampInput = {
  /** The current steps target; `null` before the baseline is set. */
  stepsTarget: number | null;
  completeWeeks: number;
  /** Full weeks the current target has been in place (an undo resets it to 0). */
  weeksAtCurrentTarget: number;
  medicationMode: boolean;
  /**
   * #1049 (PM, 2026-12-20): the eating-disorder setting. On, the ramp never raises the target by
   * itself (hold `eatingDisorderSafe`); a step back and the user's own changes still work. Optional:
   * left out, it's off.
   */
  eatingDisorderSafe?: boolean;
  /**
   * pauses.md §3b (#981): either of the last 2 complete weeks overlaps a planned break. On, the ramp
   * holds (`paused`): no raise and no step back. The caller leaves paused days out of `lastTwoWeeks`.
   * Optional: left out, it's off.
   */
  paused?: boolean;
  /** The last 2 complete weeks, oldest first. */
  lastTwoWeeks: StepWeek[];
  /**
   * The ramp's ceiling the user chose (profile.md, `stepRampCap`; Research #522, S3): 6,000–12,000,
   * clamped to that range. Absent or null: 8,000, the default.
   */
  cap?: number | null;
};

/** The range a user's ramp ceiling may take (profile.md `stepRampCap`). */
export const STEP_RAMP_CAP_MIN = 6000;
export const STEP_RAMP_CAP_MAX = 12000;

/** The ramp's ceiling for a check-in: the user's cap clamped to 6,000–12,000, or the default 8,000. */
export const stepRampCapOf = (cap: number | null | undefined): number =>
  typeof cap === 'number' && Number.isFinite(cap) ? Math.min(Math.max(cap, STEP_RAMP_CAP_MIN), STEP_RAMP_CAP_MAX) : C.stepRampCap;

export type StepHoldReason =
  | 'baselineWeeks'
  | 'paused'
  | 'tooSoon'
  | 'notEnoughData'
  | 'atMinimum'
  | 'atCap'
  | 'medicationMode'
  | 'eatingDisorderSafe'
  | 'notMet';

export type StepRampResult =
  | { action: 'hold'; reason: 'baselineWeeks'; stepsTarget: number | null }
  | { action: 'hold'; reason: 'paused' | 'tooSoon' | 'notEnoughData' | 'atMinimum'; stepsTarget: number }
  | { action: 'hold'; reason: 'atCap' | 'medicationMode' | 'eatingDisorderSafe' | 'notMet'; stepsTarget: number; twoWeekAvg: number }
  | {
      action: 'raise';
      stepsTarget: number;
      twoWeekAvg: number;
      /** A19: the raise is automatic, with a visible one-tap undo back to this target. */
      undo: { copyKey: 'steps.raise.undo'; stepsTarget: number };
    }
  | { action: 'offerStepBack'; stepsTarget: number; offerStepsTarget: number; twoWeekAvg: number };

/**
 * The steps ramp at a check-in, in order:
 * 0. A19: in the first 2 weeks (or with no target yet) → hold `baselineWeeks`;
 * 1. A19: the target must have been in place 2 full weeks → else hold `tooSoon`;
 * 2. A21: a week with fewer than 4 days of data → hold `notEnoughData`;
 * 3. A20: **each** week's average **more than** 1,500 under the target → `offerStepBack` to
 *    `max(target − 1,000, 2,000)` (an offer, also in medication mode); at 2,000 → hold `atMinimum`;
 * 4. the 2-week average, weighted by days with data, at or above the target → `raise` to
 *    `min(target + 1,000, cap)` with an undo (A19); at the cap or above → hold `atCap`, so a cap
 *    below the target never lowers it; in
 *    medication mode → hold `medicationMode` (A19: never an automatic raise); with the
 *    eating-disorder setting on → hold `eatingDisorderSafe` (#1049: the same, never by itself);
 * 5. otherwise → hold `notMet`.
 * `twoWeekAvg` is reported rounded to a whole step; comparisons use the raw average.
 */
export function stepRamp(input: StepRampInput): StepRampResult {
  const { stepsTarget: target, lastTwoWeeks: weeks } = input;
  const cap = stepRampCapOf(input.cap);
  if (target === null || input.completeWeeks < BASELINE_WEEKS) {
    return { action: 'hold', reason: 'baselineWeeks', stepsTarget: target };
  }
  // pauses.md §3b: a planned break in the last 2 weeks holds the ramp, up or down
  if (input.paused === true) return { action: 'hold', reason: 'paused', stepsTarget: target };
  if (input.weeksAtCurrentTarget < WEEKS_BETWEEN_RAISES) return { action: 'hold', reason: 'tooSoon', stepsTarget: target };
  if (weeks.some((w) => w.daysWithData < MIN_RAMP_DAYS_PER_WEEK)) {
    return { action: 'hold', reason: 'notEnoughData', stepsTarget: target };
  }

  const days = weeks.reduce((s, w) => s + w.daysWithData, 0);
  const avg = weeks.reduce((s, w) => s + w.avg * w.daysWithData, 0) / days;
  const twoWeekAvg = Math.round(avg);

  if (weeks.every((w) => target - w.avg > C.stepBackUnder)) {
    if (target <= C.stepsMin) return { action: 'hold', reason: 'atMinimum', stepsTarget: target };
    return {
      action: 'offerStepBack',
      stepsTarget: target,
      offerStepsTarget: Math.max(target - C.stepBackDelta, C.stepsMin),
      twoWeekAvg,
    };
  }
  if (avg >= target) {
    if (target >= cap) return { action: 'hold', reason: 'atCap', stepsTarget: target, twoWeekAvg };
    if (input.medicationMode) return { action: 'hold', reason: 'medicationMode', stepsTarget: target, twoWeekAvg };
    if (input.eatingDisorderSafe === true) return { action: 'hold', reason: 'eatingDisorderSafe', stepsTarget: target, twoWeekAvg };
    return {
      action: 'raise',
      stepsTarget: Math.min(target + C.stepRampDelta, cap),
      twoWeekAvg,
      undo: { copyKey: 'steps.raise.undo', stepsTarget: target },
    };
  }
  return { action: 'hold', reason: 'notMet', stepsTarget: target, twoWeekAvg };
}
