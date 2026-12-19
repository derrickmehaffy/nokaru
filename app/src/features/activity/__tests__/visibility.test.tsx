/**
 * Ad-hoc workouts where workouts already show (design goal 7): History's day rows and its workout
 * marker, Progress's active minutes (gym cardio plus moving time), never a deleted one.
 */
import { cleanup, render, screen } from '@testing-library/react-native';

import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { setDbChangeSource } from '@/data/live';
import { workoutSessions } from '@/features/gym/schema';
import { sessionDatesBetween } from '@/features/history/queries';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { ActiveProgress } from '../ActiveProgress';
import { ActivityRows, activityRowNote, activityRowText } from '../ActivityRows';
import { activeMinutesByDay } from '../minutes';
import { activitySessions, type ActivitySessionRow } from '../schema';

const ZEPP = 'com.huami.watch.hmwatchmanager';
const TZ = 'America/Los_Angeles';
type Insert = typeof activitySessions.$inferInsert;
const workout = (clientId: string, localDate: string, extra: Partial<Insert> = {}): Insert => ({
  clientId,
  updatedAt: '2026-12-01T20:00:00.000Z',
  localDate,
  type: 'run',
  startedAt: `${localDate}T17:41:00.000Z`,
  endedAt: `${localDate}T18:20:00.000Z`,
  movingSeconds: 32 * 60 + 10,
  pauses: [],
  source: 'nokaru',
  ...extra,
});
const gym = (clientId: string, localDate: string, minutes: number[], deletedAt: string | null = null) => ({
  clientId,
  updatedAt: '2026-12-01T20:00:00.000Z',
  deletedAt,
  localDate,
  startedAt: `${localDate}T15:00:00.000Z`,
  endedAt: `${localDate}T16:00:00.000Z`,
  sequenceNo: 1,
  planWeek: 1,
  sets: [],
  cardio: minutes.map((m) => ({ kind: 'finisher' as const, minutes: m, inclinePct: null, speed: null })),
});

let db = createMemoryDb();
beforeEach(() => {
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
});
afterEach(() => {
  // A no-op feed, never expo-sqlite's (a live query may still be subscribed until cleanup)
  cleanup();
  setDbChangeSource(() => () => undefined);
});

describe('active minutes by day', () => {
  it('gym cardio plus moving time, per day; deleted ones never count', () => {
    db.insert(workoutSessions).values([gym('g1', '2026-11-30', [10, 5]), gym('g2', '2026-12-01', [30], '2026-12-01T21:00:00.000Z')] as never).run();
    db.insert(activitySessions)
      .values([
        workout('a1', '2026-11-30', { movingSeconds: 20 * 60 }),
        workout('a2', '2026-12-01', { movingSeconds: 40 * 60 + 29 }),
        workout('a3', '2026-12-01', { deletedAt: '2026-12-01T21:00:00.000Z' }),
        workout('a4', '2026-11-20'),
      ])
      .run();
    expect([...activeMinutesByDay(db, '2026-11-30', '2026-12-01')]).toEqual([
      ['2026-11-30', 35],
      ['2026-12-01', 40],
    ]);
  });

  it("History's list marks a day that has only an ad-hoc workout as a workout day", () => {
    db.insert(activitySessions).values([workout('a1', '2026-11-29'), workout('a2', '2026-11-28', { deletedAt: '2026-11-30T00:00:00.000Z' })]).run();
    expect([...sessionDatesBetween(db, '2026-11-25', '2026-12-01')]).toEqual(['2026-11-29']);
  });
});

describe("History's day rows", () => {
  const row = (extra: Partial<ActivitySessionRow> = {}) => ({ ...workout('a', '2026-12-01'), documentId: null, deletedAt: null, distanceM: null, feel: null, notes: null, hcRecordId: null, hcOrigin: null, enrichment: null, timeZone: null, ...extra }) as ActivitySessionRow;

  it('type, start time in the profile zone, moving minutes and distance in the user’s unit', () => {
    expect(activityRowText(row({ distanceM: 5000 }), TZ, 'imperial')).toBe('Run · 9:41 AM · 32 min · 3.11 mi');
    expect(activityRowText(row({ distanceM: 5000 }), TZ, 'metric')).toBe('Run · 9:41 AM · 32 min · 5.00 km');
    expect(activityRowText(row(), TZ, 'imperial')).toBe('Run · 9:41 AM · 32 min');
  });

  it('an imported or merged one names its app; else how it felt', () => {
    expect(activityRowNote(row({ source: 'health_connect', hcOrigin: ZEPP }))).toBe('from Zepp');
    expect(activityRowNote(row({ hcOrigin: 'com.example.trailrunner', feel: 'hard' }))).toBe('from Trailrunner');
    expect(activityRowNote(row({ feel: 'easy' }))).toBe('Felt easy');
    expect(activityRowNote(row())).toBeNull();
    // Session effort (P13): shown when rated, after the minutes
    expect(activityRowText(row({ effort: 7 }), 'UTC', 'imperial')).toContain(' min · Effort 7');
    expect(activityRowText(row(), 'UTC', 'imperial')).not.toContain('Effort');
  });

  it("shows the day's live workouts in order", async () => {
    db.insert(activitySessions)
      .values([
        workout('late', '2026-12-01', { type: 'walk', startedAt: '2026-12-01T23:05:00.000Z' }),
        workout('early', '2026-12-01', { source: 'health_connect', hcRecordId: 'r1', hcOrigin: ZEPP }),
        workout('gone', '2026-12-01', { deletedAt: '2026-12-01T23:59:00.000Z' }),
      ])
      .run();
    await render(
      <ThemeProvider>
        <ActivityRows db={db} date="2026-12-01" tz={TZ} />
      </ThemeProvider>,
    );
    expect(screen.getAllByTestId(/^history-activity-/).map((n) => n.props.testID)).toEqual(['history-activity-early', 'history-activity-late']);
    expect(screen.getByLabelText('Run · 9:41 AM · 32 minutes, from Zepp')).toBeOnTheScreen();
    expect(screen.getByText('Walk · 3:05 PM · 32 min')).toBeOnTheScreen();
  });

  it('nothing on a day without', async () => {
    db.insert(activitySessions).values([workout('other', '2026-12-01')]).run();
    await render(
      <ThemeProvider>
        <ActivityRows db={db} date="2026-11-30" tz={TZ} />
      </ThemeProvider>,
    );
    expect(screen.queryByTestId(/^history-activity-/)).toBeNull();
  });
});

describe('Progress › Active minutes', () => {
  it("totals the last 7 days with the average a day", async () => {
    db.insert(activitySessions).values([workout('a1', '2026-11-30', { movingSeconds: 30 * 60 }), workout('a2', '2026-12-01', { movingSeconds: 40 * 60 })]).run();
    await render(
      <ThemeProvider>
        <ActiveProgress db={db} today="2026-12-01" start="2026-10-01" />
      </ThemeProvider>,
    );
    expect(screen.getByTestId('active-progress-total')).toHaveTextContent('70 min · avg 10 a day');
  });

  it('says so when the range has none', async () => {
    await render(
      <ThemeProvider>
        <ActiveProgress db={db} today="2026-12-01" start="2026-10-01" />
      </ThemeProvider>,
    );
    expect(screen.getByTestId('active-progress-total')).toHaveTextContent('No workouts in this range yet.');
  });
});
