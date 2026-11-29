/**
 * SEC-019 through the real link plumbing: an incoming URL event goes through
 * expo-router's subscribe(), which runs src/app/+native-intent.tsx's
 * redirectSystemPath, then routes the result. Any app can open a nokaru://
 * link, so none of them may verify without a tap; the https App Link still does.
 */
import * as SecureStore from 'expo-secure-store';
import { Stack } from 'expo-router';
import { Text } from 'react-native';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import Storage from 'expo-sqlite/kv-store';

import AuthStackLayout from '@/app/(auth)/_layout';
import Login from '@/app/(auth)/login';
import * as nativeIntent from '@/app/+native-intent';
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
  '+native-intent': nativeIntent,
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

describe('SEC-019: incoming links', () => {
  it.each([
    'nokaru://api/auth/verify-email?token=abc',
    'nokaru:///api/auth/verify-email?token=abc',
    'exp+nokaru://api/auth/verify-email?token=abc',
  ])('%s lands on tap-to-verify; no verify request before the tap', async (url) => {
    await openUrl(url);
    expect(await screen.findByRole('button', { name: 'Verify email' })).toBeOnTheScreen();
    expect(screen).toHavePathname('/verify-email');
    expect(verifyCalls()).toHaveLength(0);

    await fireEvent.press(screen.getByRole('button', { name: 'Verify email' }));
    await waitFor(() => expect(verifyCalls()).toHaveLength(1));
    expect(new URLSearchParams(verifyCalls()[0].search).get('token')).toBe('abc');
  });

  it('the https App Link still verifies at once', async () => {
    await openUrl('https://api.nokaru.app/api/auth/verify-email?token=abc');
    await waitFor(() => expect(verifyCalls()).toHaveLength(1));
    expect(new URLSearchParams(verifyCalls()[0].search).get('token')).toBe('abc');
    expect(await screen.findByText('Email verified, sign in')).toBeOnTheScreen();
  });

  it('the cold-start path (initial: true) is rewritten the same way', () => {
    expect(nativeIntent.redirectSystemPath({ path: 'nokaru://api/auth/verify-email?token=a', initial: true })).toBe(
      '/verify-email?token=a',
    );
  });

  it('toTapToVerify rewrites only non-https verify links', () => {
    const { toTapToVerify } = nativeIntent;
    expect(toTapToVerify('nokaru://api/auth/verify-email?token=a')).toBe('/verify-email?token=a');
    expect(toTapToVerify('nokaru:///api/auth/verify-email/?token=a#x')).toBe('/verify-email?token=a');
    expect(toTapToVerify('NOKARU://API/auth/verify-email?token=a')).toBe('/verify-email?token=a');
    expect(toTapToVerify('http://localhost:1337/api/auth/verify-email?token=a')).toBe('/verify-email?token=a');
    expect(toTapToVerify('/api/auth/verify-email?token=a')).toBe('/verify-email?token=a');
    const https = 'https://api.nokaru.app/api/auth/verify-email?token=a';
    expect(toTapToVerify(https)).toBe(https);
    expect(toTapToVerify('nokaru://reset-password/abc')).toBe('nokaru://reset-password/abc');
    expect(toTapToVerify('nokaru://api/auth/verify-emailx?token=a')).toBe('nokaru://api/auth/verify-emailx?token=a');
  });
});
