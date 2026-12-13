/**
 * Starting a session (QA 2's UX audit):
 * - opening the gym day route with no session in progress (nokaru:///gym/day, a reminder, a widget)
 *   created a draft by itself ("Session 121" appeared on Move). Now only a Start tap creates one:
 *   without it the plan preview shows, and its Start session starts; a session in progress resumes.
 * - the notification permission dialog came up when the first set was ticked, over the session. Now
 *   it's asked at Start, after the app's own line on why, before the sets show; skippable, and never
 *   on a set tick.
 */
import { Alert, Platform } from 'react-native';
import { Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { render } from '@testing-library/react-native';

import TabsLayout from '@/app/(tabs)/_layout';
import Move from '@/app/(tabs)/move';
import GymDayRoute from '@/app/gym/day';
import GymPlanRoute from '@/app/gym/plan';
import { createDb, type Db } from '@/data/db';
import { DbProvider } from '@/data/DbProvider';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { SheetRoot } from '@/ui/AdaptiveSheet';
import { copy } from '../copy';
import { saveSession } from '../data';
import { DRAFT_KEY, loadDraft } from '../draft';
import { EXACT_ASK_KEY } from '../exactAlarm';
import { GymDayScreen, initDraft } from '../GymDayScreen';
import { NOTIF_NOT_NOW_KEY } from '../notify';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';
import { clearStartRequest, requestStart, START_REQUEST_TTL_MS, startRequested } from '../sessionStart';

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => 'c0000000-0000-4000-8000-000000000001') }));
jest.mock('../restCountdown', () => ({ showRestCountdown: jest.fn(), clearRestCountdown: jest.fn() }));
jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(async () => ({ granted: true, canAskAgain: true })),
  requestPermissionsAsync: jest.fn(async () => ({ granted: true })),
  setNotificationChannelAsync: jest.fn(async () => null),
  scheduleNotificationAsync: jest.fn(async () => 'notif-1'),
  cancelScheduledNotificationAsync: jest.fn(async () => undefined),
  setNotificationHandler: jest.fn(),
  getExactAlarmPermissionsAsync: jest.fn(async () => ({ granted: false })),
  requestExactAlarmPermissionsAsync: jest.fn(async () => ({ granted: true })),
  addNotificationReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  AndroidImportance: { HIGH: 4 },
  SchedulableTriggerInputTypes: { DATE: 'date' },
}));
const notif = jest.requireMock<{
  getPermissionsAsync: jest.Mock;
  requestPermissionsAsync: jest.Mock;
  scheduleNotificationAsync: jest.Mock;
  getExactAlarmPermissionsAsync: jest.Mock;
  requestExactAlarmPermissionsAsync: jest.Mock;
}>(
  'expo-notifications',
);
const mockDims = { width: 360, height: 840, scale: 3, fontScale: 1 };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => mockDims }));

const ASKED_KEY = 'gym.notifAsked';
const NOT_ASKED = { granted: false, canAskAgain: true };
const GRANTED = { granted: true, canAskAgain: true };

let db: Db;
function Root() {
  return (
    <ThemeProvider>
      <DbProvider db={db}>
        <SheetRoot>
          <Stack screenOptions={{ headerShown: false }} />
        </SheetRoot>
      </DbProvider>
    </ThemeProvider>
  );
}
const routes = { _layout: Root, '(tabs)/_layout': TabsLayout, '(tabs)/move': Move, 'gym/day': GymDayRoute, 'gym/plan': GymPlanRoute };

async function flush() {
  await act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  });
}

beforeEach(() => {
  db = createDb('memory');
  mockDims.fontScale = 1;
  Storage.removeItemSync(DRAFT_KEY);
  Storage.removeItemSync(ASKED_KEY);
  Storage.removeItemSync(NOTIF_NOT_NOW_KEY);
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  Storage.setItemSync(EXACT_ASK_KEY, 'declined');
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
  notif.getPermissionsAsync.mockReset().mockResolvedValue(GRANTED);
  notif.requestPermissionsAsync.mockReset().mockResolvedValue({ granted: true });
  notif.scheduleNotificationAsync.mockClear();
  notif.getExactAlarmPermissionsAsync.mockReset().mockResolvedValue({ granted: false });
  notif.requestExactAlarmPermissionsAsync.mockReset().mockResolvedValue({ granted: true });
  clearStartRequest();
});
afterEach(() => {
  jest.restoreAllMocks();
  Storage.removeItemSync(DRAFT_KEY);
  Storage.removeItemSync(EXACT_ASK_KEY);
});

