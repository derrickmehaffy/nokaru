/**
 * G2 concern 2 (carry-in to G3): when a foreign 409 re-keys a gym to a fresh clientId, the
 * open gym-day draft that names it follows in the same flow, so the session saves at that
 * gym (not with gymId null) and the delete in-use check keeps matching. The device-only
 * trip and the "This session" pick follow too.
 */
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { setIdSource } from '@/data/ids';
import { listFailedOps, retryFailedOp } from '@/data/outbox';
import { flush, resetSyncRuntime } from '@/data/sync';
import { createFakeServer, type FakeServer } from '@/data/__tests__/fakeServer';
import { createGym, listGyms } from '@/features/gyms/data';
import { gymInUse } from '@/features/gyms/DeleteGymSheet';
import '@/features/gyms/syncHooks';
import { useGymChoice } from '@/state/gymChoice';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { lastWeights, saveSession } from '../data';
import { createDraft, DRAFT_KEY, loadDraft, rekeyDraftGym, saveDraft, toSessionInput } from '../draft';
import { GymDayScreen } from '../GymDayScreen';
import { loadTrip, saveTrip, TRIP_KEY } from '../gymToday';
import { lastUsedBySlot } from '../lastUsed';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';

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
const ID = (n: number) => `a1000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const REJECT = [{ path: ['name'], message: 'Rejected' }];

let db: Db;
let server: FakeServer;
let ids: number;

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
  setClock(null);
  setIdSource(null);
  Storage.removeItemSync(DRAFT_KEY);
  Storage.removeItemSync(TRIP_KEY);
  expect(server.violations).toEqual([]);
});

/** A gym made offline whose create failed, then a session opened at it. */
async function gymWithFailedCreate(name = 'Hotel') {
  const g = createGym(db, { name, preset: 'hotel', isDefault: true });
  server.failNextWrite('invalid', 400, REJECT);
  await flush(db, server.api);
  const [op] = listFailedOps(db);
  expect(op.clientId).toBe(g.clientId);
  return { g, op };
}

const openAt = (gym: ReturnType<typeof createGym>) =>
  saveDraft(
    createDraft({
      clientId: 'c0000000-0000-4000-8000-000000000001',
      sequenceNo: 1,
      localDate: '2026-11-29',
      now: T0,
      gym,
      lastUsed: lastUsedBySlot(db, gym),
      last: lastWeights(db),
    }),
  );

/** Another account already holds the gym's clientId: its retried create gets a foreign 409 and is re-keyed. */
async function rekeyByForeign409(g: { clientId: string }, op: { id: number }) {
  server.seedForeign('gyms', { clientId: g.clientId, name: 'Theirs', equipment: {}, isDefault: false });
  retryFailedOp(db, op.id);
  await flush(db, server.api);
  const [mine] = server.rows('gyms');
  expect(mine.clientId).not.toBe(g.clientId);
  return mine;
}

describe('a foreign 409 re-key of the session gym', () => {
  it('moves the open draft to the new clientId: the session saves at the gym and the in-use check still matches', async () => {
    const { g, op } = await gymWithFailedCreate();
    openAt(g);
    const mine = await rekeyByForeign409(g, op);

    expect(loadDraft()?.gymClientId).toBe(mine.clientId);
    const [gym] = listGyms(db);
    expect(gym.clientId).toBe(mine.clientId);
    expect(gymInUse(gym)).toBe(true);

    // Saved now, the session names the gym and the flush sends its documentId.
    saveSession(db, toSessionInput(loadDraft()!, T0 + 50 * 60_000));
    await flush(db, server.api);
    expect(server.rows('workout-sessions')[0]).toMatchObject({ gymId: mine.documentId });
  });

  it('moves the trip and the "This session" pick with it', async () => {
    const { g, op } = await gymWithFailedCreate();
    saveTrip({ gymClientId: g.clientId, until: '2026-12-06' });
    useGymChoice.getState().set(g.clientId, '2026-11-29');
    const mine = await rekeyByForeign409(g, op);
    expect(loadTrip()).toEqual({ gymClientId: mine.clientId, until: '2026-12-06' });
    expect(useGymChoice.getState()).toMatchObject({ gymClientId: mine.clientId, forDate: '2026-11-29' });
  });

  it("leaves a draft at another gym, and the trip and pick of another gym, alone", async () => {
    const { g, op } = await gymWithFailedCreate();
    const other = createGym(db, { name: 'Office', preset: 'big-box', isDefault: false });
    openAt(other);
    saveTrip({ gymClientId: other.clientId, until: '2026-12-06' });
    useGymChoice.getState().set(null, '2026-11-29');
    await rekeyByForeign409(g, op);
    expect(loadDraft()?.gymClientId).toBe(other.clientId);
    expect(loadTrip()?.gymClientId).toBe(other.clientId);
    expect(useGymChoice.getState().gymClientId).toBeNull();
  });

  it('with the gym day open, the next edit keeps the new clientId (the screen follows, it never writes the old one back)', async () => {
    const { g, op } = await gymWithFailedCreate();
    openAt(g);
    Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
    resetReadinessCache();
    setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
    await render(
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        <ThemeProvider>
          <GymDayScreen db={db} />
        </ThemeProvider>
      </SafeAreaProvider>,
    );
    expect(screen.getByTestId('gym-day')).toBeOnTheScreen();
    let mine!: Awaited<ReturnType<typeof rekeyByForeign409>>;
    await act(async () => {
      mine = await rekeyByForeign409(g, op);
    });
    await fireEvent.press(screen.getByTestId('warmup-card-done'));
    expect(loadDraft()).toMatchObject({ gymClientId: mine.clientId, warmup: { doneMinutes: 5 } });
  });
  it('a re-key between the screen reading the draft and subscribing is adopted, not written back over (review L2)', async () => {
    const { g } = await gymWithFailedCreate();
    openAt(g);
    Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
    resetReadinessCache();
    setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
    const NEW = 'a1000000-0000-4000-8000-000000000099';
    let fired = false;
    // Rendered after the gym day: it re-keys during render, after initDraft read the draft
    // and before the gym day's effects subscribe (no listener hears it).
    function RekeyMidMount() {
      if (!fired) {
        fired = true;
        rekeyDraftGym(g.clientId, NEW);
      }
      return null;
    }
    await render(
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        <ThemeProvider>
          <GymDayScreen db={db} />
          <RekeyMidMount />
        </ThemeProvider>
      </SafeAreaProvider>,
    );
    expect(fired).toBe(true);
    await fireEvent.press(screen.getByTestId('warmup-card-done'));
    expect(loadDraft()).toMatchObject({ gymClientId: NEW, warmup: { doneMinutes: 5 } });
  });

  it('a stored draft of another session is never adopted', async () => {
    const { g } = await gymWithFailedCreate();
    openAt(g);
    Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
    resetReadinessCache();
    setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
    let fired = false;
    function ReplaceMidMount() {
      if (!fired) {
        fired = true;
        const other = createDraft({ clientId: 'c0000000-0000-4000-8000-000000000002', sequenceNo: 1, localDate: '2026-11-29', now: T0, gym: null, lastUsed: lastUsedBySlot(db, null), last: {} });
        saveDraft({ ...other, gymClientId: 'a1000000-0000-4000-8000-000000000098' });
      }
      return null;
    }
    await render(
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        <ThemeProvider>
          <GymDayScreen db={db} />
          <ReplaceMidMount />
        </ThemeProvider>
      </SafeAreaProvider>,
    );
    await fireEvent.press(screen.getByTestId('warmup-card-done'));
    expect(loadDraft()).toMatchObject({ clientId: 'c0000000-0000-4000-8000-000000000001', gymClientId: g.clientId });
  });
});
