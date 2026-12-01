/**
 * The recipe library (product design REC-01, REC-02): the shared recipes, what fits what is left
 * today, and "I made this", which logs the recipe's own numbers at the servings made (source
 * `recipe`, no estimate).
 */
import type { Recipe } from '@nokaru/shared';

import type { Db } from '@/data/db';
import type { Slot } from '@/data/schema';
import { logExactMeal } from '@/features/today/logic';

export type RecipeTag = Recipe['tags'][number];

/** Filter chips, in the order shown. */
export const TAG_CHIPS: readonly { tag: RecipeTag; label: string }[] = [
  { tag: 'breakfast', label: 'Breakfast' },
  { tag: 'lunch', label: 'Lunch' },
  { tag: 'dinner', label: 'Dinner' },
  { tag: 'snack', label: 'Snack' },
  { tag: 'quick', label: 'Quick' },
  { tag: 'meal-prep', label: 'Meal prep' },
  { tag: 'protein-powder', label: 'Protein powder' },
];
export const TAG_LABEL: Record<RecipeTag, string> = Object.fromEntries(TAG_CHIPS.map((c) => [c.tag, c.label])) as Record<RecipeTag, string>;

/** The servings stepper: halves, from ½ to 10. */
export const RECIPE_SERVING_STEP = 0.5;
export const MAX_RECIPE_SERVINGS = 10;

const round1 = (n: number) => Math.round((n + Number.EPSILON) * 10) / 10;
export const servingsText = (n: number) => String(Math.round(n * 100) / 100);

/** A recipe's numbers at some servings: kcal whole, protein to 0.1 g. */
export function recipeAt(r: Pick<Recipe, 'caloriesPerServing' | 'proteinPerServing'>, servings: number): { calories: number; proteinG: number } {
  return { calories: Math.round(r.caloriesPerServing * servings + Number.EPSILON), proteinG: round1(r.proteinPerServing * servings) };
}

/** What is left today, from the targets and what is logged. Null without targets. */
export interface Left {
  calories: number;
  proteinG: number;
}

export type Fit = { fits: true } | { fits: false; overBy: number };

/** Whether one serving fits the calories left today ("Fits" / "Over by N kcal"). */
export function fitOf(r: Pick<Recipe, 'caloriesPerServing'>, left: Left, servings = 1): Fit {
  const kcal = Math.round(r.caloriesPerServing * servings);
  return kcal <= Math.max(left.calories, 0) ? { fits: true } : { fits: false, overBy: kcal - Math.max(left.calories, 0) };
}

export const fitText = (fit: Fit) => (fit.fits ? 'Fits' : `Over by ${fit.overBy.toLocaleString('en-US')} kcal`);

/**
 * The list as shown: only the chosen tags (all of them, when several), only what fits when
 * "Fits today" is on, and then sorted. With "Fits today" the most protein for what is left comes
 * first (the protein still to get matters most), else the order is the library's (by title).
 */
export function shownRecipes(recipes: readonly Recipe[], opts: { tags: ReadonlySet<RecipeTag>; fitsToday: boolean; left: Left | null }): Recipe[] {
  let out = recipes.filter((r) => [...opts.tags].every((t) => r.tags.includes(t)));
  if (opts.fitsToday && opts.left) {
    const left = opts.left;
    out = out.filter((r) => fitOf(r, left).fits);
    return out.sort((a, b) => b.proteinPerServing - a.proteinPerServing || a.caloriesPerServing - b.caloriesPerServing || a.title.localeCompare(b.title));
  }
  return out.sort((a, b) => a.title.localeCompare(b.title));
}

const isSlot = (t: string): t is Slot => t === 'breakfast' || t === 'lunch' || t === 'dinner' || t === 'snack';

/**
 * The slot to log a recipe in. `now` is the slot for the time of day: it wins when the recipe has
 * that tag (tacos tagged dinner and lunch, made at 11:00, are lunch). Otherwise it's the recipe's
 * first meal tag, else `now`.
 */
export function slotForRecipe(r: Pick<Recipe, 'tags'>, now: Slot): Slot {
  const meals = r.tags.filter(isSlot);
  if (meals.length === 0 || meals.includes(now)) return now;
  return meals[0];
}

/**
 * "I made this": the recipe's own numbers at the servings made, as one row, with `source: recipe`
 * and the recipe referenced. Exact, so never estimated.
 */
export function madeThis(db: Db, r: Recipe, servings: number, p: { slot: Slot; tz: string; at: number }): Promise<string> {
  const { calories, proteinG } = recipeAt(r, servings);
  return logExactMeal(
    db,
    {
      description: r.title.slice(0, 500),
      items: [{ name: r.title.slice(0, 200), portion: `${servingsText(servings)} × serving`, calories, proteinG }],
      calories,
      proteinG,
      source: 'recipe',
      savedMeal: null,
      recipe: r.documentId,
    },
    p,
  );
}
