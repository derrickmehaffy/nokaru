/**
 * Recipe detail on the inner screen (UX fixes, item 3): ingredients beside the steps when there is
 * room, one column on the cover, at large text, and when there are no steps.
 */
import { Stack } from 'expo-router';
import { act, renderRouter, screen, within } from 'expo-router/testing-library';
import { StyleSheet } from 'react-native';
import type { Profile, Recipe } from '@nokaru/shared';

import { listRecipes } from '@/api/recipes';
import RecipeRoute from '@/app/recipe/[documentId]';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { memoryChangeSource, createMemoryDb } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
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

// A reactive stand-in for useWindowDimensions, so the screen can unfold mid-test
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
const PROFILE: Profile = {
  documentId: 'prof1',
  updatedAt: '2026-11-28T12:00:00.000Z',
  heightCm: 170,
  birthDate: '1985-06-14',
  formulaBasis: 'average',
  activityLevel: 'light',
  startWeightKg: 75,
  goalWeightKg: 70,
  startDate: '2026-11-20',
  calorieTarget: null,
  proteinTargetG: null,
  stepsTarget: null,
  units: 'metric',
  timezone: TZ,
  theme: 'dark',
  favoriteRecipes: [],
};

const SOUP: Recipe = {
  documentId: 'rec-soup',
  title: 'Lentil soup',
  summary: 'A big pot.',
  ingredients: [
    { qty: '1 cup', name: 'Red lentils' },
    { qty: '1', name: 'Onion' },
  ],
  steps: ['Soften the onion.', 'Add the lentils and simmer.'],
  prepMinutes: 40,
  servings: 4,
  caloriesPerServing: 310,
  proteinPerServing: 18,
  tags: ['dinner'],
};
const NO_STEPS: Recipe = { ...SOUP, documentId: 'rec-bowl', title: 'Snack bowl', steps: [] };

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
const routes = { _layout: Root, 'recipe/[documentId]': RecipeRoute };

const direction = () => StyleSheet.flatten(screen.getByTestId('recipe-columns').props.style).flexDirection ?? 'column';
const flexOf = (id: string) => StyleSheet.flatten(screen.getByTestId(id).props.style).flex;

beforeEach(() => {
  setDims({ width: 360, height: 840, fontScale: 1 });
  setClock(() => Date.parse('2026-11-28T12:30:00-08:00'));
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  useProfile.setState({ profile: PROFILE });
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
  resetRecipes();
  list.mockReset();
  list.mockResolvedValue([SOUP, NO_STEPS]);
});
afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
});

it('the cover keeps one column: ingredients, then steps', async () => {
  await renderRouter(routes, { initialUrl: '/recipe/rec-soup' });
  await screen.findByTestId('recipe-detail');
  expect(direction()).toBe('column');
  expect(flexOf('recipe-ingredients')).toBeUndefined();
  expect(screen.getByText('Red lentils')).toBeOnTheScreen();
  expect(screen.getByText('Add the lentils and simmer.')).toBeOnTheScreen();
});

it('the inner screen puts the ingredients beside the steps, and back on folding', async () => {
  setDims({ width: 840, height: 760 });
  await renderRouter(routes, { initialUrl: '/recipe/rec-soup' });
  await screen.findByTestId('recipe-detail');
  expect(direction()).toBe('row');
  // Steps get the wider column; both are inside the row, ingredients first
  expect(flexOf('recipe-ingredients')).toBe(2);
  expect(flexOf('recipe-steps')).toBe(3);
  const row = within(screen.getByTestId('recipe-columns'));
  expect(row.getByTestId('recipe-ingredients')).toBeOnTheScreen();
  expect(row.getByTestId('recipe-steps')).toBeOnTheScreen();

  await act(async () => setDims({ width: 360, height: 840 }));
  expect(direction()).toBe('column');
});

it('large text on the inner screen keeps one column', async () => {
  setDims({ width: 840, height: 760, fontScale: 2 });
  await renderRouter(routes, { initialUrl: '/recipe/rec-soup' });
  await screen.findByTestId('recipe-detail');
  expect(direction()).toBe('column');
  expect(flexOf('recipe-steps')).toBeUndefined();
});

it('a recipe with no steps keeps the ingredients full width', async () => {
  setDims({ width: 840, height: 760 });
  await renderRouter(routes, { initialUrl: '/recipe/rec-bowl' });
  await screen.findByTestId('recipe-detail');
  expect(direction()).toBe('column');
  expect(screen.queryByTestId('recipe-steps')).toBeNull();
  expect(flexOf('recipe-ingredients')).toBeUndefined();
});
