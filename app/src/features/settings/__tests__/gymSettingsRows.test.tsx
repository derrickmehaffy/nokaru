/**
 * Settings › Gym (settings audit 2026-12-17): Voice logging, a pointer to Claude access (E), and
 * each outdoor type's GPS switch (D), which turns on here only with the location permission held.
 */
import { Text } from 'react-native';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { router } from 'expo-router';
import Storage from 'expo-sqlite/kv-store';
import * as SecureStore from 'expo-secure-store';

import { useAppConfig } from '@/features/appConfig/appConfig';
import { GPS_PREFS_KEY, gpsPreferred, setGpsModule } from '@/features/activity/gps/tracking';
import { setServerUrl } from '@/state/serverUrl';
import { useNetwork } from '@/state/network';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { GpsDistanceRows } from '../GpsDistanceRows';
import { VoiceLoggingRow } from '../VoiceLoggingRow';

jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    __store: store,
    getItemAsync: jest.fn(async (k: string) => store.get(k) ?? null),
    setItemAsync: jest.fn(async (k: string, v: string) => void store.set(k, v)),
    deleteItemAsync: jest.fn(async (k: string) => void store.delete(k)),
  };
});
const secure = SecureStore as unknown as { __store: Map<string, string> };
let apps: unknown[] = [];
const calls: string[] = [];
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const app = (clientHost: string, gym: string) => ({ id: clientHost, clientHost, verified: true, scopes: [], includeHealthConnect: false, connectedAt: '2026-12-01T10:00:00.000Z', lastUsedAt: null, areas: { meals: 'read', gym }, connector: 'main', stopsAt: null });

beforeEach(() => {
  secure.__store.set('auth.token', 'test-token');
  setServerUrl('https://api.example.test');
  useNetwork.setState({ online: true });
  apps = [];
  calls.length = 0;
  (globalThis as { fetch: unknown }).fetch = jest.fn(async (input: RequestInfo | URL) => {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    calls.push(url.pathname);
    if (url.pathname === '/api/me/connected-apps') return json(200, { sharing: true, apps });
    return json(404, {});
  });
});
afterEach(() => {
  useAppConfig.setState({ liveCommands: false, gpsDistance: false });
  setGpsModule(null);
  Storage.removeItemSync(GPS_PREFS_KEY);
});

const Wrap = ({ children }: { children: React.ReactNode }) => <ThemeProvider>{children}</ThemeProvider>;
const voiceRoutes = {
  'settings/gym': () => (
    <Wrap>
      <VoiceLoggingRow />
    </Wrap>
  ),
  'settings/claude': () => <Text>Claude access screen</Text>,
};

describe('Voice logging (E)', () => {
  it('names the app that holds Gym write, and opens Claude access', async () => {
    useAppConfig.setState({ liveCommands: true });
    apps = [app('notes.example', 'read'), app('claude.ai', 'write')];
    await renderRouter(voiceRoutes, { initialUrl: '/settings/gym' });
    await waitFor(() => expect(screen.getByTestId('voice-logging-row')).toHaveTextContent(/On with claude\.ai/));
    await fireEvent.press(screen.getByTestId('voice-logging-row'));
    expect(await screen.findByText('Claude access screen')).toBeOnTheScreen();
  });

  it('reads again on return from Claude access, so a new Gym write shows at once (QA 2 on #880)', async () => {
    useAppConfig.setState({ liveCommands: true });
    apps = [app('claude.ai', 'read')];
    await renderRouter(voiceRoutes, { initialUrl: '/settings/gym' });
    await waitFor(() => expect(screen.getByTestId('voice-logging-row')).toHaveTextContent(/^.*Off/));
    await fireEvent.press(screen.getByTestId('voice-logging-row'));
    expect(await screen.findByText('Claude access screen')).toBeOnTheScreen();
    apps = [app('claude.ai', 'write')];
    await act(async () => router.back());
    await waitFor(() => expect(screen.getByTestId('voice-logging-row')).toHaveTextContent(/On with claude\.ai/));
  });

  it('a gym connector that is closing says until when; a $ in a host is shown as is', async () => {
    useAppConfig.setState({ liveCommands: true });
    apps = [{ ...app('gym$&.example', 'write'), connector: 'gym', stopsAt: '2026-12-31T12:00:00.000Z' }];
    await renderRouter(voiceRoutes, { initialUrl: '/settings/gym' });
    await waitFor(() => expect(screen.getByTestId('voice-logging-row')).toHaveTextContent(/On with gym\$&\.example until Dec 31/));
  });

  it('off without Gym write, and says where to turn it on', async () => {
    useAppConfig.setState({ liveCommands: true });
    apps = [app('claude.ai', 'read')];
    await renderRouter(voiceRoutes, { initialUrl: '/settings/gym' });
    await waitFor(() => expect(screen.getByTestId('voice-logging-row')).toHaveTextContent(/Off · give a connected app Gym write in Claude access/));
  });

  it('offline: points to Claude access, with no read', async () => {
    useAppConfig.setState({ liveCommands: true });
    useNetwork.setState({ online: false });
    await renderRouter(voiceRoutes, { initialUrl: '/settings/gym' });
    expect(screen.getByTestId('voice-logging-row')).toHaveTextContent(/See Claude access/);
    expect(calls).toEqual([]);
  });

  it('hidden, with no read, on a server without voice-logged sets', async () => {
    await renderRouter(voiceRoutes, { initialUrl: '/settings/gym' });
    expect(screen.queryByTestId('voice-logging-row')).toBeNull();
    expect(calls).toEqual([]);
  });
});

describe('GPS distance (D)', () => {
  const gps = (permission: 'none' | 'approximate' | 'precise') => setGpsModule({ locationPermission: () => permission } as never);
  const routes = {
    'settings/gym': () => (
      <Wrap>
        <GpsDistanceRows />
      </Wrap>
    ),
  };

  it('shows each outdoor type as Move remembers it, and turns one off', async () => {
    useAppConfig.setState({ gpsDistance: true });
    gps('precise');
    Storage.setItemSync(GPS_PREFS_KEY, JSON.stringify({ run: true }));
    await renderRouter(routes, { initialUrl: '/settings/gym' });
    expect(screen.getByTestId('gps-type-run')).toBeChecked();
    expect(screen.getByTestId('gps-type-walk')).not.toBeChecked();
    await fireEvent.press(screen.getByTestId('gps-type-run'));
    expect(gpsPreferred('run')).toBe(false);
    expect(screen.getByTestId('gps-type-run')).not.toBeChecked();
  });

  it('turns one on only with the location permission held; otherwise says to start from Move', async () => {
    useAppConfig.setState({ gpsDistance: true });
    gps('none');
    await renderRouter(routes, { initialUrl: '/settings/gym' });
    await fireEvent.press(screen.getByTestId('gps-type-walk'));
    expect(gpsPreferred('walk')).toBe(false);
    expect(screen.getByTestId('gps-first-time')).toHaveTextContent(/^Turn it on from Move the first time/);
    setGpsModule({ locationPermission: () => 'approximate' } as never);
    await fireEvent.press(screen.getByTestId('gps-type-walk'));
    expect(gpsPreferred('walk')).toBe(true);
    expect(screen.queryByTestId('gps-first-time')).toBeNull();
  });

  it('hidden without the server flag or the GPS module', async () => {
    gps('precise');
    await renderRouter(routes, { initialUrl: '/settings/gym' });
    expect(screen.queryByTestId('gps-distance-rows')).toBeNull();
  });
});
