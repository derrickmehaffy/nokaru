/**
 * Personal bests (History rows and the session review): a session's done working set beats every
 * earlier session's sets for that exercise on weight × reps, compared in kg. Loaded moves only; a
 * swap is its own exercise; the first session of an exercise and a tie are never a best.
 */
import { Stack } from 'expo-router';
import { renderRouter, screen } from 'expo-router/testing-library';
import type { Profile } from '@nokaru/shared';

import HistoryDayRoute from '@/app/history/[date]';
import SessionReviewRoute from '@/app/history/session/[clientId]';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { useProfile } from '@/state/profile';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { saveSession } from '../data';
import { personalBests } from '../personalBest';
import type { WorkoutSet } from '../schema';

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));

const set = (exerciseId: string, setIndex: number, o: Partial<WorkoutSet> = {}): WorkoutSet => ({
  exerciseId,
  setIndex,
  warmup: false,
  weight: 100,
  unit: 'lb',
  reps: 10,
  done: true,
  ...o,
});
const row = (i: number, sets: WorkoutSet[]) => ({ clientId: `s${i}`, startedAt: `2026-11-0${i}T18:00:00.000Z`, sequenceNo: i, sets });
const pbOf = (rows: ReturnType<typeof row>[]) => Object.fromEntries([...personalBests(rows)].map(([k, v]) => [k, [...v].sort()]));

describe('personalBests', () => {
  it('a higher weight × reps than every earlier session is a best; the first session and a tie are not', () => {
    expect(
      pbOf([
        row(1, [set('leg-press', 1, { weight: 100, reps: 10 })]), // first: nothing to beat
        row(2, [set('leg-press', 1, { weight: 100, reps: 10 })]), // a tie
        row(3, [set('leg-press', 1, { weight: 90, reps: 12 })]), // 1080 > 1000
        row(4, [set('leg-press', 1, { weight: 110, reps: 9 })]), // 990: below the best so far
      ]),
    ).toEqual({ s3: ['leg-press'] });
  });

  it('warm-ups and sets not done never count; units compare in kg', () => {
    expect(
      pbOf([
        row(1, [set('leg-press', 1, { weight: 50, unit: 'kg', reps: 10 })]), // 500 kg·reps
        row(2, [set('leg-press', 0, { warmup: true, weight: 300 }), set('leg-press', 1, { weight: 200, done: false, reps: null })]),
        row(3, [set('leg-press', 1, { weight: 100, unit: 'lb', reps: 10 })]), // 45.4 kg × 10 = 454: not a best
        row(4, [set('leg-press', 1, { weight: 120, unit: 'lb', reps: 10 })]), // 544
      ]),
    ).toEqual({ s4: ['leg-press'] });
  });

  it('a swap is its own exercise; bodyweight, band and assisted moves never get one', () => {
    expect(
      pbOf([
        row(1, [set('leg-press', 1), set('leg-press', 2, { swapId: 'goblet-squat', weight: 30 }), set('chest-press', 1, { swapId: 'incline-pushup', weight: 0, reps: 8 })]),
        row(2, [set('leg-press', 1, { swapId: 'goblet-squat', weight: 35 }), set('chest-press', 1, { swapId: 'incline-pushup', weight: 0, reps: 12 }), set('lat-pulldown', 1, { swapId: 'assisted-pullup', weight: 20 })]),
        row(3, [set('lat-pulldown', 1, { swapId: 'assisted-pullup', weight: 60 })]),
      ]),
    ).toEqual({ s2: ['goblet-squat'] });
  });
});

let db: Db;
const DAY = '2026-11-25';
const save = (i: number, localDate: string, sets: WorkoutSet[]) =>
  saveSession(db, {
    clientId: `e1000000-0000-4000-8000-00000000000${i}`,
    localDate,
    startedAt: `${localDate}T18:00:00.000Z`,
    endedAt: `${localDate}T18:45:00.000Z`,
    sequenceNo: i,
    sets,
    cardio: [],
    gymId: null,
  });
const routes = {
  _layout: () => (
    <ThemeProvider>
      <DbProvider db={db}>
        <Stack screenOptions={{ headerShown: false }} />
      </DbProvider>
    </ThemeProvider>
  ),
  'history/[date]': HistoryDayRoute,
  'history/session/[clientId]': SessionReviewRoute,
};

beforeEach(() => {
  setClock(() => Date.parse('2026-11-28T18:00:00.000Z'));
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  useProfile.setState({ profile: { timezone: 'UTC', units: 'imperial', theme: 'dark' } as unknown as Profile });
  save(1, '2026-11-20', [set('leg-press', 1, { weight: 100 }), set('chest-press', 1, { weight: 60 })]);
  save(2, DAY, [set('leg-press', 1, { weight: 110 }), set('chest-press', 1, { weight: 60 })]);
});
afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
});

describe('the badge', () => {
  it("on the History row of a session with one, said aloud; not on the first session's", async () => {
    await renderRouter(routes, { initialUrl: `/history/${DAY}` });
    const row = await screen.findByTestId('history-session-e1000000-0000-4000-8000-000000000002');
    expect(screen.getByTestId('history-session-pb-e1000000-0000-4000-8000-000000000002')).toHaveTextContent(/Personal best/);
    expect(row.props.accessibilityLabel).toMatch(/, personal best$/);
  });

  it("not on the first session's row: nothing earlier to beat", async () => {
    await renderRouter(routes, { initialUrl: '/history/2026-11-20' });
    await screen.findByTestId('history-session-e1000000-0000-4000-8000-000000000001');
    expect(screen.queryByTestId(/^history-session-pb-/)).toBeNull();
  });

  it('in the review, on the exercise that set it only', async () => {
    await renderRouter(routes, { initialUrl: '/history/session/e1000000-0000-4000-8000-000000000002' });
    await screen.findByTestId('session-review');
    expect(screen.getByTestId('review-pb-leg-press')).toHaveTextContent(/Personal best/);
    expect(screen.getByTestId('review-pb-leg-press').props.accessibilityLabel).toBe('Personal best');
    expect(screen.queryByTestId('review-pb-chest-press')).toBeNull();
  });
});
