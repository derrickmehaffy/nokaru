import { Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';
import { StyleSheet } from 'react-native';
import { eq } from 'drizzle-orm';
import type { Profile } from '@nokaru/shared';

import MealRoute from '@/app/meal/[clientId]';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { memoryChangeSource, createMemoryDb } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { enqueue } from '@/data/outbox';
import { mealEntries, outbox, savedMeals } from '@/data/schema';
import { resetSyncRuntime, syncAll } from '@/data/sync';
import { createFakeServer, type FakeServer } from '@/data/__tests__/fakeServer';
import { TodayScreen } from '@/features/today/TodayScreen';
import { usePendingDelete } from '@/features/today/pendingDelete';
import { readStash } from '@/features/meal/logic';
import { MAX_ITEMS } from '@/data/inputValidators';
import { useLogDraft } from '@/state/draft';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));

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
const TODAY = '2026-11-28';
const at = (hhmm: string, date = TODAY) => Date.parse(`${date}T${hhmm}:00-08:00`);

// The fictional sample user (constraints.md): 1,830 kcal, 145 g protein.
const SAM_PROFILE: Profile = {
  documentId: 'prof1',
  updatedAt: '2026-11-28T12:00:00.000Z',
  heightCm: 178,
  birthDate: '1990-03-10',
  formulaBasis: 'male',
  activityLevel: 'sedentary',
  startWeightKg: 100,
  goalWeightKg: 82,
  startDate: '2026-11-28',
  calorieTarget: null,
  proteinTargetG: null,
  stepsTarget: null,
  units: 'imperial',
  timezone: TZ,
  theme: 'dark',
  favoriteRecipes: [],
};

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
const routes = { _layout: Root, index: TodayScreen, 'meal/[clientId]': MealRoute };

const SANDWICH = [
  { name: 'Turkey sandwich', portion: 'Deli, wheat, cheese, mayo', calories: 460, proteinG: 30 },
  { name: 'Potato chips', portion: '1 oz bag', calories: 160, proteinG: 2 },
];

async function seedMeal(p: {
  description?: string;
  items?: typeof SANDWICH;
  calories: number | null;
  proteinG?: number | null;
  slot?: 'breakfast' | 'lunch' | 'dinner' | 'snack';
  source?: 'ai' | 'manual';
}) {
  const clientId = globalThis.crypto.randomUUID();
  const payload: Record<string, unknown> = {
    eatenAt: new Date(at('12:55')).toISOString(),
    localDate: TODAY,
    slot: p.slot ?? 'lunch',
    description: p.description ?? 'Turkey sandwich and chips',
    calories: p.calories,
    proteinG: p.proteinG ?? (p.calories == null ? null : 32),
    source: p.source ?? 'ai',
  };
  if (p.items) payload.items = p.items;
  await enqueue(db, { entity: 'meal_entries', clientId, op: 'create', payload });
  return clientId;
}

const row = (id: string) => db.select().from(mealEntries).where(eq(mealEntries.clientId, id)).get()!;
const setRow = (id: string, patch: Partial<typeof mealEntries.$inferInsert>) =>
  db.update(mealEntries).set(patch).where(eq(mealEntries.clientId, id)).run();

async function sync() {
  await act(async () => {
    await syncAll(db, server.api);
  });
}

/** The PUT bodies the server got for meals. */
const mealPuts = () =>
  server.requests.filter((r) => r.method === 'PUT' && r.path.startsWith('/api/meal-entries/')).map((r) => r.body!.data);

async function openMeal(id: string) {
  await renderRouter(routes, { initialUrl: `/meal/${id}` });
  await screen.findByTestId('meal-detail');
}

beforeEach(() => {
  setClock(() => at('13:30'));
  resetSyncRuntime();
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  server = createFakeServer();
  useProfile.setState({ profile: SAM_PROFILE });
  useLogDraft.getState().reset();
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
  usePendingDelete.setState({ clientId: null });
  setDims({ width: 360, fontScale: 1 });
});

afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
});

