/**
 * A saved ad-hoc workout's summary (owner request 2026-12-07; ActivitySummary,
 * /history/activity/[clientId]): History's day rows open it, as a gym session's row opens its
 * review. Read-only: the type and day, the time, moving time and distance, how hard and how it felt,
 * Health Connect's numbers with their source app, and the note.
 */
import { Stack } from 'expo-router';
import { fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import type { Profile } from '@nokaru/shared';

import HistoryDayRoute from '@/app/history/[date]';
import ActivitySummaryRoute from '@/app/history/activity/[clientId]';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { resetSyncRuntime } from '@/data/sync';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { importedFrom, summaryFeel, summaryTotals } from '../ActivitySummary';
import { activitySessions, type ActivitySessionRow } from '../schema';

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));
jest.mock('@/features/gyms/locale', () => ({ ...jest.requireActual('@/features/gyms/locale'), uses24hClock: () => false }));

const TZ = 'America/Los_Angeles';
const DAY = '2026-11-25';
const PROFILE = { timezone: TZ, units: 'imperial', theme: 'dark' } as unknown as Profile;
const ZEPP = 'com.huami.watch.hmwatchmanager';
const RUN = 'd1000000-0000-4000-8000-000000000001';
const WALK = 'd1000000-0000-4000-8000-000000000002';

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
const routes = {
  _layout: Root,
  'history/[date]': HistoryDayRoute,
  'history/activity/[clientId]': ActivitySummaryRoute,
};

type Insert = typeof activitySessions.$inferInsert;
const workout = (clientId: string, extra: Partial<Insert> = {}): Insert => ({
  clientId,
  updatedAt: '2026-11-26T04:00:00.000Z',
  localDate: DAY,
  type: 'run',
  // 9:41 AM to 10:19 AM in Los Angeles, 32 min moving, a 6 min pause
  startedAt: '2026-11-25T17:41:00.000Z',
  endedAt: '2026-11-25T18:19:00.000Z',
  movingSeconds: 32 * 60,
  pauses: [{ from: '2026-11-25T18:00:00.000Z', to: '2026-11-25T18:06:00.000Z' }],
  distanceM: 4989,
  feel: 'easy',
  effort: 6,
  notes: 'Windy along the river',
  source: 'nokaru',
  ...extra,
});

beforeEach(() => {
  setClock(() => Date.parse('2026-11-28T10:00:00-08:00'));
  resetSyncRuntime();
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  useProfile.setState({ profile: PROFILE });
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
});
afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
});

describe('its lines', () => {
  const r = workout(RUN) as ActivitySessionRow;
  it('"32 min moving · 3.10 mi · paused 6 min"; km in metric; no distance, no pauses: just the time', () => {
    expect(summaryTotals(r, 'imperial')).toBe('32 min moving · 3.10 mi · paused 6 min');
    expect(summaryTotals(r, 'metric')).toBe('32 min moving · 4.99 km · paused 6 min');
    expect(summaryTotals({ ...r, distanceM: null, pauses: [], endedAt: '2026-11-25T18:13:00.000Z' }, 'imperial')).toBe('32 min moving');
  });
  it('"Effort 6 · Felt easy", either alone, or nothing', () => {
    expect(summaryFeel(r)).toBe('Effort 6 · Felt easy');
    expect(summaryFeel({ effort: null, feel: 'hard' })).toBe('Felt hard');
    expect(summaryFeel({ effort: 8, feel: null })).toBe('Effort 8');
    expect(summaryFeel({ effort: null, feel: null })).toBeNull();
  });
  it('"from Zepp" for an import, unless the strap line already names Zepp', () => {
    expect(importedFrom({ hcOrigin: null, enrichment: null })).toBeNull();
    expect(importedFrom({ hcOrigin: ZEPP, enrichment: null })).toBe('from Zepp');
    const e = { avgHr: 128, maxHr: 151, activeKcal: 220, distanceM: null, from: [ZEPP], readAt: '2026-11-25T19:00:00.000Z' };
    expect(importedFrom({ hcOrigin: ZEPP, enrichment: e })).toBeNull();
    expect(importedFrom({ hcOrigin: ZEPP, enrichment: { ...e, from: ['com.strava'] } })).toBe('from Zepp');
  });
});

it("History's day row is a button that opens the summary: type, day, time, moving time, distance, feel and note", async () => {
  db.insert(activitySessions).values(workout(RUN)).run();
  await renderRouter(routes, { initialUrl: `/history/${DAY}` });
  const row = await screen.findByTestId(`history-activity-${RUN}`);
  expect(row.props.accessibilityRole).toBe('button');
  expect(row.props.accessibilityHint).toBe("Open this workout's summary");
  await fireEvent.press(row);
  await screen.findByTestId('activity-review');
  expect(screen).toHavePathname(`/history/activity/${RUN}`);
  expect(screen.getByText('Run')).toBeTruthy();
  expect(screen.getByText('Wed, Nov 25')).toBeTruthy();
  expect(screen.getByTestId('activity-review-time')).toHaveTextContent('9:41 AM – 10:19 AM');
  expect(screen.getByTestId('activity-review-totals')).toHaveTextContent('32 min moving · 3.10 mi · paused 6 min');
  expect(screen.getByTestId('activity-review-feel')).toHaveTextContent('Effort 6 · Felt easy');
  expect(screen.getByTestId('activity-review-note')).toHaveTextContent('NoteWindy along the river');
  // Read-only: nothing to edit, save or delete
  expect(screen.queryByRole('button', { name: /delete|edit|save/i })).toBeNull();
});

it("an import shows Health Connect's numbers and its source app, and no empty note or feel", async () => {
  db.insert(activitySessions)
    .values(
      workout(WALK, {
        type: 'walk',
        source: 'health_connect',
        hcOrigin: ZEPP,
        hcRecordId: 'hc-1',
        feel: null,
        effort: null,
        notes: '  ',
        pauses: [],
        distanceM: null,
        enrichment: { avgHr: 104, maxHr: 121, activeKcal: 140.4, distanceM: 3218.7, from: [ZEPP], readAt: '2026-11-25T19:00:00.000Z' },
      }),
    )
    .run();
  await renderRouter(routes, { initialUrl: `/history/activity/${WALK}` });
  await screen.findByTestId('activity-review');
  expect(screen.getByText('Walk')).toBeTruthy();
  expect(screen.getByTestId('activity-enrichment')).toHaveTextContent('Avg 104 bpm · max 121 · 140 kcal · 2.00 mifrom Zepp');
  // The strap line names Zepp already: no second "from Zepp"
  expect(screen.queryByTestId('activity-review-from')).toBeNull();
  expect(screen.queryByTestId('activity-review-feel')).toBeNull();
  expect(screen.queryByTestId('activity-review-note')).toBeNull();
});

it('a deleted workout, or one not on this phone, says so', async () => {
  db.insert(activitySessions).values(workout(RUN, { deletedAt: '2026-11-26T00:00:00.000Z' })).run();
  await renderRouter(routes, { initialUrl: `/history/activity/${RUN}` });
  expect(await screen.findByTestId('activity-review-missing')).toHaveTextContent("This workout isn't on this phone.");
});
