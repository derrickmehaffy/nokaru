import { Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';
import { AccessibilityInfo, DeviceEventEmitter, StyleSheet } from 'react-native';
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
import * as todayLogic from '@/features/today/logic';
import { usePendingDelete } from '@/features/today/pendingDelete';
import { readStash } from '@/features/meal/logic';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { MAX_ITEMS } from '@/data/inputValidators';
import { collapsedLine, collapsesItems } from '@/features/meal/MealDetailScreen';
import { useLogDraft } from '@/state/draft';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';
import * as apiClient from '@/api/client';
import { ApiError } from '@/api/client';
import * as ImagePicker from 'expo-image-picker';

// Label photos: the camera, the photo picker and the resize are faked; the read is a mocked
// apiFetch, so no test makes a model call.
jest.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: jest.fn(async () => ({ granted: true })),
  launchCameraAsync: jest.fn(async () => ({ canceled: false, assets: [{ uri: 'file:///cache/ImagePicker/label.jpg', width: 3000, height: 4000 }] })),
  launchImageLibraryAsync: jest.fn(async () => ({ canceled: false, assets: [{ uri: 'file:///label.jpg', width: 1000, height: 1000 }] })),
}));
const mockDeletedPhotos: string[] = [];
jest.mock('expo-file-system', () => ({
  Paths: { cache: { uri: 'file:///cache/' } },
  File: jest.fn().mockImplementation((uri: string) => ({ exists: true, delete: () => mockDeletedPhotos.push(uri) })),
}));
jest.mock('expo-image-manipulator', () => ({
  manipulateAsync: jest.fn(async () => ({ uri: 'file:///cache/label.jpg', width: 1176, height: 1568, base64: '/9j/2Q==' })),
  SaveFormat: { JPEG: 'jpeg', PNG: 'png' },
}));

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

