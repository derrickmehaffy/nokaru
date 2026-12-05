/**
 * "Log as planned" through the gym day (restAction.ts): the notification a tap schedules carries
 * the action for the set the day offers next; a press ticks it as the tap does; the open screen takes
 * the tick over (at once in the foreground, on the return from the background) and says so with a
 * toast whose Undo unticks; the screen's own rest changes kill the nonce (+30 s, −15 s, Skip, the
 * rest's end, Finish, Discard); the fallback (a response the app was opened with) runs the same
 * handler, and opening alone never ticks; the live snapshot republishes after a notification tick.
 */
import { AppState, Vibration, type AppStateStatus } from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createDb, type Db } from '@/data/db';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { UNDO_TOAST_MS, useGymsNotice } from '@/features/gyms/notice';
import { useGymChoice } from '@/state/gymChoice';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { SheetRoot } from '@/ui/AdaptiveSheet';
import { copy, fmt } from '../copy';
import { clearDraft, DRAFT_KEY, loadDraft, rekeyDraftGym, saveDraft, type GymDraft } from '../draft';
import { EXACT_ASK_KEY } from '../exactAlarm';
import { GymDayScreen } from '../GymDayScreen';
import { LIVE_OUTBOX_KEY, liveFlushing } from '../live/outbox';
import { resetLiveState } from '../live/session';
import { createFakeLiveServer, liveDraft, T0, type FakeLiveServer } from '../live/testing';
import { resetRestDoneCategory } from '../notify';
import { ACCOUNT_KEY, LOG_PLANNED_ACTION, readRestAction, REST_DONE_CATEGORY, type RestActionData } from '../restAction';
import { handleRestActionResponse, resetRestActionListener } from '../restActionHandler';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';

/** Signed in: the session token exists (a test signs out by clearing it). */
const mockSecure = new Map<string, string>([['auth.token', 'test-session-token']]);
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async (k: string) => mockSecure.get(k) ?? null),
  setItemAsync: jest.fn(async (k: string, v: string) => void mockSecure.set(k, v)),
  deleteItemAsync: jest.fn(async (k: string) => void mockSecure.delete(k)),
}));
jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
let mockBytes = 0;
jest.mock('expo-crypto', () => ({
  randomUUID: jest.fn(() => 'c0000000-0000-4000-8000-000000000009'),
  getRandomBytes: jest.fn((n: number) => {
    mockBytes++;
    return Uint8Array.from({ length: n }, (_, i) => (mockBytes * 31 + i) % 256);
  }),
}));
jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(async () => ({ granted: true, canAskAgain: true })),
  requestPermissionsAsync: jest.fn(async () => ({ granted: true })),
  getExactAlarmPermissionsAsync: jest.fn(async () => ({ granted: true })),
  setNotificationChannelAsync: jest.fn(async () => null),
  setNotificationCategoryAsync: jest.fn(async () => null),
  scheduleNotificationAsync: jest.fn(async () => 'notif-1'),
  cancelScheduledNotificationAsync: jest.fn(async () => undefined),
  dismissNotificationAsync: jest.fn(async () => undefined),
  setNotificationHandler: jest.fn(),
  addNotificationReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  getLastNotificationResponseAsync: jest.fn(async () => null),
  clearLastNotificationResponseAsync: jest.fn(async () => undefined),
  AndroidImportance: { HIGH: 4 },
  SchedulableTriggerInputTypes: { DATE: 'date' },
}));
const notif = jest.requireMock<Record<string, jest.Mock>>('expo-notifications');
jest.mock('../restCountdown', () => ({ showRestCountdown: jest.fn(), clearRestCountdown: jest.fn() }));
// The set-tick haptic (gym/haptics.ts): only a tap on a working set's row asks for one.
jest.mock('../haptics', () => ({ setTickHaptic: jest.fn() }));
const setTickHaptic = (jest.requireMock('../haptics') as { setTickHaptic: jest.Mock }).setTickHaptic;
const mockServer: { current: FakeLiveServer | null } = { current: null };
jest.mock('../live/api', () => ({
  liveApi: {
    put: (...a: unknown[]) => (mockServer.current!.api.put as (...x: unknown[]) => unknown)(...a),
    remove: (...a: unknown[]) => (mockServer.current!.api.remove as (...x: unknown[]) => unknown)(...a),
    pending: (...a: unknown[]) => (mockServer.current!.api.pending as (...x: unknown[]) => unknown)(...a),
    result: (...a: unknown[]) => (mockServer.current!.api.result as (...x: unknown[]) => unknown)(...a),
  },
}));

