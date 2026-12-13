/**
 * Recent workouts on Move (#738) open their summaries through the real routes: a gym session's
 * review (/history/session/[clientId]), an ad-hoc workout's summary (/history/activity/[clientId],
 * #737), and See all opens History.
 */
import { Stack } from 'expo-router';
import { fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import Storage from 'expo-sqlite/kv-store';
import type { Profile } from '@nokaru/shared';

import TabsLayout from '@/app/(tabs)/_layout';
import Move from '@/app/(tabs)/move';
import ActivitySummaryRoute from '@/app/history/activity/[clientId]';
import HistoryRoute from '@/app/history/index';
import SessionReviewRoute from '@/app/history/session/[clientId]';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { activitySessions } from '@/features/activity/schema';
import { saveSession } from '@/features/gym/data';
import { DRAFT_KEY } from '@/features/gym/draft';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '@/features/gym/readiness';
import { useProfile } from '@/state/profile';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { SheetRoot } from '@/ui/AdaptiveSheet';

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));

const RUN = 'e1000000-0000-4000-8000-000000000001';
const GYM = 'e1000000-0000-4000-8000-000000000002';
const PROFILE = { timezone: 'America/Los_Angeles', units: 'imperial', theme: 'dark' } as unknown as Profile;

let db: Db;
function Root() {
  return (
    <ThemeProvider>
      <DbProvider db={db}>
        <SheetRoot>
          <Stack screenOptions={{ headerShown: false }} />
        </SheetRoot>
      </DbProvider>
    </ThemeProvider>
  );
}
const routes = {
  _layout: Root,
  '(tabs)/_layout': TabsLayout,
  '(tabs)/move': Move,
  'history/index': HistoryRoute,
  'history/session/[clientId]': SessionReviewRoute,
  'history/activity/[clientId]': ActivitySummaryRoute,
};

beforeEach(() => {
  setClock(() => Date.parse('2026-12-06T20:00:00.000Z'));
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  useProfile.setState({ profile: PROFILE });
  Storage.removeItemSync(DRAFT_KEY);
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-12-06', cleared: false, notes: { disease: false, joint: false } });
  db.insert(activitySessions)
    .values({
      clientId: RUN,
      updatedAt: '2026-12-06T18:00:00.000Z',
      localDate: '2026-12-06',
      type: 'run',
      startedAt: '2026-12-06T17:00:00.000Z',
      endedAt: '2026-12-06T17:32:00.000Z',
      movingSeconds: 32 * 60,
      pauses: [],
      distanceM: 4989,
      source: 'nokaru',
    } as never)
    .run();
  saveSession(db, {
    clientId: GYM,
    localDate: '2026-12-05',
    startedAt: '2026-12-05T18:00:00.000Z',
    endedAt: '2026-12-05T18:40:00.000Z',
    sequenceNo: 3,
    sets: [{ exerciseId: 'leg-press', setIndex: 0, warmup: false, weight: 90, unit: 'lb', reps: 10, done: true }],
    cardio: [],
    gymId: null,
  });
});
afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
});

it("an ad-hoc workout's row opens its summary", async () => {
  await renderRouter(routes, { initialUrl: '/move' });
  const row = await screen.findByTestId('move-recent-activity');
  expect(row.props.accessibilityRole).toBe('button');
  await fireEvent.press(row);
  expect(screen).toHavePathname(`/history/activity/${RUN}`);
  expect(await screen.findByTestId('activity-review')).toBeOnTheScreen();
  expect(screen.getByTestId('activity-review-totals')).toHaveTextContent('32 min moving · 3.10 mi');
});

it("a gym session's row opens its review", async () => {
  await renderRouter(routes, { initialUrl: '/move' });
  await fireEvent.press(await screen.findByTestId('move-recent-row'));
  expect(screen).toHavePathname(`/history/session/${GYM}`);
  expect(await screen.findByTestId('session-review')).toBeOnTheScreen();
});

it('See all in History opens History', async () => {
  await renderRouter(routes, { initialUrl: '/move' });
  await fireEvent.press(await screen.findByTestId('move-recent-all'));
  expect(screen).toHavePathname('/history');
});
