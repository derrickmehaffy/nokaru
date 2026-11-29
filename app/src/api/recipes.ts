/**
 * The shared recipe library (public read, docs/contracts/sync.md "Recipes are public read").
 * Fetched WITHOUT Authorization so the server's response cache can serve it, with an explicit
 * fields[...] list (roadmap §3.6) and never populate. Not part of the SQLite sync.
 */
import { Recipe } from '@nokaru/shared';
import { z } from 'zod';

import { apiFetch } from './client';

/** Every field the shared Recipe schema reads, so a response parses with it. */
export const RECIPE_FIELDS = Object.keys(Recipe.shape) as (keyof Recipe)[];

/** `fields[0]=documentId&fields[1]=title…` (brackets encoded). */
export function recipeFieldsQuery(): string {
  return RECIPE_FIELDS.map((f, i) => `${encodeURIComponent(`fields[${i}]`)}=${encodeURIComponent(f)}`).join('&');
}

const RecipeList = z.object({ data: z.array(Recipe) });
const RecipeOne = z.object({ data: Recipe });

/** The library is small (~25); one page of up to 200, no count (roadmap §3.6). */
const LIST_PAGE = 'pagination[start]=0&pagination[limit]=200&pagination[withCount]=false'
  .split('&')
  .map((kv) => {
    const [k, v] = kv.split('=');
    return `${encodeURIComponent(k)}=${v}`;
  })
  .join('&');

export async function listRecipes(opts: { signal?: AbortSignal } = {}): Promise<Recipe[]> {
  const res = await apiFetch(`/api/recipes?${recipeFieldsQuery()}&${LIST_PAGE}`, { auth: false, schema: RecipeList, signal: opts.signal });
  return res.data;
}

export async function getRecipe(documentId: string, opts: { signal?: AbortSignal } = {}): Promise<Recipe> {
  const res = await apiFetch(`/api/recipes/${encodeURIComponent(documentId)}?${recipeFieldsQuery()}`, {
    auth: false,
    schema: RecipeOne,
    signal: opts.signal,
  });
  return res.data;
}
