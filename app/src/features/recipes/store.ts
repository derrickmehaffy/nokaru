/**
 * The recipe library, cached on the device (offline, X-01): the last list read is kept in kv and
 * shown at once; it is read again when older than the server's cache (5 minutes) and the app is
 * online. A failed read keeps what is cached. Shared, read-only data: not part of the sync.
 *
 * Read in pages of RECIPE_PAGE_SIZE until a short page, so the library can grow past the server's
 * 200 limit. The whole library is kept, because every filter on the Recipes screen, the fill picks
 * and Hidden recipes work over all of it on the phone. A read replaces the cache only once complete:
 * a failed page keeps the library this phone had. With nothing cached yet (a first run), each page
 * shows as it arrives and `paging` says more are coming. At most MAX_RECIPE_PAGES pages are read,
 * so a server that never sends a short page can't keep the loop going.
 */
import { Recipe } from '@nokaru/shared';
import Storage from 'expo-sqlite/kv-store';
import { z } from 'zod';
import { create } from 'zustand';

import { listRecipes } from '@/api/recipes';
import { now } from '@/data/clock';
import { errorKind } from '@/features/meal/logSafe';

import { resetBrowse } from './browse/store';

export const RECIPES_CACHE_KEY = 'recipes.cache';
/** As long as the server's own Cache-Control (300 s). */
export const RECIPES_FRESH_MS = 5 * 60_000;
/** Recipes per page: half the server's `maxLimit` (200, server/config/api.ts). */
export const RECIPE_PAGE_SIZE = 100;
/** The page loop's bound: 20 × 100 recipes, far past the library's planned size (PM). */
export const MAX_RECIPE_PAGES = 20;

const Cache = z.object({ fetchedAt: z.number(), recipes: z.array(Recipe) });

interface RecipesState {
  recipes: Recipe[];
  fetchedAt: number | null;
  /** A read is running. */
  loading: boolean;
  /** A first read is still fetching pages: what shows is the start of the library. */
  paging: boolean;
  /** A first read failed after some pages: what shows is only part of the library (not cached). */
  incomplete: boolean;
  /** The last read failed (offline, or the server). What is cached still shows. */
  failed: boolean;
}

function load(): Pick<RecipesState, 'recipes' | 'fetchedAt'> {
  try {
    const raw = Storage.getItemSync(RECIPES_CACHE_KEY);
    const parsed = raw ? Cache.safeParse(JSON.parse(raw)) : null;
    return parsed?.success ? parsed.data : { recipes: [], fetchedAt: null };
  } catch {
    return { recipes: [], fetchedAt: null };
  }
}

export const useRecipes = create<RecipesState>()(() => ({ ...load(), loading: false, paging: false, incomplete: false, failed: false }));

let inFlight: Promise<void> | null = null;

/** Reads the library when it is stale (or when forced); never throws. */
export function refreshRecipes(opts: { force?: boolean } = {}): Promise<void> {
  if (inFlight) return inFlight;
  const { fetchedAt } = useRecipes.getState();
  const t = now();
  if (!opts.force && fetchedAt != null && t - fetchedAt < RECIPES_FRESH_MS && t >= fetchedAt) return Promise.resolve();
  useRecipes.setState({ loading: true });
  inFlight = (async () => {
    // Nothing cached yet: show each page as it comes (a first run); otherwise keep what shows
    const showPages = useRecipes.getState().fetchedAt == null;
    const byId = new Map<string, Recipe>();
    try {
      let page = 0;
      for (; page < MAX_RECIPE_PAGES; page++) {
        const got = await listRecipes({ start: page * RECIPE_PAGE_SIZE, limit: RECIPE_PAGE_SIZE });
        // An offset can shift if the library changes between pages: a recipe seen twice counts once
        for (const r of got) byId.set(r.documentId, r);
        if (got.length < RECIPE_PAGE_SIZE) break;
        if (showPages) useRecipes.setState({ recipes: [...byId.values()], paging: true });
      }
      if (page === MAX_RECIPE_PAGES) console.warn('recipes: stopped at the page bound (MAX_RECIPE_PAGES); the rest of the library is not read');
      const recipes = [...byId.values()];
      useRecipes.setState({ recipes, fetchedAt: t, loading: false, paging: false, incomplete: false, failed: false });
      try {
        Storage.setItemSync(RECIPES_CACHE_KEY, JSON.stringify({ fetchedAt: t, recipes }));
      } catch {
        // only this run
      }
    } catch (e) {
      console.warn('recipes: could not read the library', errorKind(e));
      // A first run keeps the pages it got on screen (not cached: the next open reads again)
      useRecipes.setState({ loading: false, paging: false, failed: true, ...(showPages && byId.size > 0 ? { recipes: [...byId.values()], incomplete: true } : {}) });
    }
  })().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

export function recipeById(documentId: string): Recipe | undefined {
  return useRecipes.getState().recipes.find((r) => r.documentId === documentId);
}

/** Tests: forget the cache, and the list's search, filters and sort. */
export function resetRecipes(): void {
  resetBrowse();
  try {
    Storage.removeItemSync(RECIPES_CACHE_KEY);
  } catch {
    // ignore
  }
  inFlight = null;
  useRecipes.setState({ recipes: [], fetchedAt: null, loading: false, paging: false, incomplete: false, failed: false });
}
