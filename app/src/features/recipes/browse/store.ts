/**
 * What the Recipes list is narrowed and sorted by (option B, part A; R7). The search and filters
 * last while the app runs: opening a recipe, switching tabs and folding keep them. The chosen sort
 * is remembered on this device (device kv, never synced).
 */
import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';

import { NO_FILTERS, SORTS, type BrowseFilters, type SortKey } from './model';

export const BROWSE_SORT_KEY = 'recipes.browse.sort';

function storedSort(): SortKey | null {
  try {
    const raw = Storage.getItemSync(BROWSE_SORT_KEY);
    return SORTS.some((s) => s.key === raw) ? (raw as SortKey) : null;
  } catch {
    return null;
  }
}

interface BrowseState {
  query: string;
  filters: BrowseFilters;
  /** The sort the person chose, or null for the default (it depends on whether there are targets). */
  sort: SortKey | null;
  setQuery: (q: string) => void;
  setFilters: (f: BrowseFilters | ((f: BrowseFilters) => BrowseFilters)) => void;
  /** Clears the filters; the search stays (it has its own ✕). */
  clearFilters: () => void;
  setSort: (s: SortKey) => void;
}

export const useBrowse = create<BrowseState>((set) => ({
  query: '',
  filters: NO_FILTERS,
  sort: storedSort(),
  setQuery: (query) => set({ query }),
  setFilters: (f) => set((s) => ({ filters: typeof f === 'function' ? f(s.filters) : f })),
  clearFilters: () => set({ filters: NO_FILTERS }),
  setSort: (sort) => {
    try {
      Storage.setItemSync(BROWSE_SORT_KEY, sort);
    } catch {
      console.warn('recipes: could not remember the sort');
    }
    set({ sort });
  },
}));

/** Back to nothing chosen: another account's data is wiped (auth/accountDeviceState.ts), and tests. */
export function resetBrowse() {
  try {
    Storage.removeItemSync(BROWSE_SORT_KEY);
  } catch {
    // nothing stored
  }
  useBrowse.setState({ query: '', filters: NO_FILTERS, sort: null });
}
