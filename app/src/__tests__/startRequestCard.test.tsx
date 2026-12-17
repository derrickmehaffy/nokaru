/**
 * "Start my workout" by voice on the Move tab (mcp-voice-control.md §3): the card shows a start
 * request with app-config `voiceControl` and no session in progress; nothing starts without its
 * tap, the tap runs the normal Start, and either answer deletes the request.
 */
import { Text } from 'react-native';
import { Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import Storage from 'expo-sqlite/kv-store';

import TabsLayout from '@/app/(tabs)/_layout';
import Move from '@/app/(tabs)/move';
import GymDayRoute from '@/app/gym/day';
import { createDb } from '@/data/db';
import { copy } from '@/features/gym/copy';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { DbProvider } from '@/data/DbProvider';
import { DRAFT_KEY, saveDraft } from '@/features/gym/draft';
import { liveDraft } from '@/features/gym/live/testing';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '@/features/gym/readiness';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { SheetRoot } from '@/ui/AdaptiveSheet';

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
// The two start-request endpoints; nothing else of the API is reached here.
const mockCalls: { method: string; path: string }[] = [];
const mockAnswer: { current: unknown } = { current: null };
jest.mock('@/api/client', () => {
  const actual = jest.requireActual('@/api/client');
  return {
    ...actual,
    apiFetch: jest.fn(async (path: string, init: { method?: string } = {}) => {
      mockCalls.push({ method: init.method ?? 'GET', path });
      if ((init.method ?? 'GET') === 'GET') {
        if (!mockAnswer.current) throw new actual.ApiError('server', { status: 404 });
        return mockAnswer.current;
      }
      return null;
    }),
  };
});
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
  mockCalls.length = 0;
  mockAnswer.current = request();
  useAppConfig.setState({ voiceControl: true });
});
afterEach(() => useAppConfig.setState({ voiceControl: false }));

const REQ = 'e0000000-0000-4000-8000-000000000001';
function request(kind: 'planned' | 'repeat' = 'planned') {
  const at = Date.now();
  return { clientId: REQ, kind, at: new Date(at).toISOString(), expiresAt: new Date(at + 30 * 60_000).toISOString() };
}
const gets = () => mockCalls.filter((c) => c.method === 'GET' && c.path === '/api/me/live-start-request').length;
const deletes = () => mockCalls.filter((c) => c.method === 'DELETE' && c.path === `/api/me/live-start-request?clientId=${REQ}`).length;

describe('the start request card on Move', () => {
  it('shows the ask; nothing starts until its Start, which opens the gym day and deletes the request', async () => {
    await renderRouter(routes, { initialUrl: '/move' });
    await waitFor(() => expect(screen.getByTestId('start-request')).toBeOnTheScreen());
    expect(screen.getByText(copy['live.start.ask'])).toBeOnTheScreen();
    expect(screen).toHavePathname('/move');
    expect(Storage.getItemSync(DRAFT_KEY)).toBeNull();
    expect(deletes()).toBe(0);

    await fireEvent.press(screen.getByTestId('start-request-go'));
    expect(screen).toHavePathname('/gym/day');
    expect(deletes()).toBe(1);
  });

  it('Not now hides it and deletes the request; nothing starts', async () => {
    await renderRouter(routes, { initialUrl: '/move' });
    await waitFor(() => expect(screen.getByTestId('start-request')).toBeOnTheScreen());
    await fireEvent.press(screen.getByTestId('start-request-dismiss'));
    expect(screen.queryByTestId('start-request')).toBeNull();
    expect(screen).toHavePathname('/move');
    expect(deletes()).toBe(1);
    expect(Storage.getItemSync(DRAFT_KEY)).toBeNull();
  });

  it('without the flag it is never asked for', async () => {
    useAppConfig.setState({ voiceControl: false });
    await renderRouter(routes, { initialUrl: '/move' });
    await act(async () => undefined);
    expect(screen.getByTestId('move-summary')).toBeOnTheScreen();
    expect(gets()).toBe(0);
    expect(screen.queryByTestId('start-request')).toBeNull();
  });

  it('with a session in progress it is never asked for (there is nothing to start)', async () => {
    saveDraft(liveDraft());
    await renderRouter(routes, { initialUrl: '/move' });
    await act(async () => undefined);
    expect(screen.getByText('Resume workout')).toBeOnTheScreen();
    expect(gets()).toBe(0);
    expect(screen.queryByTestId('start-request')).toBeNull();
  });

  it('none on the server (404): no card', async () => {
    mockAnswer.current = null;
    await renderRouter(routes, { initialUrl: '/move' });
    await waitFor(() => expect(gets()).toBe(1));
    expect(screen.queryByTestId('start-request')).toBeNull();
  });

  it('one already expired by this clock: no card', async () => {
    mockAnswer.current = { ...request(), expiresAt: new Date(Date.now() - 1000).toISOString() };
    await renderRouter(routes, { initialUrl: '/move' });
    await waitFor(() => expect(gets()).toBe(1));
    await act(async () => undefined);
    expect(screen.queryByTestId('start-request')).toBeNull();
  });

  it('a repeat ask says so, and its Start is Do this again with no session to repeat: the planned Start', async () => {
    mockAnswer.current = request('repeat');
    await renderRouter(routes, { initialUrl: '/move' });
    await waitFor(() => expect(screen.getByText(copy['live.start.askRepeat'])).toBeOnTheScreen());
    await fireEvent.press(screen.getByTestId('start-request-go'));
    expect(screen).toHavePathname('/gym/day');
    expect(deletes()).toBe(1);
  });
});
