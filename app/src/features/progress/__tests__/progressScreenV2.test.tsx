/**
 * Progress v2 on screen (phase 3 PR 3): the chart and its ranges, the staircase, the week change,
 * the goal date and the History preview, on the cover and the inner screen.
 */
import { Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { ScrollView, StyleSheet } from 'react-native';
import { lbToKg, type Profile } from '@nokaru/shared';

import HistoryDayRoute from '@/app/history/[date]';
import HistoryRoute from '@/app/history/index';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { resetSyncRuntime } from '@/data/sync';
import { logWeight } from '@/features/progress/logic';
import { ProgressScreen } from '@/features/progress/ProgressScreen';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';

/** The drawing's parts are hidden from TalkBack (ChartFrame): one image, its summary as the label. */
const HIDDEN = { includeHiddenElements: true } as const;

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

// The fictional sample user (constraints.md), started at 220.4 lb on Nov 21.
const PROFILE: Profile = {
  documentId: 'prof1',
  updatedAt: '2026-11-28T12:00:00.000Z',
  heightCm: 191,
  birthDate: '1968-11-23',
  formulaBasis: 'average',
  activityLevel: 'sedentary',
  startWeightKg: lbToKg(225),
  goalWeightKg: lbToKg(182),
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

async function renderProgress() {
  await renderRouter(
    { _layout: Root, index: ProgressScreen, 'history/index': HistoryRoute, 'history/[date]': HistoryDayRoute },
    { initialUrl: '/' },
  );
  await screen.findByTestId('progress');
}
const weighIn = (lb: number, date: string) => logWeight(db, { weightKg: lbToKg(lb), tz: TZ, at: at('07:00', date) });
const addDays = (date: string, n: number) => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};
/** Weigh-ins every day from `from`, `lbs[i]` on day i. */
async function weighInsFrom(from: string, lbs: number[]) {
  for (const [i, lb] of lbs.entries()) await weighIn(lb, addDays(from, i));
}
async function layoutChart() {
  await fireEvent(screen.getByTestId('weight-chart'), 'layout', { nativeEvent: { layout: { width: 296, height: 170 } } });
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
});
afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
});

