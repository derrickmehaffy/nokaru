/**
 * SEC-019 through the real link plumbing: an incoming URL event goes through
 * expo-router's subscribe() and is routed as the app would route it. Any app can
 * open a nokaru:// link, and an explicit https intent looks like a verified App
 * Link, so no entry may verify without a tap.
 */
import * as SecureStore from 'expo-secure-store';
import { Stack } from 'expo-router';
import { Text } from 'react-native';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import Storage from 'expo-sqlite/kv-store';

import AuthStackLayout from '@/app/(auth)/_layout';
import Login from '@/app/(auth)/login';
import Reset from '@/app/(auth)/reset';
import ApiReset from '@/app/api/auth/reset-password/[token]';
import ApiVerify from '@/app/api/auth/verify-email';
import NativeReset from '@/app/reset-password/[token]';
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
  '(auth)/reset': Reset,
  'api/auth/reset-password/[token]': ApiReset,
  'reset-password/[token]': NativeReset,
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

/** Entries that reach a verify route: each shows the tap screen. */
const ROUTED = [
  'https://api.nokaru.app/api/auth/verify-email?token=abc',
  'nokaru://verify-email?token=abc',
  'nokaru://api/auth/verify-email?token=abc',
  'nokaru:///api/auth/verify-email?token=abc',
  'exp+nokaru://api/auth/verify-email?token=abc',
  'exp+nokaru://verify-email?token=abc',
];
/** Odd spellings expo-router doesn't match to any route (Unmatched): nothing to verify, nothing called. */
const UNMATCHED = ['nokaru://--/api/auth/verify-email?token=abc', 'nokaru://API//auth//verify-email?token=abc'];

/** Lets any effect that would call verify run, then reports the verify calls so far. */
async function settledVerifyCalls() {
  await act(async () => {
    await Promise.resolve();
  });
  return verifyCalls().length;
}

describe('SEC-019: every verify link needs a tap', () => {
  it.each(ROUTED)('%s: no verify request before the tap, exactly one after', async (url) => {
    await openUrl(url);
    expect(await screen.findByRole('header', { name: 'Verify your email' })).toBeOnTheScreen();
    expect(await settledVerifyCalls()).toBe(0);

    await fireEvent.press(screen.getByRole('button', { name: 'Verify email' }));
    await waitFor(() => expect(verifyCalls()).toHaveLength(1));
    expect(new URLSearchParams(verifyCalls()[0].search).get('token')).toBe('abc');
    expect(await screen.findByText('Email verified, sign in')).toBeOnTheScreen();
    expect(verifyCalls()).toHaveLength(1);
  });

  it.each(UNMATCHED)('%s: reaches no verify route and calls nothing', async (url) => {
    await openUrl(url);
    expect(await settledVerifyCalls()).toBe(0);
    expect(screen.queryByRole('header', { name: 'Verifying your email' })).toBeNull();
    // If a later expo-router maps it to a verify route, it must still be the tap screen.
    const tap = screen.queryByRole('button', { name: 'Verify email' });
    if (tap) {
      await fireEvent.press(tap);
      await waitFor(() => expect(verifyCalls()).toHaveLength(1));
    } else {
      expect(screen.getByTestId('expo-router-unmatched')).toBeOnTheScreen();
    }
  });

  it('no route auto-verifies when rendered directly either', async () => {
    for (const initialUrl of ['/api/auth/verify-email?token=abc', '/verify-email?token=abc']) {
      calls.length = 0;
      await renderRouter(routes, { initialUrl });
      expect(await screen.findByRole('button', { name: 'Verify email' })).toBeOnTheScreen();
      expect(await settledVerifyCalls()).toBe(0);
    }
  });
});

/** A sign-up link's token: a JWT whose payload names the address (only read, never trusted). */
const b64url = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const signUpToken = (payload: object) => `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url(payload)}.sig`;

describe('after verifying, sign-in has the address typed (UI/UX deep dive)', () => {
  it('signed out: sign-in opens with the link\'s email filled in', async () => {
    const token = signUpToken({ email: 'river@example.test' });
    await renderRouter(routes, { initialUrl: `/verify-email?token=${token}` });
    await fireEvent.press(await screen.findByRole('button', { name: 'Verify email' }));
    expect(await screen.findByText('Email verified, sign in')).toBeOnTheScreen();
    expect(screen.getByTestId('login-email')).toHaveDisplayValue('river@example.test');
    expect(verifyCalls()).toHaveLength(1);
  });

  it('a token without a readable address leaves the field empty, as before', async () => {
    for (const token of ['abc', signUpToken({ sub: 'u1' }), signUpToken({ email: 'not an email' })]) {
      calls.length = 0;
      useAuth.getState().reset();
      await renderRouter(routes, { initialUrl: `/verify-email?token=${encodeURIComponent(token)}` });
      await fireEvent.press(await screen.findByRole('button', { name: 'Verify email' }));
      expect(await screen.findByText('Email verified, sign in')).toBeOnTheScreen();
      expect(screen.getByTestId('login-email')).toHaveDisplayValue('');
    }
  });
});

describe('SEC-019: reset links only prefill', () => {
  it.each(['https://api.nokaru.app/api/auth/reset-password/abc', 'nokaru://reset-password/abc', 'nokaru://api/auth/reset-password/abc'])(
    '%s opens the reset form and calls nothing',
    async (url) => {
      await openUrl(url);
      expect(await screen.findByRole('button', { name: 'Set new password' })).toBeOnTheScreen();
      await act(async () => {
        await Promise.resolve();
      });
      expect(calls.filter((c) => c.path.startsWith('/api/auth/'))).toHaveLength(0);
    },
  );
});
