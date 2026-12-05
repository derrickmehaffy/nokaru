/**
 * The recipe library read in pages (recipes/store.ts): every page until a short one, at most
 * MAX_RECIPE_PAGES, replacing the cache only once complete; on a first run the pages show as they
 * arrive. Every filter on the Recipes screen and the fill picks work over the whole library, so a
 * recipe past the first 200 is found by a tag and offered to Fill. The list is windowed (FlatList).
 */
import { Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import Storage from 'expo-sqlite/kv-store';
import type { Profile, Recipe } from '@nokaru/shared';

import { listRecipes } from '@/api/recipes';
import RecipeRoute from '@/app/recipe/[documentId]';
import FillRoute from '@/app/fill';
import { FILL_COPY } from '@/features/recipes/fill/copy';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { memoryChangeSource, createMemoryDb } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { RecipesScreen } from '@/features/recipes/RecipesScreen';
import { MAX_RECIPE_PAGES, RECIPE_PAGE_SIZE, RECIPES_CACHE_KEY, RECIPES_FRESH_MS, refreshRecipes, resetRecipes, useRecipes } from '@/features/recipes/store';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));
jest.mock('@/api/recipes', () => ({ listRecipes: jest.fn(), getRecipe: jest.fn() }));
const list = listRecipes as jest.MockedFunction<typeof listRecipes>;

const TZ = 'America/Los_Angeles';
const at = (hhmm: string) => Date.parse(`2026-11-28T${hhmm}:00-08:00`);

const PROFILE: Profile = {
  documentId: 'prof1',
  updatedAt: '2026-11-28T12:00:00.000Z',
  heightCm: 191,
  birthDate: '1994-11-23',
  formulaBasis: 'average',
  activityLevel: 'sedentary',
  startWeightKg: 72,
  goalWeightKg: 54,
  startDate: '2026-11-28',
  calorieTarget: 2000,
  proteinTargetG: 150,
  stepsTarget: null,
  units: 'imperial',
  timezone: TZ,
  theme: 'dark',
  favoriteRecipes: [],
};

const OATS: Recipe = {
  documentId: 'rec-oats',
  title: 'Protein oats',
  summary: 'Oats with whey.',
  ingredients: [
    { qty: '1/2 cup', name: 'Rolled oats' },
    { qty: '1 scoop', name: 'Whey' },
  ],
  steps: ['Cook the oats.', 'Stir in the whey.'],
  prepMinutes: 5,
  servings: 1,
  caloriesPerServing: 400,
  proteinPerServing: 35,
  tags: ['breakfast', 'quick', 'protein-powder'],
};
const LASAGNA: Recipe = {
  documentId: 'rec-lasagna',
  title: 'Big lasagna',
  summary: '',
  ingredients: [{ qty: '1 lb', name: 'Beef' }],
  steps: ['Bake.'],
  prepMinutes: 90,
  servings: 8,
  caloriesPerServing: 2500,
  proteinPerServing: 60,
  tags: ['dinner', 'meal-prep'],
};

let db: Db;

function Root() {
  return (
    <ThemeProvider>
      <DbProvider db={db}>
        <Stack screenOptions={{ headerShown: false }} />
      </DbProvider>
    </ThemeProvider>
  );
}
const routes = { _layout: Root, index: RecipesScreen, 'recipe/[documentId]': RecipeRoute, fill: FillRoute };

beforeEach(() => {
  setClock(() => at('08:10'));
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  useProfile.setState({ profile: PROFILE });
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
  resetRecipes();
  list.mockReset();
  list.mockResolvedValue([OATS, LASAGNA]);
});
afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
});

/** `n` lunch recipes numbered from `from`, ids `rec-<n>`. */
const filler = (from: number, n: number): Recipe[] =>
  Array.from({ length: n }, (_, i) => ({ ...LASAGNA, documentId: `rec-${from + i}`, title: `Lunch ${String(from + i).padStart(3, '0')}`, tags: ['lunch'] as Recipe['tags'] }));
const SNACK: Recipe = { ...OATS, documentId: 'rec-snack', title: 'Cottage cheese bowl', caloriesPerServing: 250, proteinPerServing: 28, tags: ['snack'] };
/** A library of 250: two full pages, then a short third with the one snack last. */
const pages = [filler(0, 100), filler(100, 100), [...filler(200, 49), SNACK]];
const servePages = (p: Recipe[][]) => list.mockImplementation(async (o) => p[(o?.start ?? 0) / RECIPE_PAGE_SIZE] ?? []);

