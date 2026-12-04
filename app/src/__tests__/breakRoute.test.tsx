/**
 * The desk break's route (app/gym/break.tsx), from Move. Its own screen on the stack with no params:
 * Stop here, the end's Back and the system Back all return to Move, and anything on the URL is
 * ignored. Keep-awake: the break holds its own tag while focused, never the gym day's or the
 * extra's. Nothing is written: no outbox op, kv, fetch or notification.
 */
import { Stack, router } from 'expo-router';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import Storage from 'expo-sqlite/kv-store';

import TabsLayout from '@/app/(tabs)/_layout';
import Move from '@/app/(tabs)/move';
import DeskBreakRoute from '@/app/gym/break';
import { createDb, type Db } from '@/data/db';
import { DbProvider } from '@/data/DbProvider';
import { outbox } from '@/data/schema';
import { BREAK_KEEP_AWAKE_TAG } from '@/features/gym/DeskBreakScreen';
import { EXTRA_KEEP_AWAKE_TAG } from '@/features/gym/ExtraScreen';
import { KEEP_AWAKE_TAG } from '@/features/gym/GymDayScreen';
import { DRAFT_KEY } from '@/features/gym/draft';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '@/features/gym/readiness';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { SheetRoot } from '@/ui/AdaptiveSheet';

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => 'c0000000-0000-4000-8000-000000000001') }));
jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(async () => ({ granted: true, canAskAgain: true })),
  requestPermissionsAsync: jest.fn(async () => ({ granted: true })),
  setNotificationChannelAsync: jest.fn(async () => null),
  scheduleNotificationAsync: jest.fn(async () => 'notif-1'),
  presentNotificationAsync: jest.fn(async () => 'notif-2'),
  cancelScheduledNotificationAsync: jest.fn(async () => undefined),
  setNotificationHandler: jest.fn(),
  AndroidImportance: { HIGH: 4 },
  AndroidNotificationVisibility: { PRIVATE: 2 },
  SchedulableTriggerInputTypes: { DATE: 'date' },
}));
const keepAwake = jest.requireMock<{ activateKeepAwakeAsync: jest.Mock; deactivateKeepAwake: jest.Mock }>('expo-keep-awake');
const notif = jest.requireMock<{
  scheduleNotificationAsync: jest.Mock;
  presentNotificationAsync: jest.Mock;
  cancelScheduledNotificationAsync: jest.Mock;
}>('expo-notifications');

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

const routes = {
  _layout: Root,
  '(tabs)/_layout': TabsLayout,
  '(tabs)/move': Move,
  'gym/break': DeskBreakRoute,
};

let fetchSpy: jest.Mock;
const realFetch = global.fetch;

beforeEach(() => {
  db = createDb('memory');
  Storage.removeItemSync(DRAFT_KEY);
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
  keepAwake.activateKeepAwakeAsync.mockClear();
  keepAwake.deactivateKeepAwake.mockClear();
  notif.scheduleNotificationAsync.mockClear();
  notif.presentNotificationAsync.mockClear();
  notif.cancelScheduledNotificationAsync.mockClear();
  fetchSpy = jest.fn();
  global.fetch = fetchSpy as unknown as typeof fetch;
});

afterEach(() => {
  global.fetch = realFetch;
  jest.restoreAllMocks();
});

async function openFromMove() {
  await renderRouter(routes, { initialUrl: '/move' });
  await fireEvent.press(screen.getByTestId('move-break'));
  expect(screen).toHavePathname('/gym/break');
  expect(screen.getByTestId('break-screen')).toBeOnTheScreen();
}

