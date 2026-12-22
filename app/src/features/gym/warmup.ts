/**
 * Warm-up (ramp) sets: the numbers and the maths (design 2026-12-02-warmup-ramp-design.md, with the
 * PM's final rulings; evidence check docs/research/warmup-ramp-check.md). Pure.
 *
 *  - Warm-up 1: WARMUP_1_PCT of the working weight × WARMUP_1_REPS.
 *  - Warm-up 2 (the ramp): WARMUP_2_PCT × WARMUP_2_REPS, only when its weight lands at least
 *    RAMP_MIN_STEPS steps above warm-up 1's. A step is the stepper's grid (5 lb / 2.5 kg), or on a
 *    plate-loaded machine with plates, one loadable weight to the next. No absolute cut-off.
 *  - Weights snap down: to the grid, or to what the plates load at or below (never below the sled).
 *  - Rest after a warm-up's tick: WARMUP_1_REST_SECONDS, WARMUP_2_REST_SECONDS.
 *
 * Every number the PM may change is one of the named constants below: a change is one line.
 */
import type { WeightUnit } from '@nokaru/shared';

import { fmt } from './copy';
import { formatWeight, spokenWeight, weightStep } from './plan';
import { platesPerSide, type PlateSetup } from './plates';

/** Warm-up 1: half the working weight. */
export const WARMUP_1_PCT = 0.5;
/** Warm-up 1's reps. */
export const WARMUP_1_REPS = 8;
/** The rest after warm-up 1 is ticked, in seconds. */
export const WARMUP_1_REST_SECONDS = 45;
/** Warm-up 2 (the ramp): three quarters of the working weight. */
export const WARMUP_2_PCT = 0.75;
/** Warm-up 2's reps. */
export const WARMUP_2_REPS = 4;
/** The rest after warm-up 2 is ticked, in seconds (it goes straight into Set 1). */
export const WARMUP_2_REST_SECONDS = 60;
/** Warm-up 2 is added only when its weight is at least this many steps above warm-up 1's. */
export const RAMP_MIN_STEPS = 2;

export type WarmupStep = 1 | 2;

export interface WarmupPlan {
  step: WarmupStep;
  /** In the lift's unit, snapped down (see snapWarmup). */
  weight: number;
  reps: number;
  /** A saved warm-up's share of the working weight (#976), 20–95; absent: the step's default. */
  pct?: number;
}

/** The rest after a warm-up of `step` is ticked, in seconds. */
export function warmupRestSeconds(step: WarmupStep): number {
  return step === 2 ? WARMUP_2_REST_SECONDS : WARMUP_1_REST_SECONDS;
}

const toH = (x: number) => Math.round(x * 100);

/** The plate setup the maths may use: the plates are in the lift's unit (a mismatch does no maths, PM). */
const usablePlates = (setup: PlateSetup | null | undefined): PlateSetup | null =>
  setup && !setup.unitMismatch && setup.available.length > 0 ? setup : null;

/**
 * `target` snapped down: to the grid (5 lb / 2.5 kg, never below 0), or with plates, to the
 * heaviest loadable total at or below it, never below the sled (platesPerSide).
 */
export function snapWarmup(target: number, unit: WeightUnit, setup?: PlateSetup | null): number {
  const plates = usablePlates(setup);
  if (plates) return platesPerSide({ total: target, base: plates.base, available: plates.available }).loadable;
  const step = weightStep(unit);
  // In hundredths, so 0.75 × 92.5 never lands a hair under a step.
  const stepH = toH(step);
  return Math.max(0, (Math.floor(toH(target) / stepH) * stepH) / 100);
}

/** The greatest common divisor of the plate sizes, in hundredths: what one side moves by. */
function plateGcdH(available: readonly number[]): number {
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  return available.map(toH).filter((s) => s > 0).reduce(gcd, 0);
}

/**
 * How many steps `hi` is above `lo` (both already snapped), up to `cap`: on the grid, whole steps;
 * with plates, the loadable totals in (lo, hi]. Stops counting at `cap` (all the rule needs).
 */
export function stepsBetween(lo: number, hi: number, unit: WeightUnit, setup?: PlateSetup | null, cap = RAMP_MIN_STEPS): number {
  if (hi <= lo) return 0;
  const plates = usablePlates(setup);
  if (!plates) return Math.min(cap, Math.floor((toH(hi) - toH(lo)) / toH(weightStep(unit))));
  const g = plateGcdH(plates.available);
  if (g <= 0) return 0;
  let n = 0;
  // Loadable totals are the sled plus both sides: they move in steps of 2 × g.
  for (let t = toH(lo) + 2 * g; t <= toH(hi) && n < cap; t += 2 * g) {
    if (platesPerSide({ total: t / 100, base: plates.base, available: plates.available }).exact) n++;
  }
  return n;
}

/** A suggestion never below `floor` (a barbell lift's empty bar), nor that floor above the working weight. */
const floored = (weight: number, working: number, floor: number) => Math.max(Math.min(floor, working), weight);