const NOW = T0 + 20 * 60_000;
let db: Db;
let appHandlers: ((s: AppStateStatus) => void)[];
let appState: AppStateStatus;

/** Finish, with sets left: it asks in the app's own sheet (ConfirmSheet), and Finish there saves. */
async function finishAndSave() {
  await fireEvent.press(screen.getByTestId('finish-save'));
  await fireEvent.press(within(screen.getByTestId('finish-confirm-panel')).getByRole('button', { name: copy['lift.finish.yes'] }));
}
beforeEach(() => {
  mockSecure.set('auth.token', 'test-session-token');
  jest.useFakeTimers({ now: NOW });
  db = createDb('memory');
  mockServer.current = createFakeLiveServer();
  resetLiveState();
  resetRestDoneCategory();
  resetRestActionListener();
  useGymsNotice.setState({ toast: null, seq: 0 });
  useGymChoice.getState().clear();
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  Storage.setItemSync(EXACT_ASK_KEY, 'declined');
  Storage.setItemSync(ACCOUNT_KEY, 'u-account-1');
  Storage.removeItemSync('gym.restNotifId');
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-12-02', cleared: false, notes: { disease: false, joint: false } });
  clearDraft();
  saveDraft(liveDraft());
  for (const m of Object.values(notif)) if (typeof m === 'function' && 'mockClear' in m) m.mockClear();
  appHandlers = [];
  appState = 'active';
  Object.defineProperty(AppState, 'currentState', { get: () => appState, configurable: true });
  jest.spyOn(AppState, 'addEventListener').mockImplementation((type, handler) => {
    if (type === 'change') appHandlers.push(handler as (s: AppStateStatus) => void);
    return { remove: jest.fn() } as unknown as ReturnType<typeof AppState.addEventListener>;
  });
  jest.spyOn(Vibration, 'vibrate').mockImplementation(() => undefined);
});
afterEach(async () => {
  useAppConfig.setState({ liveCommands: false });
  jest.useRealTimers();
  jest.restoreAllMocks();
  clearDraft();
  Storage.removeItemSync(LIVE_OUTBOX_KEY);
  Storage.removeItemSync(ACCOUNT_KEY);
  await liveFlushing();
});

async function flush() {
  await act(async () => {
    for (let i = 0; i < 12; i++) await Promise.resolve();
  });
}
async function open() {
  await render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
      <ThemeProvider>
        <SheetRoot>
          <GymDayScreen db={db} />
        </SheetRoot>
      </ThemeProvider>
    </SafeAreaProvider>,
  );
  await flush();
}
const appTo = async (s: AppStateStatus) => {
  appState = s;
  await act(async () => {
    for (const h of appHandlers) h(s);
  });
  await flush();
};
/** What the last "Rest done" carries. */
const lastContent = () => notif.scheduleNotificationAsync.mock.calls.at(-1)?.[0].content as { data: RestActionData; categoryIdentifier?: string };
const press = (data: unknown, action = LOG_PLANNED_ACTION) => ({
  actionIdentifier: action,
  notification: { request: { identifier: 'notif-1', content: { categoryIdentifier: REST_DONE_CATEGORY, data } } },
});
const legSets = () => loadDraft()!.exercises['leg-press'].sets;
/** The set a row is, without the time it was ticked and the device-only tag. */
const plain = (d: GymDraft, row: number) => {
  const { doneAt: _t, fromNotification: _n, liveKey: _k, ...rest } = d.exercises['leg-press'].sets[row];
  return rest;
};

/** Tick leg press's first warm-up by tap: its rest starts and "Rest done" is scheduled with the action. */
async function tapFirst() {
  await open();
  await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
  await flush();
  return lastContent();
}

describe('the notification a tap schedules', () => {
  it('carries the action for the next set: three ids, the category', async () => {
    const c = await tapFirst();
    expect(c.categoryIdentifier).toBe(REST_DONE_CATEGORY);
    expect(Object.keys(c.data).sort()).toEqual(['draftClientId', 'nonce', 'setKey']);
    expect(c.data.setKey).toBe('leg-press:w2');
    expect(readRestAction()?.nonce).toBe(c.data.nonce);
  });
});