// The fictional sample user: 1,350 kcal, 120 g protein.
const SAM_PROFILE: Profile = {
  documentId: 'prof1',
  updatedAt: '2026-11-28T12:00:00.000Z',
  heightCm: 191,
  birthDate: '1968-11-23',
  formulaBasis: 'average',
  activityLevel: 'sedentary',
  startWeightKg: 72,
  goalWeightKg: 68,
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
    expect(screen.getByLabelText('730 kcal left')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: /^Turkey sandwich and chips/ }));
    await screen.findByTestId('meal-detail');
    expect(screen.getByTestId('total-kcal')).toHaveTextContent('620');

    await fireEvent.changeText(screen.getByLabelText('Turkey sandwich, calories'), '500');
    // Recomputed locally while typing.
    expect(screen.getByTestId('total-kcal')).toHaveTextContent('660');
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));

    await screen.findByTestId('today');
    expect(await screen.findByLabelText('690 kcal left')).toBeOnTheScreen();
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
      // The row changed by hand is marked so a re-estimate keeps it (meal-finetune §B).
      items: [SANDWICH[0], { ...SANDWICH[1], proteinG: 3, fixed: 'hand' }],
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

  describe('a sync during the Undo window (QA 2, #648)', () => {
    async function deleteFromDetail(description: string) {
      await renderRouter(routes, { initialUrl: '/' });
      await screen.findByTestId('today');
      await fireEvent.press(screen.getByRole('button', { name: new RegExp(`^${description}`) }));
      await screen.findByTestId('meal-detail');
      await fireEvent.press(screen.getByRole('button', { name: 'Delete meal' }));
      await screen.findByTestId('today');
      expect(await screen.findByText('Meal deleted')).toBeOnTheScreen();
      await waitFor(() => expect(screen.queryByText(description)).toBeNull());
    }

    it('keeps the toast and the meal hidden through a sync of a synced meal', async () => {
      const id = await seedMeal({ items: SANDWICH, calories: 620, description: 'Toast and jam' });
      await sync();
      await deleteFromDetail('Toast and jam');
      await sync();
      expect(screen.getByText('Meal deleted')).toBeOnTheScreen();
      expect(screen.queryByText('Toast and jam')).toBeNull();
      expect(row(id).deletedAt).toBeNull();
      await fireEvent.press(screen.getByRole('button', { name: 'Undo' }));
      expect(await screen.findByText('Toast and jam')).toBeOnTheScreen();
    });

    it('when the window ends the row stays hidden while the delete commits (no one-frame flash back, QA 2 on #648)', async () => {
      const id = await seedMeal({ items: SANDWICH, calories: 620, description: 'Toast and jam' });
      await renderRouter(routes, { initialUrl: '/' });
      await screen.findByTestId('today');
      await fireEvent.press(screen.getByRole('button', { name: /^Toast and jam/ }));
      await screen.findByTestId('meal-detail');
      jest.useFakeTimers();
      try {
        await fireEvent.press(screen.getByRole('button', { name: 'Delete meal' }));
        await screen.findByTestId('today');
        expect(screen.getByText('Meal deleted')).toBeOnTheScreen();
        expect(screen.queryByText('Toast and jam')).toBeNull();
        // Hold the list as it is: the deleted row would show again if the screen un-hid it before the
        // live read drops it (the frame QA 2 saw)
        setDbChangeSource(() => () => undefined);
        await act(async () => {
          jest.advanceTimersByTime(10_100);
        });
        await act(async () => {
          await Promise.resolve();
        });
        expect(screen.queryByText('Meal deleted')).toBeNull();
        expect(row(id).deletedAt).not.toBeNull();
        expect(screen.queryByText('Toast and jam')).toBeNull();
      } finally {
        jest.useRealTimers();
      }
    });

    it('keeps the toast and the meal hidden through a sync of a meal still waiting to sync', async () => {
      const id = await seedMeal({ calories: null, description: 'Two eggs and toast' });
      await deleteFromDetail('Two eggs and toast');
      await sync();
      expect(screen.getByText('Meal deleted')).toBeOnTheScreen();
      expect(screen.queryByText('Two eggs and toast')).toBeNull();
      expect(row(id).deletedAt).toBeNull();
    });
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

  it('a meal of many items opens as one line; tapping it shows the rows (#973)', async () => {
    const five = Array.from({ length: 5 }, (_, i) => ({ name: `Bite ${i + 1}`, portion: '', calories: 100, proteinG: 4 }));
    const id = await seedMeal({ items: five, calories: 500, proteinG: 20 });
    await openMeal(id);
    expect(screen.getByTestId('items-collapsed')).toHaveTextContent('5 items · 500 kcal · 20 g protein', { exact: false });
    expect(screen.queryByLabelText('Item 1 name')).toBeNull();
    await fireEvent.press(screen.getByTestId('items-collapsed'));
    expect(screen.getByLabelText('Item 1 name')).toBeOnTheScreen();
    expect(screen.queryByTestId('items-collapsed')).toBeNull();
  });

  it('a hand-built meal, or one of three items or fewer, stays open (#973)', async () => {
    expect(collapsesItems({ items: Array.from({ length: 5 }, () => ({ name: 'x', portion: '', calories: 1, proteinG: 0 })), source: 'manual' })).toBe(false);
    expect(collapsesItems({ items: Array.from({ length: 3 }, () => ({ name: 'x', portion: '', calories: 1, proteinG: 0 })), source: 'photo' })).toBe(false);
    expect(collapsesItems({ items: Array.from({ length: 4 }, () => ({ name: 'x', portion: '', calories: 1, proteinG: 0 })), source: 'recipe' })).toBe(true);
    expect(collapsedLine(4, { calories: null, proteinG: 12.5 })).toBe('4 items · 12.5 g protein');
    // Spoken with commas, as other labels (QA 2 on #1095)
    expect(collapsedLine(5, { calories: 500, proteinG: 20 }, true)).toBe('5 items, 500 kcal, 20 g protein');
  });

  it(`"Add item" stops at ${MAX_ITEMS} items with a calm note`, async () => {
    const many = Array.from({ length: MAX_ITEMS - 1 }, (_, i) => ({ name: `Bite ${i + 1}`, portion: '', calories: 10, proteinG: 1 }));
    const id = await seedMeal({ items: many, calories: 10 * (MAX_ITEMS - 1), proteinG: MAX_ITEMS - 1 });
    await openMeal(id);
    await fireEvent.press(screen.getByRole('button', { name: 'Add item' }));
    expect(screen.queryByRole('button', { name: 'Add item' })).toBeNull();
    expect(screen.getByText(`That's the most one meal can hold (${MAX_ITEMS} items).`)).toBeOnTheScreen();
  });

  it('the move sheet draws outside the scrolled content (QA 2 on #1092)', async () => {
    const id = await seedMeal({ items: SANDWICH, calories: 620, proteinG: 32 });
    await openMeal(id);
    await fireEvent.press(screen.getByTestId('move-item-button'));
    let node = (await screen.findByTestId('move-item-sheet-panel')).parent;
    while (node) {
      expect(node.type).not.toBe('RCTScrollView');
      node = node.parent;
    }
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

describe('Use the label numbers (meal-finetune §A)', () => {
  /** An estimated meal, on the server, opened. */
  async function estimatedMeal() {
    const id = await seedMeal({ calories: null, description: 'Granola bar' });
    await sync(); // the fake estimates it: 480 kcal, 32 g
    await openMeal(id);
    return id;
  }
  async function typeLabel(kcal: string, protein: string, servings?: string) {
    await fireEvent.press(screen.getByRole('button', { name: /^Use the label numbers/ }));
    await fireEvent.changeText(screen.getByLabelText('Calories per serving'), kcal);
    await fireEvent.changeText(screen.getByLabelText('Protein per serving, g'), protein);
    if (servings != null) await fireEvent.changeText(screen.getByLabelText('Servings eaten'), servings);
  }

  it('replaces the estimate with exact label numbers, sends only the label, and the server agrees', async () => {
    const id = await estimatedMeal();
    await typeLabel('250', '12', '1.5');
    expect(screen.getByTestId('label-preview')).toHaveTextContent('= 375 kcal · 18 g protein');
    await fireEvent.press(screen.getByRole('button', { name: 'Use these numbers' }));

    // Shown at once, before any sync: one exact item, "From label", no restaurant switch.
    await waitFor(() => expect(row(id)).toMatchObject({ calories: 375, proteinG: 18, source: 'label', estimateExact: true }));
    expect(row(id).items).toEqual([{ name: 'Granola bar', portion: '1.5 × serving', calories: 375, proteinG: 18 }]);
    expect(await screen.findByText('From label')).toBeOnTheScreen();
    await waitFor(() => expect(screen.getByTestId('total-kcal')).toHaveTextContent('375'));
    expect(screen.queryByRole('switch', { name: /^Restaurant portion/ })).toBeNull();

    server.clearRequests();
    await sync();
    expect(mealPuts()).toEqual([{ label: { servingSize: 'serving', kcalPerServing: 250, proteinPerServing: 12, servingsEaten: 1.5 } }]);
    expect(server.rows('meal-entries')[0]).toMatchObject({ calories: 375, proteinG: 18, source: 'label', estimateExact: true });
    expect(row(id)).toMatchObject({ calories: 375, estimateExact: true });
    expect(server.violations).toEqual([]);
  });

  it('only the totals: keep 1 serving', async () => {
    const id = await estimatedMeal();
    await typeLabel('610', '41');
    expect(screen.getByLabelText('Servings eaten')).toHaveDisplayValue('1');
    await fireEvent.press(screen.getByRole('button', { name: 'Use these numbers' }));
    await waitFor(() => expect(row(id)).toMatchObject({ calories: 610, proteinG: 41, estimateExact: true }));
  });

  it('servings − / + rescale exactly with no estimate', async () => {
    const id = await estimatedMeal();
    await typeLabel('200', '10');
    await fireEvent.press(screen.getByRole('button', { name: 'Use these numbers' }));
    await screen.findByTestId('label-card');
    await fireEvent.press(screen.getByRole('button', { name: 'More servings' }));
    await waitFor(() => expect(row(id)).toMatchObject({ calories: 300, proteinG: 15 }));
    await waitFor(() => expect(screen.getByTestId('label-servings')).toHaveTextContent('1.5'));
    await fireEvent.press(screen.getByRole('button', { name: 'Fewer servings' }));
    await waitFor(() => expect(screen.getByTestId('label-servings')).toHaveTextContent(/^1$/));
    await fireEvent.press(screen.getByRole('button', { name: 'Fewer servings' }));
    await waitFor(() => expect(row(id)).toMatchObject({ calories: 100, proteinG: 5 }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Fewer servings' })).toBeDisabled());
    server.clearRequests();
    await sync();
    // The outbox coalesces the edits into one PUT: the last label.
    expect(mealPuts()).toEqual([{ label: { servingSize: 'serving', kcalPerServing: 200, proteinPerServing: 10, servingsEaten: 0.5 } }]);
  });

  it('works offline: saved locally, sent on sync', async () => {
    const id = await seedMeal({ calories: null, description: 'Granola bar' });
    await sync();
    // Offline before the screen opens (the app's own state), and the server unreachable.
    useNetwork.setState({ online: false });
    server.offline = true;
    await openMeal(id);
    await typeLabel('180', '6');
    await fireEvent.press(screen.getByRole('button', { name: 'Use these numbers' }));
    await waitFor(() => expect(row(id)).toMatchObject({ calories: 180, proteinG: 6, estimateExact: true }));
    server.offline = false;
    server.clearRequests();
    await sync();
    expect(mealPuts()).toHaveLength(1);
    expect(server.rows('meal-entries')[0]).toMatchObject({ calories: 180, estimateExact: true });
  });

  it('a hand edit makes it an ordinary hand edit; the label stays', async () => {
    const id = await estimatedMeal();
    await typeLabel('200', '10');
    await fireEvent.press(screen.getByRole('button', { name: 'Use these numbers' }));
    await sync();
    expect(await screen.findByText('Changing a number makes it a hand edit')).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByLabelText('Granola bar, calories'), '220');
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(row(id)).toMatchObject({ calories: 220, estimateExact: false }));
    await sync();
    expect(server.rows('meal-entries')[0]).toMatchObject({ calories: 220, estimateExact: false });
    expect(server.rows('meal-entries')[0].label).toMatchObject({ kcalPerServing: 200 });
  });

  it('Clear label keeps the numbers and offers the label again', async () => {
    const id = await estimatedMeal();
    await typeLabel('200', '10');
    await fireEvent.press(screen.getByRole('button', { name: 'Use these numbers' }));
    await sync();
    server.clearRequests();
    await fireEvent.press(await screen.findByRole('button', { name: 'Clear label' }));
    await waitFor(() => expect(row(id)).toMatchObject({ calories: 200, estimateExact: false }));
    expect(await screen.findByRole('button', { name: /^Use the label numbers/ })).toBeOnTheScreen();
    expect(screen.queryByText('From label')).toBeNull();
    await sync();
    expect(mealPuts()).toEqual([{ label: null }]);
  });

  it('refuses a missing number or too many servings, and Cancel changes nothing', async () => {
    const id = await estimatedMeal();
    await typeLabel('', '10');
    await fireEvent.press(screen.getByRole('button', { name: 'Use these numbers' }));
    expect(screen.getByText('Add the calories from the label.')).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByLabelText('Calories per serving'), '200');
    await fireEvent.changeText(screen.getByLabelText('Servings eaten'), '25');
    await fireEvent.press(screen.getByRole('button', { name: 'Use these numbers' }));
    expect(screen.getByText('Servings eaten: more than 0, up to 20.')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    expect(row(id)).toMatchObject({ calories: 480, source: 'ai', estimateExact: false });
    expect(db.select().from(outbox).where(eq(outbox.clientId, id)).all()).toEqual([]);
  });

  describe('Photograph the label', () => {
    const READ = { kind: 'label', servingSize: '1 bar (40 g)', kcalPerServing: 190, proteinPerServing: 10, confidence: 'high', notes: null };
    let read: jest.SpyInstance;
    beforeEach(() => {
      read = jest.spyOn(apiClient, 'apiFetch');
      mockDeletedPhotos.length = 0;
      jest.mocked(ImagePicker.requestCameraPermissionsAsync).mockClear();
      jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    });
    afterEach(() => {
      read.mockRestore();
      jest.mocked(console.warn).mockRestore();
    });

    it('fills the sheet from the photo; "Use these numbers" saves the label as read', async () => {
      const id = await estimatedMeal();
      read.mockResolvedValue({ data: READ });
      await fireEvent.press(screen.getByRole('button', { name: /^Use the label numbers/ }));
      await fireEvent.changeText(screen.getByLabelText('Servings eaten'), '2');
      await fireEvent.press(screen.getByRole('button', { name: 'Photograph the label' }));

      await waitFor(() => expect(screen.getByLabelText('Calories per serving')).toHaveDisplayValue('190'));
      expect(screen.getByLabelText('Protein per serving, g')).toHaveDisplayValue('10');
      // The servings eaten are the owner's, never the photo's
      expect(screen.getByLabelText('Servings eaten')).toHaveDisplayValue('2');
      expect(screen.getByTestId('label-photo-note')).toHaveTextContent(/^Read from the photo, per 1 bar \(40 g\)/);
      expect(screen.getByTestId('label-preview')).toHaveTextContent('= 380 kcal · 20 g protein');
      expect(read).toHaveBeenCalledTimes(1);
      expect(read.mock.calls[0][0]).toBe('/api/estimate/photo');
      // The photo and its resized copy are gone from the cache
      expect(mockDeletedPhotos).toEqual(['file:///cache/ImagePicker/label.jpg', 'file:///cache/label.jpg']);
      // Nothing saved until the owner says so
      expect(row(id)).toMatchObject({ calories: 480, estimateExact: false });

      await fireEvent.press(screen.getByRole('button', { name: 'Use these numbers' }));
      await waitFor(() => expect(row(id)).toMatchObject({ calories: 380, proteinG: 20, source: 'label', estimateExact: true }));
      server.clearRequests();
      await sync();
      expect(mealPuts()).toEqual([{ label: { servingSize: '1 bar (40 g)', kcalPerServing: 190, proteinPerServing: 10, servingsEaten: 2 } }]);
      expect(server.violations).toEqual([]);
    });

    it('a hard-to-read label asks for a check', async () => {
      await estimatedMeal();
      read.mockResolvedValue({ data: { ...READ, confidence: 'low' } });
      await fireEvent.press(screen.getByRole('button', { name: /^Use the label numbers/ }));
      await fireEvent.press(screen.getByRole('button', { name: 'Choose a photo' }));
      expect(await screen.findByText(/^Hard to read · check these against the label/)).toBeOnTheScreen();
      expect(jest.mocked(ImagePicker.requestCameraPermissionsAsync)).not.toHaveBeenCalled();
    });

    it("today's estimates used up: says so, fills nothing, typing still works", async () => {
      const id = await estimatedMeal();
      read.mockRejectedValue(new ApiError('server', { status: 429, body: { error: { details: { code: 'daily_limit' } } } }));
      await fireEvent.press(screen.getByRole('button', { name: /^Use the label numbers/ }));
      await fireEvent.press(screen.getByRole('button', { name: 'Photograph the label' }));
      expect(await screen.findByText("Today's estimates are used up · type the numbers instead")).toBeOnTheScreen();
      expect(mockDeletedPhotos).toEqual(['file:///cache/ImagePicker/label.jpg', 'file:///cache/label.jpg']);
      expect(screen.getByLabelText('Calories per serving')).toHaveDisplayValue('');
      await fireEvent.changeText(screen.getByLabelText('Calories per serving'), '200');
      await fireEvent.changeText(screen.getByLabelText('Protein per serving, g'), '8');
      await fireEvent.press(screen.getByRole('button', { name: 'Use these numbers' }));
      await waitFor(() => expect(row(id)).toMatchObject({ calories: 200, proteinG: 8, estimateExact: true }));
    });

    it('camera refused: no read, and the photo picker is offered', async () => {
      await estimatedMeal();
      jest.mocked(ImagePicker.requestCameraPermissionsAsync).mockResolvedValueOnce({ granted: false } as never);
      await fireEvent.press(screen.getByRole('button', { name: /^Use the label numbers/ }));
      await fireEvent.press(screen.getByRole('button', { name: 'Photograph the label' }));
      expect(await screen.findByText('Camera access is off · choose a photo instead')).toBeOnTheScreen();
      expect(read).not.toHaveBeenCalled();
    });

    it('Cancel while reading drops the read', async () => {
      const id = await estimatedMeal();
      let answer!: (v: unknown) => void;
      read.mockImplementation(() => new Promise((r) => (answer = r)));
      await fireEvent.press(screen.getByRole('button', { name: /^Use the label numbers/ }));
      await fireEvent.press(screen.getByRole('button', { name: 'Photograph the label' }));
      await screen.findByTestId('label-reading');
      expect(screen.getByRole('button', { name: 'Choose a photo' })).toBeDisabled();
      await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByTestId('label-sheet')).toBeNull();
      await act(async () => answer({ data: READ }));
      // Opened again: empty, nothing read into it
      await fireEvent.press(screen.getByRole('button', { name: /^Use the label numbers/ }));
      expect(screen.getByLabelText('Calories per serving')).toHaveDisplayValue('');
      expect(screen.queryByTestId('label-photo-note')).toBeNull();
      expect(row(id)).toMatchObject({ calories: 480, estimateExact: false });
    });

    it('offline: the photo buttons wait for a connection; typing works', async () => {
      await estimatedMeal();
      useNetwork.setState({ online: false });
      await fireEvent.press(screen.getByRole('button', { name: /^Use the label numbers/ }));
      expect(screen.getByRole('button', { name: 'Photograph the label' })).toBeDisabled();
      expect(screen.getByText('Reading a photo needs a connection. You can still type the numbers.')).toBeOnTheScreen();
    });
  });
});

describe('the keyboard (edge to edge)', () => {
  it('pads the meal screen by the keyboard while it is up, so a focused field can scroll above it', async () => {
    const id = await seedMeal({ items: SANDWICH, calories: 620 });
    await openMeal(id);
    const padding = () => StyleSheet.flatten(screen.getByTestId('meal-scroll').props.contentContainerStyle).paddingBottom;
    expect(padding()).toBe(24);
    await act(async () => {
      DeviceEventEmitter.emit('keyboardDidShow', { endCoordinates: { height: 320, screenY: 520, screenX: 0, width: 360 } });
    });
    expect(padding()).toBe(344);
  });
});

describe("Change an item's amount (meal-finetune §B)", () => {
  async function mealWith(item: { name: string; portion: string; calories: number; proteinG: number }) {
    const id = await seedMeal({ items: [item], calories: item.calories, proteinG: item.proteinG, description: item.name });
    await openMeal(id);
    return id;
  }
  async function setPortion(name: string, portion: string) {
    const input = screen.getByLabelText(`${name}, portion`);
    await fireEvent(input, 'focus');
    await fireEvent.changeText(input, portion);
    await fireEvent(input, 'blur');
  }

  it('the same unit scales by the ratio, with no network, and Save sends the new row', async () => {
    const id = await mealWith({ name: 'Milk', portion: '8 fl oz', calories: 150, proteinG: 8 });
    server.clearRequests();
    await setPortion('Milk', '12 fl oz');
    expect(screen.getByLabelText('Milk, calories')).toHaveDisplayValue('225');
    expect(screen.getByLabelText('Milk, protein in grams')).toHaveDisplayValue('12');
    expect(screen.getByTestId('row-note-0')).toHaveTextContent('Numbers follow the amount (was 8 fl oz)');
    expect(screen.getByTestId('total-kcal')).toHaveTextContent('225');
    expect(server.requests).toEqual([]);
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(row(id).items).toEqual([{ name: 'Milk', portion: '12 fl oz', calories: 225, proteinG: 12, quantity: 12, unit: 'fl_oz', fixed: 'hand' }]),
    );
  });

  it('oz to oz is a plain ratio; oz to g converts (vector numbers)', async () => {
    await mealWith({ name: 'Chicken breast', portion: '4 oz', calories: 187, proteinG: 35.2 });
    await setPortion('Chicken breast', '6 oz');
    expect(screen.getByLabelText('Chicken breast, calories')).toHaveDisplayValue('281');
    expect(screen.getByLabelText('Chicken breast, protein in grams')).toHaveDisplayValue('52.8');
    // Chained: the next edit scales from what the row shows now.
    await setPortion('Chicken breast', '170 g');
    expect(screen.getByLabelText('Chicken breast, calories')).toHaveDisplayValue('281');
  });

  it('a different kind of amount leaves the numbers and says so', async () => {
    await mealWith({ name: 'Protein powder', portion: '1 scoop', calories: 110, proteinG: 22 });
    await setPortion('Protein powder', '30 g');
    expect(screen.getByLabelText('Protein powder, calories')).toHaveDisplayValue('110');
    expect(screen.getByTestId('row-note-0')).toHaveTextContent('A different kind of amount · numbers not changed');
  });

  it('an amount it cannot read stays free text: no rescale, no note', async () => {
    await mealWith({ name: 'Salad', portion: 'a bowl', calories: 150, proteinG: 3 });
    await setPortion('Salad', 'large bowl');
    expect(screen.getByLabelText('Salad, calories')).toHaveDisplayValue('150');
    expect(screen.queryByTestId('row-note-0')).toBeNull();
  });

  it('more than 10× asks first: Keep numbers, then Change numbers', async () => {
    await mealWith({ name: 'Almonds', portion: '1 oz', calories: 164, proteinG: 6 });
    await setPortion('Almonds', '1 lb');
    expect(screen.getByText("That's 16× the amount it was. Change the numbers to match?")).toBeOnTheScreen();
    expect(screen.getByLabelText('Almonds, calories')).toHaveDisplayValue('164');
    await fireEvent.press(screen.getByRole('button', { name: 'Keep numbers' }));
    expect(screen.getByTestId('row-note-0')).toHaveTextContent('Numbers not changed');
    expect(screen.getByLabelText('Almonds, calories')).toHaveDisplayValue('164');

    // Kept: the numbers now belong to "1 lb", so the next edit scales from there.
    await setPortion('Almonds', '2 lb');
    expect(screen.getByLabelText('Almonds, calories')).toHaveDisplayValue('328');
  });

  it('Change numbers applies the large rescale', async () => {
    await mealWith({ name: 'Almonds', portion: '1 oz', calories: 164, proteinG: 6 });
    await setPortion('Almonds', '1 lb');
    await fireEvent.press(screen.getByRole('button', { name: 'Change numbers' }));
    expect(screen.getByLabelText('Almonds, calories')).toHaveDisplayValue('2624');
    expect(screen.getByLabelText('Almonds, protein in grams')).toHaveDisplayValue('96');
    expect(screen.getByTestId('row-note-0')).toHaveTextContent('Numbers follow the amount (was 1 oz)');
  });

  it('QA #228: the question shows under its row, is announced, and Save waits for an answer', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
    const id = await mealWith({ name: 'Chicken breast', portion: '6 oz', calories: 281, proteinG: 52.8 });
    await setPortion('Chicken breast', '5 lb');
    const question = "That's 13.3× the amount it was. Change the numbers to match?";
    // In the item list, right after the row (not at the bottom of the screen).
    const confirm = screen.getByTestId('rescale-confirm');
    expect(within(confirm).getByText(question)).toBeOnTheScreen();
    expect(confirm).toHaveProp('accessibilityLiveRegion', 'assertive');
    expect(announce).toHaveBeenCalledWith(question);
    // Save is held: pressing it stores nothing.
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    expect(db.select().from(outbox).where(eq(outbox.clientId, id)).all().filter((o) => o.op === 'update')).toEqual([]);
    expect(row(id).items?.[0]).toMatchObject({ portion: '6 oz', calories: 281 });
    // Answered: Save works again, with the numbers that were chosen.
    await fireEvent.press(within(confirm).getByRole('button', { name: 'Change numbers' }));
    expect(screen.queryByTestId('rescale-confirm')).toBeNull();
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(row(id).items?.[0]).toMatchObject({ portion: '5 lb', calories: 3747, proteinG: 704 }));
    announce.mockRestore();
  });

  it('Enter rescales too, once (the blur after it does nothing more)', async () => {
    await mealWith({ name: 'Milk', portion: '8 fl oz', calories: 150, proteinG: 8 });
    const input = screen.getByLabelText('Milk, portion');
    await fireEvent(input, 'focus');
    await fireEvent.changeText(input, '12 fl oz');
    await fireEvent(input, 'submitEditing');
    expect(screen.getByLabelText('Milk, calories')).toHaveDisplayValue('225');
    await fireEvent(input, 'blur');
    expect(screen.getByLabelText('Milk, calories')).toHaveDisplayValue('225');
  });

  it('less than 0.1× asks first too', async () => {
    await mealWith({ name: 'Rice, cooked', portion: '2 cups', calories: 410, proteinG: 8.4 });
    await setPortion('Rice, cooked', '1 tbsp');
    expect(screen.getByText("That's 0.03× the amount it was. Change the numbers to match?")).toBeOnTheScreen();
  });
});

