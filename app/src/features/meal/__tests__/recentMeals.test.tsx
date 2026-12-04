/**
 * Recent meals on Today, through the real taps: the row lists earlier meals (not yesterday's dinner,
 * which has its own chip), one tap logs a meal again into the current slot, and Undo takes it back.
 */
import { Stack } from 'expo-router';
import { fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';
import { StyleSheet } from 'react-native';
import type { Profile } from '@nokaru/shared';

import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { memoryChangeSource, createMemoryDb } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { mealEntries } from '@/data/schema';
import { resetSyncRuntime } from '@/data/sync';
import { logExactMeal } from '@/features/today/logic';
import { TodayScreen } from '@/features/today/TodayScreen';
import { useLogDraft } from '@/state/draft';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));

const TZ = 'America/Los_Angeles';
const TODAY = '2026-11-28';
const at = (hhmm: string, date = TODAY) => Date.parse(`${date}T${hhmm}:00-08:00`);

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
const routes = { _layout: Root, index: TodayScreen };

const log = (description: string, calories: number, proteinG: number, slot: 'breakfast' | 'lunch' | 'dinner', date: string, time: string) =>
  logExactMeal(
    db,
    { description, items: [{ name: description, portion: '1', calories, proteinG }], calories, proteinG, source: 'manual', savedMeal: null, recipe: null },
    { slot, tz: TZ, at: at(time, date) },
  );

const liveToday = () =>
  db
    .select()
    .from(mealEntries)
    .all()
    .filter((m) => m.localDate === TODAY && !m.deletedAt);

beforeEach(() => {
  setClock(() => at('12:30'));
  resetSyncRuntime();
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  useProfile.setState({ profile: PROFILE });
  useLogDraft.getState().reset();
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
});
afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
});

it('nothing shows before there is an earlier meal', async () => {
  await renderRouter(routes, { initialUrl: '/' });
  await screen.findByTestId('today');
  expect(screen.queryByTestId('recent-meals')).toBeNull();
});

it('one tap logs a recent meal again into the current slot, exact; Undo takes it back', async () => {
  await log('Chicken bowl', 520, 41, 'lunch', '2026-11-24', '12:30');
  await log('Greek yogurt and berries', 260, 22, 'breakfast', '2026-11-26', '08:00');
  await log('Pasta bake', 690, 35, 'dinner', '2026-11-27', '19:00');
  await renderRouter(routes, { initialUrl: '/' });
  const recent = within(await screen.findByTestId('recent-meals'));
  expect(recent.getByText('Recent')).toBeOnTheScreen();
  // Yesterday's dinner has its own chip, so it isn't repeated here
  expect(screen.getByRole('button', { name: "↻ Yesterday's dinner" })).toBeOnTheScreen();
  expect(recent.queryByText('Pasta bake')).toBeNull();
  expect(recent.getAllByRole('button').map((b) => b.props.accessibilityLabel)).toEqual([
    'Log again: Greek yogurt and berries, 260 kcal',
    'Log again: Chicken bowl, 520 kcal',
  ]);
  // 48 dp, with room above and below the text when it wraps at large text (QA 2 on #647)
  const chip = StyleSheet.flatten(recent.getByRole('button', { name: 'Log again: Chicken bowl, 520 kcal' }).props.style);
  expect(chip).toMatchObject({ minHeight: 48, paddingVertical: 8 });

  await fireEvent.press(recent.getByRole('button', { name: 'Log again: Chicken bowl, 520 kcal' }));
  await waitFor(() => expect(liveToday()).toHaveLength(1));
  // 12:30 is lunch; the numbers are the meal's own, not re-estimated
  expect(liveToday()[0]).toMatchObject({ description: 'Chicken bowl', calories: 520, proteinG: 41, slot: 'lunch', source: 'manual' });
  expect(screen.getByText('Added Chicken bowl')).toBeOnTheScreen();

  await fireEvent.press(screen.getByRole('button', { name: 'Undo' }));
  await waitFor(() => expect(liveToday()).toHaveLength(0));
});

it('the slot chosen in the box is used', async () => {
  await log('Chicken bowl', 520, 41, 'lunch', '2026-11-24', '12:30');
  useLogDraft.getState().setSlot('snack');
  await renderRouter(routes, { initialUrl: '/' });
  const recent = within(await screen.findByTestId('recent-meals'));
  await fireEvent.press(recent.getByRole('button', { name: /^Log again: Chicken bowl/ }));
  await waitFor(() => expect(liveToday()).toHaveLength(1));
  expect(liveToday()[0].slot).toBe('snack');
});
