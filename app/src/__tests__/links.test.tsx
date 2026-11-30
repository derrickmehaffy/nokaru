import * as SecureStore from 'expo-secure-store';
import { Stack } from 'expo-router';
import { Text } from 'react-native';
import { renderRouter, screen, fireEvent, waitFor } from 'expo-router/testing-library';
import Storage from 'expo-sqlite/kv-store';

import { appLinkFilters } from '../../app.config';
import AuthStackLayout from '@/app/(auth)/_layout';
import CheckEmail from '@/app/(auth)/check-email';
import Forgot from '@/app/(auth)/forgot';
import Login from '@/app/(auth)/login';
import Reset from '@/app/(auth)/reset';
import ApiVerify from '@/app/api/auth/verify-email';
import ApiReset from '@/app/api/auth/reset-password/[token]';
import NativeVerify from '@/app/verify-email';
import NativeReset from '@/app/reset-password/[token]';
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

type Handler = (body: unknown) => Response;
let handlers: Record<string, Handler>;
const calls: { method: string; path: string; search: string; body: unknown; auth: string | null }[] = [];

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const fetchMock = jest.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.toString());
  const method = (init.method ?? 'GET').toUpperCase();
  const body = typeof init.body === 'string' && init.body ? JSON.parse(init.body) : undefined;
  calls.push({ method, path: url.pathname, search: url.search, body, auth: new Headers(init.headers).get('authorization') });
  const h = handlers[`${method} ${url.pathname}`];
  return h ? h(body) : json(404, { code: 'NOT_FOUND' });
});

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
  '(auth)/check-email': CheckEmail,
  '(auth)/forgot': Forgot,
  '(auth)/reset': Reset,
  'api/auth/verify-email': ApiVerify,
  'api/auth/reset-password/[token]': ApiReset,
  'verify-email': NativeVerify,
  'reset-password/[token]': NativeReset,
  '(tabs)/index': () => <Text>Today screen</Text>,
};

beforeEach(() => {
  secure.__store.clear();
  Storage.removeItemSync('auth.me');
  Storage.removeItemSync(USER_ID_KEY);
  calls.length = 0;
  handlers = {};
  fetchMock.mockClear();
  (globalThis as { fetch: unknown }).fetch = fetchMock;
  setServerUrl('http://localhost:1337');
  useSession.setState({ role: null, expired: false });
  useAuth.getState().reset();
});

describe('reset link', () => {
  it.each(['/api/auth/reset-password/abc', '/reset-password/abc'])('%s opens reset with token abc', async (url) => {
    handlers['POST /api/auth/reset-password'] = () => json(200, { status: true });
    await renderRouter(routes, { initialUrl: url });

    // Signed out, and the gate leaves the route alone.
    await screen.findByRole('button', { name: 'Set new password' });
    expect(screen).toHavePathname(url);
    await fireEvent.changeText(screen.getByLabelText('New password'), 'correct horse battery');
    await fireEvent.changeText(screen.getByLabelText('Confirm password'), 'correct horse battery');
    await fireEvent.press(screen.getByRole('button', { name: 'Set new password' }));

    await waitFor(() => expect(screen).toHavePathname('/login'));
    expect(calls.find((c) => c.path === '/api/auth/reset-password')?.body).toEqual({
      token: 'abc',
      newPassword: 'correct horse battery',
    });
    expect(await screen.findByText('Password changed, sign in again')).toBeOnTheScreen();
  });

  it('an expired reset token shows the expired copy', async () => {
    handlers['POST /api/auth/reset-password'] = () => json(400, { code: 'INVALID_TOKEN', message: 'Invalid token' });
    await renderRouter(routes, { initialUrl: '/api/auth/reset-password/old' });
    await screen.findByRole('button', { name: 'Set new password' });
    await fireEvent.changeText(screen.getByLabelText('New password'), 'correct horse battery');
    await fireEvent.changeText(screen.getByLabelText('Confirm password'), 'correct horse battery');
    await fireEvent.press(screen.getByRole('button', { name: 'Set new password' }));
    expect(await screen.findByText(/link has expired/i)).toBeOnTheScreen();
  });
});

