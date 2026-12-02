/**
 * The Today/Move entry row re-reads the workout draft on each refresh (focus). Today stays mounted
 * under the workout screen, and a bare read in render was cached (React Compiler), so it kept
 * "Start a workout" during a workout (found on the device for #343).
 */
import { act, cleanup, render, screen } from '@testing-library/react-native';

import { setClock } from '@/data/clock';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { setDbChangeSource } from '@/data/live';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { useProfile } from '@/state/profile';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { StartWorkoutRow } from '../StartWorkoutRow';
import { activitySessions } from '../schema';
import { clearActivityDraft, saveActivityDraft, start } from '../timer';

jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }));

const CID = '7f0b6c1e-3a2d-4c5e-8f9a-0b1c2d3e4f50';
let mockDb = createMemoryDb();
jest.mock('@/data/DbProvider', () => ({ useDb: () => mockDb }));
const row = (refreshKey: unknown) => (
  <ThemeProvider>
    <StartWorkoutRow refreshKey={refreshKey} />
  </ThemeProvider>
);

beforeEach(() => {
  mockDb = createMemoryDb();
  setDbChangeSource(memoryChangeSource(mockDb));
  clearActivityDraft();
  useAppConfig.setState({ activities: true });
});
afterEach(() => {
  // A no-op feed, never expo-sqlite's (a live query may still be subscribed until cleanup)
  cleanup();
  setDbChangeSource(() => () => undefined);
  clearActivityDraft();
  useAppConfig.setState({ activities: false });
});

it('hidden while the server does not announce activities', async () => {
  useAppConfig.setState({ activities: false });
  await render(row(true));
  expect(screen.queryByTestId('start-workout')).toBeNull();
});

it('a workout started while the row stayed mounted shows once the screen is focused again', async () => {
  const view = await render(row(true));
  expect(screen.getByText('Start a workout')).toBeOnTheScreen();
  // Today loses focus to the workout screen; a walk starts there
  await view.rerender(row(false));
  saveActivityDraft(start('walk', CID, Date.parse('2026-12-02T15:00:00.000Z')));
  // Back on Today
  await view.rerender(row(true));
  expect(screen.getByText('Workout in progress · Walk')).toBeOnTheScreen();
  // Saved or discarded there: back to the plain row
  await view.rerender(row(false));
  clearActivityDraft();
  await act(async () => view.rerender(row(true)));
  expect(screen.getByText('Start a workout')).toBeOnTheScreen();
});

it("today's workouts so far show under Start a workout", async () => {
  setClock(() => Date.now());
  const today = new Date();
  const localDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const base = { updatedAt: '2026-12-01T18:00:00.000Z', localDate, startedAt: '2026-12-01T17:00:00.000Z', endedAt: '2026-12-01T17:40:00.000Z', pauses: [], source: 'nokaru' as const };
  mockDb.insert(activitySessions)
    .values([
      { ...base, clientId: 'a', type: 'walk', movingSeconds: 32 * 60 },
      { ...base, clientId: 'b', type: 'run', movingSeconds: 20 * 60 },
      { ...base, clientId: 'c', type: 'ride', movingSeconds: 60 * 60, deletedAt: '2026-12-01T18:00:00.000Z' },
    ])
    .run();
  await render(row(true));
  expect(screen.getByText('Start a workout')).toBeOnTheScreen();
  expect(screen.getByText('Today: 2 workouts · 52 min')).toBeOnTheScreen();
  setClock(null);
});

it("short workouts: seconds are summed before rounding, as Progress does (QA on #348)", async () => {
  setClock(() => Date.now());
  const today = new Date();
  const localDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const base = { updatedAt: '2026-12-01T18:00:00.000Z', localDate, startedAt: '2026-12-01T17:00:00.000Z', endedAt: '2026-12-01T17:01:00.000Z', pauses: [], source: 'nokaru' as const, type: 'walk' as const };
  // 4 × 25 s = 100 s: 2 min (each rounded alone, 0 + 0 + 0 + 0)
  mockDb.insert(activitySessions).values(['a', 'b', 'c', 'd'].map((clientId) => ({ ...base, clientId, movingSeconds: 25 }))).run();
  await render(row(true));
  expect(screen.getByText('Today: 4 workouts · 2 min')).toBeOnTheScreen();
  setClock(null);
});


it("counts the profile's day, like Today's header, not the device's (QA 1, 1.5 pre-release)", async () => {
  // 10:30 UTC on Dec 1 is already Dec 2 for a profile in Kiritimati (UTC+14) and still Dec 1 (or Nov 30)
  // in every other zone, so the test holds whatever zone the machine running it is in
  setClock(() => Date.parse('2026-12-01T10:30:00.000Z'));
  useProfile.setState({ profile: { timezone: 'Pacific/Kiritimati' } as never });
  const base = { updatedAt: '2026-12-02T03:00:00.000Z', startedAt: '2026-12-01T17:00:00.000Z', endedAt: '2026-12-01T17:40:00.000Z', pauses: [], source: 'nokaru' as const, type: 'walk' as const, movingSeconds: 600 };
  mockDb.insert(activitySessions)
    .values([
      ...Array.from({ length: 10 }, (_, i) => ({ ...base, clientId: `d1-${i}`, localDate: '2026-12-01' })),
      { ...base, clientId: 'd2', localDate: '2026-12-02' },
    ])
    .run();
  await render(row(true));
  expect(screen.getByText('Today: 1 workout · 10 min')).toBeOnTheScreen();
  useProfile.setState({ profile: null });
  setClock(null);
});
