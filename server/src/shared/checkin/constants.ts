import { CALORIE_FLOOR } from '../targets';

/**
 * The weekly check-in numbers (docs/research/library/checkin-vectors.md, decisions A1–A32).
 * Equal to the vectors' `constants`; the rules below read them from here, never from literals.
 */
export const CHECKIN_CONSTANTS = {
  /** The loss-rate window: the last 3 complete tracking weeks (A2, A3). */
  rateWindowWeeks: 3,
  /** Each window week needs this many distinct weigh-in days (A4). */
  minWeighInsPerWeek: 4,
  /** Each window week needs this many logged days (a day off counts) before an offer (A15). */
  minLoggedDaysPerWeek: 5,
  /** Under this % a week is slow; exactly this is on track. */
  slowPct: 0.25,
  /** Over this % a week is fast (exactly this isn't). */
  fastPct: 1.0,
  /** Over this % (or over `doctorKg`) the doctor line shows (A8). */
  doctorPct: 1.5,
  doctorKg: 1.5,
  /** The slow offer's calorie change, clamped to the floor (A11). */
  slowKcalDelta: -150,
  /** The slow offer's steps change (A12). */
  slowStepsDelta: 3000,
  /** The hard maximum of the steps option (A12). */
  stepsOfferMax: 15000,
  /** The fast-loss offer, capped at TDEE rounded to 10 (A10). */
  fastKcalDelta: 200,
  /** The low-intake line, the same for every formula basis (A16). */
  lowIntakeKcal: 1200,
  /** The calorie floor by formula basis (shared with `computeTargets`). */
  calorieFloor: CALORIE_FLOOR,
  /** The automatic steps raise and its cap (A19). */
  stepRampDelta: 1000,
  stepRampCap: 8000,
  /** A step back is offered when each week is more than this under the target (A20). */
  stepBackUnder: 1500,
  stepBackDelta: 1000,
  /** The steps target never goes below this (A20). */
  stepsMin: 2000,
  /** The protein-day share (`proteinDayFor` in targets.ts). */
  proteinDayShare: 0.85,
  /** At most this many counted (pending or active) if-then plans (A29). */
  maxActivePlans: 3,
  /** A plan becomes a habit this many weeks after the Yes (A28). */
  habitWeeks: 8,
  /** Decline holds the adaptive offer back for this many days (A14). */
  declineCooldownDays: 14,
} as const;

/**
 * Maintenance mode's numbers (maintenance.md §3, #958; Research via the PM: Stevens 2006, Wing 2006,
 * Hall 2011). Their own object, so the A1–A32 vectors' `constants` stay as they are.
 */
export const MAINTAIN_CONSTANTS = {
  /** The steady band: the trend within this of the centre is steady. */
  bandKg: 1.5,
  /** A nudge's calorie step, either way. */
  stepKcal: 100,
  /** The trend this far above the centre also offers going back to losing. */
  restartKg: 3,
  /** A nudge never raises the target more than this above the TDEE estimate (QA 3 on #1048). */
  maxAboveTdeeKcal: 300,
  /** At most one target change per this many days in maintain (Research). */
  nudgeSpacingDays: 28,
  /** The fast-loss offer's cap in maintain: TDEE + this (the target already is TDEE). */
  fastCapAboveTdeeKcal: 200,
  /** The deficit lose mode uses (computeTargets): restartLoss's target. */
  loseDeficitKcal: 500,
} as const;

/**
 * Round to `dp` decimals for output only (thresholds compare raw values). It rounds the double's
 * exact decimal value (`toFixed`), not `value × 10^dp`: a mean of 1168.926 / 12 is the double
 * 97.41049999…, which the vectors record as 97.41 (`Math.round(97410.5…)` would give 97.411).
 */
export const roundDp = (value: number, dp: number): number => {
  const r = Number(value.toFixed(dp));
  return r === 0 ? 0 : r; // no −0
};

/** Round half up to a multiple of `step`, tolerant of float noise (1824.9999… is 1825). */
export const roundToStep = (value: number, step: number): number => Math.round(value / step + 1e-9) * step;