describe('verify link', () => {
  it.each([
    ['/api/auth/verify-email?token=abc', true],
    ['/verify-email?token=abc', true],
  ])(
    '%s verifies then routes via gate (tap first: %s)',
    async (url, tapFirst) => {
      handlers['GET /api/auth/verify-email'] = () => json(200, { status: true, user: null });
      await renderRouter(routes, { initialUrl: url });
      if (tapFirst) {
        await fireEvent.press(await screen.findByRole('button', { name: 'Verify email' }));
      }

      // Signed out: the gate sends the user to sign-in with the notice.
      await waitFor(() => expect(screen).toHavePathname('/login'));
      expect(await screen.findByText('Email verified, sign in')).toBeOnTheScreen();
      const verify = calls.find((c) => c.path === '/api/auth/verify-email');
      expect(verify?.method).toBe('GET');
      // The token only; no callbackURL (which would turn the answer into a 302).
      expect(new URLSearchParams(verify?.search).get('token')).toBe('abc');
      expect(verify?.search).not.toMatch(/callbackURL/i);
      expect(verify?.auth).toBeNull();
      expect(secure.__store.size).toBe(0);
    },
  );

  it('SEC-019: a nokaru:// verify link only navigates; nothing is called until the tap', async () => {
    handlers['GET /api/auth/verify-email'] = () => json(200, { status: true, user: null });
    await renderRouter(routes, { initialUrl: '/verify-email?token=abc' });
    expect(await screen.findByRole('header', { name: 'Verify your email' })).toBeOnTheScreen();
    expect(calls.filter((c) => c.path === '/api/auth/verify-email')).toHaveLength(0);
    expect(screen).toHavePathname('/verify-email');
    await fireEvent.press(screen.getByRole('button', { name: 'Verify email' }));
    await waitFor(() => expect(calls.filter((c) => c.path === '/api/auth/verify-email')).toHaveLength(1));
  });

  it('SEC-019: a nokaru:// reset link only prefills; nothing is called on open', async () => {
    await renderRouter(routes, { initialUrl: '/reset-password/abc' });
    await screen.findByRole('button', { name: 'Set new password' });
    expect(calls.filter((c) => c.path.startsWith('/api/auth/'))).toHaveLength(0);
  });

  it('an expired verify token shows the expired copy with a resend', async () => {
    handlers['GET /api/auth/verify-email'] = () => json(401, { code: 'INVALID_TOKEN', message: 'Invalid token' });
    handlers['POST /api/auth/send-verification-email'] = () => json(200, { status: true });
    await renderRouter(routes, { initialUrl: '/api/auth/verify-email?token=old' });
    await fireEvent.press(await screen.findByRole('button', { name: 'Verify email' }));

    expect(await screen.findByText(/link has expired/i)).toBeOnTheScreen();
    expect(screen).toHavePathname('/api/auth/verify-email');
    await fireEvent.changeText(screen.getByLabelText('Email'), 'sam@example.com');
    await fireEvent.press(screen.getByRole('button', { name: 'Send a new link' }));
    await waitFor(() => expect(screen).toHavePathname('/check-email'));
    expect(calls.find((c) => c.path === '/api/auth/send-verification-email')?.body).toEqual({
      email: 'sam@example.com',
    });
  });

  it('a link without a token shows the expired copy', async () => {
    await renderRouter(routes, { initialUrl: '/api/auth/verify-email' });
    expect(await screen.findByText(/link has expired/i)).toBeOnTheScreen();
    expect(calls).toHaveLength(0);
  });
});

describe('appLinkFilters', () => {
  const prefixes = ['/api/auth/verify-email', '/api/auth/reset-password/'];

  it('claims both paths on an https host with autoVerify', () => {
    const [filter, ...rest] = appLinkFilters('https://nokaru.example.com');
    expect(rest).toHaveLength(0);
    expect(filter).toMatchObject({ action: 'VIEW', autoVerify: true, category: ['BROWSABLE', 'DEFAULT'] });
    expect(filter.data).toEqual(
      prefixes.map((pathPrefix) => ({ scheme: 'https', host: 'nokaru.example.com', pathPrefix })),
    );
  });

  it('ignores a trailing slash, path and query on the server URL', () => {
    const expected = appLinkFilters('https://nokaru.example.com');
    expect(appLinkFilters('https://nokaru.example.com/')).toEqual(expected);
    expect(appLinkFilters(' https://nokaru.example.com/api/ ')).toEqual(expected);
  });

  it('keeps a non-default port', () => {
    expect(appLinkFilters('https://nokaru.example.com:8443/')[0].data[0]).toMatchObject({
      host: 'nokaru.example.com',
      port: '8443',
    });
  });

  it('emits nothing for http, unset, blank or malformed URLs', () => {
    expect(appLinkFilters('http://10.0.2.2:1337')).toEqual([]);
    expect(appLinkFilters(undefined)).toEqual([]);
    expect(appLinkFilters('  ')).toEqual([]);
    expect(appLinkFilters('not a url')).toEqual([]);
  });
});
