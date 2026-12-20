/**
 * Live voice logging on the gym day (mcp-live-gym.md §4), end to end through the screen with an
 * in-memory server: publishing after Start and after every change, the polling gates, applying with
 * the toast, its Undo and the row's mic, the 409s, Finish and discard.
 */
import { Alert, AppState, StyleSheet, type AppStateStatus } from 'react-native';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { UNDO_TOAST_MS, useGymsNotice } from '@/features/gyms/notice';
import { useGymChoice } from '@/state/gymChoice';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { copy, fmt } from '../../copy';
import { listSessions } from '../../data';
import { DRAFT_KEY, loadDraft, saveDraft, type GymDraft } from '../../draft';
import { GymDayScreen } from '../../GymDayScreen';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../../readiness';
import { LIVE_OUTBOX_KEY, liveFlushing } from '../outbox';
import { findLiveSet, LIVE_WORKING_BASE } from '../snapshot';
import { resetLiveState } from '../session';
import { createFakeLiveServer, doLaterCmd, liveDraft, OTHER_SESSION, SESSION, setDone, T0, uuid, type FakeLiveServer } from '../testing';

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
const gets = () => server.count('GET');
const legRow = () => findLiveSet(loadDraft()!, LEG_SET1)!.row;
const stored = (): GymDraft => loadDraft()!;
async function settle() {
  await act(async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  });
}
const appTo = async (s: AppStateStatus) => {
  await act(async () => {
    for (const h of appHandlers) h(s);
  });
  await settle();
};

describe('publishing', () => {
  it('after Start (version 0), and after every change (+1); the version is kept in the draft', async () => {
    await open();
    await waitFor(() => expect(puts().length).toBeGreaterThanOrEqual(1));
    expect(puts()[0]).toMatchObject({ sessionClientId: SESSION, version: 0, current: { exerciseId: 'leg-press' } });
    const before = puts().length;
    await fireEvent.press(screen.getByTestId(`toggle-leg-press-0`));
    await waitFor(() => expect(puts().length).toBe(before + 1));
    const last = puts()[puts().length - 1];
    expect(last.version).toBe(puts()[before - 1].version + 1);
    expect(stored().live?.version).toBe(last.version);
  });

  it('flag off: nothing is published or polled', async () => {
    useAppConfig.setState({ liveCommands: false });
    server.add(setDone(1, LEG_SET1));
    await open();
    await settle();
    await fireEvent.press(screen.getByTestId(`toggle-leg-press-0`));
    await settle();
    expect(server.state.calls).toEqual([]);
    expect(stored().live?.version).toBeUndefined();
  });

  it('offline: only the newest snapshot goes once the network is back', async () => {
    server.state.offline = true;
    await open();
    await fireEvent.press(screen.getByTestId(`toggle-leg-press-0`));
    await settle();
    expect(JSON.parse(Storage.getItemSync(LIVE_OUTBOX_KEY)!).put.version).toBe(stored().live!.version);
    server.state.offline = false;
    server.state.calls = [];
    await appTo('active');
    await waitFor(() => expect(puts().length).toBe(1));
    expect(puts()[0].version).toBe(stored().live!.version);
  });
});

