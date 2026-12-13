import { Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen, within } from 'expo-router/testing-library';
import { StyleSheet } from 'react-native';
import type { Profile, Recipe } from '@nokaru/shared';

import { listRecipes } from '@/api/recipes';
import RecipeRoute from '@/app/recipe/[documentId]';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { memoryChangeSource, createMemoryDb } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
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

// A reactive stand-in for useWindowDimensions: the cover is 360 dp wide, unfolded is wider
const mockDims = {
  value: { width: 360, height: 840, scale: 2, fontScale: 1 },
  listeners: new Set<() => void>(),
};
function setDims(patch: Partial<typeof mockDims.value>) {
  mockDims.value = { ...mockDims.value, ...patch };
  mockDims.listeners.forEach((l) => l());
}
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => {
  const { useSyncExternalStore } = jest.requireActual<typeof import('react')>('react');
  return {
    __esModule: true,
    default: function useWindowDimensions() {
      return useSyncExternalStore(
        (l: () => void) => {
          mockDims.listeners.add(l);
          return () => mockDims.listeners.delete(l);
        },
        () => mockDims.value,
      );
    },
  };
});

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


const scrollTo = async (y: number) => {
  await fireEvent.scroll(screen.getByTestId('recipes-list'), {
    nativeEvent: { contentOffset: { x: 0, y }, contentSize: { width: 360, height: 4000 }, layoutMeasurement: { width: 360, height: 840 } },
  });
};
const titleShown = () => screen.queryByRole('header', { name: 'Recipes' }) !== null;
const tabsHidden = () => StyleSheet.flatten(screen.getByTestId('recipes-tabs', { includeHiddenElements: true }).props.style).display === 'none';

describe('Recipes on the cover (deep dive #9)', () => {
  beforeEach(() => setDims({ width: 360, fontScale: 2 }));

  it('shows only the exception on a row: no "Fits", but "Over by"', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    const oats = await screen.findByRole('button', { name: /^Protein oats/ });
    expect(oats.props.accessibilityLabel).not.toMatch(/Fits/);
    expect(within(oats).queryByText('Fits')).toBeNull();
    const lasagna = screen.getByRole('button', { name: /^Big lasagna/ });
    expect(lasagna.props.accessibilityLabel).toMatch(/Over by 500 kcal/);
    expect(within(lasagna).getByText('Over by 500 kcal')).toBeOnTheScreen();
    // The filter still says it
    expect(screen.getByRole('checkbox', { name: 'Fits today' })).toBeOnTheScreen();
  });

  it('puts Favourites first in the chip row, which shows its scrollbar', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    await screen.findByText('Protein oats');
    const quick = screen.getByTestId('recipes-quick');
    const chips = within(quick).getAllByRole('checkbox');
    expect(chips[0]).toHaveAccessibleName('Favourites');
    expect(chips.map((c) => c.props.accessibilityLabel)).toEqual(['Favourites', 'Fits today', 'High protein', '30 min or less', 'Made before', 'Meal prep']);
    expect(quick.props.persistentScrollbar).toBe(true);
    expect(quick.props.showsHorizontalScrollIndicator).toBe(true);
  });

  it('has no "·" between the count and the sort, so nothing hangs when the sort wraps', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    await screen.findByText('Protein oats');
    expect(screen.getByTestId('recipes-count')).toBeOnTheScreen();
    expect(screen.queryByText('·')).toBeNull();
  });

  it('folds the title and tabs away once the list scrolls, and brings them back at the top', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    await screen.findByText('Protein oats');
    expect(titleShown()).toBe(true);
    expect(tabsHidden()).toBe(false);
    await scrollTo(30);
    // A small scroll isn't enough
    expect(titleShown()).toBe(true);
    await scrollTo(200);
    expect(titleShown()).toBe(false);
    expect(tabsHidden()).toBe(true);
    // Nearly back up, still folded (no flicker); at the top, back
    await scrollTo(20);
    expect(titleShown()).toBe(false);
    await scrollTo(0);
    expect(titleShown()).toBe(true);
    expect(tabsHidden()).toBe(false);
  });

  it('keeps the title and tabs unfolded, where there is room', async () => {
    setDims({ width: 800, fontScale: 1 });
    await renderRouter(routes, { initialUrl: '/' });
    await screen.findByText('Protein oats');
    await scrollTo(400);
    expect(titleShown()).toBe(true);
    expect(tabsHidden()).toBe(false);
  });

  it('shows the header again on the way to My usuals and back', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    await screen.findByText('Protein oats');
    await scrollTo(200);
    expect(titleShown()).toBe(false);
    // Unfold to reach the tabs, switch, and fold again
    await act(async () => setDims({ width: 800 }));
    await fireEvent.press(screen.getByRole('tab', { name: 'My usuals' }));
    await act(async () => setDims({ width: 360 }));
    expect(await screen.findByRole('header', { name: 'My usuals' })).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('tab', { name: 'Recipes' }));
    expect(await screen.findByRole('header', { name: 'Recipes' })).toBeOnTheScreen();
  });
});
