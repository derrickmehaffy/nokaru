/**
 * The desk break walk's end on a locked screen (device pass: the JS timer paused with the screen and
 * the buzz came about 2 minutes late). At Start, when notifications are already allowed, "Walk done"
 * is scheduled for the walk's end on the gym-timer channel (the rest timer's vibration), with its own
 * kind and no category or action. It's cancelled however the walk ends early (I'm back, Stop here,
 * unmount, which is also the system Back), never asks for permission, is hidden in the foreground
 * (the screen buzzes), and a late JS timer with the notification pending doesn't buzz a second time.
 */
import { PixelRatio, Vibration } from 'react-native';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ThemeProvider } from '@/theme/ThemeProvider';
import { copy } from '../copy';
import { BREAK_WALK_MINUTES } from '../deskBreak';
import { DeskBreakScreen } from '../DeskBreakScreen';
import { foregroundBehavior, REST_KIND, WALK_KIND } from '../notify';
import { resetReadinessCache, setReadiness } from '../readiness';
import { END_VIBRATION } from '../timer';

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
const mockPerm = { granted: true };
jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(async () => ({ granted: mockPerm.granted, canAskAgain: true })),
  requestPermissionsAsync: jest.fn(async () => ({ granted: true })),
  getExactAlarmPermissionsAsync: jest.fn(async () => ({ granted: false })),
  setNotificationChannelAsync: jest.fn(async () => null),
  setNotificationCategoryAsync: jest.fn(async () => null),
  scheduleNotificationAsync: jest.fn(async () => 'walk-id'),
  presentNotificationAsync: jest.fn(async () => 'now-id'),
  cancelScheduledNotificationAsync: jest.fn(async () => undefined),
  setNotificationHandler: jest.fn(),
  AndroidImportance: { HIGH: 4 },
  SchedulableTriggerInputTypes: { DATE: 'date' },
}));
type M = jest.Mock;
const notif = jest.requireMock<Record<string, M>>('expo-notifications');

const METRICS = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 24, left: 0, right: 0, bottom: 48 } };
const T0 = new Date(2026, 11, 15, 12).getTime();
const WALK_MS = BREAK_WALK_MINUTES * 60_000;

let vibrate: jest.SpyInstance;
let setItem: jest.SpyInstance;
let setItemAsync: jest.SpyInstance;
let fetchSpy: jest.Mock;
const realFetch = global.fetch;

beforeEach(() => {
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
  jest.useFakeTimers({ now: T0 });
  jest.spyOn(PixelRatio, 'getFontScale').mockImplementation(() => 1);
  vibrate = jest.spyOn(Vibration, 'vibrate').mockImplementation(() => undefined);
  vibrate.mockClear();
  setItem = jest.spyOn(Storage, 'setItemSync');
  setItemAsync = jest.spyOn(Storage, 'setItem');
  setItem.mockClear();
  setItemAsync.mockClear();
  fetchSpy = jest.fn();
  global.fetch = fetchSpy as unknown as typeof fetch;
  mockPerm.granted = true;
  for (const fn of Object.values(notif)) if (typeof fn === 'function' && 'mockClear' in fn) fn.mockClear();
});

afterEach(async () => {
  await cleanup();
  await flush();
  global.fetch = realFetch;
  jest.useRealTimers();
  jest.restoreAllMocks();
});

async function flush() {
  await act(async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  });
}

async function open() {
  const onLeave = jest.fn();
  const view = await render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <ThemeProvider>
        <DeskBreakScreen onLeave={onLeave} />
      </ThemeProvider>
    </SafeAreaProvider>,
  );
  return { onLeave, view };
}

async function start() {
  await fireEvent.press(screen.getByTestId('break-walk-start'));
  await flush();
  // Count only what happens after Start (a previous test's pending id is replaced at schedule time).
  notif.cancelScheduledNotificationAsync.mockClear();
}

