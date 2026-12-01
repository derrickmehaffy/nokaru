import { NUTRIENT_KEYS, type LabelValues, type MealItem, type Nutrients } from './schemas';

const round = (value: number, dp: number): number => {
  const f = 10 ** dp;
  return Math.round((value + Number.EPSILON) * f) / f;
};

/**
 * Label nutrients × servings (my-foods.md §1): grams to 0.1 (half up), sodium to the whole mg. Only
 * the values that are known; none (an absent, null or empty object) gives undefined, so a row never
 * carries an empty object.
 */
export function scaleNutrients(nutrients: Nutrients | null | undefined, servings: number): Nutrients | undefined {
  if (!nutrients) return undefined;
  const out: Nutrients = {};
  for (const key of NUTRIENT_KEYS) {
    const value = nutrients[key];
    if (typeof value !== 'number' || !Number.isFinite(value)) continue;
    out[key] = round(value * servings, key === 'sodiumMg' ? 0 : 1);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Servings as written in a portion: `1`, `1.5`, `0.25` (no trailing zeros). */
const servingsText = (n: number): string => String(round(n, 2));

/**
 * A label entry's one item and totals, computed exactly: calories per serving × servings eaten,
 * rounded to whole calories, and protein to 0.1 g. The server and the app compute it the same way,
 * so a change of servings rescales without a model call.
 */
export function labelTotals(label: LabelValues, name: string): { items: MealItem[]; calories: number; proteinG: number } {
  const calories = Math.round(label.kcalPerServing * label.servingsEaten + Number.EPSILON);
  const proteinG = round(label.proteinPerServing * label.servingsEaten, 1);
  const nutrients = scaleNutrients(label.nutrients, label.servingsEaten);
  const item: MealItem = {
    name: name.trim().slice(0, 200) || 'Label',
    portion: `${servingsText(label.servingsEaten)} × ${label.servingSize}`.slice(0, 200),
    calories,
    proteinG,
  };
  // With nutrients the row is a label row (my-foods.md §1), so a later edit keeps or drops them by
  // the same rule as any label row; without, it is exactly as before
  if (nutrients) Object.assign(item, { fixed: 'label', nutrients });
  return {
    items: [item],
    calories,
    proteinG,
  };
}
