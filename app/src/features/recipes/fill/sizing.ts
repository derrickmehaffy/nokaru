/**
 * "Fill what's left today" (backlog: log to remaining macros): picked foods sized to fill today's
 * remaining calories and protein. Exact per-serving numbers the phone already has; no estimate.
 *
 * The rule (design approved by the PM, notes/app3-fill-remaining-design.md):
 * - Half-serving steps, from ½ to {@link MAX_SERVINGS}; a food with 0 kcal is fixed at 1 serving.
 * - Start every pick at ½. If even that is over what's left, set the picks with the least protein
 *   per kcal to 0 ("No room today") until it fits. A pick is never removed: every pick is returned,
 *   in the order picked (the PM: never silently).
 * - Protein first: while protein is short, add ½ to the pick with the most protein per kcal whose
 *   next step still fits (ties: the order picked).
 * - Then calories: add ½ round-robin, in the order picked, while a step fits.
 * - Never over the calories left, never negative, never above the max. Protein may overshoot.
 * Worked in half-servings (integers) so no rounding can creep in.
 */

/** A pick as sizing sees it: one serving's numbers. */
export interface FillPick {
  key: string;
  kcal: number;
  proteinG: number;
}

export interface Sized {
  key: string;
  /** 0, or ½ to MAX_SERVINGS in halves (1 for a 0 kcal pick). */
  servings: number;
  /** Set to 0 because even ½ of everything was over what's left: "No room today". */
  noRoom: boolean;
}

export const SERVING_STEP = 0.5;
export const MIN_SERVINGS = 0.5;
export const MAX_SERVINGS = 4;
/** At most this many picks. */
export const MAX_PICKS = 5;

const HALF = 1 / SERVING_STEP;
const MIN_H = MIN_SERVINGS * HALF;
const MAX_H = MAX_SERVINGS * HALF;

export function sizePicks(picks: readonly FillPick[], left: { calories: number; proteinG: number }): Sized[] {
  const room = Math.max(0, left.calories);
  // Half-servings per pick; a 0 kcal pick is a fixed 1 serving
  const h = picks.map((p) => (p.kcal <= 0 ? HALF : MIN_H));
  const noRoom = picks.map(() => false);
  const kcalOf = (i: number) => (picks[i].kcal * h[i]) / HALF;
  const total = () => h.reduce((a, _, i) => a + kcalOf(i), 0);
  const scalable = (i: number) => picks[i].kcal > 0 && h[i] > 0;
  const density = (i: number) => picks[i].proteinG / picks[i].kcal;

  // Even ½ of everything is over: the least protein per kcal go to 0 first (later picks on ties)
  const dropOrder = picks
    .map((_, i) => i)
    .filter((i) => picks[i].kcal > 0)
    .sort((a, b) => density(a) - density(b) || b - a);
  for (const i of dropOrder) {
    if (total() <= room) break;
    h[i] = 0;
    noRoom[i] = true;
  }

  const fits = (i: number) => scalable(i) && h[i] < MAX_H && total() + picks[i].kcal / HALF <= room + 1e-9;
  const protein = () => h.reduce((a, x, i) => a + (picks[i].proteinG * x) / HALF, 0);

  // Protein first: the most protein per kcal that still fits
  while (protein() < left.proteinG) {
    let best = -1;
    for (let i = 0; i < picks.length; i++) {
      if (!fits(i) || picks[i].proteinG <= 0) continue;
      if (best < 0 || density(i) > density(best)) best = i;
    }
    if (best < 0) break;
    h[best] += 1;
  }

  // Then calories: round-robin in the order picked while a step fits
  for (let added = true; added; ) {
    added = false;
    for (let i = 0; i < picks.length; i++) {
      if (fits(i)) {
        h[i] += 1;
        added = true;
      }
    }
  }

  return picks.map((p, i) => ({ key: p.key, servings: h[i] / HALF, noRoom: noRoom[i] }));
}

/** The totals at some servings. */
export function totalsOf(picks: readonly FillPick[], servings: Readonly<Record<string, number>>): { kcal: number; proteinG: number } {
  let kcal = 0;
  let proteinG = 0;
  for (const p of picks) {
    const s = servings[p.key] ?? 0;
    kcal += p.kcal * s;
    proteinG += p.proteinG * s;
  }
  return { kcal: Math.round(kcal), proteinG: Math.round(proteinG * 10) / 10 };
}
