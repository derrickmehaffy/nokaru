/**
 * Voice control part 2 on the gym day (mcp-voice-control.md), end to end through the screen with an
 * in-memory server: `accepts` with the flag, a voice finish saving as End workout does (a running
 * timer credited), the skip toast's one-tap Undo, and "Changed by Claude" until the next tick.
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
import { listSessions } from '../../data';
import { DRAFT_KEY, loadDraft, saveDraft, type GymDraft } from '../../draft';
import { GymDayScreen } from '../../GymDayScreen';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../../readiness';
import { LIVE_OUTBOX_KEY, liveFlushing } from '../outbox';
import { resetLiveState } from '../session';
import { createFakeLiveServer, finishCmd, liveDraft, setWeightCmd, skipCmd, T0, uuid, type FakeLiveServer } from '../testing';
import { SLOTS } from '@nokaru/shared';
import { addLift, toggleSetDone } from '../../draft';
import { stampLiveKeys } from '../snapshot';
import type { LiveSnapshot } from '@nokaru/shared';
import type { SlotId } from '../../library';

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

const NOW = T0 + 20 * 60_000;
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
  useAppConfig.setState({ liveCommands: true, voiceControl: true });
  useGymsNotice.setState({ toast: null, seq: 0 });
  useGymChoice.getState().clear();
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-12-02', cleared: false, notes: { disease: false, joint: false } });
  saveDraft(liveDraft());
  appHandlers = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation((type, handler) => {
    if (type === 'change') appHandlers.push(handler as (s: AppStateStatus) => void);
    return { remove: jest.fn() } as unknown as ReturnType<typeof AppState.addEventListener>;
  });
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
});
afterEach(() => {
  setClock(null);
  useAppConfig.setState({ liveCommands: false, voiceControl: false });
  Storage.removeItemSync(DRAFT_KEY);
  Storage.removeItemSync(LIVE_OUTBOX_KEY);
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
const puts = () => server.state.calls.filter((c) => c.method === 'PUT').map((c) => c.body as { version: number; queue: unknown[] });
const stored = (): GymDraft => loadDraft()!;

/** Every set of every lift ticked: nothing left, so a voice finish may end it. */
function allDone(d: GymDraft): GymDraft {
  const exercises = { ...d.exercises };
  for (const slot of SLOTS as readonly SlotId[]) {
    let sets = exercises[slot].sets;
    sets.forEach((s, i) => {
      if (!s.done) sets = toggleSetDone(sets, i, T0 + 60_000);
    });
    exercises[slot] = { ...exercises[slot], sets };
  }
  return { ...d, exercises };
}

