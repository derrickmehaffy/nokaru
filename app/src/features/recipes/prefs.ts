/**
 * Favorite and "Not for me" recipes (REC-03, REC-04), kept on the profile (`favoriteRecipes`,
 * `hiddenRecipes`, at most 500 each). A change is queued as the profile patch (state/profilePatch),
 * so it shows at once, works offline and syncs to the owner's other devices.
 */
import type { Recipe } from '@nokaru/shared';
import { useEffect } from 'react';

import { queueProfilePatch } from '@/state/profilePatch';
import { useProfile } from '@/state/profile';

import { useMyRecipes } from './mine/use';
import { refreshRecipes, useRecipes } from './store';
import { errorKind } from '@/features/meal/logSafe';

/** The server's cap on each list. */
export const MAX_RECIPE_IDS = 500;
/** At most this many favorites as quick chips on Today (the newest first): the chip row wraps, so more would push the gym rows down on the cover. */
export const MAX_FAVORITE_CHIPS = 3;

const EMPTY: readonly string[] = [];

export const useFavoriteIds = (): readonly string[] => useProfile((s) => s.profile?.favoriteRecipes ?? EMPTY);
export const useHiddenIds = (): readonly string[] => useProfile((s) => s.profile?.hiddenRecipes ?? EMPTY);

function lists() {
  const p = useProfile.getState().profile;
  return { favorites: p?.favoriteRecipes ?? [], hidden: p?.hiddenRecipes ?? [] };
}

/** Queues the change; false when it couldn't be stored (nothing changed) or there's no profile yet. */
function save(patch: { favoriteRecipes?: string[]; hiddenRecipes?: string[] }): boolean {
  if (!useProfile.getState().profile) return false;
  try {
    queueProfilePatch(patch);
    return true;
  } catch (e) {
    console.warn('recipes: could not save the change', errorKind(e));
    return false;
  }
}

/**
 * Stars or unstars a recipe. A new favorite goes first (it's the first chip on Today). When the
 * list is full the oldest favorite makes room. Returns whether it was saved.
 */
export function toggleFavorite(documentId: string): boolean {
  const { favorites } = lists();
  const next = favorites.includes(documentId)
    ? favorites.filter((id) => id !== documentId)
    : [documentId, ...favorites].slice(0, MAX_RECIPE_IDS);
  return save({ favoriteRecipes: next });
}

/** Takes one recipe out of the favorites (a deleted user recipe, user-recipes.md §5). True when nothing was there. */
export function dropFavorite(documentId: string): boolean {
  const { favorites } = lists();
  if (!favorites.includes(documentId)) return true;
  return save({ favoriteRecipes: favorites.filter((id) => id !== documentId) });
}

/**
 * "Not for me": hides it from the library (and from the favorites, so it leaves Today too).
 * When the list is full, the oldest hidden recipe comes back. Returns whether it was saved.
 */
export function hideRecipe(documentId: string): boolean {
  const { favorites, hidden } = lists();
  if (hidden.includes(documentId)) return true;
  const patch: { favoriteRecipes?: string[]; hiddenRecipes: string[] } = {
    hiddenRecipes: [documentId, ...hidden].slice(0, MAX_RECIPE_IDS),
  };
  if (favorites.includes(documentId)) patch.favoriteRecipes = favorites.filter((id) => id !== documentId);
  return save(patch);
}

/** Puts a hidden recipe back in the library (Settings). */
export function restoreRecipe(documentId: string): boolean {
  const { hidden } = lists();
  if (!hidden.includes(documentId)) return true;
  return save({ hiddenRecipes: hidden.filter((id) => id !== documentId) });
}

/**
 * The favorites to show as Today's quick chips: in the favorites' order, only those in the cached
 * library or your own recipes (with numbers), and not hidden, at most {@link MAX_FAVORITE_CHIPS}. Reads the library when there are
 * favorites and it's stale.
 */
export function useFavoriteRecipes(): Recipe[] {
  const favorites = useFavoriteIds();
  const hidden = useHiddenIds();
  const library = useRecipes((s) => s.recipes);
  // Your own recipes too (user-recipes.md §4): only those with numbers make a chip
  const mine = useMyRecipes();
  const recipes = mine.length > 0 ? [...library, ...mine.filter((r) => r.mine.numbers)] : library;
  const any = favorites.length > 0;
  useEffect(() => {
    if (any) void refreshRecipes();
  }, [any]);
  if (!any) return [];
  const byId = new Map(recipes.map((r) => [r.documentId, r]));
  const out: Recipe[] = [];
  for (const id of favorites) {
    const r = byId.get(id);
    if (r && !hidden.includes(id)) out.push(r);
    if (out.length >= MAX_FAVORITE_CHIPS) break;
  }
  return out;
}