describe('polling and applying', () => {
  it('applies a command once voice is on: the set is ticked, tagged, said, and the toast offers Undo', async () => {
    server.add(setDone(1, LEG_SET1, { reps: 9, at: new Date(NOW - 20_000).toISOString() }));
    await open();
    await waitFor(() => expect(server.statusOf(uuid(1))).toEqual({ status: 'applied', refusal: null }));
    const row = legRow();
    expect(stored().exercises['leg-press'].sets[row]).toMatchObject({ done: true, reps: 9, byVoice: true });
    expect(screen.getByTestId(`voice-leg-press-${row}`, { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByLabelText(`Leg press ${fmt('lift.set', { n: 1 })}${copy['live.byVoice.a11y']}`)).toBeTruthy();
    expect(screen.getByTestId('toast')).toHaveTextContent(fmt('live.added', { n: 1, setsWord: 'set' }), { exact: false });
    expect(screen.getByLabelText(copy['live.undo'])).toBeTruthy();
    // The rest started from `at` (20 s ago on the rest timer's clock)
    expect(stored().rest!.endAt - Date.now()).toBeLessThanOrEqual(70_000);
    expect(stored().rest!.endAt - Date.now()).toBeGreaterThan(60_000);
    // The toast sits above the rest bar, never over it (device pass: Undo landed on +30 s)
    const layer = screen.getByTestId('gym-toast-layer');
    expect(StyleSheet.flatten(layer.props.style).bottom).toBeGreaterThan(0);
    // Republished: the set is no longer queued
    await waitFor(() => expect(puts()[puts().length - 1].queue).not.toContainEqual(LEG_SET1));
    // A working set, ticked by voice: no haptic (only a tap on the row gives one).
    expect(stored().exercises['leg-press'].sets[row].warmup).toBe(false);
    expect(setTickHaptic).not.toHaveBeenCalled();
  });

  it("the toast's Undo unticks those sets on the phone, ends the rest they started, and republishes; the command stays applied", async () => {
    server.add(setDone(1, LEG_SET1, { at: new Date(NOW - 20_000).toISOString() }));
    await open();
    await waitFor(() => expect(screen.getByTestId('toast')).toBeTruthy());
    const row = legRow();
    expect(stored().rest).not.toBeNull();
    const countdown = jest.requireMock('../../restCountdown') as { clearRestCountdown: jest.Mock };
    countdown.clearRestCountdown.mockClear();
    await fireEvent.press(screen.getByLabelText(copy['live.undo']));
    expect(stored().exercises['leg-press'].sets[row].done).toBe(false);
    expect(stored().rest).toBeNull();
    // The screen's rest alerts are told (onRestEnded): the countdown notification goes (QA 1 on #562)
    expect(countdown.clearRestCountdown).toHaveBeenCalled();
    expect(screen.queryByTestId('rest-dock')).toBeNull();
    expect(screen.queryByTestId(`voice-leg-press-${row}`, { includeHiddenElements: true })).toBeNull();
    await waitFor(() => expect(puts()[puts().length - 1].queue).toContainEqual(LEG_SET1));
    expect(server.statusOf(uuid(1))?.status).toBe('applied');
  });

  it('the voice toast with Undo is still up at 9.9 s, and gone after 10 s (UNDO_TOAST_MS)', async () => {
    expect(UNDO_TOAST_MS).toBe(10_000);
    jest.useFakeTimers({ now: NOW });
    try {
      server.add(setDone(1, LEG_SET1, { at: new Date(NOW - 20_000).toISOString() }));
      await open();
      await settle();
      await waitFor(() => expect(screen.getByTestId('toast')).toBeTruthy());
      expect(screen.getByTestId('toast')).toHaveTextContent(fmt('live.added', { n: 1, setsWord: 'set' }), { exact: false });
      await act(async () => {
        jest.advanceTimersByTime(9_900);
      });
      await settle();
      expect(screen.getByTestId('toast')).toHaveTextContent(fmt('live.added', { n: 1, setsWord: 'set' }), { exact: false });
      expect(screen.getByLabelText(copy['live.undo'])).toBeTruthy();
      await act(async () => {
        jest.advanceTimersByTime(100);
      });
      await settle();
      expect(screen.queryByTestId('toast')).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  it('voice off: published, never polled', async () => {
    server.state.voice = false;
    server.add(setDone(1, LEG_SET1));
    await open();
    await waitFor(() => expect(puts().length).toBe(1));
    await settle();
    expect(gets()).toBe(0);
  });

  it('every 5 s while mounted; none in the background; once on return; none once unmounted', async () => {
    jest.useFakeTimers({ now: NOW });
    try {
      const view = await open();
      await waitFor(() => expect(gets()).toBe(1));
      await act(async () => {
        jest.advanceTimersByTime(5_000);
      });
      await settle();
      expect(gets()).toBe(2);
      await appTo('background');
      await act(async () => {
        jest.advanceTimersByTime(20_000);
      });
      await settle();
      expect(gets()).toBe(2);
      await appTo('active');
      expect(gets()).toBe(3);
      await act(async () => {
        await view.unmount();
      });
      await act(async () => {
        jest.advanceTimersByTime(20_000);
      });
      expect(gets()).toBe(3);
    } finally {
      jest.useRealTimers();
    }
  });

  it('a command for a set ticked on the phone is refused already_done, and a bad one invalid, without stopping the next', async () => {
    await open();
    await waitFor(() => expect(gets()).toBe(1));
    await fireEvent.press(screen.getByTestId(`toggle-leg-press-${legRow()}`));
    server.add({ ...setDone(1, LEG_SET1), reps: 99 });
    server.add(setDone(2, LEG_SET1));
    server.add(doLaterCmd(3));
    await appTo('background');
    await appTo('active');
    await waitFor(() => expect(server.statusOf(uuid(3))?.status).toBe('applied'));
    expect(server.statusOf(uuid(1))).toEqual({ status: 'refused', refusal: 'invalid' });
    expect(server.statusOf(uuid(2))).toEqual({ status: 'refused', refusal: 'already_done' });
    expect(screen.queryByTestId('toast')).toBeNull();
  });
});

describe('voice logging at a gym pace (QA 1 on #803)', () => {
  /** What the server's log_set does: a set_done for the set its snapshot names as current. */
  const logCurrent = (n: number) => {
    const c = server.state.snapshot!.current!;
    server.add(setDone(n, { exerciseId: c.exerciseId, setIndex: c.setIndex }, { reps: c.reps, weight: c.weight, at: new Date(Date.now()).toISOString() }));
  };
  const doneSets = () => Object.values(stored().exercises).reduce((n, x) => n + x.sets.filter((s) => s.done).length, 0);

  it('11 log_sets 45 s apart tick 11 sets, even when the server holds a newer version (409 stale_snapshot)', async () => {
    jest.useFakeTimers({ now: NOW });
    try {
      await open();
      await waitFor(() => expect(gets()).toBeGreaterThanOrEqual(1));
      for (let n = 1; n <= 11; n++) {
        // Twice in the run the server holds a version past the phone's (as after a bump the phone
        // lost): its next PUT gets 409 stale_snapshot, as on the device
        if (n === 3 || n === 8) server.state.snapshot = { ...server.state.snapshot!, version: server.state.snapshot!.version + 5 };
        logCurrent(n);
        await act(async () => {
          jest.advanceTimersByTime(45_000);
        });
        await settle();
        await waitFor(() => expect(server.statusOf(uuid(n))?.status).toBe('applied'));
        await settle();
      }
      expect(doneSets()).toBe(11);
      // Every result is "applied", never "already_done" (the old snapshot's set again)
      for (let n = 1; n <= 11; n++) expect(server.statusOf(uuid(n))).toEqual({ status: 'applied', refusal: null });
      // The server's snapshot is the phone's latest: no PUT was left refused
      expect(server.state.snapshot!.version).toBe(stored().live!.version);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('the 409s', () => {
  it('stale_snapshot: ignored, publishing goes on', async () => {
    await open();
    await waitFor(() => expect(puts().length).toBe(1));
    server.state.snapshot = { ...server.state.snapshot!, version: 999 };
    await fireEvent.press(screen.getByTestId(`toggle-leg-press-0`));
    await settle();
    expect(screen.queryByText(copy['live.held'])).toBeNull();
    expect(stored().live?.held).toBeUndefined();
  });

  it('held_by_other_session: stops publishing and polling for this session, and says so once', async () => {
    // A session opened later on another phone holds voice logging
    server.state.snapshot = { sessionClientId: OTHER_SESSION, openedAt: new Date(NOW).toISOString(), version: 0, units: 'lb', current: null, next: null, restEndsAt: null, queue: [], exercises: [] };
    server.add(setDone(1, LEG_SET1));
    await open();
    await waitFor(() => expect(screen.getByText(copy['live.held'])).toBeTruthy());
    expect(stored().live?.held).toBe(true);
    const n = server.state.calls.length;
    await fireEvent.press(screen.getByTestId(`toggle-leg-press-0`));
    await appTo('active');
    expect(server.state.calls.length).toBe(n);
    expect(gets()).toBe(0);
  });
});

describe('Finish and discard', () => {
  // Finish with sets left asks in the app's own sheet (ConfirmSheet), not the stock Alert
  const finishAsk = () => screen.queryAllByTestId('finish-confirm-panel');
  const pressConfirmButton = async (label: string) => {
    await fireEvent.press(within(screen.getByTestId('finish-confirm-panel')).getByRole('button', { name: label }));
    await settle();
  };

  it('Finish polls once, applies, saves (with no voice tag), then closes the snapshot', async () => {
    await open();
    await waitFor(() => expect(gets()).toBe(1));
    server.add(setDone(1, LEG_SET1, { reps: 7 }));
    await fireEvent.press(screen.getByTestId('finish-save'));
    await waitFor(() => expect(finishAsk()).toHaveLength(1));
    expect(server.statusOf(uuid(1))?.status).toBe('applied');
    await pressConfirmButton(copy['lift.finish.yes']);
    const [session] = listSessions(db);
    expect(session.sets.find((s) => s.exerciseId === 'leg-press' && !s.warmup && s.done)?.reps).toBe(7);
    expect(JSON.stringify(session)).not.toMatch(/byVoice|ticks/);
    await waitFor(() => expect(server.count('DELETE')).toBe(1));
    expect(server.state.snapshot).toBeNull();
  });

  it('a second tap on Finish while it polls does nothing: one confirm, one save (QA 1 on #562)', async () => {
    await open();
    await waitFor(() => expect(gets()).toBe(1));
    let release!: () => void;
    server.state.pendingHold = new Promise<void>((r) => (release = r));
    await fireEvent.press(screen.getByTestId('finish-save'));
    await fireEvent.press(screen.getByTestId('finish-save'));
    await settle();
    expect(finishAsk()).toHaveLength(0);
    server.state.pendingHold = null;
    await act(async () => release());
    await settle();
    await waitFor(() => expect(finishAsk()).toHaveLength(1));
    await pressConfirmButton(copy['lift.finish.yes']);
    // Answered once, it doesn't ask again (a second queued ask would reopen it)
    await settle();
    expect(finishAsk()).toHaveLength(0);
    expect(listSessions(db)).toHaveLength(1);
  });

  it('discard refuses the pending commands (session_closed) and closes the snapshot', async () => {
    server.state.voice = false;
    await open();
    await waitFor(() => expect(puts().length).toBe(1));
    server.add(setDone(1, LEG_SET1));
    await fireEvent.press(screen.getByTestId('discard'));
    // The app's own confirm sheet (no stock alert).
    // The sheet's Discard is press and hold (Hold to finish's pattern): a full hold, then release.
    await fireEvent(screen.getByTestId('discard-yes'), 'pressIn');
    await fireEvent(screen.getByTestId('discard-yes'), 'longPress');
    await fireEvent(screen.getByTestId('discard-yes'), 'pressOut');
    await settle();
    await waitFor(() => expect(server.count('DELETE')).toBe(1));
    expect(server.statusOf(uuid(1))).toEqual({ status: 'refused', refusal: 'session_closed' });
    expect(server.state.calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });
});
