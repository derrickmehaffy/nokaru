/**
 * Month in review on Progress (review-share-sleep-media.md §1): last month's card at the top on
 * days 1–7 with Dismiss (kept on this phone, cleared with the account), and the "Month in review"
 * row under the calendar. From the local tables: live rows only. Synthetic data.
 */
import Storage from 'expo-sqlite/kv-store';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { emaTrend } from '@nokaru/shared';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { clearAccountDeviceState } from '@/auth/accountDeviceState';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import type { Db } from '@/data/db';
import { setDbChangeSource } from '@/data/live';
import { weightEntries } from '@/data/schema';
import { activitySessions } from '@/features/activity/schema';
import { exerciseInfo } from '@/features/gym/library';
import { workoutSessions, type WorkoutSet } from '@/features/gym/schema';
import { ConsistencyCard } from '@/features/history/ConsistencyCard';
import { foodIdeasHidden } from '@/features/foods/foodIdeas';
import { useProfile } from '@/state/profile';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { tokens } from '@/theme/tokens';
import { dismissMonthReview, isMonthReviewDismissed, MONTH_REVIEW_DISMISSED_KEY, monthReviewOf, MonthReviewTop } from '../MonthReview';
import { resetShowBothCache, SHOW_BOTH_KEY } from '@/features/preferences/prefs';

jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn(), canGoBack: () => true }) }));

const T = '2026-12-01T12:00:00.000Z';
let n = 0;
const id = () => `c${++n}`;
const set = (exerciseId: string, weight: number): WorkoutSet => ({ exerciseId, setIndex: 1, warmup: false, weight, unit: 'kg', reps: 10, done: true });

function gym(db: Db, localDate: string, sets: WorkoutSet[], deletedAt: string | null = null) {
  db.insert(workoutSessions)
    .values({ clientId: id(), updatedAt: T, deletedAt, localDate, startedAt: `${localDate}T17:00:00.000Z`, sequenceNo: n, planWeek: 1, sets, cardio: [] } as never)
    .run();
}
function walk(db: Db, localDate: string) {
  db.insert(activitySessions)
    .values({ clientId: id(), updatedAt: T, localDate, type: 'walk', startedAt: `${localDate}T08:00:00.000Z`, endedAt: `${localDate}T08:30:00.000Z`, movingSeconds: 1800, pauses: [], source: 'health_connect' } as never)
    .run();
}
function weigh(db: Db, localDate: string, weightKg: number, deletedAt: string | null = null) {
  db.insert(weightEntries).values({ clientId: id(), updatedAt: T, deletedAt, measuredAt: `${localDate}T07:00:00.000Z`, localDate, weightKg, source: 'manual' }).run();
}

/** November 2026: workouts on 3 days (two gym, one walk), one personal best, the trend down. */
function seedNovember(db: Db) {
  gym(db, '2026-10-20', [set('leg-press', 100)]);
  gym(db, '2026-11-04', [set('leg-press', 100)]); // a tie: not a best
  walk(db, '2026-11-10');
  gym(db, '2026-11-18', [set('leg-press', 110)]); // a best
  gym(db, '2026-11-25', [set('leg-press', 200)], T); // deleted: neither a day nor a best
  weigh(db, '2026-10-25', 66);
  weigh(db, '2026-11-05', 65.6);
  weigh(db, '2026-11-15', 65.4);
  weigh(db, '2026-11-28', 65.0);
  weigh(db, '2026-11-29', 60, T); // deleted
}

const wrap = (el: React.ReactElement) =>
  render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
      <ThemeProvider>{el}</ThemeProvider>
    </SafeAreaProvider>,
  );

let db: Db;
beforeEach(() => {
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  Storage.removeItemSync(MONTH_REVIEW_DISMISSED_KEY);
});
// A no-op feed after each test, never the native one (the account wipe imports modules that listen)
afterEach(() => setDbChangeSource(() => () => undefined));

const LEG = exerciseInfo('leg-press')!.name;