describe('Fix this (meal-finetune §C)', () => {
  async function estimatedMeal(description = 'Coffee with creamer') {
    const id = await seedMeal({ calories: null, description });
    await sync(); // the fake estimates it: 480 kcal, 32 g
    await openMeal(id);
    return id;
  }
  async function fix(text: string) {
    await fireEvent.press(screen.getByRole('button', { name: /^Fix this/ }));
    await fireEvent.changeText(screen.getByLabelText('What to fix'), text);
    await fireEvent.press(screen.getByRole('button', { name: 'Re-estimate' }));
  }

  it('sends only the correction, shows Re-estimating, then the new numbers and "Fixed: …"', async () => {
    const id = await estimatedMeal();
    await fix('2 tbsp creamer, not 1');
    expect(await screen.findByText('Re-estimating…')).toBeOnTheScreen();
    expect(db.select().from(outbox).where(eq(outbox.clientId, id)).all().map((o) => o.payload)).toEqual([{ correction: '2 tbsp creamer, not 1' }]);
    // Busy: no second fix while this one is on its way.
    expect(screen.getByRole('button', { name: /^Fix this/ })).toBeDisabled();

    server.clearRequests();
    await sync();
    expect(mealPuts()).toEqual([{ correction: '2 tbsp creamer, not 1' }]);
    await waitFor(() => expect(row(id)).toMatchObject({ calories: 420, proteinG: 28, correction: '2 tbsp creamer, not 1' }));
    expect(await screen.findByText('Fixed: 2 tbsp creamer, not 1')).toBeOnTheScreen();
    await waitFor(() => expect(screen.queryByText('Re-estimating…')).toBeNull());
  });

  it('removing the note sends correction: null and estimates nothing', async () => {
    const id = await estimatedMeal();
    await fix('large mug');
    await sync();
    await fireEvent.press(await screen.findByRole('button', { name: 'Remove the fix note' }));
    server.clearRequests();
    await sync();
    expect(mealPuts()).toEqual([{ correction: null }]);
    await waitFor(() => expect(screen.queryByTestId('meal-correction')).toBeNull());
    expect(row(id)).toMatchObject({ calories: 420, correction: null });
    expect(server.correctionsEstimated).toBe(1);
  });

  it('a row changed by hand stays as it is through the fix', async () => {
    const id = await seedMeal({ items: SANDWICH, calories: 620 });
    await sync();
    await openMeal(id);
    await fireEvent.changeText(screen.getByLabelText('Potato chips, calories'), '200');
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await openMeal(id);
    await fix('the sandwich had no mayo');
    await sync();
    await waitFor(() =>
      expect(row(id).items).toEqual([
        { ...SANDWICH[1], calories: 200, fixed: 'hand' },
        { name: 'Turkey sandwich and chips', portion: '1 serving', calories: 420, proteinG: 28 },
      ]),
    );
  });

  it('a failed re-estimate keeps the numbers and offers Try again', async () => {
    const id = await estimatedMeal();
    server.failNextEstimate();
    await fix('with whole milk');
    await sync();
    expect(await screen.findByText("Couldn't re-estimate with your fix · your numbers are kept")).toBeOnTheScreen();
    expect(row(id)).toMatchObject({ calories: 480, estimateStatus: 'failed' });
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    server.clearRequests();
    await sync();
    expect(mealPuts()).toEqual([{ correction: 'with whole milk' }]);
    await waitFor(() => expect(row(id)).toMatchObject({ calories: 420, estimateStatus: 'done' }));
    await waitFor(() => expect(screen.queryByTestId('fix-failed')).toBeNull());
  });

  it('at large text the button pair wraps whole, never mid-word (QA: "Re-esti/mate" at 200%)', async () => {
    await estimatedMeal();
    await fireEvent.press(screen.getByRole('button', { name: /^Fix this/ }));
    const holder = screen.getByRole('button', { name: 'Re-estimate' }).parent!;
    // The button's own container in the pair: grows, wraps past 140 dp, never squeezed to half
    const styleOf = (n: typeof holder | null): Record<string, unknown> => (n ? StyleSheet.flatten(n.props.style) ?? {} : {});
    let n: typeof holder | null = holder;
    while (n && styleOf(n).flexBasis !== 140) n = n.parent;
    expect(styleOf(n)).toMatchObject({ flexGrow: 1, flexBasis: 140 });

    // At 200% text the pair stacks full width
    await act(async () => setDims({ fontScale: 2 }));
    let m: typeof holder | null = screen.getByRole('button', { name: 'Re-estimate' }).parent!;
    while (m && styleOf(m).flexBasis !== '100%') m = m.parent;
    expect(styleOf(m)).toMatchObject({ flexBasis: '100%' });
  });

  it('needs some words; Cancel sends nothing', async () => {
    const id = await estimatedMeal();
    await fireEvent.press(screen.getByRole('button', { name: /^Fix this/ }));
    await fireEvent.press(screen.getByRole('button', { name: 'Re-estimate' }));
    expect(screen.getByText('Say what to fix, in a few words.')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByTestId('fix-sheet')).toBeNull();
    expect(db.select().from(outbox).where(eq(outbox.clientId, id)).all()).toEqual([]);
  });

  it('is not offered on a label-exact meal', async () => {
    await estimatedMeal('Granola bar');
    await fireEvent.press(screen.getByRole('button', { name: /^Use the label numbers/ }));
    await fireEvent.changeText(screen.getByLabelText('Calories per serving'), '200');
    await fireEvent.changeText(screen.getByLabelText('Protein per serving, g'), '10');
    await fireEvent.press(screen.getByRole('button', { name: 'Use these numbers' }));
    await screen.findByText('From label');
    expect(screen.queryByRole('button', { name: /^Fix this/ })).toBeNull();
  });

  it('never prints the correction, through a send and a failure (security)', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => jest.spyOn(console, m));
    try {
      await estimatedMeal();
      server.failNextWrite('server', 503);
      await fix('zebra-oatmilk, a splash');
      await sync();
      server.failNextEstimate();
      await sync();
      const printed = spies.flatMap((s) => s.mock.calls.flat()).map((a) => (a instanceof Error ? `${a.message} ${a.stack}` : typeof a === 'string' ? a : JSON.stringify(a)));
      expect(printed.join('\n')).not.toContain('zebra');
    } finally {
      spies.forEach((s) => s.mockRestore());
    }
  });
});