describe('no auto-start: the gym day route without a Start tap', () => {
  it('opened by a link with no session in progress: no draft; the plan preview shows, and its Start creates it', async () => {
    await renderRouter(routes, { initialUrl: '/gym/day' });
    await flush();
    expect(Storage.getItemSync(DRAFT_KEY)).toBeNull();
    expect(screen.queryByTestId('gym-day')).toBeNull();
    expect(screen.getByTestId('plan-start')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('plan-start'));
    await flush();
    expect(screen.getByTestId('gym-day')).toBeOnTheScreen();
    expect(loadDraft()?.sequenceNo).toBe(1);
  });

  it("the preview's Back leaves without creating anything", async () => {
    await renderRouter(routes, { initialUrl: '/gym/day' });
    await flush();
    await fireEvent.press(screen.getByTestId('plan-back'));
    await flush();
    expect(Storage.getItemSync(DRAFT_KEY)).toBeNull();
  });

  it("a repeat link without a tap doesn't build the repeat either", async () => {
    await renderRouter(routes, { initialUrl: '/gym/day?repeat=c0000000-0000-4000-8000-0000000000ff&fill=same' });
    await flush();
    expect(Storage.getItemSync(DRAFT_KEY)).toBeNull();
    expect(screen.getByTestId('plan-start')).toBeOnTheScreen();
  });

  it('a bare repeat link, then Start on the preview: the plan session it showed, not the repeat (QA 1, M25)', async () => {
    const id = 'b0000000-0000-4000-8000-000000000001';
    saveSession(db, {
      clientId: id,
      localDate: '2026-11-20',
      startedAt: '2026-11-20T18:00:00.000Z',
      endedAt: '2026-11-20T18:50:00.000Z',
      sequenceNo: 1,
      sets: [{ exerciseId: 'leg-press', setIndex: 1, warmup: false, weight: 90, unit: 'lb', reps: 10, done: true }],
      cardio: [],
    });
    await renderRouter(routes, { initialUrl: `/gym/day?repeat=${id}&fill=same` });
    await flush();
    expect(Storage.getItemSync(DRAFT_KEY)).toBeNull();
    expect(screen.getByTestId('plan-header')).toHaveTextContent(/^Full body · Week 1/);
    await fireEvent.press(screen.getByTestId('plan-start'));
    await flush();
    const d = loadDraft()!;
    expect(d.sequenceNo).toBe(2);
    expect(d.repeatOf).toBeUndefined();
    expect(d.repeat).toBeUndefined();
  });

  it("Move's Start creates the session", async () => {
    await renderRouter(routes, { initialUrl: '/move' });
    await fireEvent.press(screen.getByTestId('move-start'));
    await flush();
    expect(screen).toHavePathname('/gym/day');
    expect(screen.getByTestId('gym-day')).toBeOnTheScreen();
    expect(loadDraft()?.sequenceNo).toBe(1);
    // The tap was used: a later link gets nothing from it.
    expect(startRequested()).toBe(false);
  });

  it("the plan route's Start session creates the session", async () => {
    await renderRouter(routes, { initialUrl: '/gym/plan' });
    await flush();
    await fireEvent.press(screen.getByTestId('plan-start'));
    await flush();
    expect(screen).toHavePathname('/gym/day');
    expect(screen.getByTestId('gym-day')).toBeOnTheScreen();
    expect(loadDraft()).not.toBeNull();
  });

  it('a session in progress resumes by link, as before', async () => {
    // A session started earlier (Start's own draft), then the app opened again by a link.
    const clientId = initDraft(db).clientId;
    await renderRouter(routes, { initialUrl: '/gym/day' });
    await flush();
    expect(screen.queryByTestId('plan-start')).toBeNull();
    expect(screen.getByTestId('gym-day')).toBeOnTheScreen();
    expect(loadDraft()!.clientId).toBe(clientId);
  });

  it('a Start tap expires', () => {
    requestStart(1_000);
    expect(startRequested(1_000 + START_REQUEST_TTL_MS)).toBe(true);
    expect(startRequested(1_001 + START_REQUEST_TTL_MS)).toBe(false);
    clearStartRequest();
    expect(startRequested(1_000)).toBe(false);
  });
});