describe('the top card', () => {
  it('on December 3: "November in review" with its workouts, best and trend, each one label; gold only on the best', async () => {
    seedNovember(db);
    await wrap(<MonthReviewTop db={db} today="2026-12-03" startDate="2026-09-01" units="metric" />);
    expect(screen.getByRole('header', { name: 'November in review' })).toBeOnTheScreen();
    expect(screen.getByTestId('month-review-workouts')).toHaveProp('accessibilityLabel', 'Workouts on 3 days');
    expect(screen.getByTestId('month-review-bests')).toHaveProp('accessibilityLabel', `1 personal best: ${LEG}`);
    expect(screen.getByTestId('month-review-trend').props.accessibilityLabel).toMatch(/^Trend: down \d+(\.\d)? kilograms?$/);
    expect(screen.queryByText(/streak|best month|last month|0 /i)).toBeNull();
  });

  it('with Show both on, the trend is shown with both units and heard without brackets (QA 2 on #904)', async () => {
    seedNovember(db);
    Storage.setItemSync(SHOW_BOTH_KEY, '1');
    resetShowBothCache();
    try {
      await wrap(<MonthReviewTop db={db} today="2026-12-03" startDate="2026-09-01" units="metric" />);
      const trend = screen.getByTestId('month-review-trend');
      expect(trend).toHaveTextContent(/Trend: down \d\.\d kg \(\d\.\d lb\)$/);
      expect(trend.props.accessibilityLabel).not.toMatch(/[()]/);
    } finally {
      Storage.removeItemSync(SHOW_BOTH_KEY);
      resetShowBothCache();
    }
  });

  it('the trend line follows the eating-disorder setting as the weight views on Progress do: it stays (#601; Security on #684)', async () => {
    // The setting (profile.md eatingDisorderSafe, food-ideas.md Q2) hides food suggestions only:
    // the taste profile, better-order cards and fasting lines. Progress's weight views keep
    // showing, so the month's trend line does too. If the setting ever hides weight views, hide
    // this line with them.
    const before = useProfile.getState().profile;
    useProfile.setState({ profile: { ...(before ?? {}), eatingDisorderSafe: true } as never });
    try {
      expect(foodIdeasHidden(useProfile.getState().profile)).toBe(true);
      seedNovember(db);
      await wrap(<MonthReviewTop db={db} today="2026-12-03" startDate="2026-09-01" units="metric" />);
      expect(screen.getByTestId('month-review-trend').props.accessibilityLabel).toMatch(/^Trend: down \d+(\.\d)? kilograms?$/);
    } finally {
      useProfile.setState({ profile: before });
    }
  });

  it('gold only on the personal-best icon (spec §15; QA 2 on #684)', async () => {
    seedNovember(db);
    await wrap(<MonthReviewTop db={db} today="2026-12-03" startDate="2026-09-01" units="metric" />);
    const icon = (line: string, glyph: string) => within(screen.getByTestId(`month-review-${line}`)).getByText(glyph, { includeHiddenElements: true });
    expect(icon('bests', 'emoji_events')).toHaveStyle({ color: tokens.dark.gold });
    expect(icon('workouts', 'fitness_center')).toHaveStyle({ color: tokens.dark.muted });
    expect(icon('trend', 'trending_down')).toHaveStyle({ color: tokens.dark.muted });
  });

  it('Dismiss hides it for that month and remembers it on this phone', async () => {
    seedNovember(db);
    await wrap(<MonthReviewTop db={db} today="2026-12-03" startDate="2026-09-01" units="metric" />);
    await fireEvent.press(screen.getByRole('button', { name: 'Dismiss November in review' }));
    expect(screen.queryByTestId('month-review-top')).toBeNull();
    expect(JSON.parse(Storage.getItemSync(MONTH_REVIEW_DISMISSED_KEY)!)).toEqual(['2026-11']);
  });

  it('once dismissed, it stays hidden for the rest of the week', async () => {
    seedNovember(db);
    dismissMonthReview('2026-11');
    await wrap(<MonthReviewTop db={db} today="2026-12-05" startDate="2026-09-01" units="metric" />);
    expect(screen.queryByTestId('month-review-top')).toBeNull();
  });

  it('none after day 7', async () => {
    seedNovember(db);
    await wrap(<MonthReviewTop db={db} today="2026-12-08" startDate="2026-09-01" units="metric" />);
    expect(screen.queryByTestId('month-review-top')).toBeNull();
  });

  it('none for a month before the start date', async () => {
    seedNovember(db);
    await wrap(<MonthReviewTop db={db} today="2026-12-03" startDate="2026-12-01" units="metric" />);
    expect(screen.queryByTestId('month-review-top')).toBeNull();
  });

  it('none for a month with nothing logged', async () => {
    seedNovember(db);
    await wrap(<MonthReviewTop db={db} today="2026-10-02" startDate="2026-09-01" units="metric" />);
    expect(screen.queryByTestId('month-review-top')).toBeNull();
  });

  it('a session dated after the month never counts toward its bests', async () => {
    gym(db, '2026-11-02', [set('leg-press', 100)]);
    gym(db, '2026-12-02', [set('leg-press', 150)]); // a best, but in December
    await wrap(<MonthReviewTop db={db} today="2026-12-03" startDate="2026-09-01" units="metric" />);
    expect(screen.queryByTestId('month-review-bests')).toBeNull();
    expect(screen.getByTestId('month-review-workouts')).toHaveProp('accessibilityLabel', 'Workouts on 1 day');
  });
});

