/**
 * The recipe library (product design REC-01, REC-02): the shared recipes, what fits what is left
 * today, and "I made this", which logs the recipe's own numbers at the servings made (source
 * `recipe`, no estimate).
 */
import type { Recipe } from '@nokaru/shared';

import type { Db } from '@/data/db';
import type { Slot } from '@/data/schema';
import { logExactMeal, type ExactMeal } from '@/features/today/logic';

export type RecipeTag = Recipe['tags'][number];

/** Every tag with its name (a recipe page lists them). */
export const TAG_CHIPS: readonly { tag: RecipeTag; label: string }[] = [
  { tag: 'breakfast', label: 'Breakfast' },
  { tag: 'lunch', label: 'Lunch' },
  { tag: 'dinner', label: 'Dinner' },
  { tag: 'snack', label: 'Snack' },
  { tag: 'quick', label: 'Quick' },
  { tag: 'meal-prep', label: 'Meal prep' },
  { tag: 'protein-powder', label: 'Protein powder' },
];
/**
 * The tags a recipe of yours can be given in its form. Quick isn't one: it's worked out from the
 * prep minutes when saved ({@link quickFromMinutes}), and browsing uses the minutes themselves.
 */
export const FORM_TAG_CHIPS = TAG_CHIPS.filter((c) => c.tag !== 'quick');
/** Prep minutes at or under this make a recipe "quick" (the tag older apps' Quick chip reads). */
export const QUICK_MINUTES = 30;
/** `tags` with `quick` set when prep minutes are known and 30 or less, and cleared otherwise. */
export function quickFromMinutes(tags: readonly RecipeTag[], prepMinutes: number): RecipeTag[] {
  const rest = tags.filter((t) => t !== 'quick');
  return prepMinutes > 0 && prepMinutes <= QUICK_MINUTES ? [...rest, 'quick'] : rest;
}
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
 * A recipe as one exact meal at `servings`: the recipe's own numbers as one row, with
 * `source: recipe` and the recipe referenced. Exact, so never estimated.
 */
export function recipeMeal(r: Recipe, servings: number): ExactMeal {
  const { calories, proteinG } = recipeAt(r, servings);
  return {
    description: r.title.slice(0, 500),
    items: [{ name: r.title.slice(0, 200), portion: `${servingsText(servings)} × serving`, calories, proteinG }],
    calories,
    proteinG,
    source: 'recipe',
    savedMeal: null,
    recipe: r.documentId,
  };
}

/** "I made this": {@link recipeMeal} at the servings made, logged in `p.slot`. */
export function madeThis(db: Db, r: Recipe, servings: number, p: { slot: Slot; tz: string; at: number }): Promise<string> {
  return logExactMeal(db, recipeMeal(r, servings), p);
}
