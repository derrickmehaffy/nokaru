/**
 * Copy a meal, or a past day, to today (#384 P2): exact numbers as new meals, no estimate, with
 * Undo. A meal without numbers can't be copied; a copy never names a saved meal (a leftover).
 */
import { Stack } from 'expo-router';
import { fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';
import { eq } from 'drizzle-orm';
import type { Profile } from '@nokaru/shared';

import HistoryDayRoute from '@/app/history/[date]';
import MealRoute from '@/app/meal/[clientId]';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { enqueue } from '@/data/outbox';
import { mealEntries } from '@/data/schema';
import { resetSyncRuntime } from '@/data/sync';
import { canCopy, copiedMeal, copyToToday } from '@/features/meal/copyToToday';
import { TodayScreen } from '@/features/today/TodayScreen';
import { usePendingDelete } from '@/features/today/pendingDelete';
import { useLogDraft } from '@/state/draft';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));

const mockDims = { value: { width: 360, height: 840, scale: 2, fontScale: 1 }, listeners: new Set<() => void>() };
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
const WED = '2026-11-25';
const PROFILE: Profile = {
  documentId: 'prof1',
  updatedAt: '2026-11-28T12:00:00.000Z',
  heightCm: 191,
  birthDate: '2003-11-23',
  formulaBasis: 'average',
  sex: 'average',
  activityLevel: 'sedentary',
  startWeightKg: 72,
  goalWeightKg: 54,
  startDate: '2026-11-01',
  calorieTarget: 1860,
  proteinTargetG: 145,
  stepsTarget: null,
  units: 'imperial',
  timezone: TZ,
  theme: 'dark',
  favoriteRecipes: [],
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
const routes = {
  _layout: Root,
  index: TodayScreen,
  'history/[date]': HistoryDayRoute,
  'meal/[clientId]': MealRoute,
};

async function meal(date: string, calories: number | null, proteinG: number | null, hhmm: string, description = 'Meal', slot = 'lunch') {
  const clientId = globalThis.crypto.randomUUID();
  await enqueue(db, {
    entity: 'meal_entries',
    clientId,
    op: 'create',
    payload: {
      eatenAt: new Date(`${date}T${hhmm}:00-08:00`).toISOString(),
      localDate: date,
      slot,
      description,
      calories,
      proteinG,
      source: calories == null ? 'ai' : 'manual',
    },
  });
  return clientId;
}
const todays = () => db.select().from(mealEntries).all().filter((m) => m.localDate === TODAY && m.deletedAt == null);

beforeEach(() => {
  setClock(() => Date.parse(`${TODAY}T10:00:00-08:00`));
  resetSyncRuntime();
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  useProfile.setState({ profile: PROFILE });
  useLogDraft.getState().reset();
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
  usePendingDelete.setState({ clientId: null, localDate: null, claims: {} });
  mockDims.value = { ...mockDims.value, width: 360, fontScale: 1 };
});
afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
  jest.useRealTimers();
});

