/**
 * Important-notice alerts (notices PR 3): an opt-in, periodic and short background check that
 * posts one local notification for an important notice on its own `notices` channel. It never
 * asks for permission from the background, never posts while the app is open, and never posts
 * the same notice twice or one already seen on Today or dismissed.
 */
import { AppState, Linking, Platform } from 'react-native';
import * as BackgroundTask from 'expo-background-task';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import * as TaskManager from 'expo-task-manager';
import Storage from 'expo-sqlite/kv-store';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { REQUEST_TIMEOUT_MS } from '@/api/client';
import { setClock } from '@/data/clock';
import { setServerUrl } from '@/state/serverUrl';
import { ThemeProvider } from '@/theme/ThemeProvider';
import {
  CHECK_DEADLINE_MS,
  CHECK_INTERVAL_MINUTES,
  NOTICE_ALERTS_KEY,
  NOTICES_CHANNEL_ID,
  NOTICES_TASK,
  noticeAlertsAvailable,
  noticesTask,
  resetNativeTasksForTest,
  runNoticesCheck,
  setNoticeAlerts,
  syncNoticeAlerts,
  useNoticeAlerts,
} from '../alerts';
import { noticeToAlert } from '../logic';
import { defineNoticesTask } from '../task';
import { NoticeAlertsRow } from '../NoticeAlertsRow';
import { NoticeBanner } from '../NoticeBanner';
import { dismissNotice, refreshNotices, resetNotices, useNotices } from '../store';
import { createFakeNoticesServer, notice, type FakeNoticesServer } from './fakeServer';

jest.mock('expo-application', () => ({ nativeBuildVersion: '10200', nativeApplicationVersion: '1.2.0' }));
jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    __store: store,
    getItemAsync: jest.fn(async (k: string) => store.get(k) ?? null),
    setItemAsync: jest.fn(async (k: string, v: string) => void store.set(k, v)),
    deleteItemAsync: jest.fn(async (k: string) => void store.delete(k)),
  };
});
jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(),
  setNotificationChannelAsync: jest.fn(async () => null),
  scheduleNotificationAsync: jest.fn(async () => 'notif-id'),
  AndroidImportance: { DEFAULT: 3, HIGH: 4 },
}));
jest.mock('expo-task-manager', () => {
  const registered = new Set<string>();
  return {
    __registered: registered,
    defineTask: jest.fn(),
    isTaskRegisteredAsync: jest.fn(async (name: string) => registered.has(name)),
  };
});
jest.mock('expo-background-task', () => {
  const tm = jest.requireMock<{ __registered: Set<string> }>('expo-task-manager');
  return {
    BackgroundTaskResult: { Success: 1, Failed: 2 },
    registerTaskAsync: jest.fn(async (name: string) => void tm.__registered.add(name)),
    unregisterTaskAsync: jest.fn(async (name: string) => void tm.__registered.delete(name)),
  };
});

const refreshNoticesForTest = () => refreshNotices({ force: true });
const secure = SecureStore as unknown as { __store: Map<string, string> };
const registered = (TaskManager as unknown as { __registered: Set<string> }).__registered;
const perm = Notifications.getPermissionsAsync as jest.Mock;
const ask = Notifications.requestPermissionsAsync as jest.Mock;
const post = Notifications.scheduleNotificationAsync as jest.Mock;
const channel = Notifications.setNotificationChannelAsync as jest.Mock;

const NOW = Date.parse('2026-11-29T12:00:00.000Z');
const IMPORTANT = notice({ id: 'maint', important: true, title: 'Planned maintenance', startsAt: '2026-11-29T00:00:00.000Z' });
let nowMs: number;
let server: FakeNoticesServer;
let appState: string;