describe('Progress v2', () => {
  it('the chart draws the weigh-ins and the trend, labelled with the hero value, read aloud', async () => {
    await weighInsFrom('2026-11-02', [225, 224.6, 224.8, 224.0, 223.6, 223.9, 223.0, 222.4, 223.0, 222.0]);
    await renderProgress();
    await layoutChart();
    const hero = screen.getByTestId('weight-hero').props.children as string;
    expect(screen.getAllByTestId('chart-dot', HIDDEN)).toHaveLength(10);
    expect(screen.getByTestId('chart-trend', HIDDEN)).toBeOnTheScreen();
    expect(screen.getByLabelText(`Weigh-ins from 225.0 down to 222.0 lb since Nov 2; trend weight ${hero}; next milestone 220 marked`)).toBeOnTheScreen();
    expect(screen.getByTestId('chart-milestone', HIDDEN)).toBeOnTheScreen();
  });

  it('ranges: 30d shows the last 30 days, All the whole history with the end still the hero value (Q2)', async () => {
    // A high stretch in August, then a steady 210 from mid-October: the full-history EMA and
    // the 90-day one end at different values
    await weighInsFrom('2026-08-01', Array.from({ length: 20 }, () => 240));
    await weighInsFrom('2026-10-15', Array.from({ length: 45 }, (_, i) => 212 - i * 0.05));
    await renderProgress();
    await layoutChart();
    const hero = screen.getByTestId('weight-hero').props.children as string;
    expect(screen.getByText('Last 30 days')).toBeOnTheScreen();
    expect(screen.getAllByTestId('chart-dot', HIDDEN)).toHaveLength(30);

    await fireEvent.press(screen.getByRole('radio', { name: 'All time' }));
    await layoutChart();
    expect(screen.getByText('All time')).toBeOnTheScreen();
    expect(screen.getAllByTestId('chart-dot', HIDDEN)).toHaveLength(65);
    expect(screen.getByLabelText(new RegExp(`since Aug 1; trend weight ${hero.replace('.', '\\.')}`))).toBeOnTheScreen();
    expect(screen.getByRole('radio', { name: 'All time' })).toHaveProp('accessibilityState', expect.objectContaining({ checked: true }));
  });

  it('the staircase: steps from the start weight, the next one and how far to go, read aloud', async () => {
    await weighInsFrom('2026-11-20', [224, 223.4, 223.2, 222.9, 222.6, 222.5, 222.4, 222.3, 222.2]);
    await renderProgress();
    expect(screen.getByText('Milestones')).toBeOnTheScreen();
    expect(screen.getByTestId('staircase-next')).toHaveTextContent(/^Next 220 · \d\.\d to go$/);
    expect(screen.getByLabelText(/^Staircase of 9 milestones; 0 done; step 225 to 220 is \d+ percent done$/)).toBeOnTheScreen();
  });

  it('a step reached stays filled when the trend goes back up (best so far, whole history)', async () => {
    // Down to ~217 in September, back up to ~221 in November
    await weighInsFrom('2026-09-01', Array.from({ length: 30 }, () => 217));
    await weighInsFrom('2026-11-10', Array.from({ length: 19 }, () => 221.5));
    await renderProgress();
    expect(screen.getAllByTestId('stair-done', HIDDEN)).toHaveLength(1);
    expect(screen.getByText(/^Best so far 21\d(\.\d)? lb$/)).toBeOnTheScreen();
  });

  it('the week change in the hero, and a goal date only after 4 weeks of trend', async () => {
    await weighInsFrom('2026-11-15', Array.from({ length: 14 }, (_, i) => 224 - i * 0.2));
    await renderProgress();
    expect(screen.getByLabelText(/^Down \d\.\d lb this week$/)).toBeOnTheScreen();
    expect(screen.queryByText(/around/)).toBeNull();
  });

  it('a goal date range once the trend has 4 weeks', async () => {
    await weighInsFrom('2026-10-20', Array.from({ length: 40 }, (_, i) => 224 - i * 0.15));
    await renderProgress();
    expect(screen.getByText(/· around [A-Z][a-z]{2}/)).toBeOnTheScreen();
  });

  it('the History preview shows the last 3 days and See all opens History', async () => {
    await renderProgress();
    expect(screen.getByLabelText('Sat, Nov 28. Nothing logged.')).toBeOnTheScreen();
    expect(screen.getByLabelText('Thu, Nov 26. Nothing logged.')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Wed, Nov 25. Nothing logged.')).toBeNull();
    await fireEvent.press(screen.getByRole('link', { name: 'See all history' }));
    expect(await screen.findByTestId('history-list')).toBeOnTheScreen();
  });

  it('after a rebound the chart marks the staircase\'s next step, so both say the same (PM ruling on #108)', async () => {
    // Down to 209 in September (best so far), back up to 211 in November: Today's wording would say 210
    await weighInsFrom('2026-09-01', Array.from({ length: 30 }, () => 209));
    await weighInsFrom('2026-11-10', Array.from({ length: 19 }, () => 211));
    await renderProgress();
    await layoutChart();
    expect(screen.getByTestId('staircase-next')).toHaveTextContent(/^Next 205 · /);
    // The time-aware trend (weight-trend.md B2) is back at 211 after October's gap, so the 30-day
    // range sits too far above 205 to draw it; 90 days reach September's lows and mark it
    await fireEvent.press(screen.getByRole('radio', { name: 'Last 90 days' }));
    await layoutChart();
    expect(screen.getByLabelText(/; next milestone 205 marked$/)).toBeOnTheScreen();
    expect(screen.queryByLabelText(/next milestone 210/)).toBeNull();
  });

  it('12 steps: every other label, counted back from the goal, so none is cut short (QA on #108)', async () => {
    // 110 kg to 85 kg: 240 … 190 lb and the goal, 12 steps
    useProfile.setState({ profile: { ...PROFILE, startWeightKg: 110, goalWeightKg: 85 } });
    await weighInsFrom('2026-11-20', [242, 241.6, 241.2]);
    await renderProgress();
    await fireEvent(screen.getByTestId('staircase-labels', { includeHiddenElements: true }), 'layout', { nativeEvent: { layout: { width: 315, height: 16 } } });
    expect(screen.getByLabelText(/^Staircase of 12 milestones;/)).toBeOnTheScreen();
    expect(screen.getAllByTestId('stair-label', { includeHiddenElements: true }).map((l) => l.props.children)).toEqual(['235', '225', '215', '205', '195', '187']);
  });

  it('9 steps: every label shows', async () => {
    await weighInsFrom('2026-11-20', [224, 223.4, 223.2]);
    await renderProgress();
    await fireEvent(screen.getByTestId('staircase-labels', { includeHiddenElements: true }), 'layout', { nativeEvent: { layout: { width: 315, height: 16 } } });
    expect(screen.getAllByTestId('stair-label', { includeHiddenElements: true })).toHaveLength(9);
  });

  it('at 200% text the range switch gets its own row and every range stays reachable (QA on #108)', async () => {
    await weighInsFrom('2026-11-20', [224, 223.4, 223.2]);
    setDims({ fontScale: 2 });
    await renderProgress();
    expect(StyleSheet.flatten(screen.getByTestId('weight-card-head').props.style)).toMatchObject({ flexDirection: 'column' });
    for (const name of ['Last 30 days', 'Last 90 days', 'All time']) expect(screen.getByRole('radio', { name })).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('radio', { name: 'All time' }));
    expect(screen.getByRole('radio', { name: 'All time' })).toHaveProp('accessibilityState', expect.objectContaining({ checked: true }));

    await act(async () => setDims({ fontScale: 1 }));
    expect(StyleSheet.flatten(screen.getByTestId('weight-card-head').props.style)).toMatchObject({ flexDirection: 'row' });
  });

  it('TalkBack: "Trend weight" is a header; the field is named and reads its error (accessibility sweep)', async () => {
    await weighInsFrom('2026-11-20', [224, 223.4, 223.2]);
    await renderProgress();
    expect(screen.getByRole('header', { name: 'Trend weight' })).toBeOnTheScreen();
    const field = screen.getByLabelText('Weight in pounds');
    expect(field).toHaveProp('placeholder', 'Log');
    expect(field.props.accessibilityHint).toBeUndefined();
    await fireEvent.press(screen.getByRole('button', { name: 'Save weight' }));
    expect(screen.getByLabelText('Weight in pounds')).toHaveProp('accessibilityHint', 'Enter a weight in pounds.');
  });

  it('inner screen: hero, staircase and weigh-ins on the left; chart and History on the right', async () => {
    setDims({ width: 900 });
    await weighInsFrom('2026-11-20', [224, 223.4, 223.2]);
    await renderProgress();
    expect(screen.getByTestId('progress-wide')).toBeOnTheScreen();
    expect(screen.getByTestId('weight-chart')).toBeOnTheScreen();
    expect(screen.getByTestId('staircase')).toBeOnTheScreen();
    expect(screen.getByTestId('history-preview')).toBeOnTheScreen();
    expect(screen.getAllByTestId('weigh-in')).toHaveLength(3);
  });
});

