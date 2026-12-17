/**
 * Recipes' data: the public library (`GET /api/recipes`, no token, sync.md), your own recipes
 * (`user-recipes`, user-recipes.md), favourites and "Not for me" on the profile (profile.md, PATCH),
 * what's left today, times made, and the food profile's ranking (food-profile.md §5).
 */
import { useCallback, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FoodProfileRead, localDateOf, Recipe, type MealEntry, type MeResponse, type UserRecipe } from '@nokaru/shared';
import { z } from 'zod';
import { api, apiForm } from '../../data/api';
import { useAppConfig, useMe, useRows, useSession } from '../../data/store';
import { dailyTargets, rankerOf, toRecipe, type Left, type Made, type R } from './logic';

/** Every field the shared Recipe schema reads, as the app asks for them (app/src/api/recipes.ts). */
const FIELDS = (Object.keys(Recipe.shape) as string[]).map((f, i) => `${encodeURIComponent(`fields[${i}]`)}=${encodeURIComponent(f)}`).join('&');
const PAGE = 100;
const RecipeList = z.object({ data: z.array(Recipe) });

async function fetchLibrary(): Promise<Recipe[]> {
  const out: Recipe[] = [];
  for (let start = 0; start < 5000; start += PAGE) {
    const q = `${FIELDS}&${encodeURIComponent('sort[0]')}=documentId:asc&${encodeURIComponent('pagination[start]')}=${start}&${encodeURIComponent('pagination[limit]')}=${PAGE}&${encodeURIComponent('pagination[withCount]')}=false`;
    const raw = await api<unknown>('GET', `/api/recipes?${q}`, undefined, { auth: false });
    // A row the shared schema can't read is left out, never the whole list
    const parsed = RecipeList.safeParse(raw);
    const rows = parsed.success ? parsed.data.data : ((raw as { data?: unknown[] })?.data ?? []).flatMap((x) => (Recipe.safeParse(x).success ? [x as Recipe] : []));
    out.push(...rows);
    if (((raw as { data?: unknown[] })?.data?.length ?? 0) < PAGE) break;
  }
  return out;
}

export function useLibrary() {
  return useQuery({ queryKey: ['recipes-library'], queryFn: fetchLibrary, staleTime: 5 * 60_000 });
}

/** The server has My recipes (app-config `userRecipes`, a literal true). */
export function useMineOn(): boolean {
  return useAppConfig().userRecipes === true;
}

export function useImportFlags(): { url: boolean; photo: boolean } {
  const c = useAppConfig();
  const mine = c.userRecipes === true;
  return { url: mine && c.recipeImportUrl === true, photo: mine && c.recipeImportPhoto === true };
}

/** Your recipes in the library's shape, by title. */
export function useMyRecipes(): R[] {
  const on = useMineOn();
  const rows = useRows<UserRecipe>('user-recipes');
  return useMemo(
    () =>
      on
        ? rows
            .filter((r) => !r.deletedAt && !r.documentId.startsWith('pending:'))
            .map((r) => toRecipe(r as UserRecipe & { documentId: string }))
            .sort((a, b) => a.title.localeCompare(b.title))
        : [],
    [on, rows],
  );
}

/** The library and your recipes together. */
export function useAllRecipes(): { recipes: R[]; library: R[]; mine: R[]; loading: boolean; error: unknown; retry: () => void } {
  const lib = useLibrary();
  const mine = useMyRecipes();
  const library = (lib.data ?? NONE) as R[];
  const recipes = useMemo(() => (mine.length ? [...library, ...mine] : library), [library, mine]);
  return { recipes, library, mine, loading: lib.isPending, error: lib.error, retry: () => void lib.refetch() };
}
const NONE: Recipe[] = [];

export function useRecipe(id: string): { recipe: R | null; loading: boolean } {
  const { recipes, loading } = useAllRecipes();
  return { recipe: recipes.find((r) => r.documentId === id) ?? null, loading };
}

/** The user's zone, and today there. */
export function useUserDay(): { tz: string; today: string } {
  const me = useMe().data;
  const { today: browserToday } = useSession();
  const tz = me?.profile?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  // `browserToday` ticks every minute; recomputing on it keeps the day right past midnight
  const today = useMemo(() => localDateOf(new Date(), tz), [tz, browserToday]); // eslint-disable-line react-hooks/exhaustive-deps
  return { tz, today };
}

/** What's left today: the day's targets less what's logged. Null without a profile. */
export function useLeftToday(): Left | null {
  const me = useMe().data;
  const { today } = useUserDay();
  const meals = useRows<MealEntry>('meal-entries');
  return useMemo(() => {
    const t = dailyTargets(me?.profile, today);
    if (!t) return null;
    let kcal = 0;
    let protein = 0;
    for (const m of meals) {
      if (m.localDate !== today || m.deletedAt) continue;
      kcal += m.calories ?? 0;
      protein += m.proteinG ?? 0;
    }
    return { calories: Math.round(t.calories - kcal), proteinG: Math.round((t.proteinG - protein) * 10) / 10 };
  }, [me?.profile, today, meals]);
}

