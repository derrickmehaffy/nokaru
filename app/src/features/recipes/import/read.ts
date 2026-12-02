/**
 * Recipe import from a photo (docs/contracts/recipe-import.md §2, #451): the photo is resized on the phone
 * and read by `POST /api/estimate/photo` with `mode=recipe`. That call stores nothing and counts as
 * one estimate; what it reads only fills New recipe, which the user checks and saves.
 *
 * The server trims to the user-recipe caps; the answer is trimmed here again, so a server that
 * doesn't can never fill the form with what the outbox would refuse.
 */
import { RecipeTag as RecipeTagSchema, USER_RECIPE_LIMITS as C } from '@nokaru/shared';
import { z } from 'zod';

import { ApiError, apiFetch } from '@/api/client';
import { LABEL_READ_TIMEOUT_MS } from '@/features/meal/labelPhoto';
import { mealPhotoMessage } from '@/features/photo/mealPhoto';

import type { RecipeTag } from '../logic';
import type { RecipeFields } from '../mine/form';
import { IMPORT_COPY } from './copy';
import type { RecipePrefill } from './prefill';

/** What a recipe photo read gives, trimmed to the caps. */
export interface RecipeRead {
  title: string;
  servings: number | null;
  prepMinutes: number | null;
  ingredients: { qty: string; name: string }[];
  steps: string[];
  tags: RecipeTag[];
  perServing: { kcal: number; proteinG: number } | null;
  /** Lines that didn't fit (the server's count plus any cut here). */
  cut: { ingredients: number; steps: number };
}

export type RecipeReadResult = { ok: true; read: RecipeRead } | { ok: false; message: string; notRecipe?: boolean; offline?: boolean };

const count = z.int().min(0).catch(0);
const RecipeAnswer = z.object({
  kind: z.literal('recipe'),
  title: z.string().trim().min(1),
  servings: z.number().positive().max(C.servings).nullable().optional().catch(null),
  prepMinutes: z.int().min(0).max(C.prepMinutes).nullable().optional().catch(null),
  ingredients: z.array(z.object({ qty: z.string().nullable().optional().catch(''), name: z.string() })).min(1),
  steps: z.array(z.string()).optional().catch([]),
  tags: z.array(z.unknown()).optional().catch([]),
  // Only as printed on the source; both or neither (the form's rule)
  perServing: z
    .object({ kcal: z.int().min(1).max(C.caloriesPerServing), proteinG: z.number().min(0).max(C.proteinPerServing) })
    .nullable()
    .optional()
    .catch(null),
  truncated: z.object({ ingredients: count, steps: count }).optional().catch(undefined),
});
const RecipeResponse = z.object({ data: z.union([RecipeAnswer, z.object({ kind: z.string() }).loose()]) });

/** The answer, trimmed to the user-recipe caps. Pure. */
export function trimRead(a: z.infer<typeof RecipeAnswer>): RecipeRead | null {
  const title = a.title.trim().slice(0, C.title);
  const allIngredients = a.ingredients.map((i) => ({ qty: (i.qty ?? '').trim().slice(0, C.ingredientQty), name: i.name.trim().slice(0, C.ingredientName) })).filter((i) => i.name !== '');
  if (!title || allIngredients.length === 0) return null;
  const allSteps = (a.steps ?? []).map((s) => s.trim().slice(0, C.step)).filter((s) => s !== '');
  const tags = [...new Set((a.tags ?? []).flatMap((t) => (RecipeTagSchema.safeParse(t).success ? [t as RecipeTag] : [])))].slice(0, C.tags);
  const servings = a.servings == null ? null : Math.round(a.servings * 100) / 100;
  return {
    title,
    servings: servings != null && servings > 0 ? servings : null,
    prepMinutes: a.prepMinutes ?? null,
    ingredients: allIngredients.slice(0, C.ingredients),
    steps: allSteps.slice(0, C.steps),
    tags,
    perServing: a.perServing ? { kcal: a.perServing.kcal, proteinG: Math.round(a.perServing.proteinG * 10) / 10 } : null,
    cut: {
      ingredients: (a.truncated?.ingredients ?? 0) + Math.max(0, allIngredients.length - C.ingredients),
      steps: (a.truncated?.steps ?? 0) + Math.max(0, allSteps.length - C.steps),
    },
  };
}