// UX audit: Progress is ~8 cover screens long. One row of chips jumps to each section (cover only).
describe('section chips', () => {
  const scrollTo = (ScrollView.prototype as unknown as { scrollTo: jest.Mock }).scrollTo;

  it('on the cover: Weight, Body, Activity, Lifts, History, each a 48 dp button that jumps to its section', async () => {
    await renderProgress();
    const chips = screen.getAllByRole('button').filter((b) => /^progress-chip-/.test(b.props.testID ?? ''));
    expect(chips.map((c) => c.props.accessibilityLabel)).toEqual(['Weight', 'Body', 'Activity', 'Lifts', 'History']);
    expect(StyleSheet.flatten(screen.getByTestId('progress-chip-body').props.style).minHeight).toBe(48);
    // The row never shrinks below its chips (QA 2 on #641: clipped pills under 48 dp)
    expect(StyleSheet.flatten(screen.getByTestId('progress-sections').props.style)).toMatchObject({ flexGrow: 0, flexShrink: 0 });
    expect(StyleSheet.flatten(screen.getByTestId('progress-chip-body').props.style).flexShrink).toBe(0);
    const ys = { weight: 0, body: 900, activity: 2600, lifts: 3900, history: 5200 };
    for (const [id, y] of Object.entries(ys)) {
      await fireEvent(screen.getByTestId(`progress-section-${id}`), 'layout', { nativeEvent: { layout: { x: 0, y, width: 328, height: 400 } } });
    }
    scrollTo.mockClear();
    await fireEvent.press(screen.getByTestId('progress-chip-lifts'));
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 3892, animated: true });
    await fireEvent.press(screen.getByTestId('progress-chip-weight'));
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 0, animated: true });
    await fireEvent.press(screen.getByTestId('progress-chip-history'));
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 5192, animated: true });
  });

  it('a section with nothing in it (Lifts with no workouts) has no chip, so none lands on the next section', async () => {
    await renderProgress();
    await fireEvent(screen.getByTestId('progress-section-lifts'), 'layout', { nativeEvent: { layout: { x: 0, y: 3900, width: 328, height: 0 } } });
    expect(screen.queryByTestId('progress-chip-lifts')).toBeNull();
    expect(screen.getByTestId('progress-chip-history')).toBeOnTheScreen();
    // Once it has something, the chip is back
    await fireEvent(screen.getByTestId('progress-section-lifts'), 'layout', { nativeEvent: { layout: { x: 0, y: 3900, width: 328, height: 300 } } });
    expect(screen.getByTestId('progress-chip-lifts')).toBeOnTheScreen();
  });

  it('the inner screen (two columns) has no chips', async () => {
    setDims({ width: 700 });
    await renderProgress();
    expect(screen.getByTestId('progress-wide')).toBeOnTheScreen();
    expect(screen.queryByTestId('progress-sections')).toBeNull();
  });
});