describe('copiedMeal', () => {
  const base = {
    clientId: 'x',
    slot: 'dinner' as const,
    description: 'Stew',
    items: [{ name: 'Stew', portion: '1 bowl', calories: 400, proteinG: 30 }],
    calories: 400,
    proteinG: 30,
    recipe: null,
    source: 'ai' as const,
    label: null,
    servings: 1,
    restaurantPortion: false,
  };

  it('keeps the meal as it was: its source, servings and recipe', () => {
    expect(copiedMeal(base)).toEqual({ description: 'Stew', items: base.items, calories: 400, proteinG: 30, source: 'ai', savedMeal: null, recipe: null, servings: 1 });
    expect(copiedMeal({ ...base, recipe: 'rec-1', source: 'recipe', servings: 1.5, restaurantPortion: true })).toMatchObject({ source: 'recipe', recipe: 'rec-1', servings: 1.5, restaurantPortion: true });
    expect(copiedMeal({ ...base, source: 'photo', photoKind: 'receipt' })).toMatchObject({ source: 'photo', photoKind: 'receipt' });
    expect(canCopy({ calories: null, proteinG: null })).toBe(false);
  });

  it('never keeps a saved-meal link: a leftover would be used up again', () => {
    expect(copiedMeal({ ...base, source: 'saved' })).toMatchObject({ source: 'manual', savedMeal: null });
  });

  it('spreads items as stored, perServing and all (PM and QA 2 on #387)', () => {
    const row = {
      name: 'Protein bar',
      portion: '1 bar (60 g)',
      calories: 210,
      proteinG: 20,
      quantity: 1,
      unit: 'serving' as const,
      fixed: 'label' as const,
      food: 'food-doc-1',
      nutrients: { fatG: 7, carbsG: 22 },
      perServing: { calories: 210, proteinG: 20 },
    };
    const out = copiedMeal({ ...base, items: [row as never] });
    expect(out.items).toEqual([row]);
    expect((out.items as unknown[])[0]).not.toBe(row);
  });

  it('a label meal stays a label meal: its label, source and servings go with it', () => {
    const label = { servingSize: '1 bar (60 g)', kcalPerServing: 210, proteinPerServing: 20, servingsEaten: 2 };
    const out = copiedMeal({ ...base, source: 'label', label, servings: 2, calories: 420, proteinG: 40 });
    expect(out).toMatchObject({ source: 'label', label, servings: 2, calories: 420, proteinG: 40, recipe: null, savedMeal: null });
  });

  it('copyToToday skips a meal without numbers, even when asked directly', async () => {
    const ids = await copyToToday(db, [{ ...base, calories: null, proteinG: null }, base], { tz: TZ, at: Date.parse(`${TODAY}T10:00:00-08:00`) });
    expect(ids).toHaveLength(1);
    expect(todays()).toHaveLength(1);
  });
});

