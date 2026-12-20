/**
 * Progress › Water (owner request): each day's total for the last 7 / 30 days against the goal,
 * the average, days at goal and the streak; and History's rows (and Progress's preview) say the
 * day's water.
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
import { logWater } from '@/features/water/data';
import { resetWaterSettingsForTests, setGoal } from '@/features/water/settings';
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

async function renderProgress(tab = 'food') {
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
/** `oz` of water on the day `ago` days before today (one drink). */
const drink = (oz: number, ago: number) => logWater(db, { ml: Math.round(oz * 29.5735 * 10) / 10, tz: TZ, at: at('09:00', addDays(TODAY, -ago)) });
async function layoutBars() {
  await fireEvent(screen.getByTestId('water-progress-chart'), 'layout', { nativeEvent: { layout: { width: 296, height: 150 } } });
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

describe('Progress › Water', () => {
  it('7 days: the average, days at goal and the streak; the bars mark days at goal', async () => {
    // Goal 64 fl oz. Today 64 (at goal), yesterday 70, 2 days ago 40, 3 days ago 64
    await drink(64, 0);
    await drink(70, 1);
    await drink(40, 2);
    await drink(64, 3);
    await renderProgress();
    expect(screen.getByTestId('water-progress-avg')).toHaveTextContent('Avg 59 fl oz a day · goal 64 fl oz');
    expect(screen.getByTestId('water-progress-at-goal')).toHaveTextContent('At goal 3 of 7 days');
    // Today and yesterday at goal, broken 2 days ago
    expect(screen.getByTestId('water-progress-streak')).toHaveTextContent('2-day streak at goal');
    await layoutBars();
    expect(screen.getByTestId('water-progress-target', { includeHiddenElements: true })).toBeOnTheScreen();
    expect(screen.getByLabelText('Water, last 7 days: average 59 fluid ounces a day, goal 64 fluid ounces. At goal 3 of 7 days.')).toBeOnTheScreen();
  });

  it("today not at goal yet doesn't break the streak; 30d counts the whole month", async () => {
    await drink(20, 0);
    await drink(64, 1);
    await drink(64, 2);
    await drink(64, 20);
    await renderProgress();
    expect(screen.getByTestId('water-progress-streak')).toHaveTextContent('2-day streak at goal');
    expect(screen.getByTestId('water-progress-at-goal')).toHaveTextContent('At goal 2 of 7 days');
    await fireEvent.press(screen.getByRole('radio', { name: 'Water: Last 30 days' }));
    expect(screen.getByTestId('water-progress-at-goal')).toHaveTextContent('At goal 3 of 30 days');
  });

  it('nothing logged: says so, and a streak waits for the goal', async () => {
    await renderProgress();
    expect(screen.getByTestId('water-progress-avg')).toHaveTextContent('No water logged in this range.');
    expect(screen.queryByTestId('water-progress-at-goal')).toBeNull();
    expect(screen.getByTestId('water-progress-streak')).toHaveTextContent('Reach your goal to start a streak');
    // Normal text: the switch sits beside the title
    expect(Object.assign({}, ...[screen.getByTestId('water-progress-head').props.style].flat(3).filter(Boolean)).flexDirection).toBe('row');
  });

  it('follows the goal from Settings (metric: ml)', async () => {
    useProfile.setState({ profile: { ...PROFILE, units: 'metric' } });
    setGoal('ml', 2000);
    await logWater(db, { ml: 2100, tz: TZ, at: at('09:00', TODAY) });
    await renderProgress();
    expect(screen.getByTestId('water-progress-avg')).toHaveTextContent('Avg 2.1 L a day · goal 2.0 L');
    expect(screen.getByTestId('water-progress-streak')).toHaveTextContent('1 day at goal so far');
  });

  it("History's preview on Progress says today's water", async () => {
    await drink(16, 0);
    await renderProgress('history');
    expect(await screen.findByText(/16 fl oz water/)).toBeOnTheScreen();
  });

  it('200% on the cover: the range switch moves under the title', async () => {
    const dir = () => Object.assign({}, ...[screen.getByTestId('water-progress-head').props.style].flat(3).filter(Boolean)).flexDirection;
    setDims({ fontScale: 2 });
    await renderProgress();
    expect(dir()).toBe('column');
  });
});