describe('a press, the gym day open', () => {
  it('ticks the set as a tap would (same row, same rest), and the toast says so', async () => {
    // The tap's result, for comparison
    const c = await tapFirst();
    await fireEvent.press(screen.getByTestId('toggle-leg-press-1'));
    await flush();
    const tapped = loadDraft()!;
    await screen.unmount();

    clearDraft();
    saveDraft(liveDraft());
    useGymsNotice.setState({ toast: null, seq: 0 });
    const c2 = await tapFirst();
    expect(c2.data.setKey).toBe(c.data.setKey);
    expect(await act(() => handleRestActionResponse(press(c2.data)))).toBe('ticked');
    await flush();
    const byNotif = loadDraft()!;
    expect(plain(byNotif, 1)).toEqual(plain(tapped, 1));
    expect(byNotif.exercises['leg-press'].sets[1].fromNotification).toBe(true);
    expect(byNotif.rest).toEqual(tapped.rest);
    // On the screen: the row is done, and the toast
    expect(screen.getByTestId('toast')).toHaveTextContent(fmt('rest.action.logged', { n: 1, setsWord: 'set' }), { exact: false });
    // The screen holds the tick: its next edit keeps it
    await fireEvent.press(screen.getByTestId('toggle-leg-press-2'));
    await flush();
    expect(legSets()[1].done).toBe(true);
    expect(legSets()[1].fromNotification).toBe(true);
  });

  it('a working set ticked from the notification: no haptic; the next working set tapped: one', async () => {
    setTickHaptic.mockClear();
    await tapFirst();
    // Leg press's warm-ups by tap: no haptic (warm-ups never give one).
    await fireEvent.press(screen.getByTestId('toggle-leg-press-1'));
    await flush();
    expect(legSets().slice(0, 2).map((s) => [s.warmup, s.done])).toEqual([
      [true, true],
      [true, true],
    ]);
    expect(setTickHaptic).not.toHaveBeenCalled();
    // "Log as planned" for the first working set.
    const c = lastContent();
    expect(c.data.setKey).not.toMatch(/:w\d$/);
    expect(await act(() => handleRestActionResponse(press(c.data)))).toBe('ticked');
    await flush();
    expect(legSets()[2]).toMatchObject({ warmup: false, done: true, fromNotification: true });
    expect(setTickHaptic).not.toHaveBeenCalled();
    // The next working set by tap: one.
    await fireEvent.press(screen.getByTestId('toggle-leg-press-3'));
    await flush();
    expect(legSets()[3]).toMatchObject({ warmup: false, done: true });
    expect(setTickHaptic).toHaveBeenCalledTimes(1);
  });

  it("the toast's Undo unticks the set and ends the rest it started; the nonce goes with it", async () => {
    const c = await tapFirst();
    await act(() => handleRestActionResponse(press(c.data)));
    await flush();
    expect(readRestAction()).not.toBeNull();
    await fireEvent.press(screen.getByLabelText(copy['rest.action.undo']));
    await flush();
    expect(legSets()[1].done).toBe(false);
    expect(legSets()[1].fromNotification).toBeUndefined();
    expect(loadDraft()!.rest).toBeNull();
    expect(readRestAction()).toBeNull();
  });
});

describe("the toast's time (UNDO_TOAST_MS)", () => {
  it('"1 set logged from the notification" with Undo is still up at 9.9 s, and gone after 10 s', async () => {
    expect(UNDO_TOAST_MS).toBe(10_000);
    const c = await tapFirst();
    await act(() => handleRestActionResponse(press(c.data)));
    await flush();
    expect(screen.getByTestId('toast')).toHaveTextContent(fmt('rest.action.logged', { n: 1, setsWord: 'set' }), { exact: false });
    await act(async () => {
      jest.advanceTimersByTime(9_900);
    });
    await flush();
    expect(screen.getByTestId('toast')).toHaveTextContent(fmt('rest.action.logged', { n: 1, setsWord: 'set' }), { exact: false });
    expect(screen.getByLabelText(copy['rest.action.undo'])).toBeOnTheScreen();
    await act(async () => {
      jest.advanceTimersByTime(100);
    });
    await flush();
    expect(screen.queryByTestId('toast')).toBeNull();
  });
});

