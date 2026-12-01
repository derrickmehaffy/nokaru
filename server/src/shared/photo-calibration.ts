import { parsePortion } from './portion';

/**
 * Meal-photo calibration (camera contract S2): photo estimates of meals run low, so a meal photo's
 * item **calories** are multiplied by a factor (protein is unchanged), unless the user's note states
 * an amount. The server applies it; the app shows the factor and the range. Pure, so both share it.
 */
export const DEFAULT_PHOTO_MEAL_FACTOR = 1.2;
export const MIN_PHOTO_MEAL_FACTOR = 1;
export const MAX_PHOTO_MEAL_FACTOR = 2;
/**
 * The most calories one item may carry: the estimator's own output cap (OUTPUT_CAPS.itemKcal, a test
 * keeps them equal). A calibrated item is clamped to it, so a stored or previewed value never
 * exceeds what an estimate could be (security, on #291).
 */
export const MAX_ITEM_KCAL = 5000;

/** The factor from config, or null when the value isn't a number from 1 to 2 (the caller warns and uses the default). */
export function photoMealFactor(raw: string | undefined): number | null {
  if (raw === undefined || raw.trim() === '') return DEFAULT_PHOTO_MEAL_FACTOR;
  const n = Number(raw);
  return Number.isFinite(n) && n >= MIN_PHOTO_MEAL_FACTOR && n <= MAX_PHOTO_MEAL_FACTOR ? n : null;
}

/** The note states an amount: `parsePortion` finds a quantity in it, or it contains a digit. Then no factor. */
export const noteStatesAmount = (note: string | null | undefined): boolean => !!note && (/\d/.test(note) || parsePortion(note) !== null);

type Item = { calories: number; proteinG: number } & Record<string, unknown>;

export interface Calibrated<I extends Item> {
  items: I[];
  calories: number;
  /** The factor applied, or 1 when skipped. */
  adjustment: number;
  /** The total before the factor. */
  rawCalories: number;
  /** For display only: the adjusted total × [0.8, 1.25], or × [0.7, 1.4] when confidence is low. */
  range: { low: number; high: number };
}

/** A meal photo's items, calibrated: calories × factor (half up, at most MAX_ITEM_KCAL each), totals the items' sums. */
export function calibrateMealPhoto<I extends Item>(items: I[], opts: { factor: number; note?: string | null; confidence: 'high' | 'medium' | 'low' }): Calibrated<I> {
  const adjustment = noteStatesAmount(opts.note) ? 1 : opts.factor;
  const rawCalories = items.reduce((t, i) => t + i.calories, 0);
  const out = items.map((i) => (adjustment === 1 ? { ...i } : { ...i, calories: Math.min(MAX_ITEM_KCAL, Math.round(i.calories * adjustment + Number.EPSILON)) }));
  const calories = out.reduce((t, i) => t + i.calories, 0);
  const [lo, hi] = opts.confidence === 'low' ? [0.7, 1.4] : [0.8, 1.25];
  return { items: out, calories, adjustment, rawCalories, range: { low: Math.round(calories * lo), high: Math.round(calories * hi) } };
}