describe('the desk break route', () => {
  it('from Move: its own screen, its own keep-awake tag; Stop here goes back to Move and lets go', async () => {
    await openFromMove();
    expect(keepAwake.activateKeepAwakeAsync).toHaveBeenCalledWith(BREAK_KEEP_AWAKE_TAG);
    await fireEvent.press(screen.getByTestId('break-stop'));
    expect(screen).toHavePathname('/move');
    expect(keepAwake.deactivateKeepAwake).toHaveBeenCalledWith(BREAK_KEEP_AWAKE_TAG);
    for (const m of [keepAwake.activateKeepAwakeAsync, keepAwake.deactivateKeepAwake]) {
      expect(m).not.toHaveBeenCalledWith(KEEP_AWAKE_TAG);
      expect(m).not.toHaveBeenCalledWith(EXTRA_KEEP_AWAKE_TAG);
    }
  });

  it('the system Back mid-walk returns to Move and cancels the walk-end notification', async () => {
    await openFromMove();
    await fireEvent.press(screen.getByTestId('break-walk-start'));
    await act(async () => {
      for (let i = 0; i < 20; i++) await Promise.resolve();
    });
    expect(notif.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
    await act(async () => router.back());
    await act(async () => {
      for (let i = 0; i < 20; i++) await Promise.resolve();
    });
    expect(screen).toHavePathname('/move');
    expect(notif.cancelScheduledNotificationAsync).toHaveBeenCalledWith('notif-1');
  });

  it('the system Back returns to Move, from the walk and from a move', async () => {
    await openFromMove();
    await act(async () => router.back());
    expect(screen).toHavePathname('/move');
    await fireEvent.press(screen.getByTestId('move-break'));
    await fireEvent.press(screen.getByTestId('break-walk-start'));
    await fireEvent.press(screen.getByTestId('break-walk-back'));
    await fireEvent.press(screen.getByTestId('break-extra-hip-flexor'));
    await act(async () => router.back());
    expect(screen).toHavePathname('/move');
  });

  it("the end's Back goes to Move; a whole break writes nothing (no outbox op, kv, fetch; no notification left)", async () => {
    await openFromMove();
    // From here on, inside the break (Move's own housekeeping, such as the reminders, ran before).
    const setItem = jest.spyOn(Storage, 'setItemSync');
    const setItemAsync = jest.spyOn(Storage, 'setItem');
    const queued = db.select().from(outbox).all().length;
    await fireEvent.press(screen.getByTestId('break-walk-start'));
    await fireEvent.press(screen.getByTestId('break-walk-back'));
    await fireEvent.press(screen.getByTestId('break-extra-incline-pushup'));
    await fireEvent.press(screen.getByTestId('extra-rep-done-0'));
    await fireEvent.press(screen.getByTestId('break-move-back'));
    await fireEvent.press(screen.getByTestId('break-extras-done'));
    expect(screen.getByTestId('break-back')).toHaveTextContent('Back to Move');
    // The one notification: the walk's end, scheduled at Start and cancelled by I'm back.
    expect(notif.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
    expect(notif.scheduleNotificationAsync.mock.calls[0][0].content.data).toEqual({ kind: 'gym-desk-walk' });
    expect(notif.cancelScheduledNotificationAsync).toHaveBeenCalledWith('notif-1');
    notif.scheduleNotificationAsync.mockClear();
    expect(db.select().from(outbox).all().length).toBe(queued);
    expect(setItem).not.toHaveBeenCalled();
    expect(setItemAsync).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(notif.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(notif.presentNotificationAsync).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('break-back'));
    expect(screen).toHavePathname('/move');
    // Back on Move, still nothing from the break: no outbox op, no gym draft.
    expect(db.select().from(outbox).all().length).toBe(queued);
    expect(Storage.getItemSync(DRAFT_KEY)).toBeNull();
  });

  it.each(['/gym/break?from=day', '/gym/break?routine=extra&from=%3Cscript%3E', '/gym/break?from=move&routine=break'])(
    'takes no params: %s opens the same break, and leaving goes to Move',
    async (url) => {
      await renderRouter(routes, { initialUrl: url });
      expect(screen.getByTestId('break-screen')).toBeOnTheScreen();
      expect(screen.getByTestId('break-walk-start')).toBeOnTheScreen();
      // A cold open has nothing under it: Stop here replaces the break with Move.
      await fireEvent.press(screen.getByTestId('break-stop'));
      expect(screen).toHavePathname('/move');
    },
  );
});