function setPermission(granted: boolean, canAskAgain = true) {
  perm.mockResolvedValue({ granted, canAskAgain, status: granted ? 'granted' : 'denied' });
}
function optIn() {
  Storage.setItemSync(NOTICE_ALERTS_KEY, '1');
  useNoticeAlerts.setState({ on: true });
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.replaceProperty(Platform, 'OS', 'android');
  nowMs = NOW;
  setClock(() => nowMs);
  server = createFakeNoticesServer(() => nowMs);
  (globalThis as { fetch: unknown }).fetch = jest.fn(server.fetch);
  setServerUrl('http://localhost:1337');
  secure.__store.clear();
  secure.__store.set('auth.token', 'test-token');
  resetNotices();
  Storage.removeItemSync(NOTICE_ALERTS_KEY);
  useNoticeAlerts.setState({ on: false });
  registered.clear();
  setPermission(true);
  ask.mockResolvedValue({ granted: true, canAskAgain: true, status: 'granted' });
  appState = 'background';
  Object.defineProperty(AppState, 'currentState', { get: () => appState, configurable: true });
});
afterEach(() => setClock(null));

describe('noticeToAlert', () => {
  const d = new Set<string>();
  it('only an important notice that is active, for this build, not dismissed and not notified', () => {
    const plain = notice({ id: 'plain', startsAt: '2026-11-29T01:00:00.000Z' });
    expect(noticeToAlert([plain], NOW, 10200, d, d)).toBeNull();
    expect(noticeToAlert([plain, IMPORTANT], NOW, 10200, d, d)?.id).toBe('maint');
    expect(noticeToAlert([IMPORTANT], NOW, 10200, new Set(['maint']), d)).toBeNull();
    expect(noticeToAlert([IMPORTANT], NOW, 10200, d, new Set(['maint']))).toBeNull();
    expect(noticeToAlert([{ ...IMPORTANT, maxVersionCode: 10100 }], NOW, 10200, d, d)).toBeNull();
    expect(noticeToAlert([{ ...IMPORTANT, startsAt: '2026-11-30T00:00:00.000Z' }], NOW, 10200, d, d)).toBeNull();
  });
});

describe('the opt-in', () => {
  it('is off by default: the check does nothing at all, not even a fetch', async () => {
    server.notices = [IMPORTANT];
    expect(await runNoticesCheck()).toBe('off');
    expect(server.requests).toHaveLength(0);
    expect(post).not.toHaveBeenCalled();
  });

  it('turning it on with permission registers the hourly task and makes the notices channel', async () => {
    expect(await setNoticeAlerts(true)).toBe('on');
    expect(useNoticeAlerts.getState().on).toBe(true);
    expect(BackgroundTask.registerTaskAsync).toHaveBeenCalledWith(NOTICES_TASK, { minimumInterval: CHECK_INTERVAL_MINUTES });
    expect(CHECK_INTERVAL_MINUTES).toBeGreaterThanOrEqual(15);
    expect(channel).toHaveBeenCalledWith(NOTICES_CHANNEL_ID, expect.objectContaining({ name: 'Notices' }));
    expect(channel.mock.calls.every(([id]) => id === 'notices')).toBe(true);
  });

  it('asks for permission when it may; denied keeps it off and registers nothing', async () => {
    setPermission(false, true);
    ask.mockResolvedValue({ granted: false, canAskAgain: false, status: 'denied' });
    expect(await setNoticeAlerts(true)).toBe('denied');
    expect(ask).toHaveBeenCalledTimes(1);
    expect(useNoticeAlerts.getState().on).toBe(false);
    expect(BackgroundTask.registerTaskAsync).not.toHaveBeenCalled();

    // Android won't show the dialog again: no ask, still denied
    setPermission(false, false);
    ask.mockClear();
    expect(await setNoticeAlerts(true)).toBe('denied');
    expect(ask).not.toHaveBeenCalled();
  });

  it('turning it off unregisters the task; start-up sync matches the opt-in', async () => {
    await setNoticeAlerts(true);
    await setNoticeAlerts(false);
    expect(BackgroundTask.unregisterTaskAsync).toHaveBeenCalledWith(NOTICES_TASK);
    expect(registered.has(NOTICES_TASK)).toBe(false);

    optIn();
    await syncNoticeAlerts();
    expect(registered.has(NOTICES_TASK)).toBe(true);
  });
});

