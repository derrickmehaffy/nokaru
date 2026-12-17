/**
 * Importing a recipe (recipe-import.md): from a link (`POST /api/recipes/import`, §5) or a photo
 * (`POST /api/estimate/photo` with `mode=recipe`, §2). Nothing is saved: the answer fills the form,
 * and the user checks it. Copied from app/src/features/recipes/import/read.ts and copy.ts.
 */
import { RecipeImportResult, RecipePhotoEstimate, RecipeTag as RecipeTagSchema, USER_RECIPE_LIMITS as C } from '@nokaru/shared';
import { z } from 'zod';
import { api, ApiError } from '../../data/api';
import { postRecipePhoto } from './data';
import { newIngredient, newStep, type RecipeFields, type RecipeTag } from './logic';

export const IMPORT_COPY = {
  title: 'Import a recipe',
  linkLabel: 'Link to a recipe page',
  linkHint: 'Your Nokaru server reads the page; the link isn’t kept.',
  linkImport: 'Import from link',
  linkReading: 'Reading the page…',
  linkNotHttps: 'Paste the full address of a web page, starting with https://',
  linkNoRecipe: 'No recipe found on that page · try another link or type it',
  linkFailed: 'Couldn’t read that page · check the link or try another',
  linkInvalid: 'That doesn’t look like a web address · paste the full link',
  linkBusy: 'Link imports are busy right now · try again in a few minutes',
  linkTooFast: 'A few imports at once · wait a minute, then try again',
  photoLabel: 'Photo of a recipe',
  photoHint: 'A cookbook page, a card or a screenshot (JPEG or PNG). One photo counts as one estimate. The photo is never kept; you check everything before it is saved.',
  photoImport: 'Read photo',
  reading: 'Reading the recipe…',
  notRecipe: 'That doesn’t look like a recipe · try another photo',
  failed: 'Couldn’t read that photo · try again or type the recipe',
  tooManyImports: 'That’s today’s 20 recipe imports · type the recipe or import tomorrow',
  limit: 'Today’s estimates are used up · type the recipe, or try again tomorrow',
  unavailable: 'Recipe import needs your Nokaru server’s import, and this server doesn’t have it turned on. You can still type the recipe.',
  source: (from: string) => `Imported from ${from}`,
  banner: (from: string) => `Imported from ${from} · check everything before saving`,
  cut: (ingredients: number, steps: number) =>
    [ingredients ? `${ingredients} more ingredient${ingredients === 1 ? '' : 's'}` : null, steps ? `${steps} more step${steps === 1 ? '' : 's'}` : null].filter(Boolean).join(' and ') +
    ' didn’t fit and weren’t imported.',
} as const;

type Answer = Extract<RecipePhotoEstimate, { kind: 'recipe' }>;

export interface Prefill {
  fields: RecipeFields;
  banner: string;
}

function prefillOf(a: Answer, from: string): Prefill | null {
  const title = a.title.trim().slice(0, C.title);
  const all = a.ingredients.map((i) => ({ qty: (i.qty ?? '').trim().slice(0, C.ingredientQty), name: i.name.trim().slice(0, C.ingredientName) })).filter((i) => i.name !== '');
  if (!title || all.length === 0) return null;
  const steps = (a.steps ?? []).map((s) => s.trim().slice(0, C.step)).filter((s) => s !== '');
  const tags = [...new Set((a.tags ?? []).flatMap((t) => (RecipeTagSchema.safeParse(t).success && t !== 'quick' ? [t as RecipeTag] : [])))].slice(0, C.tags);
  const servings = a.servings == null ? null : Math.round(a.servings * 100) / 100;
  const cutI = (a.truncated?.ingredients ?? 0) + Math.max(0, all.length - C.ingredients);
  const cutS = (a.truncated?.steps ?? 0) + Math.max(0, steps.length - C.steps);
  const fields: RecipeFields = {
    title,
    summary: '',
    // No default: "1" would be a guess, so the form asks
    servings: servings != null && servings > 0 ? String(servings) : '',
    prepMinutes: a.prepMinutes != null ? String(a.prepMinutes) : '',
    tags,
    ingredients: all.slice(0, C.ingredients).map((i) => newIngredient(i.qty, i.name)),
    steps: steps.length ? steps.slice(0, C.steps).map((s) => newStep(s)) : [newStep()],
    calories: a.perServing ? String(a.perServing.kcal) : '',
    protein: a.perServing ? String(Math.round(a.perServing.proteinG * 10) / 10) : '',
    source: IMPORT_COPY.source(from).slice(0, C.source),
  };
  const cut = cutI || cutS ? ` ${IMPORT_COPY.cut(cutI, cutS)}` : '';
  return { fields, banner: `${IMPORT_COPY.banner(from)}.${cut}` };
}

