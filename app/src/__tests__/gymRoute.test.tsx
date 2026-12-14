/**
 * Move tab → gym day route (app/gym/day.tsx). Keep-awake is held only while the gym
 * day is the focused screen: a stack keeps it mounted under a pushed route, so the
 * route passes its focus state and the lock is released on blur as well as unmount.
 */
import { Text } from 'react-native';
import { Stack, router } from 'expo-router';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import Storage from 'expo-sqlite/kv-store';

import TabsLayout from '@/app/(tabs)/_layout';
import Move from '@/app/(tabs)/move';
import GymDayRoute from '@/app/gym/day';
import { createDb } from '@/data/db';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { DbProvider } from '@/data/DbProvider';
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
const keepAwake = jest.requireMock<{ activateKeepAwakeAsync: jest.Mock; deactivateKeepAwake: jest.Mock }>(
  'expo-keep-awake',
);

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

function Other() {
  return <Text testID="other">other</Text>;
}

const routes = {
  _layout: Root,
  '(tabs)/_layout': TabsLayout,
  '(tabs)/move': Move,
  'gym/day': GymDayRoute,
  'settings/index': Other,
};

beforeEach(() => {
  Storage.removeItemSync(DRAFT_KEY);
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
  keepAwake.activateKeepAwakeAsync.mockClear();
  keepAwake.deactivateKeepAwake.mockClear();
});

describe('Move tab → gym day route', () => {
  it('Start opens the gym day; keep-awake is held only while it is focused', async () => {
    await renderRouter(routes, { initialUrl: '/move' });
    expect(screen.getByTestId('move-summary')).toBeOnTheScreen();
    expect(keepAwake.activateKeepAwakeAsync).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByTestId('move-start'));
    expect(screen).toHavePathname('/gym/day');
    expect(keepAwake.activateKeepAwakeAsync).toHaveBeenCalledWith(KEEP_AWAKE_TAG);
    expect(keepAwake.deactivateKeepAwake).not.toHaveBeenCalled();

    // Another route on top: the gym day stays mounted in the stack but loses focus.
    await act(async () => router.push('/settings'));
    expect(screen).toHavePathname('/settings');
    expect(keepAwake.deactivateKeepAwake).toHaveBeenCalledTimes(1);

    await act(async () => router.back());
    expect(screen).toHavePathname('/gym/day');
    expect(keepAwake.activateKeepAwakeAsync).toHaveBeenCalledTimes(2);

    // Leaving the gym day releases it.
    await act(async () => router.back());
    expect(screen).toHavePathname('/move');
    expect(keepAwake.deactivateKeepAwake).toHaveBeenCalledTimes(2);
    expect(keepAwake.deactivateKeepAwake).toHaveBeenLastCalledWith(KEEP_AWAKE_TAG);
  });

  it('back on Move, an unfinished session offers Resume', async () => {
    await renderRouter(routes, { initialUrl: '/move' });
    await fireEvent.press(screen.getByTestId('move-start'));
    await act(async () => router.back());
    expect(screen).toHavePathname('/move');
    expect(screen.getByText('Resume workout')).toBeOnTheScreen();
  });

  it('"Add a lift" shows only while the server takes added lifts (app-config liftLibrary)', async () => {
    useAppConfig.setState({ liftLibrary: false });
    await renderRouter(routes, { initialUrl: '/move' });
    await fireEvent.press(screen.getByTestId('move-start'));
    expect(screen).toHavePathname('/gym/day');
    expect(screen.queryByTestId('add-lift')).toBeNull();

    await act(async () => useAppConfig.setState({ liftLibrary: true }));
    expect(screen.getByTestId('add-lift')).toBeOnTheScreen();
    await act(async () => useAppConfig.setState({ liftLibrary: false }));
  });
});
