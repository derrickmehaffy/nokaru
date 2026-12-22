/**
 * Hygiene review M1: a cold start with a pending gym re-key (the app was killed after the
 * re-key committed, before its follow-up ran). The root layout catches up once the database
 * is ready and before the tree renders: the first screen already sees the draft, the trip
 * and the pick at the new clientId, and nothing updates a store during a render.
 *
 * The root layout's outer pieces are stubbed (fonts, splash, migrations, the gate); the
 * gate stands in for "the first screen" and records what it reads on its first render.
 */
import { render, screen, waitFor } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { sql } from 'drizzle-orm';

import type { Db } from '@/data/db';
import { createMemoryDb } from '@/data/db.memory';
import { pendingRekeys } from '@/data/rekeyMap';
import { createDraft, DRAFT_KEY, loadDraft, saveDraft } from '@/features/gym/draft';
import { loadTrip, saveTrip, TRIP_KEY } from '@/features/gym/gymToday';
import { lastUsedBySlot } from '@/features/gym/lastUsed';
import { createGym } from '@/features/gyms/data';
import { useGymChoice } from '@/state/gymChoice';

let mockDb: Db;
const mockFirstRead: { draft?: string | null; trip?: string | null; pick?: string | null }[] = [];

jest.mock('@/data/DbProvider', () => {
  const actual = jest.requireActual('@/data/DbProvider');
  return {
    ...actual,
    getAppDb: () => mockDb,
    useDbMigrations: () => ({ ready: true, error: undefined }),
    DbProvider: ({ children }: { children: unknown }) => <actual.DbProvider db={mockDb}>{children}</actual.DbProvider>,
  };
});
jest.mock('expo-font', () => ({ useFonts: () => [true, null] }));
jest.mock('expo-splash-screen', () => ({
  preventAutoHideAsync: jest.fn(async () => undefined),
  hideAsync: jest.fn(async () => undefined),
}));
jest.mock('@/auth/accountGuard', () => ({ createAccountGuard: () => ({}) }));
jest.mock('@/auth/memberSync', () => ({ MemberSync: () => null }));
jest.mock('@/features/settings/ui', () => ({ DevServerFrame: ({ children }: { children: unknown }) => children }));
jest.mock('@/features/gym/restAlerts', () => ({ clearStaleRestCountdown: jest.fn() }));
// The left-today widget's sync watches the database (#1022): not part of this cold start
jest.mock('@/features/widget/leftTodaySync', () => ({ installLeftTodaySync: () => () => undefined }));
jest.mock('@/auth/gate', () => {
  const { Text: T } = jest.requireActual('react-native');
  const draft = jest.requireActual('@/features/gym/draft');
  const today = jest.requireActual('@/features/gym/gymToday');
  const choice = jest.requireActual('@/state/gymChoice');
  return {
    AuthGate: () => {
      mockFirstRead.push({
        draft: draft.loadDraft()?.gymClientId,
        trip: today.loadTrip()?.gymClientId,
        pick: choice.useGymChoice.getState().gymClientId,
      });
      return <T testID="first-screen">first screen</T>;
    },
  };
});
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));

// eslint-disable-next-line import/first -- after the mocks it relies on
import RootLayout from '@/app/_layout';

const T0 = new Date(2026, 10, 29, 12).getTime();
const NEW = 'a1000000-0000-4000-8000-000000000099';

beforeEach(() => {
  mockFirstRead.length = 0;
  mockDb = createMemoryDb();
  for (const k of [DRAFT_KEY, TRIP_KEY]) Storage.removeItemSync(k);
  useGymChoice.getState().clear();
});
afterEach(() => {
  Storage.removeItemSync(DRAFT_KEY);
  Storage.removeItemSync(TRIP_KEY);
  jest.restoreAllMocks();
});

/** What a kill right after the re-key's commit leaves: the row and the map moved, nothing else. */
function killedAfterRekey() {
  const g = createGym(mockDb, { name: 'Hotel', preset: 'hotel', isDefault: true });
  expect(g.clientId).not.toBe(NEW);
  mockDb.run(sql`update gyms set clientId = ${NEW} where clientId = ${g.clientId}`);
  mockDb.run(sql`insert into rekey_map (fromClientId, entity, toClientId, createdAt)
    values (${g.clientId}, 'gyms', ${NEW}, '2026-11-29T11:00:00.000Z')`);
  saveDraft(
    createDraft({
      clientId: 'c0000000-0000-4000-8000-000000000001',
      sequenceNo: 1,
      localDate: '2026-11-29',
      now: T0,
      gym: g,
      lastUsed: lastUsedBySlot(mockDb, g),
      last: {},
    }),
  );
  saveTrip({ gymClientId: g.clientId, until: '2026-12-06' });
  useGymChoice.getState().set(g.clientId, '2026-11-29');
  return g;
}

it('a cold start translates the draft, the trip and the pick before the first screen renders', async () => {
  killedAfterRekey();
  const errors = jest.spyOn(console, 'error');
  await render(<RootLayout />);
  await waitFor(() => expect(screen.getByTestId('first-screen')).toBeOnTheScreen());

  expect(mockFirstRead[0]).toEqual({ draft: NEW, trip: NEW, pick: NEW });
  expect(loadDraft()?.gymClientId).toBe(NEW);
  expect(loadTrip()).toEqual({ gymClientId: NEW, until: '2026-12-06' });
  expect(pendingRekeys(mockDb)).toEqual([]);
  expect(errors.mock.calls.flat().map(String).join(' ')).not.toMatch(/Cannot update a component|while rendering/);
});

it('with nothing pending, the first screen renders as before', async () => {
  await render(<RootLayout />);
  await waitFor(() => expect(screen.getByTestId('first-screen')).toBeOnTheScreen());
  expect(mockFirstRead[0]).toEqual({ draft: undefined, trip: undefined, pick: undefined });
});