describe('meal detail', () => {
  it('editing an item kcal updates totals and Today', async () => {
    const id = await seedMeal({ items: SANDWICH, calories: 620, proteinG: 32 });
    await renderRouter(routes, { initialUrl: '/' });
    await screen.findByTestId('today');
    expect(screen.getByLabelText('1,210 kcal left')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: /^Turkey sandwich and chips/ }));
    await screen.findByTestId('meal-detail');
    expect(screen.getByTestId('total-kcal')).toHaveTextContent('620');

    await fireEvent.changeText(screen.getByLabelText('Turkey sandwich, calories'), '500');
    // Recomputed locally while typing.
    expect(screen.getByTestId('total-kcal')).toHaveTextContent('660');
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));

    await screen.findByTestId('today');
    expect(await screen.findByLabelText('1,170 kcal left')).toBeOnTheScreen();
    expect(row(id)).toMatchObject({ calories: 660, proteinG: 32 });
    expect(row(id).items?.[0]).toMatchObject({ name: 'Turkey sandwich', calories: 500 });
  });

  it('low confidence shows "Check this one" text label', async () => {
    const id = await seedMeal({ items: SANDWICH, calories: 620 });
    setRow(id, { estimateStatus: 'low' });
    await openMeal(id);
    expect(screen.getByText('Check this one')).toBeOnTheScreen();
  });

  it('failed estimate shows "Couldn\'t estimate · add numbers" and manual entry saves', async () => {
    const id = await seedMeal({ calories: null, description: 'Casserole' });
    setRow(id, { estimateStatus: 'failed', estimateError: 'model' });
    await openMeal(id);
    expect(screen.getByText("Couldn't estimate · add numbers")).toBeOnTheScreen();
    // Set the totals by hand…
    await fireEvent.changeText(screen.getByLabelText('Calories'), '450');
    await fireEvent.changeText(screen.getByLabelText('Protein in grams'), '30');
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(row(id)).toMatchObject({ calories: 450, proteinG: 30 }));
  });

  it('a failed estimate can get an item instead of totals', async () => {
    const id = await seedMeal({ calories: null, description: 'Casserole' });
    setRow(id, { estimateStatus: 'failed', estimateError: 'model' });
    await openMeal(id);
    await fireEvent.press(screen.getByRole('button', { name: 'Add item' }));
    await fireEvent.changeText(screen.getByLabelText('Item 1 name'), 'Tuna casserole');
    await fireEvent.changeText(screen.getByLabelText('Tuna casserole, calories'), '520');
    await fireEvent.changeText(screen.getByLabelText('Tuna casserole, protein in grams'), '28.5');
    expect(screen.getByTestId('total-kcal')).toHaveTextContent('520');
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(row(id)).toMatchObject({
        calories: 520,
        proteinG: 28.5,
        items: [{ name: 'Tuna casserole', portion: '', calories: 520, proteinG: 28.5 }],
      }),
    );
  });

  it('daily_limit shows "Daily estimate limit reached"', async () => {
    const id = await seedMeal({ calories: null, description: 'Burrito' });
    setRow(id, { estimateStatus: 'failed', estimateError: 'daily_limit' });
    await openMeal(id);
    expect(screen.getByText('Daily estimate limit reached')).toBeOnTheScreen();
    expect(screen.getByLabelText('Calories')).toBeOnTheScreen();
  });

  it('restaurant toggle enqueues update with restaurantPortion true', async () => {
    const id = await seedMeal({ calories: null, description: 'Pad thai' });
    await sync(); // on the server (the fake estimates it)
    await openMeal(id);
    await fireEvent.press(screen.getByRole('switch', { name: /^Restaurant portion/ }));
    expect(await screen.findByText('Re-estimating…')).toBeOnTheScreen();
    const ops = db.select().from(outbox).where(eq(outbox.clientId, id)).all();
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ op: 'update', payload: { restaurantPortion: true } });
    expect(row(id).restaurantPortion).toBe(true);

    // On the wire: exactly that field; never clientId, owner or notes.
    server.clearRequests();
    await sync();
    expect(mealPuts()).toEqual([{ restaurantPortion: true }]);
    expect(server.violations).toEqual([]);
    await waitFor(() => expect(screen.queryByText('Re-estimating…')).toBeNull());
  });

  it('manual numbers on a failed estimate save via PUT', async () => {
    const id = await seedMeal({ calories: null, description: 'Casserole' });
    await sync();
    // The server could not estimate it (pulled like any other change).
    const [srv] = server.rows('meal-entries');
    server.edit('meal-entries', srv.documentId, {
      calories: null,
      proteinG: null,
      items: null,
      estimateStatus: 'failed',
      estimateError: 'model',
      notes: 'Could not read that.',
    });
    await sync();
    await openMeal(id);
    expect(screen.getByText("Couldn't estimate · add numbers")).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByLabelText('Calories'), '450');
    await fireEvent.changeText(screen.getByLabelText('Protein in grams'), '30');
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    server.clearRequests();
    await sync();
    expect(mealPuts()).toEqual([{ calories: 450, proteinG: 30 }]);
    expect(server.violations).toEqual([]);
    expect(server.rows('meal-entries')[0]).toMatchObject({ calories: 450, proteinG: 30 });
  });

  it('slot and numbers go out as one update', async () => {
    const id = await seedMeal({ items: SANDWICH, calories: 620 });
    await sync();
    await openMeal(id);
    await fireEvent.press(screen.getByRole('radio', { name: 'Dinner' }));
    await fireEvent.changeText(screen.getByLabelText('Potato chips, protein in grams'), '3');
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    const ops = db.select().from(outbox).where(eq(outbox.clientId, id)).all();
    expect(ops).toHaveLength(1);
    expect(ops[0].payload).toEqual({
      slot: 'dinner',
      items: [SANDWICH[0], { ...SANDWICH[1], proteinG: 3 }],
      calories: 620,
      proteinG: 33,
    });
    server.clearRequests();
    await sync();
    expect(mealPuts()).toHaveLength(1);
    expect(Object.keys(mealPuts()[0]).sort()).toEqual(['calories', 'items', 'proteinG', 'slot']);
  });

  it('shows the assumptions note read-only and never sends it', async () => {
    const id = await seedMeal({ items: SANDWICH, calories: 620 });
    setRow(id, { notes: 'Assumed a deli sandwich on wheat with cheese and mayo.' });
    await openMeal(id);
    expect(screen.getByText('What we assumed')).toBeOnTheScreen();
    expect(screen.getByText('Assumed a deli sandwich on wheat with cheese and mayo.')).toBeOnTheScreen();
    expect(screen.queryByDisplayValue('Assumed a deli sandwich on wheat with cheese and mayo.')).toBeNull();
  });

  it('Save as quick-log creates a saved meal that shows on Today', async () => {
    await seedMeal({ items: SANDWICH, calories: 620, description: 'Turkey sandwich and chips' });
    await renderRouter(routes, { initialUrl: '/' });
    await screen.findByTestId('today');
    await fireEvent.press(screen.getByRole('button', { name: /^Turkey sandwich and chips/ }));
    await screen.findByTestId('meal-detail');
    await fireEvent.press(screen.getByRole('checkbox', { name: /^Save as quick-log/ }));
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await screen.findByTestId('today');
    const saved = db.select().from(savedMeals).all();
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ name: 'Turkey sandwich and chips', calories: 620, proteinG: 32, items: SANDWICH });
    const op = db.select().from(outbox).where(eq(outbox.clientId, saved[0].clientId)).get();
    expect(op).toMatchObject({ entity: 'saved_meals', op: 'create' });
    expect(await screen.findByRole('button', { name: 'Turkey sandwich and chips' })).toBeOnTheScreen();
  });

  it('Delete returns to Today with Undo; Undo keeps the meal', async () => {
    const id = await seedMeal({ items: SANDWICH, calories: 620, description: 'Toast and jam' });
    await renderRouter(routes, { initialUrl: '/' });
    await screen.findByTestId('today');
    await fireEvent.press(screen.getByRole('button', { name: /^Toast and jam/ }));
    await screen.findByTestId('meal-detail');
    await fireEvent.press(screen.getByRole('button', { name: 'Delete meal' }));
    await screen.findByTestId('today');
    expect(await screen.findByText('Meal deleted')).toBeOnTheScreen();
    await waitFor(() => expect(screen.queryByText('Toast and jam')).toBeNull());
    await fireEvent.press(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByText('Toast and jam')).toBeOnTheScreen();
    expect(row(id).deletedAt).toBeNull();
  });

  it('inner screen shows the day\'s meals on the left', async () => {
    setDims({ width: 752 });
    await seedMeal({ calories: 160, description: 'Protein shake', slot: 'breakfast' });
    const id = await seedMeal({ items: SANDWICH, calories: 620 });
    await openMeal(id);
    expect(screen.getByTestId('meal-detail-wide')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: /^Protein shake/ })).toBeOnTheScreen();
  });

  it('renders at 200% font without losing the Save footer', async () => {
    setDims({ fontScale: 2 });
    const id = await seedMeal({ items: SANDWICH, calories: 620 });
    await openMeal(id);
    expect(screen.getByRole('button', { name: 'Save' })).toBeOnTheScreen();
    expect(screen.getByTestId('meal-footer')).toBeOnTheScreen();
  });

  describe('re-estimate keeps hand numbers', () => {
    /** A synced AI meal with the user's own numbers. */
    async function syncedMealWithNumbers() {
      const id = await seedMeal({ items: SANDWICH, calories: 620, proteinG: 32, description: 'Pad thai' });
      await sync();
      return id;
    }

    it('says the toggle replaces the numbers when the meal has some', async () => {
      const id = await syncedMealWithNumbers();
      await openMeal(id);
      expect(screen.getByText('Re-estimates and replaces these numbers')).toBeOnTheScreen();
    });

    it('asks before re-estimating over unsaved edits; Keep editing changes nothing', async () => {
      const id = await syncedMealWithNumbers();
      await openMeal(id);
      await fireEvent.changeText(screen.getByLabelText('Turkey sandwich, calories'), '500');
      await fireEvent.press(screen.getByRole('switch', { name: /^Restaurant portion/ }));
      expect(screen.getByText(/including the changes you haven't saved/)).toBeOnTheScreen();
      expect(db.select().from(outbox).where(eq(outbox.clientId, id)).all()).toHaveLength(0);
      await fireEvent.press(screen.getByRole('button', { name: 'Keep editing' }));
      expect(screen.getByLabelText('Turkey sandwich, calories')).toHaveDisplayValue('500');
      expect(row(id).restaurantPortion).toBe(false);
      await fireEvent.press(screen.getByRole('switch', { name: /^Restaurant portion/ }));
      await fireEvent.press(screen.getByRole('button', { name: 'Re-estimate' }));
      expect(row(id).restaurantPortion).toBe(true);
    });

    it('a failed re-estimate fills in the earlier numbers; one Save restores them', async () => {
      const id = await syncedMealWithNumbers();
      await openMeal(id);
      await fireEvent.press(screen.getByRole('switch', { name: /^Restaurant portion/ }));
      expect(readStash(id)).toMatchObject({ calories: 620, proteinG: 32, items: SANDWICH });
      await sync();
      // The server's re-estimate failed and cleared the numbers.
      const [srv] = server.rows('meal-entries');
      server.edit('meal-entries', srv.documentId, {
        calories: null,
        proteinG: null,
        items: null,
        estimateStatus: 'failed',
        estimateError: 'model',
      });
      await sync();
      expect(await screen.findByText('Your earlier numbers are filled in · Save to keep them')).toBeOnTheScreen();
      expect(screen.getByTestId('total-kcal')).toHaveTextContent('620');
      server.clearRequests();
      await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
      await sync();
      expect(mealPuts()).toEqual([{ items: SANDWICH, calories: 620, proteinG: 32 }]);
      expect(readStash(id)).toBeNull();
    });

    it('a successful re-estimate clears the kept numbers', async () => {
      const id = await syncedMealWithNumbers();
      await openMeal(id);
      await fireEvent.press(screen.getByRole('switch', { name: /^Restaurant portion/ }));
      await sync();
      const [srv] = server.rows('meal-entries');
      server.edit('meal-entries', srv.documentId, {
        calories: 880,
        proteinG: 40,
        items: [{ name: 'Pad thai', portion: 'restaurant', calories: 880, proteinG: 40 }],
        estimateStatus: 'done',
      });
      await sync();
      await waitFor(() => expect(readStash(id)).toBeNull());
      expect(screen.queryByText(/Your earlier numbers/)).toBeNull();
    });
  });

  it(`"Add item" stops at ${MAX_ITEMS} items with a calm note`, async () => {
    const many = Array.from({ length: MAX_ITEMS - 1 }, (_, i) => ({ name: `Bite ${i + 1}`, portion: '', calories: 10, proteinG: 1 }));
    const id = await seedMeal({ items: many, calories: 10 * (MAX_ITEMS - 1), proteinG: MAX_ITEMS - 1 });
    await openMeal(id);
    await fireEvent.press(screen.getByRole('button', { name: 'Add item' }));
    expect(screen.queryByRole('button', { name: 'Add item' })).toBeNull();
    expect(screen.getByText(`That's the most one meal can hold (${MAX_ITEMS} items).`)).toBeOnTheScreen();
  });

  it('clearing every item row saves items [] and keeps the totals as hand totals', async () => {
    const id = await seedMeal({ items: SANDWICH, calories: 620, proteinG: 32 });
    await sync();
    await openMeal(id);
    for (const [i, it] of SANDWICH.entries()) {
      await fireEvent.changeText(screen.getByLabelText(`${it.name}, portion`), '');
      await fireEvent.changeText(screen.getByLabelText(`${it.name}, calories`), '');
      await fireEvent.changeText(screen.getByLabelText(`${it.name}, protein in grams`), '');
      await fireEvent.changeText(screen.getByLabelText(`Item ${i + 1} name`), '');
    }
    // The totals become editable hand totals, starting from the meal's totals.
    expect(screen.getByLabelText('Calories')).toHaveDisplayValue('620');
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    const op = db.select().from(outbox).where(eq(outbox.clientId, id)).get();
    expect(op?.payload).toEqual({ items: [], calories: 620, proteinG: 32 });
    server.clearRequests();
    await sync();
    expect(mealPuts()).toEqual([{ items: [], calories: 620, proteinG: 32 }]);
  });

  it('inner list shows the real offline state', async () => {
    setDims({ width: 752 });
    useNetwork.setState({ online: false });
    await seedMeal({ calories: null, description: 'Soup', slot: 'breakfast' });
    const id = await seedMeal({ items: SANDWICH, calories: 620 });
    await openMeal(id);
    expect(screen.getByText('Saved · will estimate when online')).toBeOnTheScreen();
  });

  it('inner list: leaving unsaved edits for another meal asks first', async () => {
    setDims({ width: 752 });
    const other = await seedMeal({ calories: 160, description: 'Protein shake', slot: 'breakfast' });
    const id = await seedMeal({ items: SANDWICH, calories: 620 });
    await openMeal(id);
    await fireEvent.changeText(screen.getByLabelText('Turkey sandwich, calories'), '500');
    await fireEvent.press(screen.getByRole('button', { name: /^Protein shake/ }));
    expect(screen.getByText(/Leave without saving\?/)).toBeOnTheScreen();
    expect(screen).toHavePathname(`/meal/${id}`);
    await fireEvent.press(screen.getByRole('button', { name: 'Stay' }));
    expect(screen.getByLabelText('Turkey sandwich, calories')).toHaveDisplayValue('500');
    await fireEvent.press(screen.getByRole('button', { name: /^Protein shake/ }));
    await fireEvent.press(screen.getByRole('button', { name: 'Leave' }));
    await waitFor(() => expect(screen).toHavePathname(`/meal/${other}`));
  });
});

