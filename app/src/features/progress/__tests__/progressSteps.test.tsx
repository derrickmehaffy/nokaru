/**
 * Progress › Steps (owner request): each day's stored steps (Health Connect) for the last 7 / 30
 * days, the step target as a line, the average and days at target.
 */
import { Stack } from 'expo-router';
import { fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { lbToKg, type Profile } from '@nokaru/shared';

import HistoryDayRoute from '@/app/history/[date]';
import HistoryRoute from '@/app/history/index';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { resetSyncRuntime } from '@/data/sync';
import { dailySteps } from '@/features/health/schema';
import { resetWaterSettingsForTests } from '@/features/water/settings';
import { ProgressScreen } from '@/features/progress/ProgressScreen';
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
const at = (hhmm: string, date = '2026-11-28') => Date.parse(`${date}T${hhmm}:00-08:00`);

// A fictional sample user, started at 140.4 lb on Nov 21.
const PROFILE: Profile = {
  documentId: 'prof1',
  updatedAt: '2026-11-28T12:00:00.000Z',
  heightCm: 191,
  birthDate: '1968-11-23',
  formulaBasis: 'average',
  activityLevel: 'sedentary',
  startWeightKg: lbToKg(145),
  goalWeightKg: lbToKg(102),
  startDate: '2026-07-01',
  calorieTarget: null,
  proteinTargetG: null,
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

async function renderProgress(tab = 'activity') {
  await renderRouter(
    { _layout: Root, index: ProgressScreen, 'history/index': HistoryRoute, 'history/[date]': HistoryDayRoute },
    { initialUrl: '/' },
  );
  await screen.findByTestId('progress');
  await openTab(tab);
}

/** On the cover Progress shows one tab at a time (UX deep dive #10): open the one under test. */
async function openTab(tab: string) {
  const chip = screen.queryByTestId(`progress-chip-${tab}`);
  if (chip) await fireEvent.press(chip);
}

const addDays = (date: string, n: number) => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};
const TODAY = '2026-11-28';
let n = 0;
/** `value` steps on the day `ago` days before today, as Health Connect stores them. */
const walk = (value: number, ago: number) =>
  db.insert(dailySteps).values({ clientId: `a1000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, updatedAt: 'x', localDate: addDays(TODAY, -ago), steps: value, source: 'health_connect' as never }).run();
async function layoutBars() {
  await fireEvent(screen.getByTestId('steps-progress-chart'), 'layout', { nativeEvent: { layout: { width: 296, height: 150 } } });
}

beforeEach(() => {
  setClock(() => at('08:00'));
  resetSyncRuntime();
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  useProfile.setState({ profile: PROFILE });
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
  setDims({ width: 360, fontScale: 1 });
  resetWaterSettingsForTests();
});
afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
});

describe('Progress › Steps', () => {
  it('7 days with a target: the average, days at target, the target line', async () => {
    useProfile.setState({ profile: { ...PROFILE, stepsTarget: 8000 } });
    walk(9000, 0);
    walk(8000, 1);
    walk(4000, 2);
    await renderProgress();
    expect(screen.getByTestId('steps-progress-avg')).toHaveTextContent('Avg 7,000 a day · target 8,000');
    expect(screen.getByTestId('steps-progress-at-target')).toHaveTextContent('At target 2 of 7 days');
    expect(screen.queryByTestId('steps-progress-no-target')).toBeNull();
    await layoutBars();
    expect(screen.getByTestId('steps-progress-target', { includeHiddenElements: true })).toBeOnTheScreen();
    expect(screen.getByLabelText('Steps, last 7 days: average 7,000 a day, target 8,000. At target 2 of 7 days.')).toBeOnTheScreen();
  });

  it('30 days counts the whole month; no target: no line, and says where it comes from', async () => {
    walk(5000, 0);
    walk(7000, 20);
    await renderProgress();
    expect(screen.getByTestId('steps-progress-avg')).toHaveTextContent('Avg 5,000 a day');
    expect(screen.getByTestId('steps-progress-no-target')).toHaveTextContent('Your weekly check-in sets a step target; it shows here then.');
    await fireEvent.press(screen.getByRole('radio', { name: 'Steps: Last 30 days' }));
    expect(screen.getByTestId('steps-progress-avg')).toHaveTextContent('Avg 6,000 a day');
    await layoutBars();
    expect(screen.queryByTestId('steps-progress-target', { includeHiddenElements: true })).toBeNull();
  });

  it('nothing stored: says steps come from Health Connect', async () => {
    await renderProgress();
    expect(screen.getByTestId('steps-progress-avg')).toHaveTextContent('No steps in this range yet. They come from Health Connect.');
  });
});