export type ImportResult = { ok: true; prefill: Prefill } | { ok: false; message: string };

/** The link as it's sent, or why it can't be: https only, an absolute address with a host. */
export function linkToSend(text: string): { ok: true; url: string } | { ok: false; message: string } {
  const url = text.trim();
  if (!url || url.length > 2048 || /\s/.test(url) || !/^https:\/\//i.test(url)) return { ok: false, message: IMPORT_COPY.linkNotHttps };
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || !parsed.hostname) return { ok: false, message: IMPORT_COPY.linkNotHttps };
  } catch {
    return { ok: false, message: IMPORT_COPY.linkNotHttps };
  }
  return { ok: true, url };
}

function limitMessage(e: ApiError): string | null {
  if (e.code === 'too_many_imports') return IMPORT_COPY.tooManyImports;
  if (e.code === 'daily_limit' || e.code === 'budget' || e.code === 'user_budget') return IMPORT_COPY.limit;
  return null;
}

const LinkResponse = z.object({ data: z.union([RecipeImportResult, z.object({ kind: z.string() }).loose()]) });

/** A recipe from a link. The link goes once, in the body, and is never kept or logged here. */
export async function importLink(url: string): Promise<ImportResult> {
  try {
    const raw = await api<unknown>('POST', '/api/recipes/import', { data: { url } });
    const parsed = LinkResponse.safeParse(raw);
    if (!parsed.success) return { ok: false, message: IMPORT_COPY.linkFailed };
    const est = parsed.data.data;
    if ((est.kind === 'recipe' || est.kind === 'unknown') && !RecipeImportResult.safeParse(est).success) return { ok: false, message: IMPORT_COPY.linkFailed };
    if (est.kind !== 'recipe') return { ok: false, message: IMPORT_COPY.linkNoRecipe };
    const answer = est as Extract<RecipeImportResult, { kind: 'recipe' }>;
    const prefill = prefillOf(answer, answer.site ?? 'a link');
    return prefill ? { ok: true, prefill } : { ok: false, message: IMPORT_COPY.linkNoRecipe };
  } catch (e) {
    if (e instanceof ApiError) {
      if (e.status === 404) return { ok: false, message: IMPORT_COPY.unavailable };
      if (e.code === 'import_failed') return { ok: false, message: IMPORT_COPY.linkFailed };
      if (e.code === 'invalid_url') return { ok: false, message: IMPORT_COPY.linkInvalid };
      if (e.code === 'import_unavailable') return { ok: false, message: IMPORT_COPY.linkBusy };
      if (e.code === 'too_many_imports' && e.status === 429) return { ok: false, message: IMPORT_COPY.tooManyImports };
      const limit = limitMessage(e);
      if (limit) return { ok: false, message: limit };
    }
    return { ok: false, message: IMPORT_COPY.linkFailed };
  }
}

/** A photo, made a JPEG of at most 1568 px on the long edge (photo.md), as the app sends it. */
async function toJpeg(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1568 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error('encode'))), 'image/jpeg', 0.85));
}

const PhotoResponse = z.object({ data: z.union([RecipePhotoEstimate, z.object({ kind: z.string() }).loose()]) });

export async function importPhoto(file: File): Promise<ImportResult> {
  let jpeg: Blob;
  try {
    jpeg = await toJpeg(file);
  } catch {
    return { ok: false, message: IMPORT_COPY.failed };
  }
  try {
    const parsed = PhotoResponse.safeParse(await postRecipePhoto(jpeg));
    if (!parsed.success) return { ok: false, message: IMPORT_COPY.failed };
    const est = parsed.data.data;
    if (est.kind === 'recipe' && !RecipePhotoEstimate.safeParse(est).success) return { ok: false, message: IMPORT_COPY.failed };
    if (est.kind !== 'recipe') return { ok: false, message: IMPORT_COPY.notRecipe };
    const prefill = prefillOf(est as Answer, 'a photo');
    return prefill ? { ok: true, prefill } : { ok: false, message: IMPORT_COPY.notRecipe };
  } catch (e) {
    if (e instanceof ApiError) {
      if (e.status === 404) return { ok: false, message: IMPORT_COPY.unavailable };
      const limit = limitMessage(e);
      if (limit) return { ok: false, message: limit };
    }
    return { ok: false, message: IMPORT_COPY.failed };
  }
}
