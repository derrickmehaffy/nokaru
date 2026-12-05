/**
 * The My recipes form's fields as text, and the rules that turn them into a recipe
 * (docs/contracts/user-recipes.md §2). Pure, so every rule is pinned by tests; the screen only
 * shows what this returns.
 */
import { quickFromMinutes, type RecipeTag } from '../logic';
import { USER_RECIPE_LIMITS as C, UserRecipeInput } from '@nokaru/shared';
import type { MyRecipeDraft } from './data';
import type { UserRecipeRow } from './schema';

export interface RecipeFields {
  title: string;
  summary: string;
  servings: string;
  prepMinutes: string;
  tags: RecipeTag[];
  ingredients: { qty: string; name: string }[];
  steps: string[];
  /** Blank: the server estimates it (§3). */
  calories: string;
  protein: string;
  /** Where it came from ("Imported from a photo"): the user's own text, blank for none. */
  source: string;
}

export type FieldKey = 'title' | 'servings' | 'prepMinutes' | 'ingredients' | 'steps' | 'calories' | 'protein';

export const EMPTY_FIELDS: RecipeFields = {
  title: '',
  summary: '',
  servings: '1',
  prepMinutes: '',
  tags: [],
  ingredients: [{ qty: '', name: '' }],
  steps: [''],
  calories: '',
  protein: '',
  source: '',
};

export function fieldsOf(row: UserRecipeRow): RecipeFields {
  return {
    title: row.title,
    summary: row.summary ?? '',
    servings: String(row.servings),
    prepMinutes: String(row.prepMinutes),
    tags: [...row.tags],
    ingredients: row.ingredients.length ? row.ingredients.map((i) => ({ ...i })) : [{ qty: '', name: '' }],
    steps: row.steps.length ? [...row.steps] : [''],
    calories: row.caloriesPerServing != null ? String(row.caloriesPerServing) : '',
    protein: row.proteinPerServing != null ? String(row.proteinPerServing) : '',
    source: row.source ?? '',
  };
}

export const RECIPE_FORM_COPY = {
  title: 'Give it a name.',
  servings: `Servings: more than 0, up to ${C.servings}.`,
  prepMinutes: 'Prep time in whole minutes, up to 24 hours.',
  ingredients: `Add at least one ingredient (up to ${C.ingredients}).`,
  steps: `Up to ${C.steps} steps.`,
  calories: `Calories a serving: a whole number from 1 to ${C.caloriesPerServing.toLocaleString('en-US')}, or leave it blank to estimate.`,
  protein: `Protein a serving: 0 to ${C.proteinPerServing} g, or leave it blank to estimate.`,
  both: 'Fill in both calories and protein, or leave both blank to estimate them.',
  invalid: "Something in this recipe can't be saved. Check each field.",
} as const;

const num = (s: string) => (s.trim() === '' ? null : Number(s.trim().replace(',', '.')));

/**
 * The recipe these fields make, or what's wrong with them. Blank ingredient rows and steps are
 * dropped; calories and protein are both typed, or both left blank for the estimator (one alone is
 * an error, never silently dropped).
 */
