/**
 * Nutrition details (owner request): from Today's total and Progress; Day, Week and Month against
 * the targets; the day's meals; label nutrient rows hidden while no meal carries any.
 */
import { eq } from 'drizzle-orm';
import { router, Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import type { Profile } from '@nokaru/shared';

import MealRoute from '@/app/meal/[clientId]';
import NutritionRoute from '@/app/nutrition';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { enqueue } from '@/data/outbox';
import { mealEntries } from '@/data/schema';
import { resetSyncRuntime } from '@/data/sync';
import { markDayOff } from '@/features/dayoff/data';
import { TodayScreen } from '@/features/today/TodayScreen';
import { ProgressScreen } from '@/features/progress/ProgressScreen';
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
  progress: ProgressScreen,
  nutrition: NutritionRoute,
  'meal/[clientId]': MealRoute,
};

async function meal(date: string, calories: number | null, proteinG: number | null, hhmm: string, description = 'Meal') {
  const clientId = globalThis.crypto.randomUUID();
  await enqueue(db, {
    entity: 'meal_entries',
    clientId,
    op: 'create',
    payload: {
      eatenAt: new Date(`${date}T${hhmm}:00-08:00`).toISOString(),
      localDate: date,
      slot: 'lunch',
      description,
      calories,
      proteinG,
      source: 'manual',
    },
  });
  return clientId;
}
beforeEach(() => {
  setClock(() => Date.parse(`${TODAY}T10:00:00-08:00`));
  resetSyncRuntime();
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  useProfile.setState({ profile: PROFILE });
  useLogDraft.getState().reset();
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
  mockDims.value = { ...mockDims.value, width: 360, fontScale: 1 };
});
afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
});

/** Sat Nov 28 is today. The week Nov 23–27 so far: on target, over, under, a day off, estimating. */
async function week() {
  await meal('2026-11-23', 1880, 150, '12:00');
  await meal('2026-11-24', 2100, 60, '12:00');
  await meal('2026-11-25', 1500, 150, '12:00');
  await meal('2026-11-26', 3000, 20, '12:00');
  await markDayOff(db, '2026-11-26');
  await meal('2026-11-27', null, null, '12:00');
}