describe('Log again today (meal detail)', () => {
  it('logs the same numbers today in the meal chosen, with Undo', async () => {
    const id = await meal(WED, 520, 41, '12:30', 'Chicken bowl');
    await renderRouter(routes, { initialUrl: `/meal/${id}` });
    await fireEvent.press(await screen.findByRole('button', { name: 'Log again today' }));
    const card = within(screen.getByTestId('meal-log-again'));
    expect(card.getByRole('radio', { name: 'Lunch' })).toBeChecked();
    await fireEvent.press(card.getByRole('radio', { name: 'Dinner' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Log it' }));
    await waitFor(() => expect(todays()).toHaveLength(1));
    expect(todays()[0]).toMatchObject({ description: 'Chicken bowl', calories: 520, proteinG: 41, slot: 'dinner', source: 'manual', savedMeal: null });
    expect(await screen.findByText('Logged again today · Dinner')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(todays()).toHaveLength(0));
  });

  it("isn't offered for a meal without numbers", async () => {
    const id = await meal(WED, null, null, '12:30', 'Something');
    await renderRouter(routes, { initialUrl: `/meal/${id}` });
    await screen.findByTestId('meal-detail');
    expect(screen.queryByRole('button', { name: 'Log again today' })).toBeNull();
  });
});

describe('Copy this day to today (History)', () => {
  it('round-trips a label meal and a My foods meal exactly, but for their identity (PM on #387)', async () => {
    const label = { servingSize: '1 bar (60 g)', kcalPerServing: 210, proteinPerServing: 20, servingsEaten: 1 };
    const bar = { name: 'Protein bar', portion: '1 × 1 bar (60 g)', calories: 210, proteinG: 20, fixed: 'label', nutrients: { fatG: 7, carbsG: 22 } };
    const yogurt = { name: 'Greek yogurt', portion: '170 g', calories: 100, proteinG: 17, quantity: 170, unit: 'g', food: 'food-doc-1', nutrients: { fatG: 0, carbsG: 6 } };
    const seed = async (payload: Record<string, unknown>) =>
      enqueue(db, { entity: 'meal_entries', clientId: globalThis.crypto.randomUUID(), op: 'create', payload: { eatenAt: new Date(`${WED}T15:00:00-08:00`).toISOString(), localDate: WED, ...payload } });
    await seed({ slot: 'snack', description: 'Protein bar', items: [bar], calories: 210, proteinG: 20, source: 'label', label });
    await seed({ slot: 'breakfast', description: 'Greek yogurt', items: [yogurt], calories: 100, proteinG: 17, source: 'manual', servings: 1.5 });
    const originals = db.select().from(mealEntries).all();
    // perServing is server-set: as a pull leaves it on the phone
    db.update(mealEntries)
      .set({ items: [{ ...yogurt, perServing: { calories: 100, proteinG: 17 } }] as never })
      .where(eq(mealEntries.description, 'Greek yogurt'))
      .run();
    const stored = db.select().from(mealEntries).all();

    await renderRouter(routes, { initialUrl: `/history/${WED}` });
    await screen.findByTestId('history-day');
    await fireEvent.press(screen.getByLabelText('Day menu'));
    await fireEvent.press(await screen.findByRole('menuitem', { name: 'Copy this day to today' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Copy 2 meals' }));
    await waitFor(() => expect(todays()).toHaveLength(2));

    const identity = ['id', 'clientId', 'documentId', 'updatedAt', 'eatenAt', 'localDate', 'syncState', 'pendingOp'];
    const strip = (r: Record<string, unknown>) => Object.fromEntries(Object.entries(r).filter(([k]) => !identity.includes(k)));
    for (const orig of stored) {
      const copy = todays().find((m) => m.description === orig.description)!;
      expect(strip(copy)).toEqual(strip(orig));
    }
    expect(originals).toHaveLength(2);
  });

  it('copies one meal of a past day: only that meal\'s entries are offered (#973)', async () => {
    await meal(WED, 350, 25, '08:00', 'Oats', 'breakfast');
    await meal(WED, 120, 3, '08:10', 'Orange juice', 'breakfast');
    await meal(WED, 600, 45, '12:30', 'Wrap', 'lunch');
    await renderRouter(routes, { initialUrl: `/history/${WED}` });
    await screen.findByTestId('history-day');
    await fireEvent.press(screen.getByLabelText('Day menu'));
    await fireEvent.press(await screen.findByRole('menuitem', { name: 'Copy breakfast to today' }));
    expect(await screen.findByRole('checkbox', { name: /^Breakfast: Oats/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /^Breakfast: Orange juice/ })).toBeChecked();
    expect(screen.queryByRole('checkbox', { name: /^Lunch: Wrap/ })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Copy 2 meals' }));
    await waitFor(() => expect(todays()).toHaveLength(2));
    expect(todays().every((m) => m.slot === 'breakfast')).toBe(true);
  });

  it('a past day with one meal offers only the whole-day copy (#973)', async () => {
    await meal(WED, 600, 45, '12:30', 'Wrap', 'lunch');
    await renderRouter(routes, { initialUrl: `/history/${WED}` });
    await screen.findByTestId('history-day');
    await fireEvent.press(screen.getByLabelText('Day menu'));
    expect(await screen.findByRole('menuitem', { name: 'Copy this day to today' })).toBeOnTheScreen();
    expect(screen.queryByRole('menuitem', { name: 'Copy lunch to today' })).toBeNull();
  });

  it('offers no copy for a past day with nothing logged', async () => {
    await renderRouter(routes, { initialUrl: `/history/${WED}` });
    await screen.findByTestId('history-day');
    await fireEvent.press(screen.getByLabelText('Day menu'));
    await screen.findAllByRole('menuitem');
    expect(screen.queryByRole('menuitem', { name: 'Copy this day to today' })).toBeNull();
  });

  it('copies the ticked meals, each in its own meal, skipping one without numbers, with Undo', async () => {
    await meal(WED, 350, 25, '08:00', 'Oats', 'breakfast');
    await meal(WED, 600, 45, '12:30', 'Wrap', 'lunch');
    await meal(WED, null, null, '19:00', 'Pasta', 'dinner');
    await renderRouter(routes, { initialUrl: `/history/${WED}` });
    await screen.findByTestId('history-day');
    await fireEvent.press(screen.getByLabelText('Day menu'));
    await fireEvent.press(await screen.findByRole('menuitem', { name: 'Copy this day to today' }));
    expect(await screen.findByRole('checkbox', { name: /^Breakfast: Oats/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /^Dinner: Pasta, No numbers yet/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Copy 2 meals' })).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('checkbox', { name: /^Lunch: Wrap/ }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Copy 1 meal' }));
    await waitFor(() => expect(todays()).toHaveLength(1));
    expect(todays()[0]).toMatchObject({ description: 'Oats', calories: 350, proteinG: 25, slot: 'breakfast' });
    expect(await screen.findByText('Copied 1 meal to today')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(todays()).toHaveLength(0));
  });

});