export function recipeDraft(f: RecipeFields): { draft: MyRecipeDraft } | { errors: Partial<Record<FieldKey, string>> } {
  const errors: Partial<Record<FieldKey, string>> = {};
  const title = f.title.trim();
  if (!title || title.length > C.title) errors.title = RECIPE_FORM_COPY.title;
  const servingsRaw = num(f.servings);
  // Checked as it will be stored (2 decimals): 0.001 rounds to 0, which isn't a serving count (QA 1)
  const servings = servingsRaw == null || !Number.isFinite(servingsRaw) ? null : Math.round(servingsRaw * 100) / 100;
  if (servings == null || servings <= 0 || servings > C.servings) errors.servings = RECIPE_FORM_COPY.servings;
  const prep = num(f.prepMinutes) ?? 0;
  if (!Number.isInteger(prep) || prep < 0 || prep > C.prepMinutes) errors.prepMinutes = RECIPE_FORM_COPY.prepMinutes;
  const ingredients = f.ingredients.map((i) => ({ qty: i.qty.trim(), name: i.name.trim() })).filter((i) => i.name !== '');
  if (ingredients.length === 0 || ingredients.length > C.ingredients) errors.ingredients = RECIPE_FORM_COPY.ingredients;
  const steps = f.steps.map((s) => s.trim()).filter((s) => s !== '');
  if (steps.length > C.steps) errors.steps = RECIPE_FORM_COPY.steps;
  const kcal = num(f.calories);
  const protein = num(f.protein);
  if (kcal != null && (!Number.isInteger(kcal) || kcal < 1 || kcal > C.caloriesPerServing)) errors.calories = RECIPE_FORM_COPY.calories;
  if (protein != null && (!Number.isFinite(protein) || protein < 0 || protein > C.proteinPerServing)) errors.protein = RECIPE_FORM_COPY.protein;
  // One alone would be dropped silently (the estimator sets both): say so instead (QA 1)
  if ((kcal == null) !== (protein == null) && !errors.calories && !errors.protein) {
    if (kcal == null) errors.calories = RECIPE_FORM_COPY.both;
    else errors.protein = RECIPE_FORM_COPY.both;
  }
  if (Object.keys(errors).length) return { errors };

  const both = kcal != null && protein != null;
  const draft: MyRecipeDraft = {
    title,
    summary: f.summary.trim() || null,
    ingredients: ingredients.map((i) => ({ qty: i.qty.slice(0, C.ingredientQty), name: i.name.slice(0, C.ingredientName) })),
    steps: steps.map((s) => s.slice(0, C.step)),
    servings: servings!,
    prepMinutes: prep,
    // Quick comes from the minutes, so older apps' Quick chip still finds it (browse option B)
    tags: quickFromMinutes([...new Set(f.tags)], prep).slice(0, C.tags),
    caloriesPerServing: both ? kcal : null,
    proteinPerServing: both ? Math.round(protein! * 10) / 10 : null,
    source: f.source.trim().slice(0, C.source) || null,
  };
  // The same rules the outbox applies (and the server): never queue what would be refused
  const ok = UserRecipeInput.omit({ clientId: true }).safeParse(draft);
  if (!ok.success) {
    // Name the field the rule refused, never a guess (QA 1: a bad number showed "Give it a name.")
    const field = ok.error.issues[0]?.path[0];
    const key: FieldKey =
      field === 'servings' ? 'servings' : field === 'prepMinutes' ? 'prepMinutes' : field === 'ingredients' ? 'ingredients' : field === 'steps' ? 'steps' : field === 'caloriesPerServing' ? 'calories' : field === 'proteinPerServing' ? 'protein' : 'title';
    return { errors: { [key]: key === 'title' && field !== 'title' ? RECIPE_FORM_COPY.invalid : RECIPE_FORM_COPY[key] } };
  }
  return { draft };
}

/**
 * What an edit sends: the draft, less calories and protein when they're the stored values (QA 1).
 * Re-sending estimated numbers would mark them as typed by the user (§3) and block a later
 * "Estimate again" from ever replacing them; only a change the user made goes up.
 */
export function editPatch(draft: MyRecipeDraft, row: Pick<UserRecipeRow, 'caloriesPerServing' | 'proteinPerServing' | 'source'>): Partial<MyRecipeDraft> {
  const { caloriesPerServing, proteinPerServing, source, ...rest } = draft;
  const changed = caloriesPerServing !== row.caloriesPerServing || proteinPerServing !== row.proteinPerServing;
  // Source only when the user changed it: a PUT without it keeps the server's (recipe-import.md
  // §1), so one set on another device isn't cleared before this phone has pulled it
  const withSource = (source ?? null) !== (row.source ?? null) ? { source } : {};
  return changed ? { ...rest, caloriesPerServing, proteinPerServing, ...withSource } : { ...rest, ...withSource };
}