/** Recipe id → times made and the last day, from the meals already loaded. */
export function useMadeCounts(): Map<string, Made> {
  const meals = useRows<MealEntry>('meal-entries');
  return useMemo(() => {
    const out = new Map<string, Made>();
    for (const m of meals) {
      if (!m.recipe || m.deletedAt) continue;
      const was = out.get(m.recipe);
      out.set(m.recipe, { count: (was?.count ?? 0) + 1, last: was && was.last > m.localDate ? was.last : m.localDate });
    }
    return out;
  }, [meals]);
}

/* ---------- favourites and "Not for me" (profile.md: PATCH with only the fields that change) ---------- */

const MAX_IDS = 500;
const EMPTY: string[] = [];

/** `PATCH /api/me/profile` with only the fields that change (profile.md). */
async function patchProfile(patch: Record<string, unknown>): Promise<unknown> {
  const json = await api<{ data?: unknown } | null>('PATCH', '/api/me/profile', { data: patch });
  return json && 'data' in json ? json.data : json;
}

export function usePrefs() {
  const qc = useQueryClient();
  const me = useMe().data;
  const favourites = me?.profile?.favoriteRecipes ?? EMPTY;
  const hidden = me?.profile?.hiddenRecipes ?? EMPTY;

  /** Optimistic: the me cache changes at once, the server's profile replaces it, and a refusal rolls back. */
  const save = useCallback(
    async (patch: { favoriteRecipes?: string[]; hiddenRecipes?: string[] }) => {
      const before = qc.getQueryData<MeResponse>(['me']);
      if (!before?.profile) throw new Error('Set up your profile in the app first.');
      qc.setQueryData<MeResponse>(['me'], { ...before, profile: { ...before.profile, ...patch } });
      try {
        const saved = (await patchProfile(patch)) as MeResponse['profile'] | null;
        const now = qc.getQueryData<MeResponse>(['me']);
        if (saved && typeof saved === 'object' && 'favoriteRecipes' in saved && now) qc.setQueryData<MeResponse>(['me'], { ...now, profile: saved });
      } catch (e) {
        qc.setQueryData(['me'], before);
        throw e;
      }
    },
    [qc],
  );
  const lists = () => {
    const p = qc.getQueryData<MeResponse>(['me'])?.profile;
    return { favourites: p?.favoriteRecipes ?? [], hidden: p?.hiddenRecipes ?? [] };
  };

  return useMemo(
    () => ({
      favourites,
      hidden,
      /** A new favourite goes first (it's the first chip on Today). */
      toggleFavourite: (id: string) => {
        const { favourites: f } = lists();
        return save({ favoriteRecipes: f.includes(id) ? f.filter((x) => x !== id) : [id, ...f].slice(0, MAX_IDS) });
      },
      setFavourite: (id: string, on: boolean) => {
        const { favourites: f } = lists();
        if (f.includes(id) === on) return Promise.resolve();
        return save({ favoriteRecipes: on ? [id, ...f].slice(0, MAX_IDS) : f.filter((x) => x !== id) });
      },
      /** "Not for me": hidden from the library, and out of the favourites. */
      hide: (id: string) => {
        const { favourites: f, hidden: h } = lists();
        if (h.includes(id)) return Promise.resolve();
        const patch: { favoriteRecipes?: string[]; hiddenRecipes: string[] } = { hiddenRecipes: [id, ...h].slice(0, MAX_IDS) };
        if (f.includes(id)) patch.favoriteRecipes = f.filter((x) => x !== id);
        return save(patch);
      },
      /** Back in the library; `favourite` puts it back in the favourites too (Undo of a hide). */
      restore: (id: string, favourite = false) => {
        const { favourites: f, hidden: h } = lists();
        const patch: { favoriteRecipes?: string[]; hiddenRecipes: string[] } = { hiddenRecipes: h.filter((x) => x !== id) };
        if (favourite && !f.includes(id)) patch.favoriteRecipes = [id, ...f].slice(0, MAX_IDS);
        return save(patch);
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [favourites, hidden, save],
  );
}

/* ---------- the food profile (only with app-config `foodProfile` and the eating-disorder setting off) ---------- */

export function useRanker() {
  const flag = useAppConfig().foodProfile === true;
  const me = useMe().data;
  const on = flag && me?.profile?.eatingDisorderSafe !== true;
  const q = useQuery({
    queryKey: ['food-profile'],
    enabled: on,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const raw = await api<{ data: unknown }>('GET', '/api/me/food-profile');
      const p = FoodProfileRead.safeParse(raw?.data);
      return p.success ? p.data : null;
    },
  });
  return useMemo(() => (on ? rankerOf(q.data ?? null) : null), [on, q.data]);
}

/* ---------- import (recipe-import.md) ---------- */

/** A photo import: `POST /api/estimate/photo`, multipart, `mode=recipe`. The image is never kept. */
export async function postRecipePhoto(jpeg: Blob): Promise<unknown> {
  const form = new FormData();
  form.append('mode', 'recipe');
  form.append('image', jpeg, 'recipe.jpg');
  return apiForm('/api/estimate/photo', form);
}
