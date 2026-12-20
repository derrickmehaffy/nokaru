/**
 * "Suits you" on the Recipes tab (food-profile.md §5), through the real screen: the default sort
 * while there's a profile, the recipes it leaves out said in a line, "Matches what you like" on a
 * row, and nothing at all without the server's flag or with the eating-disorder setting on.
 */
import { Stack } from 'expo-router';
import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import type { Recipe } from '@nokaru/shared';

import { listRecipes } from '@/api/recipes';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { memoryChangeSource, createMemoryDb } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { resetBrowse, useBrowse } from '@/features/recipes/browse/store';
import { RecipesScreen } from '@/features/recipes/RecipesScreen';
import { resetRecipes } from '@/features/recipes/store';
import { useNetwork } from '@/state/network';
import { clearProfile, useProfile } from '@/state/profile';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';

import { clearFoodProfileLocal, queueFoodProfilePatch } from '../store';

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));
jest.mock('@/api/recipes', () => ({ listRecipes: jest.fn(), getRecipe: jest.fn() }));
const list = listRecipes as jest.MockedFunction<typeof listRecipes>;

/** The server's food profile; the screen reads it once on opening. */
const mockServer = { row: null as Record<string, unknown> | null, gets: 0 };
jest.mock('@/api/client', () => {
  const actual = jest.requireActual('@/api/client');
  return {
    ...actual,
    apiFetch: jest.fn(async (path: string) => {
      if (path !== '/api/me/food-profile') throw new actual.ApiError('server', { status: 404 });
      mockServer.gets += 1;
      return { data: mockServer.row };
    }),
  };
});

const recipe = (documentId: string, title: string, names: string[], proteinPerServing: number): Recipe => ({
  documentId,
  title,
  summary: '',
  ingredients: names.map((name) => ({ qty: '1', name })),
  steps: ['Cook.'],
  prepMinutes: 25,
  servings: 2,
  caloriesPerServing: 400,
  proteinPerServing,
  tags: [],
});
const TOFU = recipe('r-tofu', 'Tofu bowl', ['Firm tofu', 'Rice'], 40);
const CHICKEN = recipe('r-chicken', 'Chicken rice', ['Chicken thighs', 'Rice'], 20);
const TURKEY = recipe('r-turkey', 'Turkey noodles', ['Turkey mince', 'Noodles'], 44);
const OKRA = recipe('r-okra', 'Okra stew', ['Okra', 'Tomatoes'], 30);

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

/** The recipe rows' titles, top to bottom. */
const titles = () => screen.queryAllByRole('button', { name: /a serving/ }).map((b) => String(b.props.accessibilityLabel).split(',')[0]);

async function open() {
  await renderRouter({ _layout: Root, index: RecipesScreen }, { initialUrl: '/' });
  await screen.findByText('Tofu bowl');
}

beforeEach(() => {
  setClock(() => Date.parse('2026-12-10T08:10:00-08:00'));
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  clearProfile();
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
  useAppConfig.setState({ foodProfile: true });
  clearFoodProfileLocal();
  resetBrowse();
  resetRecipes();
  list.mockReset();
  list.mockResolvedValue([TOFU, CHICKEN, TURKEY, OKRA]);
  mockServer.row = {
    proteins: [
      { item: 'chicken', rating: 'love' },
      { item: 'turkey', rating: 'avoid' },
    ],
    avoid: [{ item: 'Okra', scope: 'visible' }],
  };
  mockServer.gets = 0;
});
afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
});