function recipeForm(jpeg: Uint8Array): FormData {
  const form = new FormData();
  form.append('mode', 'recipe');
  // expo/fetch (the global fetch) sends a part with name, type and bytes() as a file (#277)
  form.append('image', { name: 'recipe.jpg', type: 'image/jpeg', bytes: async () => jpeg } as unknown as Blob);
  return form;
}

/** Why a read failed, in the import's words (limits as for meals: one read is one estimate, plus the import cap). */
export function importMessage(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.kind === 'offline') return IMPORT_COPY.offline;
    // The import cap (recipe-import.md §2: 20 a day), apart from the estimate limits
    if (e.code === 'too_many_imports') return IMPORT_COPY.tooManyImports;
    if (e.code === 'daily_limit' || e.code === 'budget' || e.code === 'user_budget' || e.code === 'in_flight' || e.status === 413 || e.status === 415 || e.code?.startsWith('image_'))
      return mealPhotoMessage(e).replace('type the meal', 'type the recipe');
  }
  return IMPORT_COPY.failed;
}

/** The read. Never throws; never logs the photo or what was read. */
export async function readRecipePhoto(jpeg: Uint8Array, signal?: AbortSignal): Promise<RecipeReadResult> {
  try {
    const raw = await apiFetch('/api/estimate/photo', { method: 'POST', body: recipeForm(jpeg), signal, timeoutMs: LABEL_READ_TIMEOUT_MS });
    const parsed = RecipeResponse.safeParse(raw);
    if (!parsed.success) return { ok: false, message: IMPORT_COPY.failed };
    const est = parsed.data.data;
    // Not a recipe: `{ kind: "unknown", wanted: "recipe" }`; any other kind reads the same here
    const answer = est.kind === 'recipe' ? RecipeAnswer.safeParse(est) : null;
    if (!answer) return { ok: false, message: IMPORT_COPY.notRecipe, notRecipe: true };
    const read = answer.success ? trimRead(answer.data) : null;
    if (!read) return { ok: false, message: answer.success ? IMPORT_COPY.notRecipe : IMPORT_COPY.failed, ...(answer.success ? { notRecipe: true } : {}) };
    return { ok: true, read };
  } catch (e) {
    if (!(e instanceof ApiError) || e.kind === 'offline') console.warn('recipe photo: read failed', e instanceof Error ? e.message : e);
    return { ok: false, message: importMessage(e), ...(e instanceof ApiError && e.kind === 'offline' ? { offline: true } : {}) };
  }
}

/**
 * New recipe's starting values from a read. What the photo didn't give stays blank, so the form
 * asks (servings has no default here: "1" would be a guess). Printed numbers become the user's own;
 * none, and the server estimates them on save.
 */
export function prefillOf(read: RecipeRead): RecipePrefill {
  const fields: RecipeFields = {
    title: read.title,
    summary: '',
    servings: read.servings != null ? String(read.servings) : '',
    prepMinutes: read.prepMinutes != null ? String(read.prepMinutes) : '',
    tags: [...read.tags],
    ingredients: read.ingredients.map((i) => ({ ...i })),
    steps: read.steps.length ? [...read.steps] : [''],
    calories: read.perServing ? String(read.perServing.kcal) : '',
    protein: read.perServing ? String(read.perServing.proteinG) : '',
    source: IMPORT_COPY.sourcePhoto,
  };
  const cut = read.cut.ingredients || read.cut.steps ? ` ${IMPORT_COPY.cut(read.cut.ingredients, read.cut.steps)}` : '';
  return { fields, banner: `${IMPORT_COPY.banner}.${cut}` };
}
