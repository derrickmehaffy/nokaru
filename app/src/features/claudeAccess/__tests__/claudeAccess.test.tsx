/**
 * Settings › Claude access against a fake server shaped by docs/contracts/connected-apps.md:
 * the sharing switch (off disconnects everything, so it asks first), the connected apps with
 * Disconnect (asks first), Disconnect all, the empty state with how to connect, and errors.
 * Nothing that looks like a secret ever reaches the screen.
 */
import { Linking } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { setClock } from '@/data/clock';
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { setServerUrl } from '@/state/serverUrl';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { ClaudeAccessScreen } from '../ClaudeAccessScreen';
import { breakableHost, claudeCopy, CONNECT_GUIDE_URL, relativeWhen } from '../copy';

jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    __store: store,
    getItemAsync: jest.fn(async (k: string) => store.get(k) ?? null),
    setItemAsync: jest.fn(async (k: string, v: string) => void store.set(k, v)),
    deleteItemAsync: jest.fn(async (k: string) => void store.delete(k)),
  };
});
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, push: jest.fn() }) }));
const secure = SecureStore as unknown as { __store: Map<string, string> };

const NOW = Date.parse('2026-11-30T12:00:00.000Z');
type App = Record<string, unknown>;
let server: { sharing: boolean; apps: App[]; fail: boolean; calls: { method: string; path: string; body: unknown; auth: string | null }[] };

const app = (id: string, p: Partial<App> = {}): App => ({
  id,
  clientHost: 'claude.ai',
  verified: true,
  scopes: ['read'],
  includeHealthConnect: false,
  // 10:00Z is the same date from Honolulu (-10, 00:00) to Auckland (+13, 23:00): the only such hour
  connectedAt: '2026-11-28T10:00:00.000Z',
  lastUsedAt: '2026-11-30T10:00:00.000Z',
  ...p,
});

function json(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

beforeEach(() => {
  setClock(() => NOW);
  secure.__store.clear();
  secure.__store.set('auth.token', 'test-token');
  setServerUrl('https://api.example.test');
  resetAppConfig();
  // The app config was just read (no refresh due): these tests count the connected-apps calls only
  useAppConfig.setState({ fetchedAt: NOW });
  server = { sharing: true, apps: [], fail: false, calls: [] };
  (globalThis as { fetch: unknown }).fetch = jest.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    const method = (init.method ?? 'GET').toUpperCase();
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    server.calls.push({ method, path: url.pathname, body, auth: new Headers(init.headers).get('Authorization') });
    if (server.fail) return json(500, { error: { status: 500 } });
    if (method === 'GET' && url.pathname === '/api/me/connected-apps') return json(200, { sharing: server.sharing, apps: server.apps });
    if (method === 'PUT' && url.pathname === '/api/me/mcp-sharing') {
      if (typeof body?.enabled !== 'boolean') return json(400, {});
      const revoked = body.enabled ? 0 : server.apps.length;
      server.sharing = body.enabled;
      if (!body.enabled) server.apps = [];
      return json(200, { sharing: server.sharing, revoked });
    }
    const one = /^\/api\/me\/connected-apps\/([^/]+)$/.exec(url.pathname);
    if (method === 'DELETE' && one) {
      const before = server.apps.length;
      server.apps = server.apps.filter((a) => a.id !== decodeURIComponent(one[1]));
      return before === server.apps.length ? json(404, {}) : json(204);
    }
    if (method === 'POST' && url.pathname === '/api/me/connected-apps/revoke-all') {
      const revoked = server.apps.length;
      server.apps = [];
      return json(200, { revoked });
    }
    return json(404, {});
  });
});
afterEach(() => setClock(null));

const METRICS = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 24, left: 0, right: 0, bottom: 0 } };
const renderIt = () =>
  render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <ThemeProvider>
        <ClaudeAccessScreen />
      </ThemeProvider>
    </SafeAreaProvider>,
  );
const calls = (method: string) => server.calls.filter((c) => c.method === method);