describe('"Suits you" (food-profile.md §5)', () => {
  it('is the default with a profile: higher first, lower last, what it leaves out said in a line', async () => {
    await open();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Sort, Suits you' })).toBeOnTheScreen());
    expect(titles()).toEqual(['Chicken rice', 'Tofu bowl', 'Okra stew']);
    expect(screen.getByTestId('recipes-left-out')).toHaveTextContent('1 left out by your food answers');
    // The line on a row, and read out with it
    expect(screen.getByTestId('recipe-likes-r-chicken')).toHaveTextContent('Matches what you like');
    expect(screen.getByRole('button', { name: /^Chicken rice,.*Matches what you like$/ })).toBeOnTheScreen();
    expect(screen.queryByTestId('recipe-likes-r-tofu')).toBeNull();
  });

  it('another sort shows everything, and the choice is kept', async () => {
    await open();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Sort, Suits you' })).toBeOnTheScreen());
    await fireEvent.press(screen.getByRole('button', { name: 'Sort, Suits you' }));
    await fireEvent.press(screen.getByRole('radio', { name: 'A–Z' }));
    await waitFor(() => expect(titles()).toEqual(['Chicken rice', 'Okra stew', 'Tofu bowl', 'Turkey noodles']));
    expect(screen.queryByTestId('recipes-left-out')).toBeNull();
    // The line stays on the row whatever the sort
    expect(screen.getByTestId('recipe-likes-r-chicken')).toBeOnTheScreen();
  });

  it('without the server flag: no "Suits you", no line, no request', async () => {
    useAppConfig.setState({ foodProfile: false });
    await open();
    expect(screen.getByRole('button', { name: 'Sort, Most protein per 100 kcal' })).toBeOnTheScreen();
    expect(titles()).toEqual(['Turkey noodles', 'Tofu bowl', 'Okra stew', 'Chicken rice']);
    expect(screen.queryByTestId('recipe-likes-r-chicken')).toBeNull();
    expect(mockServer.gets).toBe(0);
  });

  it('with the eating-disorder setting on: nothing ranks, nothing is left out', async () => {
    useProfile.setState({ profile: { eatingDisorderSafe: true } as never });
    await open();
    expect(screen.getByRole('button', { name: 'Sort, Most protein per 100 kcal' })).toBeOnTheScreen();
    expect(titles()).toHaveLength(4);
    expect(screen.queryByTestId('recipes-left-out')).toBeNull();
    expect(screen.queryByTestId('recipe-likes-r-chicken')).toBeNull();
    expect(mockServer.gets).toBe(0);
  });

  it('with the eating-disorder setting on, a profile already on the phone ranks nothing either', async () => {
    queueFoodProfilePatch({ proteins: [{ item: 'chicken', rating: 'love' }, { item: 'turkey', rating: 'avoid' }] });
    useProfile.setState({ profile: { eatingDisorderSafe: true } as never });
    await open();
    expect(screen.getByRole('button', { name: 'Sort, Most protein per 100 kcal' })).toBeOnTheScreen();
    expect(titles()).toEqual(['Turkey noodles', 'Tofu bowl', 'Okra stew', 'Chicken rice']);
    expect(screen.queryByTestId('recipes-left-out')).toBeNull();
    expect(screen.queryByTestId('recipe-likes-r-chicken')).toBeNull();
  });

  it('a liked protein in a recipe that is lowered gets no "Matches what you like"', async () => {
    const LOWERED = recipe('r-chicken-okra', 'Chicken okra', ['Chicken thighs', 'Okra'], 35);
    list.mockResolvedValue([TOFU, CHICKEN, LOWERED]);
    await open();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Sort, Suits you' })).toBeOnTheScreen());
    expect(screen.getByTestId('recipe-likes-r-chicken')).toBeOnTheScreen();
    expect(titles()).toContain('Chicken okra');
    expect(screen.queryByTestId('recipe-likes-r-chicken-okra')).toBeNull();
  });

  it('the left-out line counts only what the search would show', async () => {
    await open();
    await waitFor(() => expect(screen.getByTestId('recipes-left-out')).toHaveTextContent('1 left out by your food answers'));
    await fireEvent.changeText(screen.getByTestId('recipes-search'), 'rice');
    await waitFor(() => expect(titles()).toEqual(['Chicken rice', 'Tofu bowl']));
    expect(screen.queryByTestId('recipes-left-out')).toBeNull();
    await fireEvent.changeText(screen.getByTestId('recipes-search'), 'noodles');
    await waitFor(() => expect(screen.getByTestId('recipes-left-out')).toHaveTextContent('1 left out by your food answers'));
  });

  it('a remembered "Suits you" falls back once the profile is cleared', async () => {
    mockServer.row = null;
    useBrowse.setState({ sort: 'suits' });
    await open();
    expect(screen.getByRole('button', { name: 'Sort, Most protein per 100 kcal' })).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Sort, Most protein per 100 kcal' }));
    expect(screen.queryByRole('radio', { name: 'Suits you' })).toBeNull();
  });
});