it('the trend reads weigh-ins from before the month, so its change starts where it stood going in (QA 2 on #684)', () => {
  seedNovember(db);
  const live = [
    { localDate: '2026-10-25', weightKg: 80 },
    { localDate: '2026-11-05', weightKg: 79.6 },
    { localDate: '2026-11-15', weightKg: 79.4 },
    { localDate: '2026-11-28', weightKg: 79.0 },
  ];
  const t = emaTrend(live);
  const change = monthReviewOf(db, '2026-11', '2026-12-03', '2026-09-01').trendChangeKg;
  expect(change).toBeCloseTo(t[t.length - 1].trendKg - t[0].trendKg, 6);
  // From the October point (80), not November's first trend point
  expect(change).not.toBeCloseTo(t[t.length - 1].trendKg - t[1].trendKg, 3);
});

it('a day with two weigh-ins uses the shared pick, as get_month_review does: a manual entry, then the earliest (#961)', () => {
  const add = (localDate: string, time: string, weightKg: number, source: string) =>
    db.insert(weightEntries).values({ clientId: id(), updatedAt: T, measuredAt: `${localDate}T${time}:00.000Z`, localDate, weightKg, source } as never).run();
  add('2026-10-25', '07:00', 66, 'manual');
  add('2026-11-05', '07:00', 65.6, 'manual');
  add('2026-11-15', '06:30', 70, 'health_connect'); // an import first thing: the manual one wins
  add('2026-11-15', '08:00', 65.4, 'manual');
  add('2026-11-28', '07:00', 65.0, 'manual');
  add('2026-11-28', '21:00', 66.2, 'manual'); // a second manual one later: the earlier wins
  const picked = [
    { localDate: '2026-10-25', weightKg: 66 },
    { localDate: '2026-11-05', weightKg: 65.6 },
    { localDate: '2026-11-15', weightKg: 65.4 },
    { localDate: '2026-11-28', weightKg: 65.0 },
  ];
  const t = emaTrend(picked);
  expect(monthReviewOf(db, '2026-11', '2026-12-03', '2026-09-01').trendChangeKg).toBeCloseTo(t[t.length - 1].trendKg - t[0].trendKg, 6);
});

describe('the row under the calendar', () => {
  it('"Month in review" for the month shown: closed until tapped, then its lines; it follows the calendar’s month', async () => {
    seedNovember(db);
    await wrap(<ConsistencyCard db={db} today="2026-12-10" startDate="2026-09-01" units="metric" />);
    // December has nothing yet: no row
    expect(screen.queryByTestId('month-review-row')).toBeNull();
    await fireEvent.press(screen.getByTestId('consistency-prev'));
    const row = screen.getByRole('button', { name: 'November in review' });
    expect(row).toHaveProp('accessibilityState', { expanded: false });
    expect(screen.queryByTestId('month-review-workouts')).toBeNull();
    await fireEvent.press(row);
    expect(screen.getByRole('button', { name: 'November in review' })).toHaveProp('accessibilityState', { expanded: true });
    expect(screen.getByTestId('month-review-workouts')).toHaveProp('accessibilityLabel', 'Workouts on 3 days');
    // Another month starts closed
    await fireEvent.press(screen.getByTestId('consistency-prev'));
    expect(screen.getByRole('button', { name: 'October in review' })).toHaveProp('accessibilityState', { expanded: false });
  });
});

// Last in the file: the wipe touches other features' state, and nothing renders after it
it('an account wipe forgets the dismissals (they were that account’s)', () => {
  dismissMonthReview('2026-11');
  expect(isMonthReviewDismissed('2026-11')).toBe(true);
  clearAccountDeviceState();
  expect(isMonthReviewDismissed('2026-11')).toBe(false);
  expect(Storage.getItemSync(MONTH_REVIEW_DISMISSED_KEY)).toBeNull();
});
