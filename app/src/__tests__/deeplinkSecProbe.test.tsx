/**
 * Security regression (SEC-019 / SEC-028, adopted from the security session's probe): no incoming
 * link may call verify-email without a tap. Every variant below, https included, must land on a
 * screen that makes no request until the user taps "Verify email".
 */
import * as SecureStore from 'expo-secure-store';
import { Stack } from 'expo-router';
import { Text } from 'react-native';
import { act, renderRouter, screen } from 'expo-router/testing-library';
import Storage from 'expo-sqlite/kv-store';

import AuthStackLayout from '@/app/(auth)/_layout';
import Login from '@/app/(auth)/login';
import ApiVerify from '@/app/api/auth/verify-email';
import NativeVerify from '@/app/verify-email';
import { USER_ID_KEY } from '@/auth/accountGuard';
import { AuthGate } from '@/auth/gate';
import { useAuth } from '@/auth/state';
import { setServerUrl } from '@/state/serverUrl';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';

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

// expo-router listens for incoming URLs through expo-linking (stubbed to a no-op by its
// testing mocks). Capture the listener once, before any render: expo-router keeps its own
// copy of the module's functions after the first use.
type UrlListener = (e: { url: string }) => void;
let urlListener: UrlListener | null = null;
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the same module object expo-router reads
const expoLinking = require('expo-linking') as { addEventListener: (type: string, cb: UrlListener) => { remove(): void } };
jest.spyOn(expoLinking, 'addEventListener').mockImplementation((_type, cb) => {
  urlListener = cb;
  return { remove: () => undefined };
});

const calls: { method: string; path: string; search: string }[] = [];
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const fetchMock = jest.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.toString());
  calls.push({ method: (init.method ?? 'GET').toUpperCase(), path: url.pathname, search: url.search });
  if (url.pathname === '/api/auth/verify-email') return json(200, { status: true, user: null });
  return json(404, {});
});
const verifyCalls = () => calls.filter((c) => c.path === '/api/auth/verify-email');

function Root() {
  return (
    <ThemeProvider>
      <AuthGate>
        <Stack screenOptions={{ headerShown: false }} />
      </AuthGate>
    </ThemeProvider>
  );
}
const routes = {
  _layout: Root,
  '(auth)/_layout': AuthStackLayout,
  '(auth)/login': Login,
  'api/auth/verify-email': ApiVerify,
  'verify-email': NativeVerify,
  '(tabs)/index': () => <Text>Today screen</Text>,
};

beforeEach(() => {
  secure.__store.clear();
  Storage.removeItemSync('auth.me');
  Storage.removeItemSync(USER_ID_KEY);
  calls.length = 0;
  fetchMock.mockClear();
  (globalThis as { fetch: unknown }).fetch = fetchMock;
  setServerUrl('http://localhost:1337');
  useSession.setState({ role: null, expired: false });
  useAuth.getState().reset();
  urlListener = null;
});

async function openUrl(url: string) {
  await renderRouter(routes, { initialUrl: '/login' });
  await screen.findByRole('button', { name: 'Sign in' });
  expect(urlListener).not.toBeNull();
  await act(async () => {
    urlListener!({ url });
  });
}

const variants = [
  'nokaru://api/auth/verify%2Demail?token=abc',
  'nokaru://api/auth%2Fverify-email?token=abc',
  'nokaru://api%2Fauth%2Fverify-email?token=abc',
  'nokaru://api/auth/./verify-email?token=abc',
  'nokaru://api/auth/x/../verify-email?token=abc',
  'nokaru://api/auth/verify-email;x?token=abc',
  'nokaru:api/auth/verify-email?token=abc',
  'nokaru://user@api/auth/verify-email?token=abc',
  'nokaru://api/auth/verify-email%3Ftoken=abc',
  'nokaru://%61pi/auth/verify-email?token=abc',
  'nokaru://api/auth/verify-email\\?token=abc',
  'nokaru://(auth)/../api/auth/verify-email?token=abc',
  'nokaru://api/auth/verify-email/x?token=abc',
  'NOKARU://api/AUTH/Verify-Email?token=abc',
  'nokaru://api/auth/verify-email?token=abc&token=def',
];
describe('deep links never verify without a tap (SEC-019/SEC-028)', () => {
  it.each([
    ...variants,
    'https://api.nokaru.app/api/auth/verify-email?token=abc',
    'https://api.nokaru.app/api/auth/./verify-email?token=abc',
  ])('%s makes no verify request on open', async (url) => {
    await openUrl(url);
    for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); });
    expect(verifyCalls()).toHaveLength(0);
  });
});