describe('a press with the app in the background', () => {
  it('the screen takes the tick over on the return, then the toast; the live snapshot republishes then', async () => {
    useAppConfig.setState({ liveCommands: true });
    const c = await tapFirst();
    await appTo('background');
    const background = lastContent();
    // Going to the background rescheduled "Rest done": a new nonce, the old one dead
    expect(background.data.nonce).not.toBe(c.data.nonce);
    expect(await act(() => handleRestActionResponse(press(c.data)))).toBe('refused');
    const putsBefore = mockServer.current!.state.calls.filter((x) => x.method === 'PUT').length;
    expect(await act(() => handleRestActionResponse(press(background.data)))).toBe('ticked');
    await flush();
    expect(screen.queryByTestId('toast')).toBeNull();
    expect(mockServer.current!.state.calls.filter((x) => x.method === 'PUT').length).toBe(putsBefore);
    await appTo('active');
    await act(async () => {
      jest.advanceTimersByTime(50);
    });
    await flush();
    expect(screen.getByTestId('toast')).toHaveTextContent(fmt('rest.action.logged', { n: 1, setsWord: 'set' }), { exact: false });
    expect(legSets()[1].done).toBe(true);
    const puts = mockServer.current!.state.calls.filter((x) => x.method === 'PUT');
    expect(puts.length).toBeGreaterThan(putsBefore);
    const last = puts.at(-1)!.body as { exercises: { exerciseId: string; sets: { done: boolean }[] }[] };
    const leg = last.exercises.find((e) => e.exerciseId === 'leg-press')!;
    expect(leg.sets.filter((s) => s.done)).toHaveLength(2);
  });

  it('device pass on 5c93c5a4: the app alive in the background, its timers running past the rest\'s end, then the press from the task and the listener at once: one tick, kept, taken over on the return', async () => {
    const c = await tapFirst();
    await appTo('background');
    const armed = lastContent();
    // The rest runs out while the app is alive in the background: the screen's own timer fires
    await act(async () => {
      jest.advanceTimersByTime(5 * 60_000);
    });
    await flush();
    // The nonce of the notification that just arrived is still good
    expect(readRestAction()?.nonce).toBe(armed.data.nonce);
    expect(armed.data.nonce).not.toBe(c.data.nonce);
    // Android runs the task, and the app's listener hears the same press
    const outs = await act(() => Promise.all([handleRestActionResponse(press(armed.data)), handleRestActionResponse(press(armed.data))]));
    expect(outs.sort()).toEqual(['refused', 'ticked']);
    await flush();
    expect(legSets()[1].done).toBe(true);
    expect(loadDraft()!.rest).not.toBeNull();
    // A write by the screen while still in the background (a gym re-key from sync) keeps the tick
    rekeyDraftGym(loadDraft()!.gymClientId!, 'g-rekeyed');
    await flush();
    expect(legSets()[1].done).toBe(true);
    expect(loadDraft()!.gymClientId).toBe('g-rekeyed');
    await appTo('active');
    await flush();
    expect(legSets()[1].done).toBe(true);
    expect(legSets()[1].fromNotification).toBe(true);
    expect(screen.getByTestId('toast')).toHaveTextContent(fmt('rest.action.logged', { n: 1, setsWord: 'set' }), { exact: false });
    // One tick, not two
    expect(legSets().filter((s) => s.done)).toHaveLength(2);
  });

  it('M25: a tick not yet told of when Finish saves: no "logged from the notification" toast on the return, and no draft written back', async () => {
    const c = await tapFirst();
    await appTo('background');
    const armed = lastContent();
    expect(armed.data.nonce).not.toBe(c.data.nonce);
    expect(await act(() => handleRestActionResponse(press(armed.data)))).toBe('ticked');
    await flush();
    // Still in the background: an edit takes the tick over (unshown), then Finish saves it
    await fireEvent.press(screen.getByTestId('toggle-leg-press-2'));
    await flush();
    expect(legSets()[1].fromNotification).toBe(true);
    expect(loadDraft()!.notif!.ticks.every((t) => !t.shown)).toBe(true);
    await finishAndSave();
    await flush();
    expect(Storage.getItemSync(DRAFT_KEY)).toBeNull();
    useGymsNotice.setState({ toast: null, seq: 0 });
    await appTo('active');
    await act(async () => {
      jest.advanceTimersByTime(50);
    });
    await flush();
    expect(useGymsNotice.getState().toast).toBeNull();
    expect(screen.queryByTestId('toast')).toBeNull();
    // Marking the tick shown would have saved the finished draft again
    expect(Storage.getItemSync(DRAFT_KEY)).toBeNull();
  });

  it('opened later (the app was killed): the toast shows on mount', async () => {
    const c = await tapFirst();
    await screen.unmount();
    expect(await handleRestActionResponse(press(c.data))).toBe('ticked');
    useGymsNotice.setState({ toast: null, seq: 0 });
    await open();
    expect(screen.getByTestId('toast')).toHaveTextContent(fmt('rest.action.logged', { n: 1, setsWord: 'set' }), { exact: false });
    // Told once: the next visit doesn't say it again
    await screen.unmount();
    useGymsNotice.setState({ toast: null, seq: 0 });
    await open();
    expect(screen.queryByTestId('toast')).toBeNull();
  });
});