describe('Meal at large font and with TalkBack (accessibility sweep)', () => {
  it('column heads scale with the cells (to 1.3) and wrap instead of staying at 1×', async () => {
    const id = await seedMeal({ items: SANDWICH, calories: 620 });
    await openMeal(id);
    for (const head of ['kcal', 'protein g']) {
      const text = screen.getByText(head);
      expect(text).toHaveProp('maxFontSizeMultiplier', 1.3);
      expect(text.props.numberOfLines).toBeUndefined();
    }
  });

  it('the total is one stop with its units; the item inputs are 48 dp; sections are headers', async () => {
    const id = await seedMeal({ items: SANDWICH, calories: 620 });
    await openMeal(id);
    expect(screen.getByLabelText('Total 620 kcal, 32 g protein')).toBeOnTheScreen();
    for (const input of [screen.getByLabelText('Item 1 name'), screen.getByLabelText('Turkey sandwich, portion')]) {
      expect(StyleSheet.flatten(input.props.style).minHeight).toBeGreaterThanOrEqual(48);
    }
    for (const name of ['What you ate', 'Estimate']) expect(screen.getByRole('header', { name })).toBeOnTheScreen();
  });

  it('without items the total cells stay separate, labelled inputs', async () => {
    const id = await seedMeal({ calories: null, description: 'Casserole' });
    await openMeal(id);
    expect(screen.getByTestId('total-row')).toHaveProp('accessible', false);
    expect(screen.getByLabelText('Calories')).toBeOnTheScreen();
  });

  it('Restaurant portion is a switch and draws one; Save as quick-log is a checkbox and draws one', async () => {
    const id = await seedMeal({ calories: null, description: 'Burrito' });
    await openMeal(id);
    const sw = screen.getByRole('switch', { name: /^Restaurant portion/ });
    expect(within(sw).getByText('toggle_off', { includeHiddenElements: true })).toBeTruthy();
    const box = screen.getByRole('checkbox', { name: /^Save as quick-log/ });
    expect(within(box).getByText('check_box_outline_blank', { includeHiddenElements: true })).toBeTruthy();
  });
});