describe('the background check', () => {
  beforeEach(() => optIn());

  it('posts one notification on the notices channel for an important notice, once', async () => {
    server.notices = [IMPORTANT, notice({ id: 'plain' })];
    expect(await runNoticesCheck()).toBe('posted');
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith({
      content: { title: 'Planned maintenance', body: IMPORTANT.body, data: { kind: 'notice', id: 'maint' } },
      trigger: { channelId: 'notices' },
    });
    expect(server.requests[0]).toEqual({ path: '/api/notices', auth: 'Bearer test-token' });

    nowMs += 60 * 60_000;
    expect(await runNoticesCheck()).toBe('nothing');
    expect(post).toHaveBeenCalledTimes(1);
    expect(ask).not.toHaveBeenCalled();
  });

  it('one per run: a second important notice waits for the next run', async () => {
    server.notices = [IMPORTANT, { ...IMPORTANT, id: 'maint2', startsAt: '2026-11-29T02:00:00.000Z' }];
    await runNoticesCheck();
    nowMs += 60 * 60_000;
    await runNoticesCheck();
    expect(post.mock.calls.map(([r]) => r.content.data.id)).toEqual(['maint2', 'maint']);
  });

  it('never while the app is open: Today shows it instead', async () => {
    server.notices = [IMPORTANT];
    appState = 'active';
    expect(await runNoticesCheck()).toBe('foreground');
    expect(post).not.toHaveBeenCalled();
  });

  it('a notice seen on Today, or dismissed, is never notified', async () => {
    server.notices = [IMPORTANT];
    appState = 'active';
    await render(
      <ThemeProvider>
        <NoticeBanner />
      </ThemeProvider>,
    );
    expect(await screen.findByTestId('notice-maint')).toBeOnTheScreen();
    expect(useNotices.getState().notified.has('maint')).toBe(true);
    appState = 'background';
    nowMs += 60 * 60_000;
    expect(await runNoticesCheck()).toBe('nothing');

    resetNotices();
    server.notices = [{ ...IMPORTANT, id: 'other' }];
    dismissNotice('other');
    expect(await runNoticesCheck()).toBe('nothing');
    expect(post).not.toHaveBeenCalled();
  });

  it('Today focused but the app in the background (after Home): a new notice is still posted (QA on #140)', async () => {
    // The banner follows AppState; capture its listener to play "back to the app" later
    let onChange: ((s: string) => void) | undefined;
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, fn) => {
      onChange = fn as (s: string) => void;
      return { remove: () => undefined } as never;
    });
    appState = 'background';
    await render(
      <ThemeProvider>
        <NoticeBanner focused />
      </ThemeProvider>,
    );
    // The background task refreshes in this same process (past the 15-minute throttle the banner's
    // own refresh started): the invisible banner re-renders with the new notice
    server.notices = [{ ...IMPORTANT, id: 'imp-9' }];
    nowMs += 20 * 60_000;
    expect(await runNoticesCheck()).toBe('posted');
    expect(post.mock.calls.map(([r]) => r.content.data.id)).toEqual(['imp-9']);

    // Back in the app with Today on screen: the next one shown there counts as seen
    server.notices = [{ ...IMPORTANT, id: 'imp-9' }, { ...IMPORTANT, id: 'imp-10', startsAt: '2026-11-29T05:00:00.000Z' }];
    nowMs += 60 * 60_000;
    await act(async () => {
      await refreshNotices({ force: true });
    });
    expect(useNotices.getState().notified.has('imp-10')).toBe(false);
    appState = 'active';
    await act(async () => onChange?.('active'));
    await waitFor(() => expect(useNotices.getState().notified.has('imp-10')).toBe(true));
  });

  it('a banner on a Today tab that is not on screen does not count as seen', async () => {
    server.notices = [IMPORTANT];
    appState = 'active';
    const view = await render(
      <ThemeProvider>
        <NoticeBanner focused={false} />
      </ThemeProvider>,
    );
    expect(await screen.findByTestId('notice-maint')).toBeOnTheScreen();
    expect(useNotices.getState().notified.has('maint')).toBe(false);
    appState = 'background';
    expect(await runNoticesCheck()).toBe('posted');

    // Coming back to Today marks the next one as seen
    server.notices = [IMPORTANT, { ...IMPORTANT, id: 'next', startsAt: '2026-11-29T03:00:00.000Z' }];
    nowMs += 60 * 60_000;
    await view.rerender(
      <ThemeProvider>
        <NoticeBanner focused />
      </ThemeProvider>,
    );
    await act(async () => {
      await refreshNoticesForTest();
    });
    await waitFor(() => expect(useNotices.getState().notified.has('next')).toBe(true));
  });

  it('without permission it posts nothing and never asks; it posts once allowed again', async () => {
    server.notices = [IMPORTANT];
    setPermission(false, true);
    expect(await runNoticesCheck()).toBe('no-permission');
    expect(post).not.toHaveBeenCalled();
    expect(ask).not.toHaveBeenCalled();

    setPermission(true);
    nowMs += 60 * 60_000;
    expect(await runNoticesCheck()).toBe('posted');
  });

  it('offline: nothing new to post, no error', async () => {
    server.fail = 'offline';
    expect(await runNoticesCheck()).toBe('nothing');
    expect(await noticesTask()).toBe(BackgroundTask.BackgroundTaskResult.Success);
  });

  it('a long body is cut short for the notification', async () => {
    server.notices = [{ ...IMPORTANT, body: 'x'.repeat(600) }];
    await runNoticesCheck();
    expect(post.mock.calls[0][0].content.body).toHaveLength(240);
    expect(post.mock.calls[0][0].content.body.endsWith('…')).toBe(true);
  });

  it('short: the task gives up at its deadline and reports a failure', async () => {
    jest.useFakeTimers();
    try {
      // Something other than the network hangs (the network has apiFetch's own timeout)
      server.notices = [IMPORTANT];
      perm.mockReturnValue(new Promise(() => undefined));
      const result = noticesTask();
      await act(async () => {
        jest.advanceTimersByTime(CHECK_DEADLINE_MS);
      });
      expect(await result).toBe(BackgroundTask.BackgroundTaskResult.Failed);
      expect(post).not.toHaveBeenCalled();
      expect(CHECK_DEADLINE_MS).toBeGreaterThan(REQUEST_TIMEOUT_MS);
      expect(CHECK_DEADLINE_MS).toBeLessThanOrEqual(30_000);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('Developer options › Show a sample notice', () => {
  it('shows it fresh: not dismissed and not notified, so the background check posts it again', async () => {
    optIn();
    const { showSampleNotice, SAMPLE_NOTICE_ID } = jest.requireActual<typeof import('../devSample')>('../devSample');
    showSampleNotice(NOW);
    server.fail = 'offline';
    expect(await runNoticesCheck()).toBe('posted');
    expect(useNotices.getState().notified.has(SAMPLE_NOTICE_ID)).toBe(true);
    dismissNotice(SAMPLE_NOTICE_ID);
    showSampleNotice(NOW);
    expect(useNotices.getState().notified.has(SAMPLE_NOTICE_ID)).toBe(false);
    expect(useNotices.getState().dismissed.has(SAMPLE_NOTICE_ID)).toBe(false);
    expect(await runNoticesCheck()).toBe('posted');
    expect(post).toHaveBeenCalledTimes(2);
  });
});

describe('Settings › About: the switch', () => {
  const renderRow = () =>
    render(
      <ThemeProvider>
        <NoticeAlertsRow />
      </ThemeProvider>,
    );

  it('off by default; on with permission', async () => {
    await renderRow();
    const sw = screen.getByRole('switch', { name: /^Tell me about important notices/ });
    expect(sw).toHaveProp('accessibilityState', expect.objectContaining({ checked: false }));
    await fireEvent.press(sw);
    await waitFor(() => expect(sw).toHaveProp('accessibilityState', expect.objectContaining({ checked: true })));
    expect(registered.has(NOTICES_TASK)).toBe(true);
  });

  it('denied: stays off, says how to allow it, and opens Android settings', async () => {
    setPermission(false, false);
    const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
    await renderRow();
    await fireEvent.press(screen.getByRole('switch', { name: /^Tell me about important notices/ }));
    expect(await screen.findByTestId('notice-alerts-denied')).toHaveTextContent(/Notifications are off for Nokaru/);
    expect(screen.getByRole('switch', { name: /^Tell me about important notices/ })).toHaveProp(
      'accessibilityState',
      expect.objectContaining({ checked: false }),
    );
    await fireEvent.press(screen.getByRole('link', { name: 'Open Android settings' }));
    expect(openSettings).toHaveBeenCalled();
  });
});

describe('the task is defined at start-up', () => {
  it('task.ts defines it at module load', () => {
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- loading the module is the test
      require('../task');
    });
    expect(TaskManager.defineTask).toHaveBeenCalledWith(NOTICES_TASK, expect.any(Function));
  });

  it('the app entry imports it before expo-router (a background launch mounts no screen)', () => {
    const fs = jest.requireActual<typeof import('fs')>('fs');
    const path = jest.requireActual<typeof import('path')>('path');
    const root = path.resolve(__dirname, '../../../..');
    expect(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).main).toBe('index.ts');
    const entry = fs.readFileSync(path.join(root, 'index.ts'), 'utf8');
    const task = entry.indexOf("require('./src/features/notices/task')");
    const router = entry.indexOf("require('expo-router/entry')");
    expect(task).toBeGreaterThan(-1);
    expect(router).toBeGreaterThan(task);
  });

  it('alerts.ts says why it stays periodic and short', () => {
    const fs = jest.requireActual<typeof import('fs')>('fs');
    const src = fs.readFileSync(require.resolve('../alerts'), 'utf8');
    expect(src).toMatch(/FOREGROUND_SERVICE is blocked/);
    expect(src).toMatch(/Never make it long-running/);
  });
});