describe('notifications: asked at Start, never over a set', () => {
  async function startFromMove() {
    await renderRouter(routes, { initialUrl: '/move' });
    await fireEvent.press(screen.getByTestId('move-start'));
    await flush();
  }

  it('not granted: the in-app line first (no sets, no draft yet), then Continue makes the system request', async () => {
    notif.getPermissionsAsync.mockResolvedValue(NOT_ASKED);
    await startFromMove();
    expect(screen.getByTestId('gym-notif-why')).toHaveTextContent(copy['start.notif.why']);
    expect(screen.queryByTestId('gym-day')).toBeNull();
    expect(Storage.getItemSync(DRAFT_KEY)).toBeNull();
    expect(notif.requestPermissionsAsync).not.toHaveBeenCalled();
    // Continue: a 64 dp primary button (GymButton), Not now a 56 dp one; both spoken by their words.
    expect(screen.getByTestId('gym-notif-continue').props.accessibilityLabel).toBe(copy['start.notif.continue']);
    expect(screen.getByTestId('gym-notif-not-now').props.accessibilityLabel).toBe(copy['start.notif.notNow']);
    await fireEvent.press(screen.getByTestId('gym-notif-continue'));
    await flush();
    expect(notif.requestPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('gym-day')).toBeOnTheScreen();
    expect(loadDraft()).not.toBeNull();
  });

  it('"Not now": no system request, the session starts, and it is not offered again', async () => {
    notif.getPermissionsAsync.mockResolvedValue(NOT_ASKED);
    await startFromMove();
    await fireEvent.press(screen.getByTestId('gym-notif-not-now'));
    await flush();
    expect(notif.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(screen.getByTestId('gym-day')).toBeOnTheScreen();
    expect(loadDraft()).not.toBeNull();
    expect(Storage.getItemSync(NOTIF_NOT_NOW_KEY)).toBe('1');
  });

  it('after "Not now", the next Start goes straight to the sets', async () => {
    notif.getPermissionsAsync.mockResolvedValue(NOT_ASKED);
    Storage.setItemSync(NOTIF_NOT_NOW_KEY, '1');
    await startFromMove();
    expect(screen.queryByTestId('gym-notif-ask')).toBeNull();
    expect(screen.getByTestId('gym-day')).toBeOnTheScreen();
  });

  it.each([
    ['already granted', GRANTED],
    ['permanently denied', { granted: false, canAskAgain: false }],
  ])('%s: no ask, straight to the sets', async (_name, state) => {
    notif.getPermissionsAsync.mockResolvedValue(state);
    await startFromMove();
    expect(screen.queryByTestId('gym-notif-ask')).toBeNull();
    expect(screen.getByTestId('gym-day')).toBeOnTheScreen();
    expect(notif.requestPermissionsAsync).not.toHaveBeenCalled();
  });

  it('asked before (the one "asked" flag): no ask', async () => {
    notif.getPermissionsAsync.mockResolvedValue(NOT_ASKED);
    Storage.setItemSync(ASKED_KEY, '1');
    await startFromMove();
    expect(screen.queryByTestId('gym-notif-ask')).toBeNull();
    expect(screen.getByTestId('gym-day')).toBeOnTheScreen();
  });

  it('resuming a session never asks', async () => {
    initDraft(db);
    notif.getPermissionsAsync.mockResolvedValue(NOT_ASKED);
    await renderRouter(routes, { initialUrl: '/gym/day' });
    await flush();
    expect(screen.queryByTestId('gym-notif-ask')).toBeNull();
    expect(screen.getByTestId('gym-day')).toBeOnTheScreen();
  });

  it('the ask fits the cover at 200% text: its line and both buttons are there, nothing cut to one line', async () => {
    mockDims.fontScale = 2;
    notif.getPermissionsAsync.mockResolvedValue(NOT_ASKED);
    await startFromMove();
    expect(screen.getByTestId('gym-notif-why').props.numberOfLines).toBeUndefined();
    expect(screen.getByTestId('gym-notif-continue')).toBeOnTheScreen();
    expect(screen.getByTestId('gym-notif-not-now')).toBeOnTheScreen();
  });

  it('a set tick never asks, and with notifications off nothing is scheduled', async () => {
    notif.getPermissionsAsync.mockResolvedValue(NOT_ASKED);
    jest.spyOn(Alert, 'alert');
    await render(
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 24, left: 0, right: 0, bottom: 0 } }}>
        <ThemeProvider>
          <SheetRoot>
            <GymDayScreen db={db} />
          </SheetRoot>
        </ThemeProvider>
      </SafeAreaProvider>,
    );
    const row = loadDraft()!.exercises['leg-press'].sets.findIndex((s) => !s.warmup);
    await fireEvent.press(screen.getByTestId(`toggle-leg-press-${row}`));
    await flush();
    expect(screen.getByTestId('rest-panel')).toBeOnTheScreen();
    expect(notif.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(notif.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(Alert.alert).not.toHaveBeenCalled();
  });
});

