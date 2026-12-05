import { Stack } from 'expo-router';
import { fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';
import Storage from 'expo-sqlite/kv-store';
import type { Profile, Recipe } from '@nokaru/shared';

import { listRecipes } from '@/api/recipes';
import RecipeRoute from '@/app/recipe/[documentId]';
import HiddenRoute from '@/app/settings/hidden-recipes';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { memoryChangeSource, createMemoryDb } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { outbox } from '@/data/schema';
import { hideRecipe, MAX_RECIPE_IDS, restoreRecipe, toggleFavorite } from '@/features/recipes/prefs';
import { RecipesScreen } from '@/features/recipes/RecipesScreen';
import { resetRecipes } from '@/features/recipes/store';
import { TodayScreen } from '@/features/today/TodayScreen';
import { useNetwork } from '@/state/network';
import { clearProfile, setProfile, useProfile } from '@/state/profile';
import { clearProfilePatch, PROFILE_PATCH_KEY } from '@/state/profilePatch';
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
  hiddenRecipes: [],
};

const recipe = (documentId: string, title: string, tags: Recipe['tags'] = ['lunch']): Recipe => ({
  documentId,
  title,
  summary: '',
  ingredients: [{ qty: '1', name: 'Thing' }],
  steps: ['Make it.'],
  prepMinutes: 10,
  servings: 1,
  caloriesPerServing: 450,
  proteinPerServing: 40,
  tags,
});
const TACOS = recipe('rec-tacos', 'Chicken tacos', ['dinner', 'lunch']);
const SALAD = recipe('rec-salad', 'Tuna salad');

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
const routes = {
  _layout: Root,
  index: TodayScreen,
  recipes: RecipesScreen,
  'recipe/[documentId]': RecipeRoute,
  'settings/hidden-recipes': HiddenRoute,
};

const patch = () => JSON.parse(Storage.getItemSync(PROFILE_PATCH_KEY) ?? 'null')?.patch as Record<string, unknown> | undefined;
const profile = () => useProfile.getState().profile!;

beforeEach(() => {
  setClock(() => at('12:30'));
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  clearProfilePatch();
  clearProfile();
  setProfile(PROFILE);
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
  resetRecipes();
  list.mockReset();
  list.mockResolvedValue([TACOS, SALAD]);
});
afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
});

describe('favorite and hidden recipes (profile)', () => {
  it('stars newest first, and queues the change on the profile', () => {
    expect(toggleFavorite('rec-salad')).toBe(true);
    expect(toggleFavorite('rec-tacos')).toBe(true);
    expect(profile().favoriteRecipes).toEqual(['rec-tacos', 'rec-salad']);
    expect(patch()).toEqual({ favoriteRecipes: ['rec-tacos', 'rec-salad'] });
    toggleFavorite('rec-salad');
    expect(profile().favoriteRecipes).toEqual(['rec-tacos']);
  });

  it('keeps each list within the server cap', () => {
    setProfile({ ...PROFILE, favoriteRecipes: Array.from({ length: MAX_RECIPE_IDS }, (_, i) => `r${i}`) });
    toggleFavorite('new');
    expect(profile().favoriteRecipes).toHaveLength(MAX_RECIPE_IDS);
    expect(profile().favoriteRecipes![0]).toBe('new');
  });

  it('"Not for me" also unstars it; Restore brings it back', () => {
    toggleFavorite('rec-tacos');
    hideRecipe('rec-tacos');
    expect(profile().hiddenRecipes).toEqual(['rec-tacos']);
    expect(profile().favoriteRecipes).toEqual([]);
    restoreRecipe('rec-tacos');
    expect(profile().hiddenRecipes).toEqual([]);
    expect(patch()).toEqual({ favoriteRecipes: [], hiddenRecipes: [] });
  });

  it('does nothing without a profile', () => {
    clearProfile();
    expect(toggleFavorite('rec-tacos')).toBe(false);
    expect(patch()).toBeUndefined();
  });
});

describe('favorites and hiding on screen', () => {
  it('the star marks it in the list and puts a chip on Today that logs a serving', async () => {
    await renderRouter(routes, { initialUrl: '/recipe/rec-tacos' });
    const star = await screen.findByRole('switch', { name: 'Favorite' });
    expect(star).not.toBeChecked();
    await fireEvent.press(star);
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Favorite' })).toBeChecked());
    expect(profile().favoriteRecipes).toEqual(['rec-tacos']);

    await renderRouter(routes, { initialUrl: '/recipes' });
    expect(await screen.findByRole('button', { name: /^Chicken tacos, favorite,/ })).toBeOnTheScreen();

    await renderRouter(routes, { initialUrl: '/' });
    const chip = await screen.findByRole('button', { name: 'Favorite recipe, Chicken tacos. Log one serving' });
    // The star is its own glyph beside the title, which keeps the two lines saved-meal chips get
    expect(within(chip).getByText('Chicken tacos')).toHaveProp('numberOfLines', 2);
    expect(within(chip).getByText('star', { includeHiddenElements: true })).toBeOnTheScreen();
    await fireEvent.press(chip);
    await waitFor(() => expect(db.select().from(outbox).all()).toHaveLength(1));
    expect(db.select().from(outbox).get()!.payload).toMatchObject({
      slot: 'lunch',
      source: 'recipe',
      recipe: 'rec-tacos',
      calories: 450,
      proteinG: 40,
    });
  });

  it('"Not for me" hides it from the list and Today; Settings restores it', async () => {
    toggleFavorite('rec-tacos');
    await renderRouter(routes, { initialUrl: '/recipe/rec-tacos' });
    await fireEvent.press(await screen.findByRole('button', { name: 'Not for me. Hide this recipe' }));
    await waitFor(() => expect(profile().hiddenRecipes).toEqual(['rec-tacos']));

    await renderRouter(routes, { initialUrl: '/recipes' });
    expect(await screen.findByText('Tuna salad')).toBeOnTheScreen();
    expect(screen.queryByText('Chicken tacos')).toBeNull();

    await renderRouter(routes, { initialUrl: '/' });
    await screen.findByTestId('today');
    expect(screen.queryByRole('button', { name: /Chicken tacos/ })).toBeNull();

    await renderRouter(routes, { initialUrl: '/settings/hidden-recipes' });
    await fireEvent.press(await screen.findByRole('button', { name: 'Restore Chicken tacos' }));
    expect(await screen.findByText('Nothing hidden.')).toBeOnTheScreen();
    expect(profile().hiddenRecipes).toEqual([]);
  });
});
