/**
 * QA polish from #70: the summary's "Saved on your phone. It'll sync when you're back
 * online." line shows only when the device is offline, or when the session's op is still
 * queued after a push attempt. Online, with the push accepted, there is no line.
 */
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { setIdSource } from '@/data/ids';
import { hasPendingOps } from '@/data/outbox';
import { flush, resetSyncRuntime, syncAll } from '@/data/sync';
import { createFakeServer, type FakeServer } from '@/data/__tests__/fakeServer';
import { useGymChoice } from '@/state/gymChoice';
import { useNetwork } from '@/state/network';
import { useSession } from '@/state/session';
import { recordPass, useSyncStatus } from '@/state/syncStatus';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { copy } from '../copy';
import { DRAFT_KEY, loadDraft } from '../draft';
import { GymDayScreen } from '../GymDayScreen';
import { TRIP_KEY } from '../gymToday';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';

/** Open a collapsed exercise (gym density A): tap its row, as a user would. Nothing when it's already open. */
async function expand(slot: string) {
  const row = screen.queryByTestId(`row-${slot}`);
  if (row) await fireEvent.press(row);
}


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
const LINE = copy['summary.saved.offline'];

let db: Db;
let server: FakeServer;
let ids: number;

beforeEach(() => {
  setClock(() => T0);
  ids = 0;
  setIdSource(() => ID(++ids));
  resetSyncRuntime();
  useSession.setState({ role: 'Member', expired: false });
  useNetwork.getState().setOnline(true);
  db = createDb('memory');
  server = createFakeServer();
  for (const k of [DRAFT_KEY, TRIP_KEY]) Storage.removeItemSync(k);
  useGymChoice.getState().clear();
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
});
afterEach(() => {
  setClock(null);
  setIdSource(null);
  useNetwork.getState().setOnline(null);
  Storage.removeItemSync(DRAFT_KEY);
  jest.restoreAllMocks();
  expect(server.violations).toEqual([]);
});

/** Opens the gym day, logs one set and finishes: the summary shows. Returns the session's clientId. */
async function finishASession() {
  await render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
      <ThemeProvider>
        <GymDayScreen db={db} />
      </ThemeProvider>
    </SafeAreaProvider>,
  );
  const clientId = loadDraft()!.clientId;
  await expand('chest-press');
  await fireEvent.press(screen.getByTestId('toggle-chest-press-0'));
  await fireEvent.press(screen.getByTestId('finish-save'));
  // Sets are left: it asks in the app's own sheet (ConfirmSheet), and Finish saves
  await fireEvent.press(within(screen.getByTestId('finish-confirm-panel')).getByRole('button', { name: copy['lift.finish.yes'] }));
  expect(screen.getByTestId('gym-summary')).toBeOnTheScreen();
  return clientId;
}
const push = () => act(async () => void (await syncAll(db, server.api)));

describe('the summary\'s "will sync" line', () => {
  it('online, and the push succeeds: no line', async () => {
    const clientId = await finishASession();
    expect(screen.queryByText(LINE)).toBeNull();
    await push();
    expect(hasPendingOps(db, 'workout_sessions', clientId)).toBe(false);
    expect(server.rows('workout-sessions')).toHaveLength(1);
    expect(screen.queryByText(LINE)).toBeNull();
  });

  it('offline: the line shows at once', async () => {
    useNetwork.getState().setOnline(false);
    await finishASession();
    expect(screen.getByText(LINE)).toBeOnTheScreen();
  });

  it('online, but the op is still queued after the push attempt: the line shows', async () => {
    const clientId = await finishASession();
    server.offline = true;
    await push();
    expect(hasPendingOps(db, 'workout_sessions', clientId)).toBe(true);
    expect(screen.getByText(LINE)).toBeOnTheScreen();
  });

  it('a pass already running when the session is saved (mid-pull) does not show it (review N1)', async () => {
    // The first GET (the pull) waits until released: the save lands during it.
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let first = true;
    const api = (async (path: string, init?: RequestInit) => {
      if (first && (!init?.method || init.method === 'GET')) {
        first = false;
        await held;
      }
      return server.api(path, init);
    }) as typeof server.api;
    let pass!: Promise<unknown>;
    await act(async () => {
      pass = syncAll(db, api);
    });
    const clientId = await finishASession();
    await act(async () => {
      release();
      await pass;
    });
    // That pass started before the save, so it couldn't carry it: still queued, no line.
    expect(hasPendingOps(db, 'workout_sessions', clientId)).toBe(true);
    expect(screen.queryByText(LINE)).toBeNull();
    // A pass started after the save that leaves it queued does show it.
    server.offline = true;
    await push();
    expect(screen.getByText(LINE)).toBeOnTheScreen();
  });

  it('QA #72: online, a pass that finishes without carrying the op never shows the line; the later ack keeps it hidden', async () => {
    const clientId = await finishASession();
    // A pass numbered after the save finishes before the op is sent (it joined a flight
    // that didn't hold it): with the old pass-number rule this showed the line online.
    await act(async () => recordPass(undefined, useSyncStatus.getState().startedSeq + 5));
    expect(hasPendingOps(db, 'workout_sessions', clientId)).toBe(true);
    expect(screen.queryByText(LINE)).toBeNull();
    // The acking run is a plain flush (no new pass number): still no line, op gone.
    await act(async () => void (await flush(db, server.api)));
    expect(hasPendingOps(db, 'workout_sessions', clientId)).toBe(false);
    expect(screen.queryByText(LINE)).toBeNull();
  });

  it('QA #72: offline save, reconnect, an ack by a run that bumps no pass number clears the line with no reload', async () => {
    useNetwork.getState().setOnline(false);
    const clientId = await finishASession();
    expect(screen.getByText(LINE)).toBeOnTheScreen();
    await act(async () => useNetwork.getState().setOnline(true));
    // A tried-and-failed send is recorded (offline kind): the line keeps showing while queued.
    server.offline = true;
    await act(async () => void (await flush(db, server.api)));
    expect(hasPendingOps(db, 'workout_sessions', clientId)).toBe(true);
    expect(screen.getByText(LINE)).toBeOnTheScreen();
    // The server is reachable again; a re-armed flush (no recordPass) acks it.
    server.offline = false;
    await act(async () => void (await flush(db, server.api)));
    expect(hasPendingOps(db, 'workout_sessions', clientId)).toBe(false);
    expect(screen.queryByText(LINE)).toBeNull();
  });

  it('going offline on the summary shows it; the push landing later hides it', async () => {
    const clientId = await finishASession();
    expect(screen.queryByText(LINE)).toBeNull();
    await act(async () => useNetwork.getState().setOnline(false));
    expect(screen.getByText(LINE)).toBeOnTheScreen();
    await act(async () => useNetwork.getState().setOnline(true));
    await push();
    expect(hasPendingOps(db, 'workout_sessions', clientId)).toBe(false);
    expect(screen.queryByText(LINE)).toBeNull();
  });
});
