import type { LabelValues, MealItem } from './schemas';

const round = (value: number, dp: number): number => {
  const f = 10 ** dp;
  return Math.round((value + Number.EPSILON) * f) / f;
};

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
  return {
    items: [
      {
        name: name.trim().slice(0, 200) || 'Label',
        portion: `${servingsText(label.servingsEaten)} × ${label.servingSize}`.slice(0, 200),
        calories,
        proteinG,
      },
    ],
    calories,
    proteinG,
  };
}
