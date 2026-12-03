/**
 * Progress › "Week by week" (P13): hidden without the server's sessionEffort; each week's minutes by
 * kind and effort from the device's gym sessions and activities (live, finished); the comparison
 * with the user's own last four weeks; TalkBack labels per week.
 */
import { render, screen } from '@testing-library/react-native';

import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import type { Db } from '@/data/db';
import { setDbChangeSource } from '@/data/live';
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { workoutSessions } from '@/features/gym/schema';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { EffortWeeks } from '../EffortWeeks';
import { activitySessions } from '../schema';

const T = '2026-12-01T12:00:00.000Z';
let n = 0;
const id = () => `e${++n}`;
function gym(db: Db, localDate: string, minutes: number, effort: number | null, over: Record<string, unknown> = {}) {
  const start = Date.parse(`${localDate}T17:00:00.000Z`);
  db.insert(workoutSessions)
    .values({ clientId: id(), updatedAt: T, localDate, startedAt: new Date(start).toISOString(), endedAt: new Date(start + minutes * 60_000).toISOString(), sequenceNo: n, planWeek: 1, sets: [], cardio: [], effort, ...over } as never)
    .run();
}
function act(db: Db, localDate: string, type: string, minutes: number, effort: number | null, feel: string | null = null) {
  db.insert(activitySessions)
    .values({ clientId: id(), updatedAt: T, localDate, type, startedAt: `${localDate}T08:00:00.000Z`, endedAt: `${localDate}T09:00:00.000Z`, movingSeconds: minutes * 60, pauses: [], source: 'nokaru', effort, feel } as never)
    .run();
}

let db: Db;
beforeEach(() => {
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
});
afterEach(() => {
  setDbChangeSource(null);
  resetAppConfig();
});
const renderIt = () =>
  render(
    <ThemeProvider>
      <EffortWeeks db={db} today="2026-12-03" />
    </ThemeProvider>,
  );

it('hidden while the server does not announce sessionEffort', async () => {
  gym(db, '2026-12-01', 50, 7);
  await renderIt();
  expect(screen.queryByTestId('effort-weeks')).toBeNull();
});

it('each week: minutes by kind and effort; unfinished or deleted sessions never count', async () => {
  useAppConfig.setState({ sessionEffort: true });
  gym(db, '2026-12-01', 50, 7);
  gym(db, '2026-12-02', 40, 9, { endedAt: null }); // still running
  gym(db, '2026-12-02', 40, 9, { deletedAt: T });
  act(db, '2026-12-02', 'walk', 30, null);
  act(db, '2026-12-03', 'run', 20, null, 'ok');
  await renderIt();
  expect(screen.getByTestId('effort-week-2026-11-30')).toHaveProp('accessibilityLabel', 'Week of Nov 30: strength 50 min, cardio 20 min, easy movement 30 min, effort 450');
  expect(screen.getByTestId('effort-week-2026-11-23')).toHaveProp('accessibilityLabel', 'Week of Nov 23: no workouts');
  expect(screen.getByRole('header', { name: 'Week by week' })).toBeOnTheScreen(); // six weeks, not "This week" (QA 2)
  expect(screen.queryByTestId('effort-vs')).toBeNull(); // not enough rated weeks yet
});

it('last week against your own four weeks before it', async () => {
  useAppConfig.setState({ sessionEffort: true });
  for (const d of ['2026-10-27', '2026-11-03', '2026-11-10', '2026-11-17']) gym(db, d, 50, 5); // 250 each
  gym(db, '2026-11-24', 50, 9); // 450: heavier than 250
  await renderIt();
  expect(screen.getByTestId('effort-vs')).toHaveTextContent('Last week was heavier than your usual week');
});
