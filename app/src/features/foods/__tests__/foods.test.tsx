/** My foods screens (docs/contracts/my-foods.md §2). Generic example foods only. */
import { Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { eq } from 'drizzle-orm';
import type { Profile } from '@nokaru/shared';

import FoodsRoute from '@/app/foods/index';
import FoodRoute from '@/app/foods/[clientId]';
import NewFoodRoute from '@/app/foods/new';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { memoryChangeSource, createMemoryDb } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { enqueue, listOps } from '@/data/outbox';
import { resetSyncRuntime, syncAll } from '@/data/sync';
import { createFakeServer, type FakeServer } from '@/data/__tests__/fakeServer';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { MAX_MY_FOODS } from '@/features/foods/logic';
import { myFoods } from '@/features/foods/schema';
import { UNDO_MS } from '@/features/today/UndoToast';
import { UsualsScreen } from '@/features/usuals/UsualsScreen';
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
const routes = { _layout: Root, index: UsualsScreen, 'foods/index': FoodsRoute, 'foods/new': NewFoodRoute, 'foods/[clientId]': FoodRoute };

async function seedFood(name: string, patch: Record<string, unknown> = {}) {
  const clientId = globalThis.crypto.randomUUID();
  await enqueue(db, {
    entity: 'my_foods',
    clientId,
    op: 'create',
    payload: { name, brand: null, servingSize: '1 serving', kcalPerServing: 100, proteinPerServing: 5, nutrients: null, source: 'manual', ...patch },
  });
  return clientId;
}
const food = (id: string) => db.select().from(myFoods).where(eq(myFoods.clientId, id)).get();
const foodOps = () => listOps(db).filter((o) => o.entity === 'my_foods');
async function sync() {
  await act(async () => {
    await syncAll(db, server.api);
  });
}

beforeEach(() => {
  setClock(() => at('08:10'));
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

describe('gate', () => {
  it('hidden on the Recipes tab until the server announces myFoods', async () => {
    useAppConfig.setState({ myFoods: false });
    await renderRouter(routes, { initialUrl: '/' });
    await screen.findByTestId('usuals');
    expect(screen.queryByRole('button', { name: /^My foods/ })).toBeNull();
    await act(async () => {
      useAppConfig.setState({ myFoods: true });
    });
    expect(await screen.findByRole('button', { name: /^My foods, 0 foods/ })).toBeOnTheScreen();
  });

  it('the list says so on a server without it', async () => {
    useAppConfig.setState({ myFoods: false });
    await renderRouter(routes, { initialUrl: '/foods' });
    expect(await screen.findByText("My foods isn't on this server yet.")).toBeOnTheScreen();
  });
});

describe('My foods', () => {
  it('opens from the Recipes tab; empty, it says what it is for', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    await fireEvent.press(await screen.findByRole('button', { name: /^My foods/ }));
    expect(await screen.findByText(/Nothing here yet/)).toBeOnTheScreen();
  });

  it('adds a food from the label, with the nutrients it prints, and syncs it', async () => {
    await renderRouter(routes, { initialUrl: '/foods' });
    await fireEvent.press(await screen.findByRole('button', { name: 'Add a food' }));
    await screen.findByTestId('food-edit');
    expect(screen.getByRole('radio', { name: 'The label' })).toBeChecked();
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Granola bar');
    await fireEvent.changeText(screen.getByLabelText('Brand, optional'), 'Example Co');
    await fireEvent.changeText(screen.getByLabelText('Serving'), '1 bar (40 g)');
    await fireEvent.changeText(screen.getByLabelText('Calories per serving, kcal'), '190');
    await fireEvent.changeText(screen.getByLabelText('Protein per serving, g'), '10');
    await fireEvent.changeText(screen.getByLabelText('Fat, g'), '7');
    await fireEvent.changeText(screen.getByLabelText('Sodium, mg'), '150');
    await fireEvent.press(screen.getByRole('button', { name: 'Add food' }));

    expect(await screen.findByRole('button', { name: /^Granola bar · Example Co, 190 kcal · 10 g protein per 1 bar \(40 g\), Not used yet$/ })).toBeOnTheScreen();
    expect(screen.getByText('Fat 7 g · Sodium 150 mg')).toBeOnTheScreen();
    expect(foodOps()).toEqual([
      expect.objectContaining({
        op: 'create',
        payload: expect.objectContaining({
          name: 'Granola bar',
          brand: 'Example Co',
          servingSize: '1 bar (40 g)',
          kcalPerServing: 190,
          proteinPerServing: 10,
          nutrients: { fatG: 7, sodiumMg: 150 },
          source: 'label',
        }),
      }),
    ]);
    await sync();
    expect(server.rows('my-foods')).toEqual([expect.objectContaining({ name: 'Granola bar', nutrients: { fatG: 7, sodiumMg: 150 } })]);
    expect(server.violations).toEqual([]);
  });

  it('my own numbers: kcal and protein only, no nutrients sent', async () => {
    await renderRouter(routes, { initialUrl: '/foods/new' });
    await screen.findByTestId('food-edit');
    await fireEvent.press(screen.getByRole('radio', { name: 'My own numbers' }));
    expect(screen.queryByLabelText('Fat, g')).toBeNull();
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Homemade soup');
    await fireEvent.changeText(screen.getByLabelText('Serving'), '1 bowl');
    await fireEvent.changeText(screen.getByLabelText('Calories per serving, kcal'), '320');
    await fireEvent.changeText(screen.getByLabelText('Protein per serving, g'), '18.5');
    await fireEvent.press(screen.getByRole('button', { name: 'Add food' }));
    await waitFor(() => expect(foodOps()).toHaveLength(1));
    expect(foodOps()[0].payload).toMatchObject({ source: 'manual', nutrients: null, brand: null, proteinPerServing: 18.5 });
  });

  it('says what is missing and saves nothing', async () => {
    await renderRouter(routes, { initialUrl: '/foods/new' });
    await screen.findByTestId('food-edit');
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Granola bar');
    await fireEvent.press(screen.getByRole('button', { name: 'Add food' }));
    expect(screen.getByTestId('food-error')).toHaveTextContent(/Add the serving/);
    expect(foodOps()).toEqual([]);
  });

  it('sorts by use and searches name and brand', async () => {
    await seedFood('Rice cakes');
    const oats = await seedFood('Rolled oats', { brand: 'Example Mills' });
    const yogurt = await seedFood('Greek yogurt');
    db.update(myFoods).set({ useCount: 5, lastUsedAt: '2026-11-27T08:00:00.000Z' }).where(eq(myFoods.clientId, oats)).run();
    db.update(myFoods).set({ useCount: 2, lastUsedAt: '2026-11-27T09:00:00.000Z' }).where(eq(myFoods.clientId, yogurt)).run();
    await renderRouter(routes, { initialUrl: '/foods' });
    await screen.findByTestId('foods');
    const names = () => screen.getAllByRole('button', { name: /per 1 serving/ }).map((b) => b.props.accessibilityLabel.split(',')[0]);
    expect(names()).toEqual(['Rolled oats · Example Mills', 'Greek yogurt', 'Rice cakes']);
    await fireEvent.changeText(screen.getByLabelText('Search my foods'), 'mills');
    expect(names()).toEqual(['Rolled oats · Example Mills']);
    await fireEvent.changeText(screen.getByLabelText('Search my foods'), 'pasta');
    expect(screen.getByText('No food matches "pasta".')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Clear search' }));
    expect(names()).toHaveLength(3);
  });

  it('edits only what changed; switching to my own numbers clears the nutrients', async () => {
    const id = await seedFood('Granola bar', { source: 'label', servingSize: '1 bar (40 g)', kcalPerServing: 190, proteinPerServing: 10, nutrients: { fatG: 7 } });
    await sync();
    await renderRouter(routes, { initialUrl: `/foods/${id}` });
    await screen.findByTestId('food-edit');
    expect(screen.getByLabelText('Fat, g')).toHaveDisplayValue('7');
    await fireEvent.changeText(screen.getByLabelText('Calories per serving, kcal'), '200');
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(food(id)?.kcalPerServing).toBe(200));
    expect(foodOps()).toEqual([expect.objectContaining({ op: 'update', payload: { kcalPerServing: 200 } })]);
    await sync();

    await renderRouter(routes, { initialUrl: `/foods/${id}` });
    await screen.findByTestId('food-edit');
    await fireEvent.press(screen.getByRole('radio', { name: 'My own numbers' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(food(id)?.source).toBe('manual'));
    expect(food(id)?.nutrients).toBeNull();
    await sync();
    expect(server.rows('my-foods')[0]).toMatchObject({ source: 'manual', nutrients: null });
    expect(server.violations).toEqual([]);
  });

  it('Delete goes back, hides it with Undo, and tombstones it when the toast goes', async () => {
    jest.useFakeTimers({ now: at('08:10') });
    try {
      const id = await seedFood('Rice cakes');
      await renderRouter(routes, { initialUrl: '/foods' });
      await fireEvent.press(await screen.findByRole('button', { name: /^Rice cakes,/ }));
      await screen.findByTestId('food-edit');
      await fireEvent.press(screen.getByRole('button', { name: 'Delete food' }));
      expect(await screen.findByText('Food deleted')).toBeOnTheScreen();
      expect(screen.queryByRole('button', { name: /^Rice cakes,/ })).toBeNull();
      await fireEvent.press(screen.getByRole('button', { name: 'Undo' }));
      expect(await screen.findByRole('button', { name: /^Rice cakes,/ })).toBeOnTheScreen();
      expect(food(id)?.deletedAt).toBeNull();

      await fireEvent.press(screen.getByRole('button', { name: /^Rice cakes,/ }));
      await fireEvent.press(await screen.findByRole('button', { name: 'Delete food' }));
      await act(async () => {
        jest.advanceTimersByTime(UNDO_MS + 10);
      });
      await waitFor(() => expect(food(id)?.deletedAt).toEqual(expect.any(String)));
    } finally {
      jest.useRealTimers();
    }
  });

  it(`holds at most ${MAX_MY_FOODS}: Add is off at the cap`, async () => {
    for (let i = 0; i < MAX_MY_FOODS; i++) {
      db.insert(myFoods)
        .values({ clientId: globalThis.crypto.randomUUID(), updatedAt: '2026-11-28T00:00:00.000Z', name: `Food ${i}`, servingSize: '1', kcalPerServing: 1, proteinPerServing: 0, source: 'manual' })
        .run();
    }
    await renderRouter(routes, { initialUrl: '/foods' });
    await screen.findByTestId('foods');
    expect(screen.getByRole('button', { name: 'Add a food' })).toBeDisabled();
    expect(screen.getByText(/holds up to 300/)).toBeOnTheScreen();
  });
});
