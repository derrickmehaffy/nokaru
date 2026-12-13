import { Stack } from 'expo-router';
import { fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';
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
import { RecipesScreen } from '@/features/recipes/RecipesScreen';
import { resetRecipes } from '@/features/recipes/store';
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
    { qty: 'a pinch', name: 'Cinnamon' },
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
  ingredients: [
    { qty: '1 lb', name: 'Beef' },
    { qty: '2 cups', name: 'Tomato sauce' },
  ],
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


const open = async (title: RegExp) => {
  await fireEvent.press(await screen.findByRole('button', { name: title }));
  await screen.findByTestId('recipe-cook-for');
};
const qtyOf = (name: string) => within(screen.getByText(name).parent!).getAllByText(/./)[0];
const radio = (name: string) => within(screen.getByTestId('recipe-cook-for')).getByRole('radio', { name });

describe('Cooking for 1 · 2', () => {
  it('opens on 1, with the ingredients as written', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    await open(/^Protein oats/);
    expect(radio('1 person')).toBeChecked();
    expect(radio('2 people')).not.toBeChecked();
    expect(screen.getByText('Ingredients · makes 1 serving')).toBeOnTheScreen();
    expect(qtyOf('Rolled oats')).toHaveTextContent('1/2 cup');
    expect(qtyOf('Cinnamon')).toHaveTextContent('a pinch');
    await fireEvent.press(screen.getByRole('button', { name: 'Log this, choose the meal' }));
    expect(await screen.findByRole('button', { name: 'I made this' })).toBeOnTheScreen();
    expect(screen.queryByTestId('recipe-cooking-for-line')).toBeNull();
  });

  it('on 2, scales the ingredients for two and logs only your servings', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    await open(/^Protein oats/);
    const set = jest.spyOn(Storage, 'setItem');
    const setSync = jest.spyOn(Storage, 'setItemSync');
    await fireEvent.press(radio('2 people'));
    expect(radio('2 people')).toBeChecked();
    expect(radio('1 person')).not.toBeChecked();
    // The switch writes nothing on this phone
    expect(set).not.toHaveBeenCalled();
    expect(setSync).not.toHaveBeenCalled();
    set.mockRestore();
    setSync.mockRestore();
    expect(screen.getByText('Ingredients · for 2 people, 1 serving each')).toBeOnTheScreen();
    expect(qtyOf('Rolled oats')).toHaveTextContent('1 cup');
    expect(qtyOf('Whey')).toHaveTextContent('2 scoops');
    expect(qtyOf('Cinnamon')).toHaveTextContent('a pinch × 2');

    await fireEvent.press(screen.getByRole('button', { name: 'Log this, choose the meal' }));
    expect(await screen.findByTestId('recipe-cooking-for-line')).toHaveTextContent('Cooking for 2 · you log 1 serving');
    // Your numbers stay per person
    expect(screen.getByTestId('recipe-total')).toHaveTextContent('= 400 kcal · 35 g protein · Fits');
    await fireEvent.press(screen.getByRole('button', { name: 'More servings' }));
    await waitFor(() => expect(screen.getByTestId('recipe-cooking-for-line')).toHaveTextContent('Cooking for 2 · you log 1.5 servings'));
    expect(screen.getByTestId('recipe-total')).toHaveTextContent('= 600 kcal · 52.5 g protein · Fits');
    expect(screen.getByText('Ingredients · for 2 people, 1.5 servings each')).toBeOnTheScreen();
    expect(qtyOf('Rolled oats')).toHaveTextContent('1½ cups');
    expect(qtyOf('Cinnamon')).toHaveTextContent('a pinch × 3');

    await fireEvent.press(screen.getByRole('button', { name: 'I made this' }));
    await waitFor(() => expect(db.select().from(outbox).all()).toHaveLength(1));
    // One meal, yours only: nothing for the switch is stored or sent
    const row = db.select().from(outbox).get()!;
    expect(row.entity).toBe('meal_entries');
    expect(row.payload).toMatchObject({
      calories: 600,
      proteinG: 52.5,
      items: [{ name: 'Protein oats', portion: '1.5 × serving', calories: 600, proteinG: 52.5 }],
    });
  });

  it('back on 1 shows the recipe as written again', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    await open(/^Protein oats/);
    await fireEvent.press(radio('2 people'));
    expect(qtyOf('Rolled oats')).toHaveTextContent('1 cup');
    await fireEvent.press(radio('1 person'));
    expect(radio('1 person')).toBeChecked();
    expect(qtyOf('Rolled oats')).toHaveTextContent('1/2 cup');
    expect(qtyOf('Cinnamon')).toHaveTextContent('a pinch');
    expect(screen.getByText('Ingredients · makes 1 serving')).toBeOnTheScreen();
  });

  it('scales a recipe that makes more than two servings down', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    await open(/^Big lasagna/);
    expect(screen.getByText('Ingredients · makes 8 servings')).toBeOnTheScreen();
    await fireEvent.press(radio('2 people'));
    // 1 serving each for 2 of 8: a quarter
    expect(qtyOf('Beef')).toHaveTextContent('0.3 lb');
    expect(qtyOf('Tomato sauce')).toHaveTextContent('0.5 cup');
  });

  it('is never remembered: the page opens on 1 again', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    await open(/^Protein oats/);
    await fireEvent.press(radio('2 people'));
    expect(radio('2 people')).toBeChecked();
    await fireEvent.press(screen.getByRole('button', { name: /back/i }));
    await open(/^Protein oats/);
    expect(radio('1 person')).toBeChecked();
    expect(qtyOf('Rolled oats')).toHaveTextContent('1/2 cup');
  });

  it('gives each choice a 48 dp target', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    await open(/^Protein oats/);
    for (const name of ['1 person', '2 people']) {
      const style = StyleSheet.flatten(radio(name).props.style);
      expect(style.minHeight).toBeGreaterThanOrEqual(48);
      expect(style.minWidth).toBeGreaterThanOrEqual(48);
    }
  });
});
