/**
 * Progress v2 on screen (phase 3 PR 3): the chart and its ranges, the staircase, the week change,
 * the goal date and the History preview, on the cover and the inner screen.
 */
import { Stack, router } from 'expo-router';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { ScrollView, StyleSheet, TextInput } from 'react-native';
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

// The retrying focus has its own tests (ui/__tests__/focusUntilKeyboard.test.ts); here it focuses once
const mockStopFocusing = jest.fn();
jest.mock('@/ui/focusUntilKeyboard', () => ({
  focusUntilKeyboard: jest.fn((f: { current: { focus: () => void } | null }) => {
    f.current?.focus();
    return mockStopFocusing;
  }),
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

async function renderProgress(tab = 'weight') {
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
    await weighInsFrom('2026-11-02', [145, 144.6, 144.8, 144.0, 143.6, 143.9, 143.0, 142.4, 143.0, 142.0]);
    await renderProgress();
    await layoutChart();
    const hero = screen.getByTestId('weight-hero').props.children as string;
    expect(screen.getAllByTestId('chart-dot', HIDDEN)).toHaveLength(10);
    expect(screen.getByTestId('chart-trend', HIDDEN)).toBeOnTheScreen();
    expect(screen.getByLabelText(`Weigh-ins from 145.0 down to 142.0 lb since Nov 2; trend weight ${hero}; next milestone 140 marked`)).toBeOnTheScreen();
    expect(screen.getByTestId('chart-milestone', HIDDEN)).toBeOnTheScreen();
  });

  it('ranges: 30d shows the last 30 days, All the whole history with the end still the hero value (Q2)', async () => {
    // A high stretch in August, then a steady 130 from mid-October: the full-history EMA and
    // the 90-day one end at different values
    await weighInsFrom('2026-08-01', Array.from({ length: 20 }, () => 160));
    await weighInsFrom('2026-10-15', Array.from({ length: 45 }, (_, i) => 132 - i * 0.05));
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
    await weighInsFrom('2026-11-20', [144, 143.4, 143.2, 142.9, 142.6, 142.5, 142.4, 142.3, 142.2]);
    await renderProgress();
    expect(screen.getByText('Milestones')).toBeOnTheScreen();
    expect(screen.getByTestId('staircase-next')).toHaveTextContent(/^Next 140 · \d\.\d to go$/);
    expect(screen.getByLabelText(/^Staircase of 9 milestones; 0 done; step 145 to 140 is \d+ percent done$/)).toBeOnTheScreen();
  });

  it('a step reached stays filled when the trend goes back up (best so far, whole history)', async () => {
    // Down to ~137 in September, back up to ~141 in November
    await weighInsFrom('2026-09-01', Array.from({ length: 30 }, () => 137));
    await weighInsFrom('2026-11-10', Array.from({ length: 19 }, () => 141.5));
    await renderProgress();
    expect(screen.getAllByTestId('stair-done', HIDDEN)).toHaveLength(1);
    expect(screen.getByText(/^Best so far 13\d(\.\d)? lb$/)).toBeOnTheScreen();
  });

  it('the week change in the hero, and a goal date only after 4 weeks of trend', async () => {
    await weighInsFrom('2026-11-15', Array.from({ length: 14 }, (_, i) => 144 - i * 0.2));
    await renderProgress();
    expect(screen.getByLabelText(/^Down \d\.\d pounds this week$/)).toBeOnTheScreen();
    expect(screen.queryByText(/around/)).toBeNull();
  });

  it('a goal date range once the trend has 4 weeks', async () => {
    await weighInsFrom('2026-10-20', Array.from({ length: 40 }, (_, i) => 144 - i * 0.15));
    await renderProgress();
    expect(screen.getByText(/· around [A-Z][a-z]{2}/)).toBeOnTheScreen();
  });

  it('the History preview shows the last 3 days and See all opens History', async () => {
    await renderProgress('history');
    expect(screen.getByLabelText('Sat, Nov 28. Nothing logged.')).toBeOnTheScreen();
    expect(screen.getByLabelText('Thu, Nov 26. Nothing logged.')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Wed, Nov 25. Nothing logged.')).toBeNull();
    await fireEvent.press(screen.getByRole('link', { name: 'See all history' }));
    expect(await screen.findByTestId('history-list')).toBeOnTheScreen();
  });

  it('after a rebound the chart marks the staircase\'s next step, so both say the same (PM ruling on #108)', async () => {
    // Down to 129 in September (best so far), back up to 131 in November: Today's wording would say 130
    await weighInsFrom('2026-09-01', Array.from({ length: 30 }, () => 129));
    await weighInsFrom('2026-11-10', Array.from({ length: 19 }, () => 131));
    await renderProgress();
    await layoutChart();
    expect(screen.getByTestId('staircase-next')).toHaveTextContent(/^Next 125 · /);
    // The time-aware trend (weight-trend.md B2) is back at 131 after October's gap, so the 30-day
    // range sits too far above 125 to draw it; 90 days reach September's lows and mark it
    await fireEvent.press(screen.getByRole('radio', { name: 'Last 90 days' }));
    await layoutChart();
    expect(screen.getByLabelText(/; next milestone 125 marked$/)).toBeOnTheScreen();
    expect(screen.queryByLabelText(/next milestone 130/)).toBeNull();
  });

  it('12 steps: every other label, counted back from the goal, so none is cut short (QA on #108)', async () => {
    // 72 kg to 47 kg: 155 … 105 lb and the goal, 12 steps
    useProfile.setState({ profile: { ...PROFILE, startWeightKg: 72, goalWeightKg: 47 } });
    await weighInsFrom('2026-11-20', [158, 157.6, 157.2]);
    await renderProgress();
    await fireEvent(screen.getByTestId('staircase-labels', { includeHiddenElements: true }), 'layout', { nativeEvent: { layout: { width: 315, height: 16 } } });
    expect(screen.getByLabelText(/^Staircase of 12 milestones;/)).toBeOnTheScreen();
    expect(screen.getAllByTestId('stair-label', { includeHiddenElements: true }).map((l) => l.props.children)).toEqual(['150', '140', '130', '120', '110', '104']);
  });

  it('9 steps: every label shows', async () => {
    await weighInsFrom('2026-11-20', [144, 143.4, 143.2]);
    await renderProgress();
    await fireEvent(screen.getByTestId('staircase-labels', { includeHiddenElements: true }), 'layout', { nativeEvent: { layout: { width: 315, height: 16 } } });
    expect(screen.getAllByTestId('stair-label', { includeHiddenElements: true })).toHaveLength(9);
  });

  it('at 200% text the range switch gets its own row and every range stays reachable (QA on #108)', async () => {
    await weighInsFrom('2026-11-20', [144, 143.4, 143.2]);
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
    await weighInsFrom('2026-11-20', [144, 143.4, 143.2]);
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
    await weighInsFrom('2026-11-20', [144, 143.4, 143.2]);
    await renderProgress();
    expect(screen.getByTestId('progress-wide')).toBeOnTheScreen();
    expect(screen.getByTestId('weight-chart')).toBeOnTheScreen();
    expect(screen.getByTestId('staircase')).toBeOnTheScreen();
    expect(screen.getByTestId('history-preview')).toBeOnTheScreen();
    expect(screen.getAllByTestId('weigh-in')).toHaveLength(3);
  });
});

// UX deep dive #10: Progress was ~8 cover screens long. On the cover it is tabs, one section at a time.
describe('section tabs', () => {
  it('on the cover: Weight, Body, Food, Activity, Lifts, History tabs, 48 dp; Weight first and selected', async () => {
    await renderProgress();
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((c) => c.props.accessibilityLabel)).toEqual(['Weight', 'Body', 'Food', 'Activity', 'Lifts', 'History']);
    expect(screen.getByTestId('progress-sections').props.accessibilityRole).toBe('tablist');
    expect(screen.getByRole('tab', { name: 'Weight' })).toHaveProp('accessibilityState', { selected: true });
    expect(StyleSheet.flatten(screen.getByTestId('progress-chip-body').props.style).minHeight).toBe(48);
    // The row never shrinks below its chips (QA 2 on #641: clipped pills under 48 dp)
    expect(StyleSheet.flatten(screen.getByTestId('progress-sections').props.style)).toMatchObject({ flexGrow: 0, flexShrink: 0 });
    expect(StyleSheet.flatten(screen.getByTestId('progress-chip-body').props.style).flexShrink).toBe(0);
    // Weight: the hero, chart, staircase and weigh-ins; nothing from the other tabs
    expect(screen.getByTestId('weight-chart')).toBeOnTheScreen();
    expect(screen.getByTestId('weight-hero')).toBeOnTheScreen();
    expect(screen.queryByTestId('history-preview')).toBeNull();
  });

  it('the 30d / 90d / All range chips are 48 dp tap targets themselves (UX deep dive A1)', async () => {
    await renderProgress();
    for (const name of ['Last 30 days', 'Last 90 days', 'All time']) {
      const r = screen.getByRole('radio', { name });
      expect(StyleSheet.flatten(r.props.style)).toMatchObject({ minHeight: 48, minWidth: 48 });
    }
  });

  it('a tab shows its section only, selected; going back shows Weight again', async () => {
    await renderProgress();
    await fireEvent.press(screen.getByRole('tab', { name: 'History' }));
    expect(screen.getByRole('tab', { name: 'History' })).toHaveProp('accessibilityState', { selected: true });
    expect(screen.getByRole('tab', { name: 'Weight' })).toHaveProp('accessibilityState', { selected: false });
    expect(screen.getByTestId('history-preview')).toBeOnTheScreen();
    expect(screen.queryByTestId('weight-chart')).toBeNull();
    await fireEvent.press(screen.getByRole('tab', { name: 'Weight' }));
    expect(screen.getByTestId('weight-chart')).toBeOnTheScreen();
    expect(screen.queryByTestId('history-preview')).toBeNull();
  });

  it('"Log weight" with Progress already open on another tab: back to Weight, the field focused, every time (QA 2 on #761)', async () => {
    const focus = (TextInput.prototype as unknown as { focus: jest.Mock }).focus;
    await renderProgress('lifts');
    for (let i = 0; i < 2; i++) {
      await fireEvent.press(screen.getByRole('tab', { name: 'Lifts' }));
      expect(screen.queryByLabelText('Weight in pounds')).toBeNull();
      focus.mockClear();
      await act(async () => router.navigate('/?focus=weight'));
      expect(screen.getByRole('tab', { name: 'Weight' })).toHaveProp('accessibilityState', { selected: true });
      expect(screen.getByLabelText('Weight in pounds')).toBeOnTheScreen();
      expect(focus).toHaveBeenCalledTimes(1);
      // Through the retrying focus, so a cold launch's dropped request is tried again (QA 2 on #779)
      expect(jest.requireMock<{ focusUntilKeyboard: jest.Mock }>('@/ui/focusUntilKeyboard').focusUntilKeyboard).toHaveBeenCalled();
    }
  });

  it('"Log weight" twice without picking a tab in between: focused both times, and the param is cleared (QA 2 on #761)', async () => {
    const focus = (TextInput.prototype as unknown as { focus: jest.Mock }).focus;
    await renderProgress('lifts');
    for (let i = 0; i < 2; i++) {
      focus.mockClear();
      await act(async () => router.navigate('/?focus=weight'));
      expect(screen.getByRole('tab', { name: 'Weight' })).toHaveProp('accessibilityState', { selected: true });
      expect(focus).toHaveBeenCalledTimes(1);
      // Cleared once used, so leaving Progress any way leaves nothing behind for the next arrival
      expect(screen).toHaveSearchParams({});
      // Still on Weight after the param goes
      expect(screen.getByLabelText('Weight in pounds')).toBeOnTheScreen();
    }
  });

  it('the tab row scrolls to keep the selected tab in view, also when the link picks Weight (QA 2 on #761, large text)', async () => {
    const scrollTo = (ScrollView.prototype as unknown as { scrollTo: jest.Mock }).scrollTo;
    await renderProgress();
    const xs = { weight: 16, body: 140, food: 260, activity: 380, lifts: 520, history: 650 };
    for (const [id, x] of Object.entries(xs)) {
      await fireEvent(screen.getByTestId(`progress-chip-${id}`), 'layout', { nativeEvent: { layout: { x, y: 0, width: 110, height: 48 } } });
    }
    scrollTo.mockClear();
    await fireEvent.press(screen.getByRole('tab', { name: 'Lifts' }));
    expect(scrollTo).toHaveBeenCalledWith({ x: 504, animated: true });
    scrollTo.mockClear();
    await act(async () => router.navigate('/?focus=weight'));
    expect(scrollTo).toHaveBeenCalledWith({ x: 0, animated: true });
  });

  it('after a shortcut launch, coming back to Weight does not open the keyboard again (QA 2 on #774)', async () => {
    const focus = (TextInput.prototype as unknown as { focus: jest.Mock }).focus;
    await renderRouter(
      { _layout: Root, index: ProgressScreen, 'history/index': HistoryRoute, 'history/[date]': HistoryDayRoute },
      { initialUrl: '/?focus=weight' },
    );
    await screen.findByTestId('progress');
    // The launch focuses by autoFocus (QA 2 on #779: focus() at mount is too early on Android)
    expect(screen.getByLabelText('Weight in pounds')).toHaveProp('autoFocus', true);
    // Android focuses it; from then on autoFocus is spent
    await fireEvent(screen.getByLabelText('Weight in pounds'), 'focus');
    focus.mockClear();
    for (let i = 0; i < 2; i++) {
      await fireEvent.press(screen.getByRole('tab', { name: 'Lifts' }));
      await fireEvent.press(screen.getByRole('tab', { name: 'Weight' }));
      expect(screen.getByLabelText('Weight in pounds').props.autoFocus).toBeFalsy();
    }
    expect(focus).not.toHaveBeenCalled();
  });

  it('picking a tab stops the link\'s focus retries (QA 2 on #782: the keyboard once stayed up over Body)', async () => {
    await renderProgress();
    await act(async () => router.navigate('/?focus=weight'));
    mockStopFocusing.mockClear();
    await fireEvent.press(screen.getByRole('tab', { name: 'Body' }));
    expect(mockStopFocusing).toHaveBeenCalledTimes(1);
    // Nothing left to stop on the next pick
    await fireEvent.press(screen.getByRole('tab', { name: 'Weight' }));
    expect(mockStopFocusing).toHaveBeenCalledTimes(1);
  });

  it('a tab with nothing in it yet says so (Lifts before any gym session)', async () => {
    await renderProgress('lifts');
    await fireEvent(screen.getByTestId('progress-section-lifts'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 328, height: 0 } } });
    expect(screen.getByTestId('progress-tab-empty')).toHaveTextContent('Lifts show here after your first gym session.');
    await fireEvent(screen.getByTestId('progress-section-lifts'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 328, height: 300 } } });
    expect(screen.queryByTestId('progress-tab-empty')).toBeNull();
  });

  it('the inner screen (two columns) has no chips', async () => {
    setDims({ width: 700 });
    await renderProgress();
    expect(screen.getByTestId('progress-wide')).toBeOnTheScreen();
    expect(screen.queryByTestId('progress-sections')).toBeNull();
  });
});