describe("the screen's own rest changes kill the nonce", () => {
  const pressSub = async () => {
    if (!screen.queryByTestId('rest-sub')) await fireEvent.press(screen.getByTestId('rest-expand'));
    await fireEvent.press(screen.getByTestId('rest-sub'));
    await flush();
  };

  it('+30 s and −15 s: replaced (the old press does nothing, the new one ticks)', async () => {
    const c = await tapFirst();
    await fireEvent.press(screen.getByTestId('rest-add'));
    await flush();
    const added = lastContent();
    expect(added.data.nonce).not.toBe(c.data.nonce);
    await pressSub();
    const cut = lastContent();
    expect(cut.data.nonce).not.toBe(added.data.nonce);
    expect(await act(() => handleRestActionResponse(press(c.data)))).toBe('refused');
    expect(await act(() => handleRestActionResponse(press(added.data)))).toBe('refused');
    expect(await act(() => handleRestActionResponse(press(cut.data)))).toBe('ticked');
  });

  it('Skip: cleared', async () => {
    const c = await tapFirst();
    await fireEvent(screen.getByTestId('rest-skip'), 'longPress');
    await flush();
    expect(readRestAction()).toBeNull();
    expect(await act(() => handleRestActionResponse(press(c.data)))).toBe('refused');
  });

  it("the rest's end on the screen: cleared", async () => {
    const c = await tapFirst();
    await act(async () => {
      jest.advanceTimersByTime(5 * 60_000);
    });
    await flush();
    expect(loadDraft()!.rest).toBeNull();
    expect(readRestAction()).toBeNull();
    expect(await act(() => handleRestActionResponse(press(c.data)))).toBe('refused');
  });

  it('Finish: cleared, and no draft to tick', async () => {
    const c = await tapFirst();
    await finishAndSave();
    await flush();
    expect(Storage.getItemSync(DRAFT_KEY)).toBeNull();
    expect(readRestAction()).toBeNull();
    expect(await act(() => handleRestActionResponse(press(c.data)))).toBe('refused');
    expect(Storage.getItemSync(DRAFT_KEY)).toBeNull();
  });

  it('Discard: cleared, and no draft to tick', async () => {
    const c = await tapFirst();
    await fireEvent.press(screen.getByTestId('discard'));
    await flush();
    await fireEvent(screen.getByTestId('discard-yes'), 'pressIn');
    await fireEvent(screen.getByTestId('discard-yes'), 'longPress');
    await fireEvent(screen.getByTestId('discard-yes'), 'pressOut');
    await flush();
    expect(Storage.getItemSync(DRAFT_KEY)).toBeNull();
    expect(readRestAction()).toBeNull();
    expect(await act(() => handleRestActionResponse(press(c.data)))).toBe('refused');
  });
});

describe('the fallback (the action opens the app)', () => {
  it('the gym day runs the same handler on the response it was opened with', async () => {
    const c = await tapFirst();
    await screen.unmount();
    notif.getLastNotificationResponseAsync.mockResolvedValueOnce(press(c.data));
    useGymsNotice.setState({ toast: null, seq: 0 });
    await open();
    await flush();
    expect(legSets()[1].done).toBe(true);
    expect(screen.getByTestId('toast')).toHaveTextContent(fmt('rest.action.logged', { n: 1, setsWord: 'set' }), { exact: false });
  });

  it('opening by a plain tap (or opening at all) never ticks', async () => {
    const c = await tapFirst();
    await screen.unmount();
    notif.getLastNotificationResponseAsync.mockResolvedValueOnce(press(c.data, 'expo.modules.notifications.actions.DEFAULT'));
    await open();
    await flush();
    expect(legSets()[1].done).toBe(false);
    expect(notif.dismissNotificationAsync).not.toHaveBeenCalled();
  });
});