describe('the walk-end notification', () => {
  it('scheduled at Start for the walk\'s end: "Walk done", gym-timer channel, its own kind, no category or action', async () => {
    await open();
    await flush();
    expect(notif.scheduleNotificationAsync).not.toHaveBeenCalled();
    await start();
    // The foreground handler (which hides this kind) is in place before the walk can end. It installs
    // once per process, so this first test is where its call shows.
    expect(notif.setNotificationHandler).toHaveBeenCalledTimes(1);
    expect(notif.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
    const req = notif.scheduleNotificationAsync.mock.calls[0][0];
    expect(req.content).toEqual({
      title: 'Walk done',
      body: 'Back to your desk, or try an extra.',
      data: { kind: WALK_KIND },
    });
    expect(req.content.categoryIdentifier).toBeUndefined();
    expect(WALK_KIND).not.toBe(REST_KIND);
    expect(req.trigger).toMatchObject({ type: 'date', channelId: 'gym-timer' });
    expect((req.trigger.date as Date).getTime()).toBe(T0 + WALK_MS);
    expect(notif.setNotificationCategoryAsync).not.toHaveBeenCalled();
    // Checked, never asked.
    expect(notif.requestPermissionsAsync).not.toHaveBeenCalled();
  });

  it('not scheduled, and never asked for, when notifications aren\'t allowed', async () => {
    mockPerm.granted = false;
    await open();
    await start();
    expect(notif.getPermissionsAsync).toHaveBeenCalled();
    expect(notif.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(notif.requestPermissionsAsync).not.toHaveBeenCalled();
    // The in-app buzz still comes at the end.
    await act(async () => {
      jest.advanceTimersByTime(WALK_MS);
    });
    expect(vibrate).toHaveBeenCalledWith(END_VIBRATION);
  });

  it("cancelled on I'm back", async () => {
    await open();
    await start();
    await fireEvent.press(screen.getByTestId('break-walk-back'));
    await flush();
    expect(notif.cancelScheduledNotificationAsync).toHaveBeenCalledWith('walk-id');
  });

  it('cancelled on Stop here', async () => {
    const { onLeave, view } = await open();
    await start();
    await fireEvent.press(screen.getByTestId('break-stop'));
    expect(onLeave).toHaveBeenCalledTimes(1);
    // The host pops the route: the screen unmounts.
    await view.unmount();
    await flush();
    expect(notif.cancelScheduledNotificationAsync).toHaveBeenCalledWith('walk-id');
  });

  it('cancelled on unmount (the system Back, leaving the screen)', async () => {
    const { view } = await open();
    await start();
    await view.unmount();
    await flush();
    expect(notif.cancelScheduledNotificationAsync).toHaveBeenCalledTimes(1);
    expect(notif.cancelScheduledNotificationAsync).toHaveBeenCalledWith('walk-id');
  });

  it('in the foreground: hidden (no banner, list or sound), and the screen buzzes once, on time', async () => {
    expect(foregroundBehavior({ request: { content: { data: { kind: WALK_KIND } } } })).toEqual({
      shouldShowBanner: false,
      shouldShowList: false,
      shouldPlaySound: false,
      shouldSetBadge: false,
    });
    await open();
    await start();
    await act(async () => {
      jest.advanceTimersByTime(WALK_MS);
    });
    expect(vibrate).toHaveBeenCalledTimes(1);
    expect(vibrate).toHaveBeenCalledWith(END_VIBRATION);
    expect(screen.getByTestId('break-extras')).toBeOnTheScreen();
    expect(notif.presentNotificationAsync).not.toHaveBeenCalled();
  });

  it('screen on: the JS timer fires ~50 ms late (as on a device) with the notification pending, and the screen still buzzes once', async () => {
    await open();
    await start();
    // A busy JS thread: the clock is 50 ms ahead of the timer when it fires.
    jest.setSystemTime(T0 + 50);
    await act(async () => {
      jest.advanceTimersByTime(WALK_MS);
    });
    expect(Date.now() - (T0 + WALK_MS)).toBe(50);
    expect(screen.getByTestId('break-extras')).toBeOnTheScreen();
    expect(vibrate).toHaveBeenCalledTimes(1);
    expect(vibrate).toHaveBeenCalledWith(END_VIBRATION);
  });

  it('screen off: the JS timer runs 2 min late with the notification pending, so no second buzz', async () => {
    await open();
    await start();
    // The screen is off for the walk: the clock moves on, the JS timer doesn't fire.
    jest.setSystemTime(T0 + 2 * 60_000);
    await act(async () => {
      jest.advanceTimersByTime(WALK_MS);
    });
    expect(screen.getByTestId('break-extras')).toBeOnTheScreen();
    expect(vibrate).not.toHaveBeenCalled();
  });

  it('screen off without notifications: the late timer still buzzes (the only signal there is)', async () => {
    mockPerm.granted = false;
    await open();
    await start();
    jest.setSystemTime(T0 + 2 * 60_000);
    await act(async () => {
      jest.advanceTimersByTime(WALK_MS);
    });
    expect(vibrate).toHaveBeenCalledTimes(1);
  });

  it('nothing else: no kv, no fetch, no notification shown now, no second schedule, no category', async () => {
    const { view } = await open();
    await start();
    await act(async () => {
      jest.advanceTimersByTime(WALK_MS);
    });
    await fireEvent.press(screen.getByTestId('break-extra-doorway-chest'));
    await fireEvent.press(screen.getByTestId('extra-start'));
    await act(async () => {
      jest.advanceTimersByTime(30_000);
    });
    await view.unmount();
    await flush();
    expect(notif.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
    expect(notif.presentNotificationAsync).not.toHaveBeenCalled();
    expect(notif.setNotificationCategoryAsync).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();
    expect(setItemAsync).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('the copy: plain, no health values, marked for sign-off', () => {
    expect(copy['break.walk.notif.title']).toBe('Walk done');
    expect(copy['break.walk.notif.body']).toBe('Back to your desk, or try an extra.');
    expect(`${copy['break.walk.notif.title']} ${copy['break.walk.notif.body']}`).not.toMatch(/\d|!|step|calor|kcal|minute/i);
  });
});
