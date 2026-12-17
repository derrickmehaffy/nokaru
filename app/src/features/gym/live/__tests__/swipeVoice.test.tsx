/**
 * Voice on the swipe layout (owner-approved design, 2026-12-16): a set Claude logs on the lift you're
 * looking at ticks there; one on another lift never moves the page. That lift's segment updates and
 * a line says "Claude logged Chest press set 1 · Go to it", which takes you there.
 */
import { Alert, AppState, type AppStateStatus } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { useGymsNotice } from '@/features/gyms/notice';
import { useGymChoice } from '@/state/gymChoice';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { copy, fmt } from '../../copy';
import { DRAFT_KEY, loadDraft, saveDraft, type GymDraft } from '../../draft';
import { GymDayScreen } from '../../GymDayScreen';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../../readiness';
import { resetWorkoutLayoutCache, setWorkoutLayout, WORKOUT_LAYOUT_KEY } from '../../workoutLayout';
import { LIVE_OUTBOX_KEY, liveFlushing } from '../outbox';
import { LIVE_WORKING_BASE } from '../snapshot';
import { resetLiveState } from '../session';
import { createFakeLiveServer, liveDraft, setDone, T0, uuid, type FakeLiveServer } from '../testing';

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
jest.mock('../../restCountdown', () => ({ showRestCountdown: jest.fn(), clearRestCountdown: jest.fn() }));
// The set-tick haptic (gym/haptics.ts): a voice tick has no touch to confirm, so it never asks for one.
jest.mock('../../haptics', () => ({ setTickHaptic: jest.fn() }));
const setTickHaptic = (jest.requireMock('../../haptics') as { setTickHaptic: jest.Mock }).setTickHaptic;
// The screen's endpoints go to the in-memory server.
const mockServer: { current: FakeLiveServer | null } = { current: null };
jest.mock('../api', () => ({
  liveApi: {
    put: (...a: unknown[]) => (mockServer.current!.api.put as (...x: unknown[]) => unknown)(...a),
    remove: (...a: unknown[]) => (mockServer.current!.api.remove as (...x: unknown[]) => unknown)(...a),
    pending: (...a: unknown[]) => (mockServer.current!.api.pending as (...x: unknown[]) => unknown)(...a),
    result: (...a: unknown[]) => (mockServer.current!.api.result as (...x: unknown[]) => unknown)(...a),
  },
}));

// The cover (360 dp): the swipe layout is the folded screen's
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 360, height: 840, scale: 3, fontScale: 1 }),
}));

const NOW = T0 + 20 * 60_000;
const LEG_SET1 = { exerciseId: 'leg-press', setIndex: LIVE_WORKING_BASE };
let server: FakeLiveServer;
let db: Db;
let appHandlers: ((s: AppStateStatus) => void)[];

beforeEach(async () => {
  await liveFlushing();
  setTickHaptic.mockClear();
  setClock(() => NOW);
  db = createDb('memory');
  server = createFakeLiveServer();
  mockServer.current = server;
  resetLiveState();
  useAppConfig.setState({ liveCommands: true });
  useGymsNotice.setState({ toast: null, seq: 0 });
  useGymChoice.getState().clear();
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-12-02', cleared: false, notes: { disease: false, joint: false } });
  saveDraft(liveDraft());
  setWorkoutLayout('swipe');
  appHandlers = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation((type, handler) => {
    if (type === 'change') appHandlers.push(handler as (s: AppStateStatus) => void);
    return { remove: jest.fn() } as unknown as ReturnType<typeof AppState.addEventListener>;
  });
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
});
afterEach(() => {
  setClock(null);
  useAppConfig.setState({ liveCommands: false });
  Storage.removeItemSync(DRAFT_KEY);
  Storage.removeItemSync(LIVE_OUTBOX_KEY);
  Storage.removeItemSync(WORKOUT_LAYOUT_KEY);
  resetWorkoutLayoutCache();
  jest.restoreAllMocks();
});

async function open() {
  const view = await render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
      <ThemeProvider>
        <GymDayScreen db={db} />
      </ThemeProvider>
    </SafeAreaProvider>,
  );
  return view;
}
const stored = (): GymDraft => loadDraft()!;

const CHEST_SET1 = { exerciseId: 'chest-press', setIndex: LIVE_WORKING_BASE };
const openSlots = () => screen.queryAllByTestId(/^weight-row-/).map((el) => String(el.props.testID).replace('weight-row-', ''));

describe('voice on the swipe layout', () => {
  it('a set on another lift: the page stays, its segment updates, and Go to it takes you there', async () => {
    server.add(setDone(1, CHEST_SET1, { at: new Date(NOW - 20_000).toISOString() }));
    await open();
    await waitFor(() => expect(server.statusOf(uuid(1))).toEqual({ status: 'applied', refusal: null }));
    expect(stored().exercises['chest-press'].sets.find((s) => s.setIndex === 1 && !s.warmup)).toMatchObject({ done: true, byVoice: true });
    expect(openSlots()).toEqual(['leg-press']);
    expect(screen.getByTestId('swipe-seg-1').props.accessibilityLabel).toBe('Lift 2 of 6, Chest press, partly done');
    expect(screen.getByTestId('swipe-voice')).toHaveTextContent(`${fmt('swipe.voice', { name: 'Chest press', n: 1 })}${copy['swipe.voice.go']}`, { exact: false });
    expect(screen.getByTestId('swipe-voice-go').props.accessibilityLabel).toBe('Go to Chest press');
    await fireEvent.press(screen.getByTestId('swipe-voice-go'));
    expect(openSlots()).toEqual(['chest-press']);
    expect(screen.queryByTestId('swipe-voice')).toBeNull();
    // Back on leg press, the line doesn't come back for a set already seen
    await fireEvent.press(screen.getByTestId('swipe-seg-0'));
    expect(screen.queryByTestId('swipe-voice')).toBeNull();
  });

  it("voice finishing the lift shown doesn't move the page: it stays, done, with Next", async () => {
    server.add(setDone(1, LEG_SET1, { at: new Date(NOW - 60_000).toISOString() }));
    server.add(setDone(2, { exerciseId: 'leg-press', setIndex: LIVE_WORKING_BASE + 1 }, { at: new Date(NOW - 20_000).toISOString() }));
    await open();
    await waitFor(() => expect(server.statusOf(uuid(2))).toEqual({ status: 'applied', refusal: null }));
    expect(stored().exercises['leg-press'].sets.filter((s) => !s.warmup).every((s) => s.done)).toBe(true);
    expect(openSlots()).toEqual(['leg-press']);
    expect(screen.getByTestId('swipe-next-lift').props.accessibilityLabel).toBe('Next: Chest press');
    expect(screen.queryByTestId('swipe-voice')).toBeNull();
  });

  it('a set on the lift shown ticks there, with no Go to it line', async () => {
    server.add(setDone(1, LEG_SET1, { at: new Date(NOW - 20_000).toISOString() }));
    await open();
    await waitFor(() => expect(server.statusOf(uuid(1))).toEqual({ status: 'applied', refusal: null }));
    expect(openSlots()).toEqual(['leg-press']);
    expect(screen.queryByTestId('swipe-voice')).toBeNull();
  });
});
