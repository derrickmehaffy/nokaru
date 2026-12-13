import { Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';
import Storage from 'expo-sqlite/kv-store';
import { StyleSheet } from 'react-native';
import type { Profile, Recipe } from '@nokaru/shared';

import { listRecipes } from '@/api/recipes';
import RecipeRoute from '@/app/recipe/[documentId]';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { memoryChangeSource, createMemoryDb } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { outbox } from '@/data/schema';
import { SHEET_TAB_CLEARANCE } from '@/features/recipes/LogBar';
import { RecipesScreen } from '@/features/recipes/RecipesScreen';
import { RECIPES_CACHE_KEY, RECIPES_FRESH_MS, refreshRecipes, resetRecipes, useRecipes } from '@/features/recipes/store';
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
  birthDate: '2003-11-23',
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
const routes = { _layout: Root, index: RecipesScreen, 'recipe/[documentId]': RecipeRoute };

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

describe('Recipes tab', () => {
  it('lists the recipes with their numbers, and which go over today', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    expect(await screen.findByText('Protein oats')).toBeOnTheScreen();
    expect(screen.getByText('5 min · 400 kcal · 35 g protein')).toBeOnTheScreen();
    expect(screen.getByText('2,000 kcal and 150 g protein left today')).toBeOnTheScreen();
    // Only the exception shows on a row (deep dive #9)
    expect(screen.queryByText('Fits')).toBeNull();
    expect(screen.getByText('Over by 500 kcal')).toBeOnTheScreen();
  });

  it('filters by meal and by what fits today', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    await screen.findByText('Protein oats');
    // Meal ▾ opens a small menu of meals (any of them)
    await fireEvent.press(screen.getByRole('button', { name: 'Meal' }));
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Dinner' }));
    await waitFor(() => expect(screen.queryByText('Protein oats')).toBeNull());
    expect(screen.getByText('Big lasagna')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Dinner' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Close the menu' }));
    await screen.findByText('Protein oats');
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Fits today' }));
    await waitFor(() => expect(screen.queryByText('Big lasagna')).toBeNull());
    expect(screen.getByText('Protein oats')).toBeOnTheScreen();
  });

  it('switches to My usuals', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    await screen.findByText('Protein oats');
    await fireEvent.press(screen.getByRole('tab', { name: 'My usuals' }));
    expect(await screen.findByText(/Nothing here yet/)).toBeOnTheScreen();
    expect(screen.queryByText('Protein oats')).toBeNull();
  });

  it('"I made this" logs the recipe at the servings chosen, exact', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    await fireEvent.press(await screen.findByRole('button', { name: /^Protein oats/ }));
    expect(await screen.findByText('Stir in the whey.')).toBeOnTheScreen();
    expect(screen.getByText('Rolled oats')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Log this, choose the meal' }));
    await fireEvent.press(screen.getByRole('button', { name: 'More servings' }));
    await waitFor(() => expect(screen.getByTestId('recipe-servings')).toHaveTextContent('1.5'));
    expect(screen.getByTestId('recipe-total')).toHaveTextContent('= 600 kcal · 52.5 g protein · Fits');
    await fireEvent.press(screen.getByRole('button', { name: 'I made this' }));
    await waitFor(() => expect(db.select().from(outbox).all()).toHaveLength(1));
    const row = db.select().from(outbox).get()!;
    const payload = row.payload;
    expect(row.entity).toBe('meal_entries');
    expect(payload).toMatchObject({
      slot: 'breakfast',
      source: 'recipe',
      recipe: 'rec-oats',
      calories: 600,
      proteinG: 52.5,
      description: 'Protein oats',
      items: [{ name: 'Protein oats', portion: '1.5 × serving', calories: 600, proteinG: 52.5 }],
    });
    // It stays on the recipe, with Undo (QA 2's UX audit)
    expect(await screen.findByText('Added to Breakfast')).toBeOnTheScreen();
    expect(screen.getByText('Stir in the whey.')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(db.select().from(outbox).all()).toHaveLength(0));
  });

  it('one tap on the log bar logs nothing: it only opens the sheet (QA 2: the tab-bar tap)', async () => {
    await renderRouter(routes, { initialUrl: '/recipe/rec-oats' });
    await screen.findByText('Stir in the whey.');
    expect(screen.getByTestId('recipe-log-bar-summary')).toHaveTextContent('1 serving · 400 kcal · 35 g');
    expect(screen.queryByRole('button', { name: 'I made this' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Log this, choose the meal' }));
    expect(await screen.findByRole('button', { name: 'I made this' })).toBeOnTheScreen();
    expect(db.select().from(outbox).all()).toHaveLength(0);
    // The confirm sits above the tab-bar spot (QA 2 on #621): Today-spot then Recipes-spot can't log
    const confirm = screen.getByTestId('log-sheet-confirm');
    expect(StyleSheet.flatten(confirm.props.style).paddingBottom).toBeGreaterThanOrEqual(SHEET_TAB_CLEARANCE);
    expect(within(confirm).getByRole('button', { name: 'I made this' })).toBeOnTheScreen();
  });

  it('logs in the meal for the time of day, whatever the tags', async () => {
    // Tagged dinner then lunch; made at 12:30 it's lunch (QA on #346).
    list.mockResolvedValue([{ ...LASAGNA, tags: ['dinner', 'lunch'] }]);
    setClock(() => at('12:30'));
    await renderRouter(routes, { initialUrl: '/recipe/rec-lasagna' });
    await screen.findByText('Big lasagna');
    await fireEvent.press(screen.getByRole('button', { name: 'Log this, choose the meal' }));
    expect(await screen.findByRole('radio', { name: 'Lunch' })).toBeChecked();
    await fireEvent.press(screen.getByRole('button', { name: 'I made this' }));
    await waitFor(() => expect(db.select().from(outbox).all()).toHaveLength(1));
    expect(db.select().from(outbox).get()!.payload).toMatchObject({ slot: 'lunch', recipe: 'rec-lasagna' });
  });

  it('lets the meal be changed before saving', async () => {
    setClock(() => at('12:30'));
    await renderRouter(routes, { initialUrl: '/recipe/rec-oats' });
    await screen.findByText('Stir in the whey.');
    await fireEvent.press(screen.getByRole('button', { name: 'Log this, choose the meal' }));
    await fireEvent.press(await screen.findByRole('radio', { name: 'Snack' }));
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Snack' })).toBeChecked());
    expect(screen.getByRole('radio', { name: 'Lunch' })).not.toBeChecked();
    await fireEvent.press(screen.getByRole('button', { name: 'I made this' }));
    await waitFor(() => expect(db.select().from(outbox).all()).toHaveLength(1));
    expect(db.select().from(outbox).get()!.payload).toMatchObject({ slot: 'snack', recipe: 'rec-oats' });
  });

  it('keeps the servings between ½ and 10', async () => {
    await renderRouter(routes, { initialUrl: '/recipe/rec-oats' });
    await screen.findByText('Stir in the whey.');
    await fireEvent.press(screen.getByRole('button', { name: 'Log this, choose the meal' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Fewer servings' }));
    await waitFor(() => expect(screen.getByTestId('recipe-servings')).toHaveTextContent('0.5'));
    expect(screen.getByRole('button', { name: 'Fewer servings' })).toBeDisabled();
    for (let i = 0; i < 25; i++) {
      await fireEvent.press(screen.getByRole('button', { name: 'More servings' }));
    }
    await waitFor(() => expect(screen.getByTestId('recipe-servings')).toHaveTextContent('10'));
    expect(screen.getByRole('button', { name: 'More servings' })).toBeDisabled();
  });
});

describe('recipe cache (offline)', () => {
  it('keeps the last list and shows it when the read fails', async () => {
    await act(() => refreshRecipes());
    expect(JSON.parse(Storage.getItemSync(RECIPES_CACHE_KEY)!).recipes).toHaveLength(2);
    // Fresh: no second read.
    await act(() => refreshRecipes());
    expect(list).toHaveBeenCalledTimes(1);
    // Stale and offline: the cache stays.
    setClock(() => at('08:10') + RECIPES_FRESH_MS + 1);
    list.mockRejectedValue(new Error('Network request failed'));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await renderRouter(routes, { initialUrl: '/' });
    expect(await screen.findByText("Couldn't refresh · showing recipes saved on this phone")).toBeOnTheScreen();
    expect(screen.getByText('Protein oats')).toBeOnTheScreen();
    expect(useRecipes.getState().failed).toBe(true);
    warn.mockRestore();
  });

  it('offers to try again when nothing is cached and the read fails', async () => {
    list.mockRejectedValueOnce(new Error('Network request failed'));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await renderRouter(routes, { initialUrl: '/' });
    expect(await screen.findByText("Couldn't load the recipes.")).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Protein oats')).toBeOnTheScreen();
    warn.mockRestore();
  });
});
