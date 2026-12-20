import { z } from 'zod';

import { EQUIPMENT } from './kitchen';
import { RECIPE_KEEPS_MAX_DAYS, RecipeTag } from './schemas';

/**
 * Recipe search and filters, shared by the app's Recipes screen and the connector's `find_recipes`
 * (docs/reference/ux-audit-rubric.md, "Recipe browsing"), so the two can't drift. Pure: it works
 * on whatever list it is given (the shared library, the user's own recipes, or both).
 */

/** "High protein": at least this many grams of protein per 100 kcal (decided, R-Q1). */
export const HIGH_PROTEIN_PER_100_KCAL = 8;

/** Protein per 100 kcal, to 0.1 g; null when either number is unknown or the calories are 0. */
export function proteinPer100Kcal(r: { caloriesPerServing?: number | null; proteinPerServing?: number | null }): number | null {
  const kcal = r.caloriesPerServing;
  const protein = r.proteinPerServing;
  if (kcal === null || kcal === undefined || protein === null || protein === undefined || !(kcal > 0) || !(protein >= 0)) return null;
  return Math.round((protein / kcal) * 1000) / 10;
}

export const MEAL_TYPES = ['breakfast', 'lunch', 'dinner', 'snack'] as const;
export const RECIPE_SORTS = ['title', 'most_protein', 'protein_per_100_kcal', 'quickest', 'fewest_kcal'] as const;

/** At most this many characters of search text, and this many ingredient terms. */
export const MAX_RECIPE_SEARCH = 80;
export const MAX_INGREDIENT_TERMS = 5;

const Term = z.string().trim().min(1).max(40);

/** The filters, as the connector takes them (every key optional; unknown keys refused). */
export const RecipeFilter = z
  .object({
    /** Words in the title or an ingredient name (case-insensitive). */
    search: z.string().trim().min(1).max(MAX_RECIPE_SEARCH).optional(),
    /** Any of these meal types (a group matches any). */
    meal: z.array(z.enum(MEAL_TYPES)).min(1).max(MEAL_TYPES.length).optional(),
    /** All of these tags. */
    tags: z.array(RecipeTag).min(1).max(7).optional(),
    maxPrepMinutes: z.number().int().min(1).max(1440).optional(),
    minKcal: z.number().int().min(0).max(5000).optional(),
    maxKcal: z.number().int().min(1).max(5000).optional(),
    minProteinG: z.number().min(0).max(500).optional(),
    /** At least {@link HIGH_PROTEIN_PER_100_KCAL} g of protein per 100 kcal. */
    highProtein: z.boolean().optional(),
    /** Each term must be in some ingredient name. */
    includes: z.array(Term).min(1).max(MAX_INGREDIENT_TERMS).optional(),
    /** No ingredient name may contain any of these. */
    leaveOut: z.array(Term).min(1).max(MAX_INGREDIENT_TERMS).optional(),
    sort: z.enum(RECIPE_SORTS).optional(),
    /** recipe-equipment.md §2: what the user has; only recipes needing a subset pass. Empty: the filter is off. */
    equipment: z.array(z.enum(EQUIPMENT)).max(EQUIPMENT.length).optional(),
    /** Only recipes known to keep at least this many days. */
    minKeepsDays: z.number().int().min(0).max(RECIPE_KEEPS_MAX_DAYS).optional(),
    /** `true`: only recipes known to freeze well. */
    freezes: z.literal(true).optional(),
  })
  .strict();
export type RecipeFilter = z.infer<typeof RecipeFilter>;

/** What the filters read of a recipe: the library's and a user's own recipe both have these. */
export interface FilterableRecipe {
  title: string;
  tags?: readonly string[] | null;
  prepMinutes?: number | null;
  caloriesPerServing?: number | null;
  proteinPerServing?: number | null;
  ingredients?: ReadonlyArray<{ name?: unknown }> | null;
  equipment?: readonly string[] | null;
  keepsDays?: number | null;
  freezes?: boolean | null;
}

/**
 * recipe-equipment.md §2 (App 2 on #1046): the one rule the app's browse filters and `RecipeFilter`
 * both call. Needs not known (null) never fit; `[]` (no cooking) always fits; strings compare as
 * they are, so a need the app can't name fits only when `have` holds the same string. An empty
 * `have` is the filter off: everything fits.
 */
