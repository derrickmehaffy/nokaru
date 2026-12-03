/**
 * Recipe import from a photo (docs/contracts/recipe-import.md §2, #451): the photo is resized on the phone
 * and read by `POST /api/estimate/photo` with `mode=recipe`. That call stores nothing and counts as
 * one estimate; what it reads only fills New recipe, which the user checks and saves.
 *
 * The server trims to the user-recipe caps and the shared schema checks them; blank lines and
 * repeated tags are dropped here too, so the form never starts with what the outbox would refuse.
 */
import { RecipeImportResult, RecipePhotoEstimate, RecipeTag as RecipeTagSchema, USER_RECIPE_LIMITS as C } from '@nokaru/shared';
import { z } from 'zod';

import { ApiError, apiFetch } from '@/api/client';
import { LABEL_READ_TIMEOUT_MS } from '@/features/meal/labelPhoto';
import { mealPhotoMessage } from '@/features/photo/mealPhoto';

import type { RecipeTag } from '../logic';
import type { RecipeFields } from '../mine/form';
import { IMPORT_COPY } from './copy';
import type { RecipePrefill } from './prefill';
import { errorKind } from '@/features/meal/logSafe';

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

type RecipeAnswer = Extract<RecipePhotoEstimate, { kind: 'recipe' }>;
// The answer (recipe-import.md §2), parsed strictly against the shared schema; any other kind is
// "not a recipe" (unknown, or a kind this app doesn't know)
const RecipeResponse = z.object({ data: z.union([RecipePhotoEstimate, z.object({ kind: z.string() }).loose()]) });

/** The answer, trimmed to the user-recipe caps. Pure. */
export function trimRead(a: RecipeAnswer): RecipeRead | null {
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
    // A malformed recipe falls to the loose branch: a failed read, never a half-filled form
    if (est.kind === 'recipe' && !RecipePhotoEstimate.safeParse(est).success) return { ok: false, message: IMPORT_COPY.failed };
    if (est.kind !== 'recipe') return { ok: false, message: IMPORT_COPY.notRecipe, notRecipe: true };
    const read = trimRead(est as RecipeAnswer);
    if (!read) return { ok: false, message: IMPORT_COPY.notRecipe, notRecipe: true };
    return { ok: true, read };
  } catch (e) {
    if (!(e instanceof ApiError) || e.kind === 'offline') console.warn('recipe photo: read failed', errorKind(e));
    return { ok: false, message: importMessage(e), ...(e instanceof ApiError && e.kind === 'offline' ? { offline: true } : {}) };
  }
}

/**
 * New recipe's starting values from a read. What the photo didn't give stays blank, so the form
 * asks (servings has no default here: "1" would be a guess). Printed numbers become the user's own;
 * none, and the server estimates them on save.
 */
export function prefillOf(read: RecipeRead, from: string = IMPORT_COPY.fromPhoto): RecipePrefill {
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
    source: IMPORT_COPY.source(from).slice(0, C.source),
  };
  const cut = read.cut.ingredients || read.cut.steps ? ` ${IMPORT_COPY.cut(read.cut.ingredients, read.cut.steps)}` : '';
  return { fields, banner: `${IMPORT_COPY.banner(from)}.${cut}` };
}

/** The longest link sent (recipe-import.md §5.1: 400 `invalid_url` past it). */
export const MAX_LINK = 2_048;

/**
 * The link as it's sent, or why it can't be: trimmed, https only, an absolute address with a host
 * (Security: checked here too, so a typo never reaches the server). The server checks everything
 * again (§5.2–§5.4); this is only the user's first answer.
 */
export function linkToSend(text: string): { ok: true; url: string } | { ok: false; message: string } {
  const url = text.trim();
  if (!url || url.length > MAX_LINK || /\s/.test(url) || !/^https:\/\//i.test(url)) return { ok: false, message: IMPORT_COPY.linkNotHttps };
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || !parsed.hostname) return { ok: false, message: IMPORT_COPY.linkNotHttps };
  } catch {
    return { ok: false, message: IMPORT_COPY.linkNotHttps };
  }
  return { ok: true, url };
}

/** Why a link import failed, in the import's words (§5.1). Never names the link. */
export function linkMessage(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.kind === 'offline') return IMPORT_COPY.linkOffline;
    if (e.code === 'import_failed') return IMPORT_COPY.linkFailed;
    if (e.code === 'invalid_url') return IMPORT_COPY.linkInvalid;
    if (e.code === 'import_unavailable') return IMPORT_COPY.linkBusy;
    // The day's 20 and the minute's 5 share the code (§5.5): a short wait is the minute's
    if (e.code === 'too_many_imports') return e.retryAfterS != null && e.retryAfterS <= 120 ? IMPORT_COPY.linkTooFast : IMPORT_COPY.tooManyImports;
    if (e.code === 'daily_limit' || e.code === 'budget' || e.code === 'user_budget') return importMessage(e);
  }
  return IMPORT_COPY.linkFailed;
}

export type LinkReadResult = { ok: true; read: RecipeRead; site: string | null } | { ok: false; message: string; noRecipe?: boolean; offline?: boolean };

const LinkResponse = z.object({ data: z.union([RecipeImportResult, z.object({ kind: z.string() }).loose()]) });

/**
 * A recipe from a link (recipe-import.md §5): the server fetches and reads the page. The link is
 * sent once, in the body (never a URL parameter), and never logged or kept here. Never throws.
 */
export async function readRecipeLink(url: string, signal?: AbortSignal): Promise<LinkReadResult> {
  try {
    const raw = await apiFetch('/api/recipes/import', { method: 'POST', body: JSON.stringify({ data: { url } }), signal, timeoutMs: LABEL_READ_TIMEOUT_MS });
    const parsed = LinkResponse.safeParse(raw);
    if (!parsed.success) return { ok: false, message: IMPORT_COPY.linkFailed };
    const est = parsed.data.data;
    // A malformed answer is a failed read, never a half-filled form
    if ((est.kind === 'recipe' || est.kind === 'unknown') && !RecipeImportResult.safeParse(est).success) return { ok: false, message: IMPORT_COPY.linkFailed };
    if (est.kind !== 'recipe') return { ok: false, message: IMPORT_COPY.linkNoRecipe, noRecipe: true };
    const answer = est as Extract<RecipeImportResult, { kind: 'recipe' }>;
    const read = trimRead(answer);
    if (!read) return { ok: false, message: IMPORT_COPY.linkNoRecipe, noRecipe: true };
    return { ok: true, read, site: answer.site };
  } catch (e) {
    // The error's kind only: never the link
    if (!(e instanceof ApiError) || e.kind === 'offline') console.warn('recipe link: import failed', errorKind(e));
    return { ok: false, message: linkMessage(e), ...(e instanceof ApiError && e.kind === 'offline' ? { offline: true } : {}) };
  }
}
