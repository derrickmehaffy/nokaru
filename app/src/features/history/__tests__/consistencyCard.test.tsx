/**
 * The consistency calendar card (design 2026-12-02): marks from each source (live rows only), the
 * start date and the future blank, month navigation limits, a day opens History (today opens Today),
 * numerals capped at 1.5× for the cover at 2×, and TalkBack labels.
 */
import { fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import type { Db } from '@/data/db';
import { setDbChangeSource } from '@/data/live';
import { dayOffs, mealEntries } from '@/data/schema';
import { activitySessions } from '@/features/activity/schema';
import { checkIns } from '@/features/checkin/schema';
import { workoutSessions } from '@/features/gym/schema';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { ConsistencyCard } from '../ConsistencyCard';
import { monthMarks } from '../queries';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush, back: jest.fn(), canGoBack: () => true }) }));

const T = '2026-12-01T12:00:00.000Z';
let n = 0;
const id = () => `c${++n}`;
function seed(db: Db) {
  const gym = (localDate: string, deletedAt: string | null = null) =>
    db.insert(workoutSessions).values({ clientId: id(), updatedAt: T, deletedAt, localDate, startedAt: `${localDate}T17:00:00.000Z`, sequenceNo: 1, planWeek: 1, sets: [], cardio: [] } as never).run();
  const walk = (localDate: string) =>
    db
      .insert(activitySessions)
      .values({ clientId: id(), updatedAt: T, localDate, type: 'walk', startedAt: `${localDate}T08:00:00.000Z`, endedAt: `${localDate}T08:30:00.000Z`, movingSeconds: 1800, pauses: [], source: 'health_connect' } as never)
      .run();
  const meal = (localDate: string, deletedAt: string | null = null) =>
    db.insert(mealEntries).values({ clientId: id(), updatedAt: T, deletedAt, eatenAt: `${localDate}T12:00:00.000Z`, localDate, slot: 'lunch', description: 'Soup', source: 'manual' } as never).run();
  gym('2026-12-01');
  gym('2026-12-02', T); // deleted: no mark
  walk('2026-12-01');
  meal('2026-12-01');
  meal('2026-12-02', T); // deleted
  db.insert(checkIns).values({ clientId: id(), updatedAt: T, weekOf: '2026-11-30', weekNo: 1 } as never).run();
  db.insert(dayOffs).values({ clientId: id(), updatedAt: T, localDate: '2026-12-02' } as never).run();
}

const renderIt = (db: Db, today = '2026-12-03', startDate: string | null = '2026-11-28') =>
  render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
      <ThemeProvider>
        <ConsistencyCard db={db} today={today} startDate={startDate} units="metric" />
      </ThemeProvider>
    </SafeAreaProvider>,
  );

function newDb(): Db {
  const db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  return db;
}
beforeEach(() => mockPush.mockClear());
afterEach(() => setDbChangeSource(null));

it('the query: each source, live rows only, check-ins by their Monday', () => {
  const db = newDb();
  seed(db);
  const m = monthMarks(db, '2026-11-01', '2026-12-31');
  expect([...m.workouts]).toEqual(['2026-12-01']);
  expect([...m.activities]).toEqual(['2026-12-01']);
  expect([...m.food]).toEqual(['2026-12-01']);
  expect([...m.checkIns]).toEqual(['2026-11-30']);
  expect([...m.dayOffs]).toEqual(['2026-12-02']);
});

it('days speak what happened; blanks before the start and in the future; one fact line', async () => {
  const db = newDb();
  seed(db);
  await renderIt(db);
  expect(screen.getByRole('header', { name: 'This month' })).toBeOnTheScreen();
  expect(screen.getByTestId('consistency-day-2026-12-01')).toHaveProp('accessibilityLabel', 'Tuesday, December 1: workout, activity, food logged');
  expect(screen.getByTestId('consistency-day-2026-12-02')).toHaveProp('accessibilityLabel', 'Wednesday, December 2: day off');
  expect(screen.getByTestId('consistency-day-2026-12-03')).toHaveProp('accessibilityLabel', 'Thursday, December 3');
  expect(screen.queryByTestId('consistency-day-2026-12-04')).toBeNull(); // the future is blank
  expect(screen.getByTestId('consistency-fact')).toHaveTextContent('December: workouts on 1 day · food logged on 1 day');
});

it('months: from the start month to now, the ends disabled; November shows its check-in', async () => {
  const db = newDb();
  seed(db);
  await renderIt(db);
  expect(screen.getByRole('button', { name: 'Next month' })).toBeDisabled();
  await fireEvent.press(screen.getByRole('button', { name: 'Previous month' }));
  expect(screen.getByRole('header', { name: 'November 2026' })).toBeOnTheScreen();
  expect(screen.getByTestId('consistency-day-2026-11-30')).toHaveProp('accessibilityLabel', 'Monday, November 30: check-in');
  expect(screen.queryByTestId('consistency-day-2026-11-27')).toBeNull(); // before the start date
  expect(screen.getByRole('button', { name: 'Previous month' })).toBeDisabled();
});

it('a day opens History; today opens Today', async () => {
  const db = newDb();
  seed(db);
  await renderIt(db);
  await fireEvent.press(screen.getByTestId('consistency-day-2026-12-01'));
  expect(mockPush).toHaveBeenLastCalledWith('/history/2026-12-01');
  await fireEvent.press(screen.getByTestId('consistency-day-2026-12-03'));
  expect(mockPush).toHaveBeenLastCalledWith('/');
});

it('cover at 2×: day numerals are capped at 1.5×; cells are at least 48 dp', async () => {
  const db = newDb();
  await renderIt(db);
  const day = screen.getByTestId('consistency-day-2026-12-01');
  const numeral = screen.getAllByText('1').find((n) => n.props.maxFontSizeMultiplier === 1.5);
  expect(numeral).toBeTruthy();
  const style = Array.isArray(day.props.style) ? Object.assign({}, ...day.props.style.flat().filter(Boolean)) : day.props.style;
  expect(style.minHeight).toBeGreaterThanOrEqual(48);
  expect(screen.queryByTestId('consistency-fact')).toBeNull(); // nothing to say: no line
});
