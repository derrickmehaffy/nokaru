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

/** A page's size when the caller gives none (recipes/store.ts reads pages of its own size). */
const DEFAULT_PAGE_SIZE = 100;

/**
 * What the list asks the server for, beyond paging: Strapi's own `filters` and `sort`
 * (https://docs.strapi.io/cms/api/rest/filters, …/sort-pagination). Empty today: every filter on the
 * Recipes screen runs on the phone over the whole library ("Fits today" and hidden recipes depend
 * on the phone's own data). Later filters (prep time, calories, protein, ingredients) and sorting
 * can be sent here without changing the paging; the server's content API decides which fields it
 * allows.
 */
export interface RecipeQuery {
  /** Strapi filters, e.g. `{ prepMinutes: { $lte: 20 } }`. */
  filters?: Record<string, unknown>;
  /** Extra sort keys, e.g. `['caloriesPerServing:asc']`; `documentId:asc` always comes last. */
  sort?: readonly string[];
}

/** `{ a: { $lte: 20 } }` → `filters[a][$lte]=20` (brackets encoded), arrays by index. */
function bracketed(prefix: string, value: unknown): [string, string][] {
  if (value === null || value === undefined) return [];
  if (Array.isArray(value)) return value.flatMap((v, i) => bracketed(`${prefix}[${i}]`, v));
  if (typeof value === 'object') return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) => bracketed(`${prefix}[${k}]`, v));
  return [[prefix, String(value)]];
}

/**
 * The query string for one page. Pages are sorted by `documentId` last so offsets are stable
 * between requests (the screen sorts what it shows itself); no count, so the server never counts.
 */
export function recipePageQuery(page: { start: number; limit: number }, query: RecipeQuery = {}): string {
  const sort = [...(query.sort ?? []), 'documentId:asc'];
  const pairs: [string, string][] = [
    ...bracketed('filters', query.filters),
    ...sort.map((v, i): [string, string] => [`sort[${i}]`, v]),
    ['pagination[start]', String(page.start)],
    ['pagination[limit]', String(page.limit)],
    ['pagination[withCount]', 'false'],
  ];
  return [recipeFieldsQuery(), ...pairs.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)].join('&');
}

/**
 * One page of the library (recipes/store.ts reads every page). With no arguments: the first page.
 * A page shorter than `limit` is the last.
 */
export async function listRecipes(
  opts: { start?: number; limit?: number; query?: RecipeQuery; signal?: AbortSignal } = {},
): Promise<Recipe[]> {
  const q = recipePageQuery({ start: opts.start ?? 0, limit: opts.limit ?? DEFAULT_PAGE_SIZE }, opts.query);
  const res = await apiFetch(`/api/recipes?${q}`, { auth: false, schema: RecipeList, signal: opts.signal });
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