describe('Nutrition details', () => {
  it("Today's total opens the day: eaten against the target, protein, and each meal", async () => {
    await meal(TODAY, 520, 32, '08:10', 'Oatmeal with berries');
    await meal(TODAY, 720, 48, '12:40', 'Chicken rice bowl');
    await renderRouter(routes, { initialUrl: '/' });
    await fireEvent.press(await screen.findByTestId('hero-open'));
    expect(await screen.findByTestId('nutrition')).toBeOnTheScreen();
    expect(screen.getByTestId('nutrition-period')).toHaveTextContent(/Sat(urday)?,? Nov(ember)? 28/);
    expect(screen.getByTestId('nutrition-kcal')).toHaveTextContent(/1,240 kcal eaten.*target 1,860/);
    expect(screen.getByTestId('nutrition-protein')).toHaveTextContent(/80 g of 145 g/);
    expect(screen.getByTestId('nutrition-meals')).toHaveTextContent(/Oatmeal with berries.*520 kcal · 32 g protein.*Chicken rice bowl.*720 kcal · 48 g protein/);
    // Today is the last day: no "next"
    expect(screen.getByTestId('nutrition-next').props.accessibilityState).toMatchObject({ disabled: true });
    // Label nutrients: no meal carries any yet, so no rows at all
    expect(screen.queryByTestId('nutrition-nutrients')).toBeNull();
  });

  it('Week: counted days only (not today, a day off or one still estimating), days on target, protein days', async () => {
    await week();
    await meal(TODAY, 400, 20, '08:00');
    await renderRouter(routes, { initialUrl: '/nutrition?period=week' });
    await screen.findByTestId('nutrition');
    expect(screen.getByTestId('nutrition-period')).toHaveTextContent('Nov 23 – Nov 29');
    expect(screen.getByTestId('nutrition-kcal')).toHaveTextContent(/Avg 1,827 kcal a day.*target 1,860/);
    expect(screen.getByTestId('nutrition-kcal-days')).toHaveTextContent('On target 1 · under 1 · over 1');
    expect(screen.getByTestId('nutrition-kcal')).toHaveTextContent(/Total 5,480 kcal over 3 counted days/);
    expect(screen.getByTestId('nutrition-protein')).toHaveTextContent(/Avg 120 g a day.*target 145 g/);
    expect(screen.getByTestId('nutrition-protein-days')).toHaveTextContent('Protein days 2 of 3');
    expect(screen.getByText(/Today, days off and days with a meal still missing its numbers aren’t counted\. 1 day off this week\./)).toBeOnTheScreen();
  });

  it('Month and back: November, then October before the start date is out of reach', async () => {
    await week();
    await renderRouter(routes, { initialUrl: '/nutrition?period=week' });
    await fireEvent.press(await screen.findByTestId('nutrition-tab-month'));
    expect(screen.getByTestId('nutrition-period')).toHaveTextContent('November 2026');
    expect(screen.getByTestId('nutrition-kcal-days')).toHaveTextContent('On target 1 · under 1 · over 1');
    // Started Nov 1: no October
    expect(screen.getByTestId('nutrition-prev').props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(screen.getByTestId('nutrition-tab-day'));
    await fireEvent.press(screen.getByTestId('nutrition-prev'));
    expect(screen.getByTestId('nutrition-period')).toHaveTextContent(/Nov(ember)? 27/);
    expect(screen.getByText('Some meals are still being estimated')).toBeOnTheScreen();
    expect(screen.getByText('Estimating…')).toBeOnTheScreen();
  });

  it('label nutrients: rows only for what items carry, summed per meal, with "from N of M meals"', async () => {
    const id = await meal(TODAY, 520, 32, '08:10', 'Granola and yogurt');
    await meal(TODAY, 300, 20, '12:00', 'Soup');
    db.update(mealEntries)
      .set({ items: [{ name: 'Granola', portion: '1 cup', calories: 400, proteinG: 10, fixed: 'label', nutrients: { fatG: 12.5, carbsG: 60, sugarG: 14 } }, { name: 'Yogurt', portion: '1 cup', calories: 120, proteinG: 22, nutrients: { carbsG: 9.5 } }] as never })
      .where(eq(mealEntries.clientId, id))
      .run();
    await renderRouter(routes, { initialUrl: '/nutrition' });
    const rows = await screen.findByTestId('nutrition-nutrients');
    expect(rows).toHaveTextContent(/Fat13 g · from 1 of 2 meals/);
    expect(rows).toHaveTextContent(/Carbs70 g · from 1 of 2 meals/);
    expect(rows).toHaveTextContent(/Sugar14 g · from 1 of 2 meals/);
    // Nothing carries fibre or sodium: no rows for them, and never a goal
    expect(screen.queryByTestId('nutrient-fibreG')).toBeNull();
    expect(screen.queryByTestId('nutrient-sodiumMg')).toBeNull();
    expect(rows).not.toHaveTextContent(/target|goal/i);
  });

  // QA 2 on #281: a failed estimate read "Estimating…"; Today says "Couldn't estimate · add numbers"
  it("a failed estimate reads like Today's row, and the day says it needs numbers, not that it's estimating", async () => {
    const failed = await meal(TODAY, null, null, '08:10', 'Mystery stew');
    db.update(mealEntries).set({ estimateStatus: 'failed', estimateError: null }).where(eq(mealEntries.clientId, failed)).run();
    await meal(TODAY, 520, 32, '12:00', 'Oatmeal');
    await renderRouter(routes, { initialUrl: '/nutrition' });
    await screen.findByTestId('nutrition');
    expect(screen.getByTestId(`nutrition-meal-${failed}`)).toHaveTextContent(/Couldn't estimate · add numbers/);
    expect(screen.queryByText('Estimating…')).toBeNull();
    expect(screen.getByText('Some meals need numbers added')).toBeOnTheScreen();
    expect(screen.queryByText('Some meals are still being estimated')).toBeNull();
  });

  it('an empty week says nothing is counted yet', async () => {
    await renderRouter(routes, { initialUrl: '/nutrition?period=week&date=2026-11-02' });
    await screen.findByTestId('nutrition');
    expect(screen.getByTestId('nutrition-kcal')).toHaveTextContent(/Nothing counted yet in this week\./);
  });

  it('a new link to an open page starts it at the link', async () => {
    await week();
    await renderRouter(routes, { initialUrl: '/nutrition?period=day' });
    await screen.findByTestId('nutrition');
    await act(async () => router.navigate('/nutrition?period=week&date=2026-11-25'));
    expect(await screen.findByText('Nov 23 – Nov 29')).toBeOnTheScreen();
  });

  it('Progress links to it (the week)', async () => {
    await renderRouter(routes, { initialUrl: '/progress' });
    // On the cover the link is in Progress › Food (UX deep dive #10)
    const food = await screen.findByTestId('progress-chip-food').catch(() => null);
    if (food) await fireEvent.press(food);
    await fireEvent.press(await screen.findByTestId('progress-nutrition'));
    expect(await screen.findByTestId('nutrition-period')).toHaveTextContent('Nov 23 – Nov 29');
  });
});
