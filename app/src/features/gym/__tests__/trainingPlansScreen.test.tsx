/**
 * Settings › Gym › Your plan (training-plans.md §7): the row (only with app-config trainingPlans),
 * the list with the plan in use and switching, and the read-only plan with its week stepper. Every
 * plan and day name here is synthetic.
 */
import { Stack } from 'expo-router';
import { fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';
import { AccessibilityInfo, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import PlanRoute from '@/app/settings/plan';
import PlansRoute from '@/app/settings/plans';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { outbox } from '@/data/schema';
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { ThemeProvider } from '@/theme/ThemeProvider';

import { liftName } from '../library';
import { planLiftLine, repsText, restText } from '../planText';
import { workoutSessions } from '../schema';
import { TrainingPlansRow } from '../TrainingPlansRow';
import { trainingPlans, type TrainingPlanRow } from '../trainingPlansSchema';

const mockDims = {
  value: { width: 360, height: 800, scale: 2, fontScale: 1 },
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

const AT = '2026-12-17T15:00:00.000Z';
let db: Db;
const metrics = { frame: { x: 0, y: 0, width: 360, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
function Root() {
  return (
    <SafeAreaProvider initialMetrics={metrics}>
      <ThemeProvider>
        <DbProvider db={db}>
          <Stack screenOptions={{ headerShown: false }} />
        </DbProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
const routes = { _layout: Root, 'settings/gym': () => <TrainingPlansRow />, 'settings/plans': PlansRoute, 'settings/plan': PlanRoute };

// A synthetic plan: 4 weeks, two days; +1 required set from week 2; the second lift's own sets from
// week 3; week 4 lighter.
const LONG_DAY = 'Longer day name that wraps on the cover';
const LONG_PLAN = 'Example plan with a long name to wrap';
const lift = (key: string, exerciseId: string, extra: Record<string, unknown> = {}) => ({
  key,
  exerciseId,
  sets: 2,
  optionalSets: 1,
  repMin: 8,
  repMax: 12,
  restSec: 90,
  warmup: false,
  progression: 'double',
  ...extra,
});
const DAYS = [
  {
    key: 'a',
    name: 'Example day A',
    lifts: [lift('a1', 'leg-press', { warmup: true }), lift('a2', 'chest-press', { optionalSets: 0, repMin: 10, repMax: 10, restSec: 60, byWeek: [{ fromWeek: 3, sets: 4, optionalSets: 0 }] })],
    warmupMin: 5,
    finisherMin: 10,
  },
  { key: 'b', name: LONG_DAY, lifts: [lift('b1', 'lat-pulldown', { restSec: 45 })], warmupMin: 5, finisherMin: 10 },
];
const plan = (clientId: string, extra: Partial<TrainingPlanRow> = {}): TrainingPlanRow => ({
  clientId,
  documentId: `doc${clientId}`,
  updatedAt: AT,
  deletedAt: null,
  name: `Example plan ${clientId}`,
  source: 'scratch',
  templateId: null,
  weeks: 4,
  days: DAYS,
  weekdays: null,
  lighterWeeks: [4],
  weekSets: [{ fromWeek: 2, setsDelta: 1 }],
  lighterLoadPct: null,
  active: false,
  revision: 1,
  ...extra,
});
const insertPlans = (...rows: TrainingPlanRow[]) => db.insert(trainingPlans).values(rows).run();

let seq = 0;
/** `n` finished sessions done on the plan: they move its position (§5). */
const doneOnPlan = (documentId: string, n: number) => {
  for (let i = 0; i < n; i += 1) {
    seq += 1;
    db.insert(workoutSessions)
      .values({
        clientId: `s${seq}`,
        documentId: `ds${seq}`,
        updatedAt: AT,
        localDate: '2026-12-16',
        startedAt: '2026-12-16T14:00:00.000Z',
        endedAt: '2026-12-16T15:00:00.000Z',
        sequenceNo: 1,
        planWeek: 1,
        sets: [{ exerciseId: 'leg-press', setIndex: 1, warmup: false, weight: 50, unit: 'kg', reps: 10, done: true }],
        cardio: [],
        planId: documentId,
        planDay: 'a',
        planRevision: 1,
        planWeekNo: 1,
      } as typeof workoutSessions.$inferInsert)
      .run();
  }
};
const ops = () => db.select().from(outbox).all().map((o) => [o.clientId, o.payload]);
const checked = (testID: string) => screen.getByTestId(testID).props.accessibilityState?.checked;

beforeEach(() => {
  setClock(() => Date.parse(AT));
  resetAppConfig();
  useAppConfig.setState({ trainingPlans: true });
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  setDims({ fontScale: 1 });
});
afterEach(() => {
  setClock(null);
  // A quiet feed, not expo-sqlite's (null): a live query still subscribed here would load expo-sqlite,
  // which jest can't
  setDbChangeSource(() => () => {});
});

describe('the list', () => {
  it('lists the built-in plan and every live plan, the one in use checked, with the switch note', async () => {
    insertPlans(plan('a'), plan('b', { name: 'Another example' }), plan('z', { deletedAt: AT }));
    await renderRouter(routes, { initialUrl: '/settings/plans' });
    expect(checked('plan-choice-builtin')).toBe(true);
    expect(screen.getByTestId('plan-choice-builtin')).toHaveTextContent(/In use/);
    expect(checked('plan-choice-a')).toBe(false);
    expect(screen.getByTestId('plan-choice-b')).toHaveTextContent(/Another example/);
    expect(screen.queryByTestId('plan-choice-z')).toBeNull();
    expect(screen.getByTestId('plans-note')).toHaveTextContent('A switch applies from your next workout. A workout already open keeps its sets.');
    expect(screen.getByText('You can also build and edit plans on the web.')).toBeOnTheScreen();
  });

  it('choosing a plan makes it active (one update) and moves the check; the built-in plan turns it off', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    insertPlans(plan('a'), plan('b'));
    await renderRouter(routes, { initialUrl: '/settings/plans' });
    await fireEvent.press(screen.getByTestId('plan-choice-b'));
    expect(ops()).toEqual([['b', { active: true }]]);
    expect(announce).toHaveBeenLastCalledWith('Plan switched. It applies from your next workout.');
    await waitFor(() => expect(checked('plan-choice-b')).toBe(true));
    expect(screen.getByTestId('plan-choice-b')).toHaveTextContent(/In use/);
    expect(checked('plan-choice-builtin')).toBe(false);
    // Choosing it again sends nothing
    await fireEvent.press(screen.getByTestId('plan-choice-b'));
    expect(ops()).toHaveLength(1);
    expect(announce).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId('plan-choice-builtin'));
    // The outbox folds the pending update: what syncs is the last choice
    expect(ops()).toEqual([['b', { active: false }]]);
    await waitFor(() => expect(checked('plan-choice-builtin')).toBe(true));
    expect(announce).toHaveBeenCalledTimes(2);
    announce.mockRestore();
  });

  it('a plan this build cannot run is listed, says to update, and cannot be chosen or viewed', async () => {
    const days = JSON.parse(JSON.stringify(DAYS));
    days[0].lifts[0].exerciseId = 'a-lift-from-a-newer-web';
    insertPlans(plan('n', { days }));
    await renderRouter(routes, { initialUrl: '/settings/plans' });
    const row = screen.getByTestId('plan-choice-n');
    expect(row).toHaveTextContent(/Example plan n/);
    expect(row).toHaveTextContent(/Update Nokaru to use this plan/);
    expect(row).toBeDisabled();
    await fireEvent.press(row);
    expect(ops()).toEqual([]);
    expect(screen.queryByTestId('plan-view-n')).toBeNull();
  });

  it('with the flag off it switches nothing and says plans are not available', async () => {
    useAppConfig.setState({ trainingPlans: false });
    insertPlans(plan('a'));
    await renderRouter(routes, { initialUrl: '/settings/plans' });
    expect(screen.queryByTestId('plan-choice-a')).toBeNull();
    expect(screen.getByText('Training plans are not available yet.')).toBeOnTheScreen();
  });

  it('at font scale 2.0 a long name wraps in full and View plan goes under it', async () => {
    setDims({ fontScale: 2 });
    insertPlans(plan('a', { name: LONG_PLAN }));
    await renderRouter(routes, { initialUrl: '/settings/plans' });
    const name = screen.getByText(LONG_PLAN);
    expect(name.props.numberOfLines).toBeUndefined();
    expect(name.props.ellipsizeMode).toBeUndefined();
    const rowStyle = StyleSheet.flatten(screen.getByTestId('plan-row-a').props.style);
    expect(rowStyle?.flexDirection).toBe('column');
  });

  it('View plan opens the read-only plan', async () => {
    insertPlans(plan('a'));
    await renderRouter(routes, { initialUrl: '/settings/plans' });
    await fireEvent.press(screen.getByTestId('plan-view-a'));
    expect(await screen.findByTestId('plan-name')).toHaveTextContent('Example plan a');
  });
});

describe('the plan, read-only', () => {
  const detail = (key: string) => screen.getByTestId(`plan-lift-${key}`);

  it('shows each day in order with library names and the sets of week 1; Edit plan is its only edit control (#1002)', async () => {
    insertPlans(plan('a'));
    await renderRouter(routes, { initialUrl: '/settings/plan?id=a' });
    expect(screen.getByTestId('plan-name')).toHaveTextContent('Example plan a');
    expect(screen.getByTestId('plan-week')).toHaveTextContent(/^Week 1 of 4/);
    expect(screen.getByTestId('plan-day-0')).toHaveTextContent(/^Day 1Example day A/);
    expect(screen.getByTestId('plan-day-1')).toHaveTextContent(new RegExp(`^Day 2${LONG_DAY}`));
    expect(detail('a1')).toHaveTextContent(`${liftName('leg-press')}2 sets + 1 optional · 8–12 reps · 1:30 rest`);
    expect(detail('a2')).toHaveTextContent(`${liftName('chest-press')}2 sets · 10 reps · 1 min rest`);
    expect(detail('b1')).toHaveTextContent(`${liftName('lat-pulldown')}2 sets + 1 optional · 8–12 reps · 45 s rest`);
    expect(screen.getByText('You can also build and edit plans on the web.')).toBeOnTheScreen();
    expect(screen.queryByTestId('plan-in-use')).toBeNull();
    expect(screen.queryByTestId('plan-next-day')).toBeNull();
    // Back, Edit plan (training-plans.md §7a) and the week stepper are the only buttons
    expect(screen.getAllByRole('button').map((b) => b.props.accessibilityLabel)).toEqual(['Back', 'Edit plan', 'Previous week', 'Next week']);
  });

  it('the stepper looks ahead: weekSets from week 2, a lift’s own sets from week 3, week 4 lighter; it stops at 1 and at the last week', async () => {
    insertPlans(plan('a'));
    await renderRouter(routes, { initialUrl: '/settings/plan?id=a' });
    expect(screen.getByTestId('plan-week-prev')).toBeDisabled();
    expect(screen.queryByTestId('plan-lighter')).toBeNull();
    await fireEvent.press(screen.getByTestId('plan-week-next'));
    expect(screen.getByTestId('plan-week')).toHaveTextContent(/^Week 2 of 4/);
    expect(detail('a1')).toHaveTextContent(/3 sets \+ 1 optional/);
    expect(detail('a2')).toHaveTextContent(/3 sets · 10 reps/);
    await fireEvent.press(screen.getByTestId('plan-week-next'));
    expect(detail('a2')).toHaveTextContent(/4 sets · 10 reps/);
    await fireEvent.press(screen.getByTestId('plan-week-next'));
    expect(screen.getByTestId('plan-week')).toHaveTextContent(/^Week 4 of 4/);
    expect(screen.getByTestId('plan-lighter')).toHaveTextContent('Lighter week: one set fewer on each lift, no optional sets');
    // Under the week row, never in it: the ‹ › buttons don't move on a lighter week (QA 2 on #854)
    expect(within(screen.getByTestId('plan-stepper')).queryByTestId('plan-lighter')).toBeNull();
    expect(detail('a1')).toHaveTextContent(/2 sets · 8–12 reps/);
    expect(detail('a2')).toHaveTextContent(/3 sets · 10 reps/);
    expect(screen.getByTestId('plan-week-next')).toBeDisabled();
    await fireEvent.press(screen.getByTestId('plan-week-next'));
    expect(screen.getByTestId('plan-week')).toHaveTextContent(/^Week 4 of 4/);
    await fireEvent.press(screen.getByTestId('plan-week-prev'));
    expect(screen.getByTestId('plan-week')).toHaveTextContent(/^Week 3 of 4/);
  });

  it('the plan in use opens on the next workout’s week and marks its day', async () => {
    insertPlans(plan('a', { active: true }));
    doneOnPlan('doca', 3); // two days a week: 3 done is week 2, day B
    await renderRouter(routes, { initialUrl: '/settings/plan?id=a' });
    expect(screen.getByTestId('plan-in-use')).toHaveTextContent('In use');
    expect(screen.getByTestId('plan-week')).toHaveTextContent(/^Week 2 of 4/);
    expect(screen.getByTestId('plan-day-1')).toHaveTextContent(/Next workout, week 2/);
    expect(screen.getByTestId('plan-day-0')).not.toHaveTextContent(/Next workout/);
    // Looking ahead hides the marker: it's for the next workout's week only
    await fireEvent.press(screen.getByTestId('plan-week-next'));
    expect(screen.queryByTestId('plan-next-day')).toBeNull();
  });

  it('past its last week the plan stays on that week, and says so', async () => {
    insertPlans(plan('a', { active: true }));
    doneOnPlan('doca', 9);
    await renderRouter(routes, { initialUrl: '/settings/plan?id=a' });
    expect(screen.getByTestId('plan-week')).toHaveTextContent(/^Week 4 of 4/);
    expect(screen.getByTestId('plan-beyond')).toHaveTextContent('Past the last week: the plan stays on week 4.');
    expect(screen.getByTestId('plan-day-1')).toHaveTextContent(/Next workout, week 4/);
  });

  it('a plan gone, unknown or not runnable says so; with the flag off nothing is shown', async () => {
    insertPlans(plan('d', { deletedAt: AT }));
    await renderRouter(routes, { initialUrl: '/settings/plan?id=d' });
    expect(screen.getByTestId('plan-gone')).toHaveTextContent("This plan isn't on this phone any more.");
    expect(screen.queryByTestId('plan-name')).toBeNull();
  });

  it('with the flag off the plan is not shown', async () => {
    useAppConfig.setState({ trainingPlans: false });
    insertPlans(plan('a'));
    await renderRouter(routes, { initialUrl: '/settings/plan?id=a' });
    expect(screen.queryByTestId('plan-name')).toBeNull();
    expect(screen.getByText('Training plans are not available yet.')).toBeOnTheScreen();
  });

  it('names wrap in full at font scale 2.0', async () => {
    setDims({ fontScale: 2 });
    insertPlans(plan('a', { name: LONG_PLAN }));
    await renderRouter(routes, { initialUrl: '/settings/plan?id=a' });
    for (const text of [LONG_PLAN, LONG_DAY]) {
      const node = screen.getByText(text);
      expect(node.props.numberOfLines).toBeUndefined();
      expect(node.props.maxFontSizeMultiplier).toBeUndefined();
    }
  });

  it('a name is shown as written, never read as anything else', async () => {
    insertPlans(plan('a', { name: '{week} <b>Example</b> {name}' }));
    await renderRouter(routes, { initialUrl: '/settings/plan?id=a' });
    expect(screen.getByTestId('plan-name')).toHaveTextContent('{week} <b>Example</b> {name}');
  });
});

describe('plan text', () => {
  it('rest and reps', () => {
    expect([15, 45, 60, 90, 120, 150, 600].map(restText)).toEqual(['15 s', '45 s', '1 min', '1:30', '2 min', '2:30', '10 min']);
    expect(repsText(8, 12)).toBe('8–12 reps');
    expect(repsText(10, 10)).toBe('10 reps');
  });

  it('a lift\'s reps follow the week with planWeekReps (as the session card does), its own range without (#1003)', () => {
    const p = { weeks: 8, weekSets: [], lighterWeeks: [] };
    const squat = lift('s1', 'leg-press', { repMin: 3, repMax: 5, repsByWeek: [{ fromWeek: 1, repMin: 5, repMax: 8 }, { fromWeek: 5, repMin: 3, repMax: 5 }] }) as never;
    expect(planLiftLine(p, squat, 1, true).detail).toContain('5–8 reps');
    expect(planLiftLine(p, squat, 5, true).detail).toContain('3–5 reps');
    expect(planLiftLine(p, squat, 1, false).detail).toContain('3–5 reps');
  });
});

// Last: navigating away leaves the router's state behind for the tests after it
describe('the Settings › Gym row', () => {
  it('is hidden while the server does not announce trainingPlans', async () => {
    useAppConfig.setState({ trainingPlans: false });
    await renderRouter(routes, { initialUrl: '/settings/gym' });
    expect(screen.queryByTestId('training-plans-row')).toBeNull();
  });

  it('names the plan in use: built-in with none active, else the plan, and opens the list', async () => {
    await renderRouter(routes, { initialUrl: '/settings/gym' });
    expect(screen.getByTestId('training-plans-row')).toHaveTextContent(/Your planBuilt-in plan/);
    insertPlans(plan('a', { active: true }));
    expect(await screen.findByText('Example plan a')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('training-plans-row'));
    expect(screen).toHavePathname('/settings/plans');
  });
});
