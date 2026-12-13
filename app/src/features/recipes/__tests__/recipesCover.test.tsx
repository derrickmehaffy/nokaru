import { Stack } from 'expo-router';
import { fireEvent, renderRouter, screen, within } from 'expo-router/testing-library';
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

  it('on the cover, the title and tabs are the top of the list, so they scroll away with it', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    const list = await screen.findByTestId('recipes-list');
    expect(within(list).getByRole('header', { name: 'Recipes' })).toBeOnTheScreen();
    expect(within(list).getByTestId('recipes-tabs')).toBeOnTheScreen();
    // Only one copy, and nothing fixed above the list
    expect(screen.getAllByTestId('recipes-tabs')).toHaveLength(1);
  });

  it('a slow drag changes nothing above or around the list (QA 2 on #747: no fold and bounce)', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    const list = await screen.findByTestId('recipes-list');
    const top = within(list).getByTestId('recipes-top');
    // Down in 4 dp steps past where the old fold sat, then back up
    for (const y of [...Array.from({ length: 50 }, (_, i) => i * 4), ...Array.from({ length: 50 }, (_, i) => 196 - i * 4)]) {
      await scrollTo(y);
      expect(screen.getByTestId('recipes-top')).toBe(top);
      expect(within(list).getByRole('header', { name: 'Recipes' })).toBeOnTheScreen();
    }
    expect(screen.getAllByTestId('recipes-tabs')).toHaveLength(1);
  });

  it('unfolded, the title and tabs stay fixed above the list', async () => {
    setDims({ width: 800, fontScale: 1 });
    await renderRouter(routes, { initialUrl: '/' });
    const list = await screen.findByTestId('recipes-list');
    expect(within(list).queryByRole('header', { name: 'Recipes' })).toBeNull();
    expect(within(list).queryByTestId('recipes-tabs')).toBeNull();
    expect(screen.getByRole('header', { name: 'Recipes' })).toBeOnTheScreen();
    expect(screen.getByTestId('recipes-tabs')).toBeOnTheScreen();
  });

  it('My usuals keeps its own header, and Recipes puts it back in the list', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    await screen.findByTestId('recipes-list');
    await fireEvent.press(screen.getByRole('tab', { name: 'My usuals' }));
    expect(await screen.findByRole('header', { name: 'My usuals' })).toBeOnTheScreen();
    expect(screen.queryByTestId('recipes-list')).toBeNull();
    await fireEvent.press(screen.getByRole('tab', { name: 'Recipes' }));
    const list = await screen.findByTestId('recipes-list');
    expect(within(list).getByRole('header', { name: 'Recipes' })).toBeOnTheScreen();
  });
});