describe('Save the rest for later (meal-finetune §G)', () => {
  async function halfSandwich() {
    const id = await seedMeal({ items: SANDWICH, calories: 620, proteinG: 32, description: 'Burrito bowl' });
    await sync();
    await openMeal(id);
    await fireEvent.press(screen.getByRole('radio', { name: 'Half' }));
    await waitFor(() => expect(row(id).servings).toBe(0.5));
    return id;
  }
  const leftovers = () => db.select().from(savedMeals).all().filter((r) => r.kind === 'leftover');

  it('offered only below All; saves the rest scaled from the whole meal, for 72 h', async () => {
    const id = await seedMeal({ items: SANDWICH, calories: 620, proteinG: 32 });
    await openMeal(id);
    expect(screen.queryByRole('button', { name: /^Save the rest for later/ })).toBeNull();
    await renderRouter(routes, { initialUrl: '/' });
    await halfSandwich();
    await fireEvent.press(await screen.findByRole('button', { name: /^Save the rest for later, ½ of the meal/ }));
    expect(await screen.findByTestId('rest-saved')).toHaveTextContent(/The rest is saved for later · on Today until /);
    const [l] = leftovers();
    expect(l).toMatchObject({
      name: 'Burrito bowl (½)',
      kind: 'leftover',
      calories: 310,
      proteinG: 16,
      expiresAt: new Date(at('13:30') + 72 * 3600_000).toISOString(),
    });
    expect(l.items).toEqual([
      { ...SANDWICH[0], calories: 230, proteinG: 15 },
      { ...SANDWICH[1], calories: 80, proteinG: 1 },
    ]);
    server.clearRequests();
    await sync();
    const post = server.requests.find((r) => r.method === 'POST' && r.path === '/api/saved-meals')!;
    expect(post.body!.data).toMatchObject({ kind: 'leftover', expiresAt: l.expiresAt });
    expect(post.body!.data).not.toHaveProperty('fromLeftover');
  });

  it('the rest of a leftover names it (fromLeftover) and never outlives it', async () => {
    // A leftover from yesterday, on the server, logged today
    const parentExpiry = new Date(at('13:30') + 24 * 3600_000).toISOString();
    const parent = server.seed('saved-meals', {
      clientId: globalThis.crypto.randomUUID(),
      name: 'Burrito bowl (½)',
      description: 'Burrito bowl',
      items: [{ name: 'Burrito bowl', portion: '1/2 bowl', calories: 400, proteinG: 20 }],
      calories: 400,
      proteinG: 20,
      kind: 'leftover',
      expiresAt: parentExpiry,
    });
    await sync();
    const id = globalThis.crypto.randomUUID();
    await enqueue(db, {
      entity: 'meal_entries',
      clientId: id,
      op: 'create',
      payload: {
        eatenAt: new Date(at('12:55')).toISOString(),
        localDate: TODAY,
        slot: 'lunch',
        description: 'Burrito bowl',
        calories: 400,
        proteinG: 20,
        items: [{ name: 'Burrito bowl', portion: '1/2 bowl', calories: 400, proteinG: 20 }],
        source: 'saved',
        savedMeal: parent.documentId,
      },
    });
    await openMeal(id);
    await fireEvent.press(screen.getByRole('radio', { name: 'Half' }));
    await waitFor(() => expect(row(id).servings).toBe(0.5));
    await fireEvent.press(await screen.findByRole('button', { name: /^Save the rest for later/ }));
    await screen.findByTestId('rest-saved');
    const ops = db.select().from(outbox).all().filter((o) => o.entity === 'saved_meals' && o.op === 'create');
    expect(ops[0].payload).toMatchObject({ kind: 'leftover', fromLeftover: parent.documentId, expiresAt: parentExpiry });
  });
});

