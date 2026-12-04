/**
 * The core and stretch extra's route (app/gym/extra.tsx): from the gym day's row and from Move. It
 * is its own screen on the stack, so Stop here, the end's Back and the system Back pop it and the
 * screen it came from is as it was: the gym day stays mounted under it with its session untouched.
 * Keep-awake: the extra holds its own tag while focused; the gym day lets go of its own on blur.
 */
import { Stack, router } from 'expo-router';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import Storage from 'expo-sqlite/kv-store';

import TabsLayout from '@/app/(tabs)/_layout';
import Move from '@/app/(tabs)/move';
import ExtraRoute from '@/app/gym/extra';
import GymDayRoute from '@/app/gym/day';
import { createDb } from '@/data/db';
import { DbProvider } from '@/data/DbProvider';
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
  cancelScheduledNotificationAsync: jest.fn(async () => undefined),
  setNotificationHandler: jest.fn(),
  AndroidImportance: { HIGH: 4 },
  AndroidNotificationVisibility: { PRIVATE: 2 },
  SchedulableTriggerInputTypes: { DATE: 'date' },
}));
const keepAwake = jest.requireMock<{ activateKeepAwakeAsync: jest.Mock; deactivateKeepAwake: jest.Mock }>('expo-keep-awake');

function Root() {
  return (
    <ThemeProvider>
      <DbProvider db={createDb('memory')}>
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
  'gym/day': GymDayRoute,
  'gym/extra': ExtraRoute,
};

beforeEach(() => {
  Storage.removeItemSync(DRAFT_KEY);
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
  keepAwake.activateKeepAwakeAsync.mockClear();
  keepAwake.deactivateKeepAwake.mockClear();
});

describe('the extra route', () => {
  it("from the gym day's row: its own screen; Stop here goes back to the gym day, its draft as it was", async () => {
    await renderRouter(routes, { initialUrl: '/move' });
    await fireEvent.press(screen.getByTestId('move-start'));
    expect(screen).toHavePathname('/gym/day');
    const draft = Storage.getItemSync(DRAFT_KEY);
    expect(draft).not.toBeNull();

    await fireEvent.press(screen.getByTestId('extra-row'));
    expect(screen).toHavePathname('/gym/extra');
    expect(screen.getByTestId('extra-screen')).toBeOnTheScreen();
    expect(keepAwake.activateKeepAwakeAsync).toHaveBeenCalledWith(EXTRA_KEEP_AWAKE_TAG);
    // The gym day, unfocused under it, let go of its own tag only.
    expect(keepAwake.deactivateKeepAwake).toHaveBeenCalledWith(KEEP_AWAKE_TAG);
    expect(keepAwake.deactivateKeepAwake).not.toHaveBeenCalledWith(EXTRA_KEEP_AWAKE_TAG);

    await fireEvent.press(screen.getByTestId('extra-stop'));
    expect(screen).toHavePathname('/gym/day');
    expect(keepAwake.deactivateKeepAwake).toHaveBeenCalledWith(EXTRA_KEEP_AWAKE_TAG);
    expect(Storage.getItemSync(DRAFT_KEY)).toBe(draft);
    expect(screen.getByTestId('gym-day')).toBeOnTheScreen();
  });

  it('the system Back from the extra returns to the gym day too', async () => {
    await renderRouter(routes, { initialUrl: '/move' });
    await fireEvent.press(screen.getByTestId('move-start'));
    await fireEvent.press(screen.getByTestId('extra-row'));
    await act(async () => router.back());
    expect(screen).toHavePathname('/gym/day');
  });

  it("from the gym day's row: the end's Back says Back to the gym day and goes there (QA 1 on #624)", async () => {
    await renderRouter(routes, { initialUrl: '/move' });
    await fireEvent.press(screen.getByTestId('move-start'));
    const draft = Storage.getItemSync(DRAFT_KEY);
    await fireEvent.press(screen.getByTestId('extra-row'));
    for (let i = 0; i < 6; i++) await fireEvent.press(screen.getByTestId('extra-next'));
    expect(screen.getByTestId('extra-back')).toHaveTextContent('Back to the gym day');
    await fireEvent.press(screen.getByTestId('extra-back'));
    expect(screen).toHavePathname('/gym/day');
    expect(Storage.getItemSync(DRAFT_KEY)).toBe(draft);
  });

  it("from Move: the end's Back says Back to Move and goes there", async () => {
    await renderRouter(routes, { initialUrl: '/move' });
    await fireEvent.press(screen.getByTestId('move-extra'));
    expect(screen).toHavePathname('/gym/extra');
    for (let i = 0; i < 6; i++) await fireEvent.press(screen.getByTestId('extra-next'));
    expect(screen.getByTestId('extra-back')).toHaveTextContent('Back to Move');
    await fireEvent.press(screen.getByTestId('extra-back'));
    expect(screen).toHavePathname('/move');
    // Nothing started: no gym session draft.
    expect(Storage.getItemSync(DRAFT_KEY)).toBeNull();
  });
});