describe('a build without the background-task modules (QA on #140: an older dev client went white)', () => {
  const missing = () => {
    throw new Error("Cannot find native module 'ExpoTaskManager'");
  };

  afterEach(() => resetNativeTasksForTest());

  it('the modules load as missing: unavailable, nothing to register, the task is not defined, no throw', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    resetNativeTasksForTest(missing);
    expect(noticeAlertsAvailable()).toBe(false);
    expect(defineNoticesTask()).toBe(false);
    expect(TaskManager.defineTask).not.toHaveBeenCalled();
    expect(await setNoticeAlerts(true)).toBe('unavailable');
    expect(useNoticeAlerts.getState().on).toBe(false);
    await expect(syncNoticeAlerts()).resolves.toBeUndefined();
    expect(BackgroundTask.registerTaskAsync).not.toHaveBeenCalled();
  });

  it('the app entry always goes on to expo-router, even when defining the task throws', () => {
    let entered = false;
    jest.isolateModules(() => {
      jest.doMock('../task', missing);
      jest.doMock('expo-router/entry', () => {
        entered = true;
        return {};
      });
      jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('../../../../index');
    });
    expect(entered).toBe(true);
    jest.dontMock('../task');
    jest.dontMock('expo-router/entry');
  });

  it('the switch is off and disabled, and says it is not available on this build', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    resetNativeTasksForTest(missing);
    optIn();
    await render(
      <ThemeProvider>
        <NoticeAlertsRow />
      </ThemeProvider>,
    );
    const sw = screen.getByRole('switch', { name: /^Tell me about important notices, Not available on this build/ });
    expect(sw).toHaveProp('accessibilityState', expect.objectContaining({ checked: false, disabled: true }));
    expect(screen.getByTestId('notice-alerts-sub')).toHaveTextContent('Not available on this build.');
    await fireEvent.press(sw);
    expect(BackgroundTask.registerTaskAsync).not.toHaveBeenCalled();
  });
});