describe('Claude access', () => {
  it('lists apps with when they connected and were last used, with the Bearer token', async () => {
    server.apps = [app('g1', { includeHealthConnect: true }), app('g2', { clientHost: 'mcp.example.org', verified: false, lastUsedAt: null })];
    await renderIt();
    expect(await screen.findByText(breakableHost('claude.ai'))).toBeOnTheScreen();
    expect(screen.getByText('Connected Nov 28 · Last used 2 h ago')).toBeOnTheScreen();
    expect(screen.getByText('Verified app · Includes Health Connect data')).toBeOnTheScreen();
    expect(screen.getByText(breakableHost('mcp.example.org'))).toBeOnTheScreen();
    expect(screen.getByText('Connected Nov 28 · Not used yet')).toBeOnTheScreen();
    expect(server.calls[0]).toMatchObject({ method: 'GET', path: '/api/me/connected-apps', auth: 'Bearer test-token' });
  });

  it('never shows anything that looks like a secret, and drops a malformed app', async () => {
    server.apps = [
      { ...app('g1'), token: 'tok_SECRET', refreshToken: 'ref_SECRET', codeHash: 'hash_SECRET' },
      { id: 'bad', clientHost: 42 },
    ];
    await renderIt();
    await screen.findByText(breakableHost('claude.ai'));
    const text = JSON.stringify(screen.toJSON());
    expect(text).not.toMatch(/SECRET/);
    expect(screen.queryByTestId('claude-app-bad')).toBeNull();
  });

  it('Disconnect asks first; Cancel sends nothing; confirming deletes that app only', async () => {
    server.apps = [app('g1'), app('g2', { clientHost: 'other.example' })];
    await renderIt();
    await fireEvent.press(await screen.findByRole('button', { name: 'Disconnect claude.ai' }));
    expect(screen.getByText('Disconnect claude.ai?')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    expect(calls('DELETE')).toEqual([]);
    await fireEvent.press(screen.getByRole('button', { name: 'Disconnect claude.ai' }));
    await fireEvent.press(screen.getAllByRole('button', { name: 'Disconnect' }).pop()!);
    await waitFor(() => expect(screen.queryByText(breakableHost('claude.ai'))).toBeNull());
    expect(calls('DELETE').map((c) => c.path)).toEqual(['/api/me/connected-apps/g1']);
    expect(screen.getByText(breakableHost('other.example'))).toBeOnTheScreen();
  });

  it('Disconnect all shows only with two or more apps, asks first, then revokes all', async () => {
    server.apps = [app('g1'), app('g2', { clientHost: 'other.example' })];
    await renderIt();
    await fireEvent.press(await screen.findByRole('button', { name: 'Disconnect all' }));
    expect(screen.getByText('Disconnect every app?')).toBeOnTheScreen();
    await fireEvent.press(screen.getAllByRole('button', { name: 'Disconnect all' }).pop()!);
    expect(await screen.findByText('No apps connected')).toBeOnTheScreen();
    expect(calls('POST').map((c) => c.path)).toEqual(['/api/me/connected-apps/revoke-all']);
  });

  it('turning sharing off asks first (it disconnects every app); turning it on does not', async () => {
    server.apps = [app('g1')];
    await renderIt();
    const sw = await screen.findByRole('switch', { name: /^Let apps I connect read my data/ });
    expect(sw).toHaveProp('accessibilityState', expect.objectContaining({ checked: true }));
    await fireEvent.press(sw);
    expect(screen.getByText('Stop sharing with connected apps?')).toBeOnTheScreen();
    expect(calls('PUT')).toEqual([]);
    await fireEvent.press(screen.getByRole('button', { name: 'Stop sharing' }));
    await waitFor(() => expect(calls('PUT').map((c) => c.body)).toEqual([{ enabled: false }]));
    await waitFor(() =>
      expect(screen.getByRole('switch', { name: /^Let apps I connect/ })).toHaveProp('accessibilityState', expect.objectContaining({ checked: false })),
    );
    expect(screen.getByText('No apps connected')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('switch', { name: /^Let apps I connect/ }));
    await waitFor(() => expect(calls('PUT').map((c) => c.body)).toEqual([{ enabled: false }, { enabled: true }]));
  });

  it('empty state: the connector address on this server and the guide link (a constant)', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await renderIt();
    expect(await screen.findByText('No apps connected')).toBeOnTheScreen();
    expect(screen.getByTestId('claude-connector-url')).toHaveTextContent('https://api.example.test/api/fitness/mcp');
    await fireEvent.press(screen.getByRole('link', { name: 'How to connect Claude, opens in your browser' }));
    expect(open).toHaveBeenCalledWith(CONNECT_GUIDE_URL);
    expect(CONNECT_GUIDE_URL).toBe('https://github.com/derrickmehaffy/nokaru/blob/main/docs/mcp-connect.md');
    open.mockRestore();
  });

  it("the connector address from the server's app config, when it sends a valid one", async () => {
    useAppConfig.setState({ connectorUrl: 'https://api.example.test/api/fitness/mcp?v=2', fetchedAt: NOW });
    await renderIt();
    expect(await screen.findByText('No apps connected')).toBeOnTheScreen();
    expect(screen.getByTestId('claude-connector-url')).toHaveTextContent('https://api.example.test/api/fitness/mcp?v=2');
  });

  it('a sent address on another host is not shown: the built-in one is', async () => {
    useAppConfig.setState({ connectorUrl: 'https://evil.example/mcp', fetchedAt: NOW });
    await renderIt();
    expect(await screen.findByText('No apps connected')).toBeOnTheScreen();
    expect(screen.getByTestId('claude-connector-url')).toHaveTextContent('https://api.example.test/api/fitness/mcp');
  });

  it("null from the server: says the connector isn't available here, and shows no address", async () => {
    useAppConfig.setState({ connectorUrl: null, fetchedAt: NOW });
    await renderIt();
    expect(await screen.findByText('No apps connected')).toBeOnTheScreen();
    expect(screen.getByTestId('claude-connector-off')).toHaveTextContent("The Claude connector isn't available on this server yet");
    // The line above doesn't promise an address ("…with this address:")
    expect(screen.getByText('You can connect Claude once the server turns the connector on.')).toBeOnTheScreen();
    expect(screen.queryByText(claudeCopy['empty.body'])).toBeNull();
    expect(screen.queryByTestId('claude-connector-url')).toBeNull();
  });

  it('a failed load says so and Try again reloads; a failed action keeps the sheet open with a message', async () => {
    server.fail = true;
    await renderIt();
    expect(await screen.findByText('Can’t load your connected apps right now.')).toBeOnTheScreen();
    server.fail = false;
    server.apps = [app('g1')];
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Disconnect claude.ai' }));
    server.fail = true;
    await fireEvent.press(screen.getAllByRole('button', { name: 'Disconnect' }).pop()!);
    expect(await screen.findByText('That didn’t go through. Try again.')).toBeOnTheScreen();
    expect(screen.getByText('Disconnect claude.ai?')).toBeOnTheScreen();
  });

  it('says what apps can read in the same words as the consent screen and the guide', () => {
    const fs = jest.requireActual<typeof import('fs')>('fs');
    const path = jest.requireActual<typeof import('path')>('path');
    const LIST = 'food log, calories and protein, weight and trend, gym sessions, steps and targets';
    expect(claudeCopy.readOnly).toContain(LIST);
    expect(claudeCopy.readOnly).not.toMatch(/recipe/i);
    const root = path.resolve(__dirname, '../../../../..');
    expect(fs.readFileSync(path.join(root, 'docs/mcp-connect.md'), 'utf8').replace(/\s+/g, ' ')).toContain(LIST);
    expect(fs.readFileSync(path.join(root, 'server/src/plugins/end-users-mcp/server/lib/copy.ts'), 'utf8')).toContain(LIST);
  });

  it('relative times', () => {
    expect(relativeWhen('2026-11-30T11:59:30.000Z', NOW)).toBe('just now');
    expect(relativeWhen('2026-11-30T11:55:00.000Z', NOW)).toBe('5 min ago');
    expect(relativeWhen('2026-11-29T11:00:00.000Z', NOW)).toBe('yesterday');
    expect(relativeWhen('2026-11-27T11:00:00.000Z', NOW)).toBe('3 days ago');
    // 10:00Z is Nov 1 everywhere from Honolulu (-10, 00:00) to Auckland (+13, 23:00)
    expect(relativeWhen('2026-11-01T10:00:00.000Z', NOW)).toBe('Nov 1');
  });
});

describe('the connector address is read when due', () => {
  it('opening the screen reads the app config when it is due, without a token', async () => {
    useAppConfig.setState({ fetchedAt: null });
    await renderIt();
    await waitFor(() => expect(server.calls.some((c) => c.path === '/api/app-config' && c.auth === null)).toBe(true));
  });
});