describe('paging', () => {
  it('reads every page until a short one and caches the whole library', async () => {
    servePages(pages);
    await act(() => refreshRecipes());
    expect(list.mock.calls.map(([o]) => [o?.start, o?.limit])).toEqual([
      [0, 100],
      [100, 100],
      [200, 100],
    ]);
    expect(useRecipes.getState().recipes).toHaveLength(250);
    expect(JSON.parse(Storage.getItemSync(RECIPES_CACHE_KEY)!).recipes).toHaveLength(250);
    expect(useRecipes.getState().paging).toBe(false);
  });

  it('a recipe seen on two pages (the library changed between reads) counts once', async () => {
    servePages([filler(0, 100), [...filler(99, 1), SNACK]]);
    await act(() => refreshRecipes());
    expect(useRecipes.getState().recipes.map((r) => r.documentId).filter((id) => id === 'rec-99')).toHaveLength(1);
    expect(useRecipes.getState().recipes).toHaveLength(101);
  });

  it('a failed page keeps the library this phone had, whole', async () => {
    servePages([[OATS, LASAGNA]]);
    await act(() => refreshRecipes());
    setClock(() => at('08:10') + RECIPES_FRESH_MS + 1);
    list.mockImplementation(async (o) => {
      if ((o?.start ?? 0) === 0) return filler(0, 100);
      throw new Error('Network request failed');
    });
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await act(() => refreshRecipes());
    expect(useRecipes.getState().recipes.map((r) => r.documentId)).toEqual(['rec-oats', 'rec-lasagna']);
    expect(JSON.parse(Storage.getItemSync(RECIPES_CACHE_KEY)!).recipes).toHaveLength(2);
    expect(useRecipes.getState().failed).toBe(true);
    warn.mockRestore();
  });

  it(`stops after ${MAX_RECIPE_PAGES} pages if no short page comes, and says so in the log`, async () => {
    list.mockImplementation(async (o) => filler(o?.start ?? 0, RECIPE_PAGE_SIZE));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await act(() => refreshRecipes());
    expect(list).toHaveBeenCalledTimes(MAX_RECIPE_PAGES);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^recipes: stopped at the page bound/));
    expect(useRecipes.getState().recipes).toHaveLength(MAX_RECIPE_PAGES * RECIPE_PAGE_SIZE);
    warn.mockRestore();
  });
});

describe('the Recipes screen over a paged library', () => {
  it('a first run shows page 1 at once with "Loading more recipes…", then the rest', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    list.mockImplementation(async (o) => {
      const start = o?.start ?? 0;
      if (start > 0) await gate;
      return pages[start / RECIPE_PAGE_SIZE] ?? [];
    });
    await renderRouter(routes, { initialUrl: '/' });
    expect(await screen.findByText('Lunch 000')).toBeOnTheScreen();
    expect(screen.getByTestId('recipes-paging')).toHaveTextContent('Loading more recipes…');
    expect(useRecipes.getState().paging).toBe(true);
    await act(async () => release());
    await waitFor(() => expect(screen.queryByTestId('recipes-paging')).toBeNull());
    expect(useRecipes.getState().recipes).toHaveLength(250);
  });

  it('a first run that fails after page 1 says the list is partial; "Load the rest" finishes it (QA 2 on #603)', async () => {
    let down = true;
    list.mockImplementation(async (o) => {
      const start = o?.start ?? 0;
      if (start > 0 && down) throw new Error('Network request failed');
      return pages[start / RECIPE_PAGE_SIZE] ?? [];
    });
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await renderRouter(routes, { initialUrl: '/' });
    expect(await screen.findByText('Only some recipes loaded.')).toBeOnTheScreen();
    expect(screen.getByText('Lunch 000')).toBeOnTheScreen();
    expect(useRecipes.getState()).toMatchObject({ incomplete: true, fetchedAt: null });
    expect(Storage.getItemSync(RECIPES_CACHE_KEY)).toBeNull();
    down = false;
    await fireEvent.press(screen.getByRole('button', { name: 'Load the rest' }));
    await waitFor(() => expect(screen.queryByTestId('recipes-incomplete')).toBeNull());
    expect(useRecipes.getState()).toMatchObject({ incomplete: false });
    expect(useRecipes.getState().recipes).toHaveLength(250);
    warn.mockRestore();
  });

  it('a complete library never shows the partial line, even offline later', async () => {
    servePages([[OATS, LASAGNA]]);
    await act(() => refreshRecipes());
    setClock(() => at('08:10') + RECIPES_FRESH_MS + 1);
    list.mockRejectedValue(new Error('Network request failed'));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await renderRouter(routes, { initialUrl: '/' });
    expect(await screen.findByText("Couldn't refresh · showing recipes saved on this phone")).toBeOnTheScreen();
    expect(screen.queryByTestId('recipes-incomplete')).toBeNull();
    warn.mockRestore();
  });

  it('is windowed: a library of 250 doesn\'t render every row', async () => {
    servePages(pages);
    await renderRouter(routes, { initialUrl: '/' });
    expect(await screen.findByText('Lunch 000')).toBeOnTheScreen();
    await waitFor(() => expect(useRecipes.getState().recipes).toHaveLength(250));
    expect(screen.queryAllByText(/^Lunch \d{3}$/).length).toBeLessThan(250);
  });

  it('a meal filter searches the whole library: the one snack is on page 3', async () => {
    servePages(pages);
    await renderRouter(routes, { initialUrl: '/' });
    await waitFor(() => expect(useRecipes.getState().recipes).toHaveLength(250));
    await fireEvent.press(screen.getByRole('button', { name: 'Meal' }));
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Snack' }));
    expect(await screen.findByText('Cottage cheese bowl')).toBeOnTheScreen();
    expect(screen.queryByText('Lunch 000')).toBeNull();
  });

  it('the fill picks offer a recipe past the first 200', async () => {
    servePages(pages);
    await renderRouter(routes, { initialUrl: '/' });
    await waitFor(() => expect(useRecipes.getState().recipes).toHaveLength(250));
    await fireEvent.press(await screen.findByRole('button', { name: FILL_COPY.entry }));
    expect(await screen.findByRole('checkbox', { name: /^Cottage cheese bowl/ })).toBeOnTheScreen();
  });
});
