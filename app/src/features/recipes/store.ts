/**
 * The recipe library, cached on the device (offline, X-01): the last list read is kept in kv and
 * shown at once; it is read again when older than the server's cache (5 minutes) and the app is
 * online. A failed read keeps what is cached. Shared, read-only data: not part of the sync.
 */
import { Recipe } from '@nokaru/shared';
import Storage from 'expo-sqlite/kv-store';
import { z } from 'zod';
import { create } from 'zustand';

import { listRecipes } from '@/api/recipes';
import { now } from '@/data/clock';
import { errorKind } from '@/features/meal/logSafe';

export const RECIPES_CACHE_KEY = 'recipes.cache';
/** As long as the server's own Cache-Control (300 s). */
export const RECIPES_FRESH_MS = 5 * 60_000;

const Cache = z.object({ fetchedAt: z.number(), recipes: z.array(Recipe) });

interface RecipesState {
  recipes: Recipe[];
  fetchedAt: number | null;
  /** A read is running. */
  loading: boolean;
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

export const useRecipes = create<RecipesState>()(() => ({ ...load(), loading: false, failed: false }));

let inFlight: Promise<void> | null = null;

/** Reads the library when it is stale (or when forced); never throws. */
export function refreshRecipes(opts: { force?: boolean } = {}): Promise<void> {
  if (inFlight) return inFlight;
  const { fetchedAt } = useRecipes.getState();
  const t = now();
  if (!opts.force && fetchedAt != null && t - fetchedAt < RECIPES_FRESH_MS && t >= fetchedAt) return Promise.resolve();
  useRecipes.setState({ loading: true });
  inFlight = (async () => {
    try {
      const recipes = await listRecipes();
      useRecipes.setState({ recipes, fetchedAt: t, loading: false, failed: false });
      try {
        Storage.setItemSync(RECIPES_CACHE_KEY, JSON.stringify({ fetchedAt: t, recipes }));
      } catch {
        // only this run
      }
    } catch (e) {
      console.warn('recipes: could not read the library', errorKind(e));
      useRecipes.setState({ loading: false, failed: true });
    }
  })().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

export function recipeById(documentId: string): Recipe | undefined {
  return useRecipes.getState().recipes.find((r) => r.documentId === documentId);
}

/** Tests: forget the cache. */
export function resetRecipes(): void {
  try {
    Storage.removeItemSync(RECIPES_CACHE_KEY);
  } catch {
    // ignore
  }
  inFlight = null;
  useRecipes.setState({ recipes: [], fetchedAt: null, loading: false, failed: false });
}