describe('voice control part 2 on the gym day', () => {
  it('the snapshot says what this build applies, with the flag only', async () => {
    await open();
    await waitFor(() => expect(puts().length).toBeGreaterThanOrEqual(1));
    expect(puts()[0]).toMatchObject({ accepts: ['finish', 'skip_lift', 'set_weight', 'add_lift'], added: 0 });
  });

  it('without the flag (an older server): no accepts, nothing else changes', async () => {
    useAppConfig.setState({ voiceControl: false });
    await open();
    await waitFor(() => expect(puts().length).toBeGreaterThanOrEqual(1));
    expect(puts()[0]).not.toHaveProperty('accepts');
    expect(puts()[0]).not.toHaveProperty('added');
  });

  it('a voice finish saves the session as End workout does: a running finisher credited, the snapshot closed', async () => {
    const started = Date.now() - 7 * 60_000 - 5_000;
    saveDraft({ ...allDone(liveDraft()), finisher: { endAt: Date.now() + 10 * 60_000, startedAt: started, doneMinutes: null } });
    server.add(finishCmd(1));
    await open();
    await waitFor(() => expect(listSessions(db)).toHaveLength(1));
    const [session] = listSessions(db);
    expect(session.cardio).toContainEqual(expect.objectContaining({ kind: 'finisher', minutes: 7 }));
    await waitFor(() => expect(server.count('DELETE')).toBe(1));
    expect(server.statusOf(uuid(1))).toEqual({ status: 'applied', refusal: null });
    // The result went before the snapshot's delete (a DELETE refuses what's still pending)
    const order = server.state.calls.filter((c) => c.method === 'POST' || c.method === 'DELETE').map((c) => c.method);
    expect(order).toEqual(['POST', 'DELETE']);
    expect(loadDraft()).toBeNull();
  });

  it('a voice finish with sets left is refused, and nothing is saved', async () => {
    server.add(finishCmd(1));
    await open();
    await waitFor(() => expect(server.statusOf(uuid(1))).toEqual({ status: 'refused', refusal: 'changed' }));
    expect(listSessions(db)).toHaveLength(0);
    expect(loadDraft()).not.toBeNull();
  });

  it("a voice skip says so with a one-tap Undo, which brings the lift back", async () => {
    server.add(skipCmd(1, 'leg-press'));
    await open();
    await waitFor(() => expect(server.statusOf(uuid(1))?.status).toBe('applied'));
    expect(stored().exercises['leg-press'].skippedForSession).toBe(true);
    expect(screen.getByTestId('toast')).toHaveTextContent(fmt('live.skipped', { name: 'Leg press' }), { exact: false });
    await fireEvent.press(screen.getByLabelText(copy['live.undo']));
    expect(stored().exercises['leg-press'].skippedForSession).toBeUndefined();
    expect(stored().exercises['leg-press'].sets.length).toBeGreaterThan(0);
    await waitFor(() => expect(puts()[puts().length - 1].queue).toContainEqual(expect.objectContaining({ exerciseId: 'leg-press' })));
  });

  it('a lift skipped by voice reads "Skipped today" with Undo on its row, never "not possible here" (the PM on #792)', async () => {
    server.add(skipCmd(1, 'leg-press'));
    await open();
    await waitFor(() => expect(server.statusOf(uuid(1))?.status).toBe('applied'));
    const row = screen.getByTestId('skipped-leg-press');
    expect(row).toHaveTextContent(fmt('lift.skip.today', { machine: 'Leg press' }), { exact: false });
    expect(row).not.toHaveTextContent(copy['lift.skip.change'], { exact: false });
    expect(screen.queryByTestId('skip-change-leg-press')).toBeNull();
    await fireEvent.press(screen.getByTestId('skip-undo-leg-press'));
    expect(stored().exercises['leg-press'].skippedForSession).toBeUndefined();
    expect(screen.queryByTestId('skipped-leg-press')).toBeNull();
  });

  it('"Changed by Claude" under the weight after a voice set_weight, until the next tick', async () => {
    server.add(setWeightCmd(1, 'leg-press', 120));
    await open();
    await waitFor(() => expect(server.statusOf(uuid(1))?.status).toBe('applied'));
    expect(screen.getByTestId('weight-by-voice-leg-press')).toHaveTextContent(copy['live.changedWeight']);
    const row = stored().exercises['leg-press'].sets.findIndex((s) => !s.warmup);
    expect(stored().exercises['leg-press'].sets[row].weight).toBe(120);
    // The card's Weight field says the same (QA 1 and the PM on #792)
    expect(screen.getByTestId('weight-leg-press').props.value).toBe('120');
    await fireEvent.press(screen.getByTestId(`toggle-leg-press-${row}`));
    expect(screen.queryByTestId('weight-by-voice-leg-press')).toBeNull();
  });

  it('on a caution day, an added barbell lift whose note is unanswered is published but never queued', async () => {
    setReadiness({ tier: 'caution', date: '2026-12-02', cleared: false, notes: { disease: false, joint: true } });
    saveDraft(stampLiveKeys(addLift(allDone(liveDraft()), 'barbell-deadlift')));
    await open();
    await waitFor(() => expect(puts().length).toBeGreaterThanOrEqual(1));
    const s = puts()[puts().length - 1] as unknown as LiveSnapshot;
    expect(s.exercises.some((e) => e.exerciseId === 'barbell-deadlift')).toBe(true);
    expect(s.queue.some((r) => r.exerciseId === 'barbell-deadlift')).toBe(false);
  });
});
