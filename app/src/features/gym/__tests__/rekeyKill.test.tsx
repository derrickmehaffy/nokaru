/**
 * Hygiene item 1: a gym re-key survives a kill before the re-key hooks run. The re-key
 * transaction records {from → to} durably (rekey_map); a kill between that commit and the
 * hooks leaves the draft, the trip and the pick naming the old clientId. On the next start
 * (or, as a fallback, when the gym day or the Move card mounts) they are translated through
 * the map, the session saves with the gym's documentId, and the entry is cleared. The cold
 * start through the root layout is src/__tests__/rootCatchUp.test.tsx.
 *
 * This file does NOT import features/gyms/syncHooks: the "kill" is a re-key whose only
 * registered hook throws (the real hook never runs). "Restart" unregisters it and registers
 * the real one, followGymRekey, as syncHooks does at launch (registered by hand here so it
 * can be unregistered between tests).
 */
import { fireEvent, render, screen } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { setIdSource } from '@/data/ids';
import { listFailedOps, retryFailedOp } from '@/data/outbox';
import { applyPendingRekeys, pendingRekeys } from '@/data/rekeyMap';
import { flush, onRekey, resetSyncRuntime } from '@/data/sync';
import { createFakeServer, type FakeServer } from '@/data/__tests__/fakeServer';
import { createGym, listGyms } from '@/features/gyms/data';
import { useGymChoice } from '@/state/gymChoice';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { lastWeights, saveSession } from '../data';
import { createDraft, DRAFT_KEY, loadDraft, saveDraft, toSessionInput } from '../draft';
import { GymDayScreen } from '../GymDayScreen';
import { catchUpGymRekeys, followGymRekey, gymForSession, loadTrip, saveTrip, TRIP_KEY } from '../gymToday';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';
import { lastUsedBySlot } from '../lastUsed';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));
jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(async () => ({ granted: true, canAskAgain: true })),
  requestPermissionsAsync: jest.fn(async () => ({ granted: true })),
  setNotificationChannelAsync: jest.fn(async () => null),
  scheduleNotificationAsync: jest.fn(async () => 'notif-1'),
  cancelScheduledNotificationAsync: jest.fn(async () => undefined),
  setNotificationHandler: jest.fn(),
  getExactAlarmPermissionsAsync: jest.fn(async () => ({ granted: true })),
  addNotificationReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  AndroidImportance: { HIGH: 4 },
  AndroidNotificationVisibility: { PRIVATE: 2 },
  SchedulableTriggerInputTypes: { DATE: 'date' },
}));
jest.mock('../restCountdown', () => ({ showRestCountdown: jest.fn(), clearRestCountdown: jest.fn() }));

