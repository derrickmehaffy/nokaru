/** Using a food in a meal (docs/contracts/my-foods.md §3): pick, set servings, save. */
import { Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { eq } from 'drizzle-orm';
import type { Profile } from '@nokaru/shared';

import MealRoute from '@/app/meal/[clientId]';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { memoryChangeSource, createMemoryDb } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { enqueue } from '@/data/outbox';
import { mealEntries } from '@/data/schema';
import { resetSyncRuntime, syncAll } from '@/data/sync';
import { createFakeServer, type FakeServer } from '@/data/__tests__/fakeServer';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));

const at = (hhmm: string) => Date.parse(`2026-11-28T${hhmm}:00-08:00`);
let db: Db;
let server: FakeServer;

function Root() {
  return (
    <ThemeProvider>
      <DbProvider db={db}>
        <Stack screenOptions={{ headerShown: false }} />
      </DbProvider>
    </ThemeProvider>
  );
}
const routes = { _layout: Root, index: () => null, 'meal/[clientId]': MealRoute };

async function sync() {
  await act(async () => {
    await syncAll(db, server.api);
  });
}

async function setUp() {
  await enqueue(db, {
    entity: 'my_foods',
    clientId: globalThis.crypto.randomUUID(),
    op: 'create',
    payload: { name: 'Granola bar', brand: null, servingSize: '1 bar (40 g)', kcalPerServing: 190, proteinPerServing: 10, nutrients: { fatG: 7 }, source: 'label' },
  });
  await enqueue(db, {
    entity: 'my_foods',
    clientId: globalThis.crypto.randomUUID(),
    op: 'create',
    payload: { name: 'Homemade soup', brand: null, servingSize: '1 bowl', kcalPerServing: 320, proteinPerServing: 18, nutrients: null, source: 'manual' },
  });
  const meal = globalThis.crypto.randomUUID();
  await enqueue(db, {
    entity: 'meal_entries',
    clientId: meal,
    op: 'create',
    payload: {
      eatenAt: new Date(at('08:00')).toISOString(),
      localDate: '2026-11-28',
      slot: 'breakfast',
      description: 'Coffee',
      items: [{ name: 'Coffee', portion: '1 cup', calories: 5, proteinG: 0.3 }],
      calories: 5,
      proteinG: 0.3,
      source: 'manual',
    },
  });
  await sync();
  await renderRouter(routes, { initialUrl: `/meal/${meal}` });
  await screen.findByTestId('meal-detail');
  return meal;
}

beforeEach(() => {
  setClock(() => at('09:00'));
  resetSyncRuntime();
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  server = createFakeServer();
  useProfile.setState({ profile: { timezone: 'America/Los_Angeles', units: 'imperial', theme: 'dark' } as unknown as Profile });
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
  useAppConfig.setState({ myFoods: true });
});
afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
});

it('picks a label food, sets the servings, adds it, and saves the row with its food and nutrients', async () => {
  const meal = await setUp();
  await fireEvent.press(screen.getByRole('button', { name: 'Add from My foods' }));
  expect(screen.getByRole('button', { name: 'Add to meal' })).toBeDisabled();
  await fireEvent.press(screen.getByRole('radio', { name: /^Granola bar,/ }));
  expect(screen.getByTestId('food-pick-preview')).toHaveTextContent('= 190 kcal · 10 g protein');
  await fireEvent.press(screen.getByRole('button', { name: 'More servings' }));
  expect(screen.getByTestId('food-servings')).toHaveTextContent('1.5');
  expect(screen.getByTestId('food-pick-preview')).toHaveTextContent('= 285 kcal · 15 g protein');
  await fireEvent.press(screen.getByRole('button', { name: 'Add to meal' }));
  expect(screen.queryByTestId('food-picker')).toBeNull();
  expect(screen.getByTestId('total-kcal')).toHaveTextContent('290');

  await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(db.select().from(mealEntries).where(eq(mealEntries.clientId, meal)).get()?.calories).toBe(290));
  const food = server.rows('my-foods').find((f) => f.name === 'Granola bar')!;
  server.clearRequests();
  await sync();
  const put = server.requests.find((r) => r.method === 'PUT' && r.path.startsWith('/api/meal-entries/'))!;
  expect((put.body!.data.items as unknown[])[1]).toEqual(
    expect.objectContaining({
      name: 'Granola bar',
      portion: '1.5 × 1 bar (40 g)',
      calories: 285,
      proteinG: 15,
      quantity: 1.5,
      unit: 'serving',
      fixed: 'label',
      food: food.documentId,
      nutrients: { fatG: 10.5 },
    }),
  );
  // perServing stays on the device
  expect((put.body!.data.items as Record<string, unknown>[])[1]).not.toHaveProperty('perServing');
});

it('search narrows the list; a manual food adds a hand row; Cancel adds nothing', async () => {
  await setUp();
  await fireEvent.press(screen.getByRole('button', { name: 'Add from My foods' }));
  await fireEvent.changeText(screen.getByLabelText('Search my foods'), 'soup');
  expect(screen.queryByRole('radio', { name: /^Granola bar,/ })).toBeNull();
  await fireEvent.press(screen.getByRole('radio', { name: /^Homemade soup,/ }));
  await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.getByTestId('total-kcal')).toHaveTextContent('5');
  await fireEvent.press(screen.getByRole('button', { name: 'Add from My foods' }));
  await fireEvent.press(screen.getByRole('radio', { name: /^Homemade soup,/ }));
  await fireEvent.press(screen.getByRole('button', { name: 'Add to meal' }));
  expect(screen.getByTestId('total-kcal')).toHaveTextContent('325');
});

it('hidden until the server announces My foods', async () => {
  useAppConfig.setState({ myFoods: false });
  await setUp();
  expect(screen.queryByRole('button', { name: 'Add from My foods' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Add item' })).toBeOnTheScreen();
});