export function equipmentFits(needs: readonly string[] | null | undefined, have: readonly string[]): boolean {
  if (have.length === 0) return true;
  if (!Array.isArray(needs)) return false;
  return needs.every((n) => have.includes(n));
}
/** Known to keep at least `days` days in the fridge. */
export const keepsAtLeast = (r: { keepsDays?: number | null }, days: number): boolean => typeof r.keepsDays === 'number' && r.keepsDays >= days;
/** Known to freeze well. */
export const freezesWell = (r: { freezes?: boolean | null }): boolean => r.freezes === true;

const lower = (s: string) => s.toLocaleLowerCase('en-US');
const namesOf = (r: FilterableRecipe): string[] =>
  Array.isArray(r.ingredients) ? r.ingredients.map((i) => (i && typeof i.name === 'string' ? lower(i.name) : '')).filter(Boolean) : [];
const has = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v);

/** Whether one recipe passes every filter. A numeric filter never passes a recipe whose number is unknown. */
export function recipeMatches(r: FilterableRecipe, f: RecipeFilter): boolean {
  const tags = Array.isArray(r.tags) ? r.tags : [];
  if (f.meal && !f.meal.some((m) => tags.includes(m))) return false;
  if (f.tags && !f.tags.every((t) => tags.includes(t))) return false;
  if (f.maxPrepMinutes !== undefined && !(has(r.prepMinutes) && r.prepMinutes <= f.maxPrepMinutes)) return false;
  if (f.minKcal !== undefined && !(has(r.caloriesPerServing) && r.caloriesPerServing >= f.minKcal)) return false;
  if (f.maxKcal !== undefined && !(has(r.caloriesPerServing) && r.caloriesPerServing <= f.maxKcal)) return false;
  if (f.minProteinG !== undefined && !(has(r.proteinPerServing) && r.proteinPerServing >= f.minProteinG)) return false;
  if (f.equipment && !equipmentFits(r.equipment, f.equipment)) return false;
  if (f.minKeepsDays !== undefined && !keepsAtLeast(r, f.minKeepsDays)) return false;
  if (f.freezes && !freezesWell(r)) return false;
  if (f.highProtein) {
    const density = proteinPer100Kcal(r);
    if (density === null || density < HIGH_PROTEIN_PER_100_KCAL) return false;
  }
  const names = f.includes || f.leaveOut || f.search ? namesOf(r) : [];
  if (f.includes && !f.includes.every((t) => names.some((n) => n.includes(lower(t))))) return false;
  if (f.leaveOut && f.leaveOut.some((t) => names.some((n) => n.includes(lower(t))))) return false;
  if (f.search) {
    const haystack = [lower(r.title), ...names];
    // Every word somewhere in the title or an ingredient
    const words = lower(f.search).split(/\s+/).filter(Boolean);
    if (!words.every((w) => haystack.some((h) => h.includes(w)))) return false;
  }
  return true;
}

const byTitle = (a: FilterableRecipe, b: FilterableRecipe) => a.title.localeCompare(b.title, 'en-US');
/** Unknown numbers sort last, whichever way. */
const numeric = (pick: (r: FilterableRecipe) => number | null | undefined, dir: 1 | -1) => (a: FilterableRecipe, b: FilterableRecipe) => {
  const x = pick(a);
  const y = pick(b);
  if (!has(x) && !has(y)) return byTitle(a, b);
  if (!has(x)) return 1;
  if (!has(y)) return -1;
  return (x - y) * dir || byTitle(a, b);
};

/** The recipes that pass every filter, in the chosen order (title by default). Doesn't change the input. */
export function filterRecipes<T extends FilterableRecipe>(recipes: readonly T[], f: RecipeFilter): T[] {
  const out = recipes.filter((r) => recipeMatches(r, f));
  const sort = f.sort ?? 'title';
  const compare =
    sort === 'most_protein'
      ? numeric((r) => r.proteinPerServing, -1)
      : sort === 'protein_per_100_kcal'
        ? numeric(proteinPer100Kcal, -1)
        : sort === 'quickest'
          ? numeric((r) => r.prepMinutes, 1)
          : sort === 'fewest_kcal'
            ? numeric((r) => r.caloriesPerServing, 1)
            : byTitle;
  return out.sort(compare);
}