/**
 * The warm-ups for a working weight: warm-up 1 always; warm-up 2 only when it lands at least
 * RAMP_MIN_STEPS steps above warm-up 1. No working weight yet (0): one warm-up with no weight.
 * `floor`: the lightest a warm-up can be (a barbell lift's empty bar, QA 2 and the PM on #827).
 * Warm-ups at or below the bar collapse into one empty-bar warm-up, and none at all when that
 * would equal (or pass) the working weight: 45 lb working warms up with nothing, 65 with one 45.
 */
export function warmupPlan(working: number, unit: WeightUnit, setup?: PlateSetup | null, floor = 0): WarmupPlan[] {
  const w = Number.isFinite(working) && working > 0 ? working : 0;
  if (w === 0) return [{ step: 1, weight: 0, reps: WARMUP_1_REPS }];
  const w1 = floored(snapWarmup(w * WARMUP_1_PCT, unit, setup), w, floor);
  const w2 = floored(snapWarmup(w * WARMUP_2_PCT, unit, setup), w, floor);
  if (floor > 0 && w1 >= w) return [];
  const plan: WarmupPlan[] = [{ step: 1, weight: w1, reps: WARMUP_1_REPS }];
  if (stepsBetween(w1, w2, unit, setup) >= RAMP_MIN_STEPS) plan.push({ step: 2, weight: w2, reps: WARMUP_2_REPS });
  return plan;
}

/**
 * A warm-up's suggested weight for `step` (warm-up 2's even when the ramp doesn't apply), never below
 * `floor`. `pct`: a saved warm-up's share for this row (#976), in place of the step's default.
 */
export function suggestedWarmupWeight(step: WarmupStep, working: number, unit: WeightUnit, setup?: PlateSetup | null, floor = 0, pct?: number): number {
  if (!(working > 0)) return 0;
  const share = pct !== undefined ? pct / 100 : step === 2 ? WARMUP_2_PCT : WARMUP_1_PCT;
  return floored(snapWarmup(working * share, unit, setup), working, floor);
}

/**
 * The warm-ups from a lift's saved warm-up (#976, warmup-templates.md): its sets in order as warm-up
 * 1 and 2, each its share of the working weight with today's snapping (snapWarmup: the grid or the
 * plates, never below `floor`, the empty bar or a known sled). A set that lands at or above the
 * working weight, or not above the one before it once snapped, is left out (it would be no warm-up).
 * No working weight yet (0): the sets with no weight, by their reps.
 */
export function templatePlan(working: number, unit: WeightUnit, sets: readonly { pct: number; reps: number }[], setup?: PlateSetup | null, floor = 0): WarmupPlan[] {
  const w = Number.isFinite(working) && working > 0 ? working : 0;
  const plan: WarmupPlan[] = [];
  for (const s of sets.slice(0, 2)) {
    // The rows kept are warm-up 1, then 2, whichever of the saved sets they are
    const step: WarmupStep = plan.length === 0 ? 1 : 2;
    if (w === 0) {
      plan.push({ step, weight: 0, reps: s.reps, pct: s.pct });
      continue;
    }
    const weight = floored(snapWarmup((w * s.pct) / 100, unit, setup), w, floor);
    const before = plan.at(-1);
    if (weight >= w || (before && weight <= before.weight)) continue;
    plan.push({ step, weight, reps: s.reps, pct: s.pct });
  }
  return plan;
}

/**
 * A lift's warm-up rows as a template to save (#976): each row's share of the working weight, to the
 * nearest 5 % and within 20–95, with its reps (1–20). Rows that don't rise above the one before are
 * left out. Null when there's no working weight or no row to save.
 */
export function templateFromWarmups(rows: readonly { weight: number; reps: number }[], working: number): { pct: number; reps: number }[] | null {
  if (!(working > 0)) return null;
  const out: { pct: number; reps: number }[] = [];
  for (const r of rows.slice(0, 2)) {
    const pct = Math.min(95, Math.max(20, Math.round((r.weight / working) * 20) * 5));
    const reps = Math.min(20, Math.max(1, Math.round(r.reps)));
    if (out.length > 0 && pct <= out[out.length - 1]!.pct) continue;
    out.push({ pct, reps });
  }
  return out.length > 0 ? out : null;
}

/** A warm-up's numbers on its target: "45 × 8", or "8 reps" with no weight. */
export function warmupValueText(weight: number, reps: number): string {
  return weight > 0 ? fmt('warmups.value', { weight: formatWeight(weight), reps }) : fmt(reps === 1 ? 'warmups.value.rep' : 'warmups.value.reps', { reps });
}

/** The same in words for screen readers: "Warm-up 1, 45 pounds, 8 reps". */
export function warmupSpoken(n: number, weight: number, reps: number, unit: WeightUnit): string {
  const repsWords = fmt(reps === 1 ? 'warmups.value.rep' : 'warmups.value.reps', { reps });
  return weight > 0
    ? fmt('warmups.spoken', { n, weight: spokenWeight(weight, unit), reps: repsWords })
    : fmt('warmups.spoken.reps', { n, reps: repsWords });
}