describe('Amount eaten (meal-finetune §H)', () => {
  const half = [
    { ...SANDWICH[0], calories: 230, proteinG: 15 },
    { ...SANDWICH[1], calories: 80, proteinG: 1 },
  ];
  async function sandwich() {
    const id = await seedMeal({ items: SANDWICH, calories: 620, proteinG: 32 });
    await sync();
    await openMeal(id);
    return id;
  }

  it('½ scales every item and the totals locally, in one update, and the row says "½ eaten"', async () => {
    const id = await sandwich();
    server.clearRequests();
    await fireEvent.press(screen.getByRole('radio', { name: 'Half' }));
    await waitFor(() => expect(row(id)).toMatchObject({ servings: 0.5, calories: 310, proteinG: 16 }));
    expect(row(id).items).toEqual(half);
    expect(server.requests).toEqual([]); // no network until sync
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Half' })).toBeChecked());
    await sync();
    expect(mealPuts()).toEqual([{ servings: 0.5, items: half, calories: 310, proteinG: 16 }]);

    await renderRouter(routes, { initialUrl: '/' });
    expect(await screen.findByRole('button', { name: /^Turkey sandwich and chips, .*· ½ eaten$/ })).toBeOnTheScreen();
  });

  it('a new choice scales from the whole meal, never compounding; All restores it exactly', async () => {
    const id = await sandwich();
    await fireEvent.press(screen.getByRole('radio', { name: 'Half' }));
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Half' })).toBeChecked());
    await fireEvent.press(screen.getByRole('radio', { name: 'A quarter' }));
    await waitFor(() => expect(row(id)).toMatchObject({ servings: 0.25, calories: 155, proteinG: 8 }));
    expect(row(id).items).toEqual([
      { ...SANDWICH[0], calories: 115, proteinG: 7.5 },
      { ...SANDWICH[1], calories: 40, proteinG: 0.5 },
    ]);
    await waitFor(() => expect(screen.getByRole('radio', { name: 'A quarter' })).toBeChecked());
    await fireEvent.press(screen.getByRole('radio', { name: 'All of it' }));
    await waitFor(() => expect(row(id)).toMatchObject({ servings: 1, calories: 620, proteinG: 32 }));
    expect(row(id).items).toEqual(SANDWICH);
  });

  it('Other takes a multiplier, 0.1 to 10', async () => {
    const id = await sandwich();
    await fireEvent.press(screen.getByRole('radio', { name: 'Other amount, times the meal' }));
    await fireEvent.changeText(screen.getByLabelText('Times the meal'), '12');
    expect(screen.getByText('From 0.1 to 10 times the meal.')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Apply' })).toBeDisabled();
    await fireEvent.changeText(screen.getByLabelText('Times the meal'), '0.6');
    await fireEvent.press(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(row(id)).toMatchObject({ servings: 0.6, calories: 372, proteinG: 19.2 }));
  });

  it('more than the meal: 2× doubles every item, the row says "2×", and All brings it back exactly', async () => {
    const id = await sandwich();
    await fireEvent.press(screen.getByRole('radio', { name: 'Twice the meal' }));
    await waitFor(() => expect(row(id)).toMatchObject({ servings: 2, calories: 1240, proteinG: 64 }));
    expect(row(id).items).toEqual([
      { ...SANDWICH[0], calories: 920, proteinG: 60 },
      { ...SANDWICH[1], calories: 320, proteinG: 4 },
    ]);
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Twice the meal' })).toBeChecked());
    await fireEvent.press(screen.getByRole('radio', { name: 'One and a half times' }));
    await waitFor(() => expect(row(id)).toMatchObject({ servings: 1.5, calories: 930, proteinG: 48 }));
    await waitFor(() => expect(screen.getByRole('radio', { name: 'One and a half times' })).toBeChecked());
    await fireEvent.press(screen.getByRole('radio', { name: 'All of it' }));
    await waitFor(() => expect(row(id)).toMatchObject({ servings: 1, calories: 620, proteinG: 32 }));
    expect(row(id).items).toEqual(SANDWICH);
  });

  it('a label-exact meal scales its label and stays exact', async () => {
    const id = await seedMeal({ calories: null, description: 'Granola bar' });
    await sync();
    await openMeal(id);
    await fireEvent.press(screen.getByRole('button', { name: /^Use the label numbers/ }));
    await fireEvent.changeText(screen.getByLabelText('Calories per serving'), '200');
    await fireEvent.changeText(screen.getByLabelText('Protein per serving, g'), '10');
    await fireEvent.changeText(screen.getByLabelText('Servings eaten'), '1.5');
    await fireEvent.press(screen.getByRole('button', { name: 'Use these numbers' }));
    await screen.findByText('From label');
    await sync();
    server.clearRequests();
    await fireEvent.press(screen.getByRole('radio', { name: 'Half' }));
    await waitFor(() => expect(row(id)).toMatchObject({ servings: 0.5, calories: 150, proteinG: 7.5, estimateExact: true }));
    await sync();
    expect(mealPuts()).toEqual([{ servings: 0.5, label: { servingSize: 'serving', kcalPerServing: 200, proteinPerServing: 10, servingsEaten: 0.75 } }]);
    expect(server.rows('meal-entries')[0]).toMatchObject({ calories: 150, estimateExact: true });
    expect(screen.getByText('From label')).toBeOnTheScreen();
  });

  it('a label meal that would go past 20 servings says so and changes nothing', async () => {
    const id = await seedMeal({ calories: null, description: 'Granola bar' });
    await sync();
    await openMeal(id);
    await fireEvent.press(screen.getByRole('button', { name: /^Use the label numbers/ }));
    await fireEvent.changeText(screen.getByLabelText('Calories per serving'), '200');
    await fireEvent.changeText(screen.getByLabelText('Protein per serving, g'), '10');
    await fireEvent.changeText(screen.getByLabelText('Servings eaten'), '12');
    await fireEvent.press(screen.getByRole('button', { name: 'Use these numbers' }));
    await screen.findByText('From label');
    await fireEvent.press(screen.getByRole('radio', { name: 'Twice the meal' }));
    expect(await screen.findByText('A label meal holds up to 20 servings. Pick a smaller amount.')).toBeOnTheScreen();
    expect(row(id)).toMatchObject({ servings: 1, calories: 2400 });
  });

  it('with Fix this (QA #261): ½ eaten then a fix gives half the new estimate and stays "½ eaten"; All then gives the whole', async () => {
    const id = await sandwich();
    await fireEvent.press(screen.getByRole('radio', { name: 'Half' }));
    await waitFor(() => expect(row(id)).toMatchObject({ servings: 0.5, calories: 310 }));
    await sync();
    await fireEvent.press(screen.getByRole('button', { name: /^Fix this/ }));
    await fireEvent.changeText(screen.getByLabelText('What to fix'), 'no mayo on the sandwich');
    await fireEvent.press(screen.getByRole('button', { name: 'Re-estimate' }));
    await sync();
    // The server estimates one serving (420 kcal / 28 g) × servings 0.5
    await waitFor(() => expect(row(id)).toMatchObject({ servings: 0.5, calories: 210, proteinG: 14, correction: 'no mayo on the sandwich' }));
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Half' })).toBeChecked());
    await fireEvent.press(screen.getByRole('radio', { name: 'All of it' }));
    // From the new estimate, not the old sandwich: 210 ÷ 0.5
    await waitFor(() => expect(row(id)).toMatchObject({ servings: 1, calories: 420, proteinG: 28 }));
    server.clearRequests();
    await sync();
    expect(mealPuts()).toEqual([
      { servings: 1, items: [{ name: 'Turkey sandwich and chips', portion: '1 serving', calories: 420, proteinG: 28 }], calories: 420, proteinG: 28 },
    ]);
  });

  it('a meal still being estimated sends servings only (the server scales its estimate)', async () => {
    const id = await seedMeal({ calories: null, description: 'Burrito bowl' });
    await openMeal(id);
    await fireEvent.press(screen.getByRole('radio', { name: 'Half' }));
    await waitFor(() => expect(row(id).servings).toBe(0.5));
    const ops = db.select().from(outbox).where(eq(outbox.clientId, id)).all();
    expect(ops.map((o) => o.payload?.servings)).toEqual([0.5]);
    expect(ops[0].payload).not.toHaveProperty('items');
  });

  it('with unsaved edits it asks first', async () => {
    const id = await sandwich();
    await fireEvent.changeText(screen.getByLabelText('Potato chips, calories'), '200');
    await fireEvent.press(screen.getByRole('radio', { name: 'Half' }));
    expect(screen.getByText("Changing how much you ate replaces the changes you haven't saved.")).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Keep editing' }));
    expect(row(id).servings).toBe(1);
    expect(screen.getByLabelText('Potato chips, calories')).toHaveDisplayValue('200');
  });
});

describe('Remove an item (owner bug)', () => {
  async function sandwich() {
    const id = await seedMeal({ items: SANDWICH, calories: 620, proteinG: 32 });
    await sync();
    await openMeal(id);
    return id;
  }

  it('✕ removes the row at once, the totals follow, Save sends the items without it', async () => {
    const id = await sandwich();
    const remove = screen.getByRole('button', { name: 'Remove Potato chips' });
    expect(StyleSheet.flatten(remove.props.style)).toMatchObject({ width: 48, minHeight: 48 });
    await fireEvent.press(remove);
    expect(screen.queryByLabelText('Potato chips, calories')).toBeNull();
    expect(screen.getByTestId('total-kcal')).toHaveTextContent('460');
    expect(screen.getByTestId('total-protein')).toHaveTextContent('30');
    expect(await screen.findByText('Removed Potato chips')).toBeOnTheScreen();
    // Nothing is sent until Save
    expect(db.select().from(outbox).where(eq(outbox.clientId, id)).all()).toEqual([]);
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(row(id)).toMatchObject({ calories: 460, proteinG: 30 }));
    server.clearRequests();
    await sync();
    expect(mealPuts()).toEqual([{ items: [SANDWICH[0]], calories: 460, proteinG: 30 }]);
  });

  it('Undo puts the row back in its place', async () => {
    const id = await sandwich();
    await fireEvent.press(screen.getByRole('button', { name: 'Remove Turkey sandwich' }));
    expect(screen.getByTestId('total-kcal')).toHaveTextContent('160');
    await fireEvent.press(await screen.findByRole('button', { name: 'Undo' }));
    expect(screen.getByTestId('total-kcal')).toHaveTextContent('620');
    const names = screen.getAllByLabelText(/^Item \d name$/).map((n) => n.props.value);
    expect(names).toEqual(['Turkey sandwich', 'Potato chips']);
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(row(id)).toMatchObject({ calories: 620 }));
    expect(db.select().from(outbox).where(eq(outbox.clientId, id)).all()).toEqual([]);
  });

  it('removing the last row leaves the totals to type; Save sends items []', async () => {
    const id = await seedMeal({ items: [SANDWICH[1]], calories: 160, proteinG: 2 });
    await sync();
    await openMeal(id);
    await fireEvent.press(screen.getByRole('button', { name: 'Remove Potato chips' }));
    expect(screen.getByLabelText('Calories')).toHaveDisplayValue('');
    await fireEvent.changeText(screen.getByLabelText('Calories'), '120');
    await fireEvent.changeText(screen.getByLabelText('Protein in grams'), '2');
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(row(id)).toMatchObject({ items: [], calories: 120, proteinG: 2 }));
  });

  it('on a label-exact meal a removal is a hand edit (no longer exact)', async () => {
    const id = await seedMeal({ calories: null, description: 'Granola bar' });
    await sync();
    await openMeal(id);
    await fireEvent.press(screen.getByRole('button', { name: /^Use the label numbers/ }));
    await fireEvent.changeText(screen.getByLabelText('Calories per serving'), '200');
    await fireEvent.changeText(screen.getByLabelText('Protein per serving, g'), '10');
    await fireEvent.press(screen.getByRole('button', { name: 'Use these numbers' }));
    await screen.findByText('From label');
    await sync();
    await fireEvent.press(screen.getByRole('button', { name: 'Remove Granola bar' }));
    // At once, before Save (QA 1): no "From label", no exact-label card, and the Total says nothing stale
    expect(screen.queryByText('From label')).toBeNull();
    expect(screen.queryByTestId('label-card')).toBeNull();
    expect(screen.getByTestId('total-row').props.accessibilityLabel).toBe('');
    // Undo brings the label's numbers back, and with them "From label"
    await fireEvent.press(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByText('From label')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Remove Granola bar' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(row(id)).toMatchObject({ items: [], estimateExact: false }));
    await sync();
    expect(server.rows('meal-entries')[0]).toMatchObject({ estimateExact: false });
  });

  it('a removed fixed row stays out of a later re-estimate', async () => {
    const id = await sandwich();
    await fireEvent.changeText(screen.getByLabelText('Potato chips, calories'), '200'); // now fixed: hand
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await sync();
    await openMeal(id);
    await fireEvent.press(screen.getByRole('button', { name: 'Remove Potato chips' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await sync();
    await openMeal(id);
    await fireEvent.press(screen.getByRole('button', { name: /^Fix this/ }));
    await fireEvent.changeText(screen.getByLabelText('What to fix'), 'no mayo');
    await fireEvent.press(screen.getByRole('button', { name: 'Re-estimate' }));
    await sync();
    await waitFor(() => expect(row(id).correction).toBe('no mayo'));
    expect((row(id).items ?? []).map((it) => it.name)).not.toContain('Potato chips');
  });

  it('with Amount eaten set, a removal scales consistently (All afterwards doubles what is left)', async () => {
    const id = await sandwich();
    await fireEvent.press(screen.getByRole('radio', { name: 'Half' }));
    await waitFor(() => expect(row(id)).toMatchObject({ servings: 0.5, calories: 310 }));
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Half' })).toBeChecked());
    await fireEvent.press(screen.getByRole('button', { name: 'Remove Potato chips' }));
    expect(screen.getByTestId('total-kcal')).toHaveTextContent('230');
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(row(id)).toMatchObject({ servings: 0.5, calories: 230, proteinG: 15 }));
    await openMeal(id);
    await fireEvent.press(screen.getByRole('radio', { name: 'All of it' }));
    await waitFor(() => expect(row(id)).toMatchObject({ servings: 1, calories: 460, proteinG: 30 }));
    expect((row(id).items ?? []).map((it) => it.name)).toEqual(['Turkey sandwich']);
  });
});

describe('Meal at large font and with TalkBack (accessibility sweep)', () => {
  it('the total never breaks mid-number at 2×: the shared TotalNumber (capped, one line, shrinks to fit)', async () => {
    setDims({ fontScale: 2 });
    const id = await seedMeal({ items: [{ name: 'Big plate', portion: '1 plate', calories: 1264, proteinG: 88.5 }], calories: 1264, proteinG: 88.5 });
    await openMeal(id);
    for (const testID of ['total-kcal', 'total-protein']) {
      const el = screen.getByTestId(testID);
      expect(el).toHaveProp('maxFontSizeMultiplier', 1.3);
      expect(el).toHaveProp('numberOfLines', 1);
      expect(el).toHaveProp('adjustsFontSizeToFit', true);
    }
    expect(screen.getByTestId('total-kcal')).toHaveTextContent('1,264');
  });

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

describe('"About how much?" on guessed items (portion-questions.md)', () => {
  const GUESSED = [{ ...SANDWICH[0]!, amountGuess: true }, SANDWICH[1]!] as unknown as typeof SANDWICH;
  beforeEach(() => useAppConfig.setState({ amountQuestions: true }));
  afterEach(() => useAppConfig.setState({ amountQuestions: false }));

  async function seedGuessed() {
    const id = await seedMeal({ items: GUESSED, calories: 620, proteinG: 32 });
    await sync();
    return id;
  }

  it('one tap on Large rescales the row and saves it; the server is told it was answered', async () => {
    const id = await seedGuessed();
    await openMeal(id);
    expect(screen.getByTestId('amount-question-0')).toBeOnTheScreen();
    expect(screen.queryByTestId('amount-question-1')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Turkey sandwich, about how much: Large' }));
    await waitFor(() => expect(row(id).items?.[0]).toMatchObject({ calories: 690, proteinG: 45, portion: 'Deli, wheat, cheese, mayo (large)' }));
    expect(row(id)).toMatchObject({ calories: 850, proteinG: 47 });
    await waitFor(() => expect(screen.getByTestId('total-kcal')).toHaveTextContent('850'));
    expect(screen.queryByTestId('amount-question-0')).toBeNull();
    await sync();
    const put = mealPuts().at(-1)!;
    expect((put.items as Record<string, unknown>[])[0]).toHaveProperty('amountGuess', null);
  });

  it('Medium keeps the numbers and clears the mark', async () => {
    const id = await seedGuessed();
    await openMeal(id);
    await fireEvent.press(screen.getByRole('button', { name: 'Turkey sandwich, about how much: Medium' }));
    await waitFor(() => expect(row(id).items?.[0]).toMatchObject({ calories: 460, amountGuess: null }));
    await waitFor(() => expect(screen.queryByTestId('amount-question-0')).toBeNull());
  });

  it('with other unsaved edits, the answer waits for Save, and both go together', async () => {
    const id = await seedGuessed();
    await openMeal(id);
    await fireEvent.changeText(screen.getByLabelText('Potato chips, calories'), '150');
    await fireEvent.press(screen.getByRole('button', { name: 'Turkey sandwich, about how much: Small' }));
    expect(row(id).items?.[0]).toMatchObject({ calories: 460 });
    expect(screen.getByTestId('total-kcal')).toHaveTextContent('426');
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(row(id)).toMatchObject({ calories: 426 }));
    expect(row(id).items?.[0]).toMatchObject({ calories: 276, portion: 'Deli, wheat, cheese, mayo (small)' });
  });

  it('an edit to another item keeps the question, and sends the mark back on the untouched row', async () => {
    const id = await seedGuessed();
    await openMeal(id);
    await fireEvent.changeText(screen.getByLabelText('Potato chips, calories'), '150');
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(row(id)).toMatchObject({ calories: 610 }));
    await sync();
    expect((mealPuts().at(-1)!.items as Record<string, unknown>[])[0]).toHaveProperty('amountGuess', true);
    await openMeal(id);
    expect(screen.getByTestId('amount-question-0')).toBeOnTheScreen();
  });

  it('changing the guessed row by hand drops the question', async () => {
    const id = await seedGuessed();
    await openMeal(id);
    await fireEvent.changeText(screen.getByLabelText('Turkey sandwich, calories'), '500');
    expect(screen.queryByTestId('amount-question-0')).toBeNull();
  });

  it('Today says quietly that an item is waiting, and stops once it is answered', async () => {
    const id = await seedGuessed();
    await renderRouter(routes, { initialUrl: '/' });
    await screen.findByTestId('today');
    const card = screen.getByRole('button', { name: /^Turkey sandwich and chips/ });
    expect(within(card).getByText(/1 item to check/)).toBeOnTheScreen();
    await fireEvent.press(card);
    await fireEvent.press(await screen.findByRole('button', { name: 'Turkey sandwich, about how much: Medium' }));
    await waitFor(() => expect(row(id).items?.[0]).toHaveProperty('amountGuess', null));
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await screen.findByTestId('today');
    await waitFor(() => expect(screen.queryByText(/item to check/)).toBeNull());
  });

  it('never asks on a server without amountQuestions', async () => {
    const id = await seedGuessed();
    useAppConfig.setState({ amountQuestions: false });
    await openMeal(id);
    expect(screen.queryByTestId('amount-question-0')).toBeNull();
    await renderRouter(routes, { initialUrl: '/' });
    await screen.findByTestId('today');
    expect(screen.queryByText(/item to check/)).toBeNull();
  });
});

describe('Food memory: a row using your numbers (food-memory.md §4)', () => {
  const MEMORY = { from: 'edit', date: '2026-03-04', estimate: { calories: 400, proteinG: 25 } };
  const REMEMBERED = [{ ...SANDWICH[0]!, memory: MEMORY }, SANDWICH[1]!] as unknown as typeof SANDWICH;

  async function seedRemembered() {
    const id = await seedMeal({ items: REMEMBERED, calories: 620, proteinG: 32 });
    await sync();
    return id;
  }

  it('says where the numbers came from, under that row only', async () => {
    const id = await seedRemembered();
    await openMeal(id);
    expect(screen.getByTestId('memory-note-0')).toHaveTextContent(/Using your numbers from Mar 4/);
    expect(screen.queryByTestId('memory-note-1')).toBeNull();
  });

  it('one tap on Use estimate saves the model numbers, not as a hand fix, with memoryDeclined', async () => {
    const id = await seedRemembered();
    await openMeal(id);
    await fireEvent.press(screen.getByRole('button', { name: 'Turkey sandwich: use the estimate, 400 kcal, instead of your numbers' }));
    await waitFor(() => expect(row(id)).toMatchObject({ calories: 560, proteinG: 27 }));
    expect(row(id).items?.[0]).toEqual({ name: 'Turkey sandwich', portion: 'Deli, wheat, cheese, mayo', calories: 400, proteinG: 25, memoryDeclined: true });
    await waitFor(() => expect(screen.queryByTestId('memory-note-0')).toBeNull());
    await sync();
    const sent = (mealPuts().at(-1)!.items as Record<string, unknown>[])[0]!;
    expect(sent).toMatchObject({ calories: 400, proteinG: 25, memoryDeclined: true });
    expect(sent).not.toHaveProperty('memory');
    expect(sent).not.toHaveProperty('fixed');
  });

  it('with other unsaved edits, Use estimate waits for Save', async () => {
    const id = await seedRemembered();
    await openMeal(id);
    await fireEvent.changeText(screen.getByLabelText('Potato chips, calories'), '150');
    await fireEvent.press(screen.getByRole('button', { name: /Turkey sandwich: use the estimate/ }));
    expect(row(id).items?.[0]).toMatchObject({ calories: 460 });
    expect(screen.getByTestId('total-kcal')).toHaveTextContent('550');
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(row(id)).toMatchObject({ calories: 550 }));
    expect(row(id).items?.[0]).toMatchObject({ calories: 400, memoryDeclined: true });
  });

  it('changing the row by hand drops the line, and the save drops the note', async () => {
    const id = await seedRemembered();
    await openMeal(id);
    await fireEvent.changeText(screen.getByLabelText('Turkey sandwich, calories'), '500');
    expect(screen.queryByTestId('memory-note-0')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(row(id).items?.[0]).toMatchObject({ calories: 500, fixed: 'hand' }));
    expect(row(id).items?.[0]).not.toHaveProperty('memory');
  });

  it('Today says quietly that an item uses your numbers', async () => {
    await seedRemembered();
    await renderRouter(routes, { initialUrl: '/' });
    await screen.findByTestId('today');
    const card = screen.getByRole('button', { name: /^Turkey sandwich and chips/ });
    expect(within(card).getByText(/1 item uses your numbers/)).toBeOnTheScreen();
  });
});

// QA 1's mutant on #660: a failed delete on Today brings the row back
it('a delete from the meal detail that fails when the Undo window ends brings the row back on Today (#660)', async () => {
  const id = await seedMeal({ items: SANDWICH, calories: 620, description: 'Toast and jam' });
  const del = jest.spyOn(todayLogic, 'deleteMeal').mockRejectedValueOnce(new Error('disk full'));
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  await renderRouter(routes, { initialUrl: '/' });
  await screen.findByTestId('today');
  await fireEvent.press(screen.getByRole('button', { name: /^Toast and jam/ }));
  await screen.findByTestId('meal-detail');
  jest.useFakeTimers();
  try {
    await fireEvent.press(screen.getByRole('button', { name: 'Delete meal' }));
    await screen.findByTestId('today');
    expect(screen.getByText('Meal deleted')).toBeOnTheScreen();
    expect(screen.queryByText('Toast and jam')).toBeNull();
    await act(async () => {
      jest.advanceTimersByTime(10_100);
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(del).toHaveBeenCalledWith(expect.anything(), id);
    expect(screen.getByText('Toast and jam')).toBeOnTheScreen();
    expect(row(id).deletedAt).toBeNull();
  } finally {
    jest.useRealTimers();
    del.mockRestore();
    warn.mockRestore();
  }
});