const T0 = new Date(2026, 10, 29, 12).getTime();
const TODAY = '2026-11-29';
const ID = (n: number) => `a1000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const REJECT = [{ path: ['name'], message: 'Rejected' }];

let db: Db;
let server: FakeServer;
let ids: number;
let unkill: (() => void) | null = null;
let unreal: (() => void) | null = null;

beforeEach(() => {
  setClock(() => T0);
  ids = 0;
  setIdSource(() => ID(++ids));
  resetSyncRuntime();
  useSession.setState({ role: 'Member', expired: false });
  db = createDb('memory');
  server = createFakeServer();
  for (const k of [DRAFT_KEY, TRIP_KEY]) Storage.removeItemSync(k);
  useGymChoice.getState().clear();
});
afterEach(() => {
  unkill?.();
  unkill = null;
  unreal?.();
  unreal = null;
  setClock(null);
  setIdSource(null);
  Storage.removeItemSync(DRAFT_KEY);
  Storage.removeItemSync(TRIP_KEY);
  jest.restoreAllMocks();
  expect(server.violations).toEqual([]);
});

/** A gym whose create failed (so a retry can collide), with a session open at it, a trip and a pick. */
async function setUp() {
  const g = createGym(db, { name: 'Hotel', preset: 'hotel', isDefault: false });
  createGym(db, { name: 'Home', preset: 'bodyweight', isDefault: true });
  server.failNextWrite('invalid', 400, REJECT);
  await flush(db, server.api);
  const op = listFailedOps(db).find((o) => o.clientId === g.clientId)!;
  saveDraft(
    createDraft({
      clientId: 'c0000000-0000-4000-8000-000000000001',
      sequenceNo: 1,
      localDate: TODAY,
      now: T0,
      gym: g,
      lastUsed: lastUsedBySlot(db, g),
      last: lastWeights(db),
    }),
  );
  saveTrip({ gymClientId: g.clientId, until: '2026-12-06' });
  useGymChoice.getState().set(g.clientId, TODAY);
  return { g, op };
}

/** The re-key commits, then the process dies before any re-key hook completes. */
async function rekeyThenKill(g: { clientId: string }, op: { id: number }) {
  unkill = onRekey('gyms', () => {
    throw new Error('killed');
  });
  server.seedForeign('gyms', { clientId: g.clientId, name: 'Theirs', equipment: {}, isDefault: false });
  retryFailedOp(db, op.id);
  await flush(db, server.api);
  const mine = server.rows('gyms').find((r) => r.name === 'Hotel')!;
  expect(mine.clientId).not.toBe(g.clientId);
  // Nothing device-only followed: the stale state the kill leaves behind.
  expect(loadDraft()?.gymClientId).toBe(g.clientId);
  expect(loadTrip()?.gymClientId).toBe(g.clientId);
  expect(pendingRekeys(db)).toEqual([{ entity: 'gyms', fromClientId: g.clientId, toClientId: mine.clientId }]);
  return mine;
}

/** The next launch: the killed hook is gone and the gyms feature registers its real one. */
function restart() {
  unkill?.();
  unkill = null;
  resetSyncRuntime();
  unreal = onRekey('gyms', followGymRekey);
}

describe('a gym re-key survives a kill before the hooks run', () => {
  it('the re-key records {from → to} in its own transaction, before any hook runs', async () => {
    const { g, op } = await setUp();
    let seenByHook: unknown = null;
    unkill = onRekey('gyms', () => {
      seenByHook = pendingRekeys(db);
    });
    server.seedForeign('gyms', { clientId: g.clientId, name: 'Theirs', equipment: {}, isDefault: false });
    retryFailedOp(db, op.id);
    await flush(db, server.api);
    const mine = server.rows('gyms').find((r) => r.name === 'Hotel')!;
    expect(seenByHook).toEqual([{ entity: 'gyms', fromClientId: g.clientId, toClientId: mine.clientId }]);
    // Every hook succeeded: the entry is cleared.
    expect(pendingRekeys(db)).toEqual([]);
  });

  it('at startup the draft, the trip and the pick resolve to the new id, and the session saves at the gym', async () => {
    const { g, op } = await setUp();
    const mine = await rekeyThenKill(g, op);
    restart();
    applyPendingRekeys(db);

    expect(loadDraft()?.gymClientId).toBe(mine.clientId);
    expect(loadTrip()).toEqual({ gymClientId: mine.clientId, until: '2026-12-06' });
    expect(useGymChoice.getState()).toMatchObject({ gymClientId: mine.clientId, forDate: TODAY });
    expect(pendingRekeys(db)).toEqual([]);

    saveSession(db, toSessionInput(loadDraft()!, T0 + 50 * 60_000));
    await flush(db, server.api);
    expect(server.rows('workout-sessions')[0]).toMatchObject({ gymId: mine.documentId });
  });

  it('the gym day catches up on mount (fallback, outside render): the next edit keeps the new id', async () => {
    const { g, op } = await setUp();
    const mine = await rekeyThenKill(g, op);
    restart();
    const errors = jest.spyOn(console, 'error');
    Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
    resetReadinessCache();
    setReadiness({ tier: 'start', date: TODAY, cleared: false, notes: { disease: false, joint: false } });
    await render(
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        <ThemeProvider>
          <GymDayScreen db={db} />
        </ThemeProvider>
      </SafeAreaProvider>,
    );
    expect(pendingRekeys(db)).toEqual([]);
    await fireEvent.press(screen.getByTestId('warmup-card-done'));
    expect(loadDraft()).toMatchObject({ gymClientId: mine.clientId, warmup: { doneMinutes: 5 } });
    expect(errors.mock.calls.flat().join(' ')).not.toMatch(/Cannot update a component/);
    saveSession(db, toSessionInput(loadDraft()!, T0 + 50 * 60_000));
    await flush(db, server.api);
    expect(server.rows('workout-sessions')[0]).toMatchObject({ gymId: mine.documentId });
  });

  it('catchUpGymRekeys moves the trip (a new session then starts at the trip gym) and reports it once', async () => {
    const { g, op } = await setUp();
    const mine = await rekeyThenKill(g, op);
    restart();
    // The pick is in memory and gone after a real kill: the trip alone must still win.
    useGymChoice.getState().clear();
    expect(catchUpGymRekeys(db)).toBe(true);
    expect(catchUpGymRekeys(db)).toBe(false);
    expect(gymForSession(db, TODAY)?.clientId).toBe(mine.clientId);
    expect(loadTrip()?.gymClientId).toBe(mine.clientId);
    expect(listGyms(db).find((x) => x.name === 'Hotel')?.clientId).toBe(mine.clientId);
    expect(pendingRekeys(db)).toEqual([]);
  });

  it('an entry whose hook keeps failing stays for the next pass', async () => {
    const { g, op } = await setUp();
    const mine = await rekeyThenKill(g, op);
    applyPendingRekeys(db); // the throwing hook is still the only one
    expect(pendingRekeys(db)).toEqual([{ entity: 'gyms', fromClientId: g.clientId, toClientId: mine.clientId }]);
  });
});