describe('Alarms & reminders: asked at Start (Android), never on a rest', () => {
  beforeEach(() => {
    jest.replaceProperty(Platform, 'OS', 'android');
    // Never answered (the suite's default stores "declined" so other tests skip it).
    Storage.removeItemSync(EXACT_ASK_KEY);
  });

  async function startFromMove() {
    await renderRouter(routes, { initialUrl: '/move' });
    await fireEvent.press(screen.getByTestId('move-start'));
    await flush();
  }

  it('notifications on, Alarms & reminders not granted or asked: its card at Start, before the sets', async () => {
    await startFromMove();
    expect(screen.getByTestId('gym-exact-why')).toHaveTextContent(copy['rest.exact.ask']);
    expect(screen.queryByTestId('gym-day')).toBeNull();
    expect(Storage.getItemSync(DRAFT_KEY)).toBeNull();
    // Each choice a GymButton (64 and 56 dp), spoken by its words.
    expect(screen.getByTestId('gym-exact-allow').props.accessibilityLabel).toBe(copy['rest.exact.allow']);
    expect(screen.getByTestId('gym-exact-not-now').props.accessibilityLabel).toBe(copy['rest.exact.notNow']);
  });

  it('Allow: remembered, the system screen opens, then the day', async () => {
    await startFromMove();
    await fireEvent.press(screen.getByTestId('gym-exact-allow'));
    await flush();
    expect(Storage.getItemSync(EXACT_ASK_KEY)).toBe('asked');
    expect(notif.requestExactAlarmPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('gym-day')).toBeOnTheScreen();
    expect(loadDraft()).not.toBeNull();
  });

  it('Not now: remembered, nothing requested, then the day', async () => {
    await startFromMove();
    await fireEvent.press(screen.getByTestId('gym-exact-not-now'));
    await flush();
    expect(Storage.getItemSync(EXACT_ASK_KEY)).toBe('declined');
    expect(notif.requestExactAlarmPermissionsAsync).not.toHaveBeenCalled();
    expect(screen.getByTestId('gym-day')).toBeOnTheScreen();
  });

  it('after the notifications Continue (granted), the Alarms card follows; after Not now, the day', async () => {
    notif.getPermissionsAsync.mockResolvedValue(NOT_ASKED);
    notif.requestPermissionsAsync.mockImplementation(async () => {
      notif.getPermissionsAsync.mockResolvedValue(GRANTED);
      return { granted: true };
    });
    await startFromMove();
    await fireEvent.press(screen.getByTestId('gym-notif-continue'));
    await flush();
    expect(screen.getByTestId('gym-exact-ask')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('gym-exact-not-now'));
    await flush();
    expect(screen.getByTestId('gym-day')).toBeOnTheScreen();
  });

  it('the notifications "Not now" goes straight to the day, no Alarms card', async () => {
    notif.getPermissionsAsync.mockResolvedValue(NOT_ASKED);
    await startFromMove();
    await fireEvent.press(screen.getByTestId('gym-notif-not-now'));
    await flush();
    expect(screen.queryByTestId('gym-exact-ask')).toBeNull();
    expect(screen.getByTestId('gym-day')).toBeOnTheScreen();
  });

  it.each([
    ['already granted', () => notif.getExactAlarmPermissionsAsync.mockResolvedValue({ granted: true })],
    ['already answered', () => Storage.setItemSync(EXACT_ASK_KEY, 'declined')],
    ['notifications off', () => notif.getPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: false })],
  ])('%s: no Alarms card', async (_name, given) => {
    given();
    await startFromMove();
    expect(screen.queryByTestId('gym-exact-ask')).toBeNull();
    expect(screen.getByTestId('gym-day')).toBeOnTheScreen();
  });

  it('fits at 200%: its line wraps and both buttons are there', async () => {
    mockDims.fontScale = 2;
    await startFromMove();
    expect(screen.getByTestId('gym-exact-why').props.numberOfLines).toBeUndefined();
    expect(screen.getByTestId('gym-exact-allow')).toBeOnTheScreen();
    expect(screen.getByTestId('gym-exact-not-now')).toBeOnTheScreen();
  });

  it('a set tick and a rest start open no sheet or prompt of any kind', async () => {
    jest.spyOn(Alert, 'alert');
    await render(
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 24, left: 0, right: 0, bottom: 0 } }}>
        <ThemeProvider>
          <SheetRoot>
            <GymDayScreen db={db} />
          </SheetRoot>
        </ThemeProvider>
      </SafeAreaProvider>,
    );
    const row = loadDraft()!.exercises['leg-press'].sets.findIndex((s) => !s.warmup);
    await fireEvent.press(screen.getByTestId(`toggle-leg-press-${row}`));
    await flush();
    expect(screen.getByTestId('rest-panel')).toBeOnTheScreen();
    expect(screen.queryByText(copy['rest.exact.ask'])).toBeNull();
    expect(screen.queryByText(copy['start.notif.why'])).toBeNull();
    expect(notif.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(notif.requestExactAlarmPermissionsAsync).not.toHaveBeenCalled();
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(Storage.getItemSync(EXACT_ASK_KEY)).toBeNull();
  });
});
