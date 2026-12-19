/**
 * Recent workouts on Move (owner request 2026-12-07): the last 7 workouts of every kind, newest
 * first. Gym sessions (plan, repeat, bonus walk) open their review; ad-hoc workouts (Nokaru's own and
 * Health Connect imports) list beside them. Deleted ones never show, and with none there's nothing,
 * no label and no empty card. "See all in History" opens History.
 */
import { sql } from 'drizzle-orm';
import { StyleSheet } from 'react-native';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { activityRecentRow, recentWorkouts } from '@/features/activity/recent';
import { activitySessions, type ActivitySessionRow } from '@/features/activity/schema';
import { useProfile } from '@/state/profile';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { saveSession } from '../data';
import { MoveSummary } from '../MoveSummary';
import type { WorkoutSet } from '../schema';

const T = '2026-12-06T20:00:00.000Z';
const UUID = (n: number) => `c2000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const set = (setIndex: number): WorkoutSet => ({ exerciseId: 'leg-press', setIndex, warmup: false, weight: 90, unit: 'lb', reps: 10, done: true });

let db: Db;
beforeEach(() => {
  setClock(() => Date.parse(T));
  db = createDb('memory');
});
afterEach(() => {
  setClock(null);
  useProfile.setState({ profile: null });
});

/** A plan session on `day` at 18:00 for 40 min, with `n` done sets. */
function gym(n: number, day: string, sets = 3) {
  return saveSession(db, {
    clientId: UUID(n),
    localDate: day,
    startedAt: `${day}T18:00:00.000Z`,
    endedAt: `${day}T18:40:00.000Z`,
    sequenceNo: n,
    sets: Array.from({ length: sets }, (_, i) => set(i)),
    cardio: [],
    gymId: null,
  });
}
/** An ad-hoc workout on `day` at `hour`:00Z. */
function activity(n: number, day: string, hour: number, o: Partial<ActivitySessionRow> = {}) {
  const start = `${day}T${String(hour).padStart(2, '0')}:00:00.000Z`;
  db.insert(activitySessions)
    .values({
      clientId: UUID(100 + n),
      updatedAt: T,
      localDate: day,
      type: 'run',
      startedAt: start,
      endedAt: `${day}T${String(hour).padStart(2, '0')}:32:00.000Z`,
      movingSeconds: 32 * 60,
      pauses: [],
      distanceM: 4989,
      source: 'nokaru',
      ...o,
    } as never)
    .run();
  return UUID(100 + n);
}

const renderMove = (props: Partial<Parameters<typeof MoveSummary>[0]> = {}) =>
  render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
      <ThemeProvider>
        <MoveSummary db={db} onStart={() => undefined} {...props} />
      </ThemeProvider>
    </SafeAreaProvider>,
  );
const rowTexts = () => screen.queryAllByTestId(/^move-recent-(row|activity)$/).map((r) => String(r.props.accessibilityLabel));

describe('recentWorkouts', () => {
  it('mixes gym sessions and ad-hoc workouts, newest first, at most 7', () => {
    gym(1, '2026-11-30');
    activity(1, '2026-12-01', 8);
    gym(2, '2026-12-02');
    activity(2, '2026-12-03', 7, { type: 'walk', source: 'health_connect', hcOrigin: 'com.example.watch' });
    gym(3, '2026-12-04');
    activity(3, '2026-12-05', 9, { type: 'ride' });
    gym(4, '2026-12-05');
    activity(4, '2026-12-06', 6);
    const got = recentWorkouts(db).map((w) => `${w.kind}:${w.row.localDate}`);
    expect(got).toEqual([
      'activity:2026-12-06',
      'gym:2026-12-05',
      'activity:2026-12-05',
      'gym:2026-12-04',
      'activity:2026-12-03',
      'gym:2026-12-02',
      'activity:2026-12-01',
    ]);
  });

  it('leaves out deleted sessions and workouts of both kinds', () => {
    gym(1, '2026-12-01');
    gym(2, '2026-12-02');
    activity(1, '2026-12-03', 8);
    activity(2, '2026-12-04', 8, { deletedAt: T });
    // A tombstoned gym session (deleted here or elsewhere and pulled)
    db.run(sql`update workout_sessions set deletedAt = ${T} where clientId = ${UUID(2)}`);
    expect(recentWorkouts(db).map((w) => w.row.clientId)).toEqual([UUID(101), UUID(1)]);
  });

  it('leaves out a gym session still in progress (it is the Move card\'s Resume)', () => {
    gym(1, '2026-12-01');
    saveSession(db, { clientId: UUID(2), localDate: '2026-12-06', startedAt: '2026-12-06T18:00:00.000Z', endedAt: null, sequenceNo: 2, sets: [set(0)], cardio: [], gymId: null } as never);
    expect(recentWorkouts(db).map((w) => w.row.clientId)).toEqual([UUID(1)]);
  });

  it('"Run · Dec 3 · 32 min · 3.10 mi"; km in metric; no distance, no number', () => {
    const r = { type: 'run', localDate: '2026-12-03', movingSeconds: 32 * 60, distanceM: 4989 } as ActivitySessionRow;
    expect(activityRecentRow(r, 'imperial')).toBe('Run · Dec 3 · 32 min · 3.10 mi');
    expect(activityRecentRow(r, 'metric')).toBe('Run · Dec 3 · 32 min · 4.99 km');
    expect(activityRecentRow({ ...r, type: 'yoga', distanceM: null }, 'imperial')).toBe('Yoga · Dec 3 · 32 min');
  });
});

describe('on Move', () => {
  it('with no workouts: no label, no rows, no See all', async () => {
    await renderMove({ onOpenSession: jest.fn(), onSeeAll: jest.fn() });
    expect(screen.queryByText('Recent workouts')).toBeNull();
    expect(rowTexts()).toEqual([]);
    expect(screen.queryByTestId('move-recent-all')).toBeNull();
  });

  it('lists both kinds as one line each, with the duration and the key number', async () => {
    gym(1, '2026-12-02', 12);
    activity(1, '2026-12-03', 8);
    activity(2, '2026-12-04', 7, { type: 'walk', distanceM: null });
    await renderMove();
    expect(screen.getByText('Recent workouts')).toBeOnTheScreen();
    expect(rowTexts()).toEqual(['Walk · Dec 4 · 32 minutes', 'Run · Dec 3 · 32 minutes · 3.1 miles', 'Full body · Week 1 · Dec 2 · 40 minutes · 12 sets']);
  });

  it('a gym row is a 56 dp button that opens its review', async () => {
    gym(1, '2026-12-02');
    const onOpenSession = jest.fn();
    await renderMove({ onOpenSession });
    const row = screen.getByTestId('move-recent-row');
    expect(row.props.accessibilityRole).toBe('button');
    expect(row.props.accessibilityHint).toBe('Opens its summary');
    expect(StyleSheet.flatten(row.props.style).minHeight).toBeGreaterThanOrEqual(56);
    expect(within(row).getByText('chevron_right', { includeHiddenElements: true })).toBeOnTheScreen();
    await fireEvent.press(row);
    expect(onOpenSession).toHaveBeenCalledWith(UUID(1));
  });

  it("without the host's summary, an activity row is one plain screen-reader stop", async () => {
    activity(1, '2026-12-03', 8);
    await renderMove();
    const row = screen.getByTestId('move-recent-activity');
    expect(row.props.accessibilityRole).toBeUndefined();
    expect(row.props.accessible).toBe(true);
    expect(within(row).queryByText('chevron_right', { includeHiddenElements: true })).toBeNull();
  });

  it("with the host's summary, an activity row is a button that opens it", async () => {
    const id = activity(1, '2026-12-03', 8);
    const onOpenActivity = jest.fn();
    await renderMove({ onOpenActivity });
    const row = screen.getByTestId('move-recent-activity');
    expect(row.props.accessibilityRole).toBe('button');
    await fireEvent.press(row);
    expect(onOpenActivity).toHaveBeenCalledWith(id);
  });

  it('See all in History opens History', async () => {
    gym(1, '2026-12-02');
    const onSeeAll = jest.fn();
    await renderMove({ onSeeAll });
    const link = screen.getByTestId('move-recent-all');
    expect(link).toHaveTextContent('See all in History');
    expect(link.props.accessibilityRole).toBe('link');
    await fireEvent.press(link);
    expect(onSeeAll).toHaveBeenCalledTimes(1);
  });

  it('shows 7 of 9, newest first', async () => {
    for (let i = 1; i <= 9; i++) gym(i, `2026-11-${String(20 + i).padStart(2, '0')}`);
    await renderMove();
    const rows = screen.getAllByTestId('move-recent-row');
    expect(rows).toHaveLength(7);
    expect(rows[0].props.accessibilityLabel).toMatch(/^Full body · Week 3 · Nov 29 · /);
    expect(rows[6].props.accessibilityLabel).toMatch(/^Full body · Week 1 · Nov 23 · /);
  });
});
