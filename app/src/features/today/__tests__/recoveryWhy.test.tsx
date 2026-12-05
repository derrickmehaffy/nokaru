/**
 * The recovery hint's "Why?" on Today (P11): a tap on the gym card's "Why?" opens App 2's sheet,
 * mounted by the Today screen itself, outside the scrolling content and the card (COMMON §3: a
 * sheet inside a card low on the cover would be pushed off-screen, #469/#473).
 */
import { Stack } from 'expo-router';
import { AppState, type AppStateStatus } from 'react-native';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import Storage from 'expo-sqlite/kv-store';
import type { Profile } from '@nokaru/shared';

import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { resetSyncRuntime } from '@/data/sync';
import { saveSession } from '@/features/gym/data';
import { DRAFT_KEY } from '@/features/gym/draft';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '@/features/gym/readiness';
import { RECOVERY_DAY_KEY, resetRecoveryDayCache } from '@/features/gym/recoveryDay';
import { recoveryCopy } from '@/features/health/recovery/hint';
import { minusDays } from '@/features/health/recovery/rules';
import { RECOVERY_KEY, resetRecoveryStateForTests, setRecoveryState } from '@/features/health/recovery/store';
import { TodayScreen } from '@/features/today/TodayScreen';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));

/** 02:00 UTC on Dec 2: the profile's (UTC) Dec 2 in every phone zone. */
const T = Date.parse('2026-12-02T02:00:00.000Z');
const TODAY = '2026-12-02';
const ZEPP = 'com.huami.watch.hmwatchmanager';

const PROFILE: Profile = {
  documentId: 'prof1',
  updatedAt: '2026-11-28T12:00:00.000Z',
  heightCm: 178,
  birthDate: '1990-03-10',
  formulaBasis: 'male',
  sex: 'male',
  activityLevel: 'sedentary',
  startWeightKg: 100,
  goalWeightKg: 82,
  startDate: '2026-11-01',
  calorieTarget: null,
  proteinTargetG: null,
  stepsTarget: null,
  units: 'imperial',
  timezone: 'UTC',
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

type El = ReturnType<typeof screen.getByTestId>;
const within = (el: El, id: string): boolean => {
  for (let p: El | null = el.parent; p; p = p.parent) if (p.props.testID === id) return true;
  return false;
};

beforeEach(() => {
  setClock(() => T);
  resetSyncRuntime();
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  useProfile.setState({ profile: PROFILE });
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
  for (const k of [DRAFT_KEY, RECOVERY_KEY, RECOVERY_DAY_KEY]) Storage.removeItemSync(k);
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  resetRecoveryStateForTests();
  resetRecoveryDayCache();
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
  // Three sessions done: the next is session 4 (week 2), so going lighter changes it.
  for (let i = 1; i <= 3; i++) {
    saveSession(db, {
      clientId: `b0000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      localDate: minusDays(TODAY, 10 - i),
      startedAt: new Date(T - (10 - i) * 86_400_000).toISOString(),
      endedAt: new Date(T - (10 - i) * 86_400_000 + 3_000_000).toISOString(),
      sequenceNo: i,
      sets: [{ exerciseId: 'leg-press', swapId: null, setIndex: 1, warmup: false, weight: 90, unit: 'lb', reps: 10, done: true }],
      cardio: [],
    });
  }
  const values = [...Array.from({ length: 30 }, (_, i) => 54 + (i % 3)), 55, 60, 60];
  setRecoveryState({
    on: true,
    granted: true,
    nights: values.map((v, i) => ({ localDate: minusDays(TODAY, values.length - 1 - i), restingBpm: v, restingOrigin: ZEPP, hrvLn: null, hrvOrigin: null })),
  });
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_t, _h: (s: AppStateStatus) => void) => {
    return { remove: jest.fn() } as unknown as ReturnType<typeof AppState.addEventListener>;
  });
});

afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
  jest.restoreAllMocks();
  useProfile.setState({ profile: null });
});

it('Why? on the gym card opens the sheet at screen level, outside the card and the scroll', async () => {
  await renderRouter({ _layout: Root, index: TodayScreen }, { initialUrl: '/' });
  await screen.findByTestId('today');
  const why = await screen.findByTestId('recovery-why');
  expect(within(why, 'today-workout')).toBe(true);
  expect(screen.queryByTestId('recovery-sheet-panel')).toBeNull();

  await fireEvent.press(why);
  const sheet = screen.getByTestId('recovery-sheet-panel');
  expect(screen.getByText(/from Zepp with your last month/)).toBeOnTheScreen();
  expect(within(sheet, 'today')).toBe(true);
  expect(within(sheet, 'today-scroll')).toBe(false);
  expect(within(sheet, 'today-workout')).toBe(false);

  await act(async () => {
    fireEvent.press(screen.getByText(recoveryCopy.close));
  });
  expect(screen.queryByTestId('recovery-sheet-panel')).toBeNull();
});
