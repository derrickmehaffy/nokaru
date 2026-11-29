import * as SecureStore from 'expo-secure-store';
import { router, Stack } from 'expo-router';
import { Text } from 'react-native';
import { renderRouter, screen, fireEvent, act, waitFor } from 'expo-router/testing-library';
import Storage from 'expo-sqlite/kv-store';

import AuthStackLayout from '@/app/(auth)/_layout';
import CheckEmail from '@/app/(auth)/check-email';
import Code from '@/app/(auth)/code';
import Forgot from '@/app/(auth)/forgot';
import Login from '@/app/(auth)/login';
import Pending from '@/app/(auth)/pending';
import Reset from '@/app/(auth)/reset';
import SignUp from '@/app/(auth)/sign-up';
import Setup1 from '@/app/setup/1';
import { apiFetch } from '@/api/client';
import { AuthGate } from '@/auth/gate';
import { useAuth } from '@/auth/state';
import { setServerUrl } from '@/state/serverUrl';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';

// In-memory SecureStore so the token round-trips like on a device.
jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    __store: store,
    getItemAsync: jest.fn(async (k: string) => store.get(k) ?? null),
    setItemAsync: jest.fn(async (k: string, v: string) => void store.set(k, v)),
    deleteItemAsync: jest.fn(async (k: string) => void store.delete(k)),
  };
});
const secure = SecureStore as unknown as {
  __store: Map<string, string>;
  setItemAsync: jest.Mock;
  deleteItemAsync: jest.Mock;
};

// Fictional sample user only (the repo is public).
const SAM = { documentId: 'sam1', name: 'Sam Example', email: 'sam@example.com' };
const PROFILE = { timezone: 'Europe/London' };
const TOKEN = 'abcdefghijklmnopqrstuvwxyz012345.sig+/=';

type Handler = (body: unknown) => Response | Promise<Response>;
let handlers: Record<string, Handler>;
const calls: { method: string; path: string; body: unknown; auth: string | null }[] = [];

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(body === undefined ? '' : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

const fetchMock = jest.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.toString());
  const method = (init.method ?? 'GET').toUpperCase();
  const body = typeof init.body === 'string' && init.body ? JSON.parse(init.body) : undefined;
  const auth = new Headers(init.headers).get('authorization');
  calls.push({ method, path: url.pathname, body, auth });
  const h = handlers[`${method} ${url.pathname}`];
  if (!h) return json(404, { code: 'NOT_FOUND' });
  return h(body);
});

const me = (role: 'Pending' | 'Member', profile: unknown = PROFILE) =>
  json(200, { user: SAM, role, profile });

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
  '(auth)/sign-up': SignUp,
  '(auth)/check-email': CheckEmail,
  '(auth)/pending': Pending,
  '(auth)/forgot': Forgot,
  '(auth)/reset': Reset,
  '(auth)/code': Code,
  '(tabs)/index': () => <Text>Today screen</Text>,
  'setup/1': Setup1,
};

const callsTo = (path: string) => calls.filter((c) => c.path === path);

async function signInAs(email = SAM.email, password = 'correct horse battery') {
  await fireEvent.changeText(screen.getByLabelText('Email'), email);
  await fireEvent.changeText(screen.getByLabelText('Password'), password);
  await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
}

beforeEach(() => {
  secure.__store.clear();
  secure.setItemAsync.mockClear();
  secure.deleteItemAsync.mockClear();
  Storage.removeItemSync('auth.me');
  calls.length = 0;
  handlers = {};
  fetchMock.mockClear();
  (globalThis as { fetch: unknown }).fetch = fetchMock;
  setServerUrl('http://localhost:1337');
  useSession.setState({ role: null, expired: false });
  useAuth.getState().reset();
});

describe('auth', () => {
  it('successful sign-in stores token and routes by role', async () => {
    handlers['POST /api/auth/sign-in/email'] = () =>
      json(200, { redirect: false, token: 'stored-form', user: { id: 'sam1' } }, { 'set-auth-token': TOKEN });
    handlers['GET /api/me'] = () => me('Member');

    await renderRouter(routes, { initialUrl: '/login' });
    await screen.findByRole('button', { name: 'Sign in' });
    await signInAs();

    await waitFor(() => expect(screen).toHavePathname('/'));
    expect(screen.getByText('Today screen')).toBeOnTheScreen();
    // The header value is stored, never the body's stored-form token.
    expect(secure.setItemAsync).toHaveBeenCalledWith('auth.token', TOKEN);
    expect(callsTo('/api/me')[0].auth).toBe(`Bearer ${TOKEN}`);
    expect(callsTo('/api/auth/sign-in/email')[0].body).toEqual({
      email: SAM.email,
      password: 'correct horse battery',
    });
    expect(useSession.getState()).toMatchObject({ role: 'Member', expired: false });
  });

  it('successful sign-in with no profile routes to setup', async () => {
    handlers['POST /api/auth/sign-in/email'] = () => json(200, { user: {} }, { 'set-auth-token': TOKEN });
    handlers['GET /api/me'] = () => me('Member', null);

    await renderRouter(routes, { initialUrl: '/login' });
    await screen.findByRole('button', { name: 'Sign in' });
    await signInAs();

    await waitFor(() => expect(screen).toHavePathname('/setup/1'));
    expect(screen.getByText('About you')).toBeOnTheScreen();
  });

  it('wrong password shows neutral error naming neither field', async () => {
    handlers['POST /api/auth/sign-in/email'] = () =>
      json(401, { code: 'INVALID_EMAIL_OR_PASSWORD', message: 'Invalid email or password' });

    await renderRouter(routes, { initialUrl: '/login' });
    await screen.findByRole('button', { name: 'Sign in' });
    await signInAs(SAM.email, 'wrong password here');

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/couldn't sign you in/i);
    expect(alert).not.toHaveTextContent(/email|password/i);
    expect(secure.__store.has('auth.token')).toBe(false);
    expect(screen).toHavePathname('/login');
  });

  it(`offline sign-in shows "Can't reach the server" with retry`, async () => {
    let online = false;
    handlers['POST /api/auth/sign-in/email'] = () => {
      if (!online) throw new TypeError('Network request failed');
      return json(200, { user: {} }, { 'set-auth-token': TOKEN });
    };
    handlers['GET /api/me'] = () => me('Member');

    await renderRouter(routes, { initialUrl: '/login' });
    await screen.findByRole('button', { name: 'Sign in' });
    await signInAs();

    expect(await screen.findByText("Can't reach the server")).toBeOnTheScreen();
    online = true;
    await fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen).toHavePathname('/'));
    expect(callsTo('/api/auth/sign-in/email')).toHaveLength(2);
  });

  it('Pending role shows Pending screen; Check again re-fetches /api/me', async () => {
    let role: 'Pending' | 'Member' = 'Pending';
    handlers['POST /api/auth/sign-in/email'] = () => json(200, { user: {} }, { 'set-auth-token': TOKEN });
    handlers['GET /api/me'] = () => me(role);

    await renderRouter(routes, { initialUrl: '/login' });
    await screen.findByRole('button', { name: 'Sign in' });
    await signInAs();

    await waitFor(() => expect(screen).toHavePathname('/pending'));
    expect(screen.getByText('Waiting for approval')).toBeOnTheScreen();
    const before = callsTo('/api/me').length;

    await fireEvent.press(screen.getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(callsTo('/api/me').length).toBe(before + 1));
    expect(await screen.findByText(/still waiting/i)).toBeOnTheScreen();
    expect(screen).toHavePathname('/pending');

    role = 'Member';
    await fireEvent.press(screen.getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(screen).toHavePathname('/'));
  });

  it('forgot shows the same confirmation for unknown and known emails', async () => {
    handlers['POST /api/auth/request-password-reset'] = () =>
      json(200, { status: true, message: 'If this email exists in our system, check your email for the reset link' });

    const shown: string[] = [];
    await renderRouter(routes, { initialUrl: '/forgot' });
    for (const email of ['nobody@example.com', SAM.email]) {
      if (shown.length) {
        // A fresh Forgot screen (new state, no cooldown) for the second address.
        await act(async () => router.replace('/login'));
        await act(async () => router.push('/forgot'));
      }
      await fireEvent.changeText(await screen.findByLabelText('Email'), email);
      await fireEvent.press(screen.getByRole('button', { name: 'Send reset link' }));
      const card = await screen.findByTestId('forgot-confirmation');
      expect(card).toHaveTextContent(/If that email has an account, we've sent a link\./);
      expect(screen.queryByRole('alert')).toBeNull();
      shown.push(screen.getByTestId('forgot-confirmation-title').props.children);
    }
    expect(shown[0]).toBe(shown[1]);
    const bodies = callsTo('/api/auth/request-password-reset').map((c) => c.body);
    expect(bodies).toEqual([{ email: 'nobody@example.com' }, { email: SAM.email }]);
    // No custom-scheme redirectTo (the server refuses it with 403).
    for (const b of bodies) expect(b).not.toHaveProperty('redirectTo');
  });

  it('lockout response shows the lockout banner and disables Sign in', async () => {
    handlers['POST /api/auth/sign-in/email'] = () =>
      json(403, { code: 'ACCOUNT_LOCKED', message: 'Account locked' });

    await renderRouter(routes, { initialUrl: '/login' });
    await screen.findByRole('button', { name: 'Sign in' });
    await signInAs();

    expect(
      await screen.findByText('Too many attempts. Try again in 15 minutes or reset your password.'),
    ).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: /^Sign in/ })).toBeDisabled();
    expect(screen.getByRole('link', { name: 'Reset password' })).toBeOnTheScreen();
  });

  it('401 clears the token and routes to login with the expired banner, keeping outbox ops', async () => {
    secure.__store.set('auth.token', TOKEN);
    handlers['GET /api/me'] = () => me('Member');
    handlers['GET /api/meal-entries'] = () => json(401, { error: { status: 401 } });

    await renderRouter(routes, { initialUrl: '/' });
    await waitFor(() => expect(screen).toHavePathname('/'));
    await screen.findByText('Today screen');

    await act(async () => {
      await apiFetch('/api/meal-entries').catch(() => undefined);
    });

    await waitFor(() => expect(screen).toHavePathname('/login'));
    expect(secure.deleteItemAsync).toHaveBeenCalledWith('auth.token');
    expect(secure.__store.has('auth.token')).toBe(false);
    expect(screen.getByText('Session expired, sign in again')).toBeOnTheScreen();
    expect(useSession.getState().expired).toBe(true);
    // Nothing outside the token and the role is touched: no sign-out call, no data wipe.
    expect(callsTo('/api/auth/sign-out')).toHaveLength(0);
  });

  it('403 with a token re-fetches /api/me (debounced) without signing out', async () => {
    secure.__store.set('auth.token', TOKEN);
    handlers['GET /api/me'] = () => me('Member');
    handlers['GET /api/weight-entries'] = () => json(403, { error: { status: 403 } });

    await renderRouter(routes, { initialUrl: '/' });
    await screen.findByText('Today screen');
    const before = callsTo('/api/me').length;

    await act(async () => {
      await apiFetch('/api/weight-entries').catch(() => undefined);
      await apiFetch('/api/weight-entries').catch(() => undefined);
    });

    await waitFor(() => expect(callsTo('/api/me').length).toBe(before + 1));
    expect(secure.__store.get('auth.token')).toBe(TOKEN);
    expect(secure.deleteItemAsync).not.toHaveBeenCalled();
    expect(screen).toHavePathname('/');
  });

  it('offline at launch with a token and a cached role goes to the tabs', async () => {
    secure.__store.set('auth.token', TOKEN);
    Storage.setItemSync('auth.me', JSON.stringify({ role: 'Member', hasProfile: true }));
    handlers['GET /api/me'] = () => {
      throw new TypeError('Network request failed');
    };

    await renderRouter(routes, { initialUrl: '/' });
    expect(await screen.findByText('Today screen')).toBeOnTheScreen();
    expect(screen).toHavePathname('/');
    expect(useSession.getState().role).toBe('Member');
  });

  it('no token routes to login', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    await waitFor(() => expect(screen).toHavePathname('/login'));
    expect(screen.getByText('Welcome back')).toBeOnTheScreen();
  });

  it('sign-up always shows "Check your email", and the checklist gates the button', async () => {
    handlers['POST /api/auth/sign-up/email'] = () => json(200, { status: true });

    await renderRouter(routes, { initialUrl: '/sign-up' });
    await fireEvent.changeText(await screen.findByLabelText('Name'), 'Sam Example');
    await fireEvent.changeText(screen.getByLabelText('Email'), SAM.email);
    const create = screen.getByRole('button', { name: 'Create account' });

    await fireEvent.changeText(screen.getByLabelText('Password'), 'short');
    expect(create).toBeDisabled();
    expect(screen.getByLabelText('At least 10 characters: not met')).toBeOnTheScreen();

    await fireEvent.changeText(screen.getByLabelText('Password'), 'password123');
    expect(screen.getByLabelText('Not a common password: not met')).toBeOnTheScreen();
    expect(create).toBeDisabled();

    await fireEvent.changeText(screen.getByLabelText('Password'), 'sam@example.com');
    expect(screen.getByLabelText('Not your email or name: not met')).toBeOnTheScreen();

    await fireEvent.changeText(screen.getByLabelText('Password'), 'quiet lantern orbit');
    expect(screen.getByLabelText('At least 10 characters: met')).toBeOnTheScreen();
    expect(screen.getByLabelText('Not a common password: met')).toBeOnTheScreen();
    expect(screen.getByLabelText('Not your email or name: met')).toBeOnTheScreen();
    await fireEvent.press(create);

    await waitFor(() => expect(screen).toHavePathname('/check-email'));
    expect(screen.getByText('Check your email')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: /Resend in/ })).toBeDisabled();
    expect(secure.__store.has('auth.token')).toBe(false);
  });

  it('email code: six boxes accept a pasted code and sign in', async () => {
    handlers['POST /api/auth/email-otp/send-verification-otp'] = () => json(200, { success: true });
    handlers['POST /api/auth/sign-in/email-otp'] = () => json(200, { user: {} }, { 'set-auth-token': TOKEN });
    handlers['GET /api/me'] = () => me('Member');

    await renderRouter(routes, { initialUrl: `/code?email=${encodeURIComponent(SAM.email)}` });
    const input = await screen.findByLabelText('6-digit code');
    expect(input.props.keyboardType).toBe('number-pad');
    await waitFor(() => expect(callsTo('/api/auth/email-otp/send-verification-otp')).toHaveLength(1));

    const signIn = screen.getByRole('button', { name: /^Sign in/ });
    expect(signIn).toBeDisabled();
    await fireEvent.changeText(input, '361 770');
    expect(screen.getAllByTestId(/^code-box-/)).toHaveLength(6);
    expect(screen.getByTestId('code-box-5')).toHaveTextContent('0');
    await fireEvent.press(screen.getByRole('button', { name: /^Sign in/ }));

    await waitFor(() => expect(screen).toHavePathname('/'));
    expect(callsTo('/api/auth/sign-in/email-otp')[0].body).toEqual({ email: SAM.email, otp: '361770' });
  });

  it('a successful reset clears the token and asks to sign in again', async () => {
    secure.__store.set('auth.token', TOKEN);
    handlers['GET /api/me'] = () => me('Member');
    handlers['POST /api/auth/reset-password'] = () => json(200, { status: true });

    await renderRouter(routes, { initialUrl: '/reset?token=rst123' });
    await fireEvent.changeText(await screen.findByLabelText('New password'), 'quiet lantern orbit');
    await fireEvent.changeText(screen.getByLabelText('Confirm password'), 'quiet lantern orbit');
    await fireEvent.press(screen.getByRole('button', { name: 'Set new password' }));

    await waitFor(() => expect(screen).toHavePathname('/login'));
    expect(screen.getByText('Password changed, sign in again')).toBeOnTheScreen();
    expect(secure.__store.has('auth.token')).toBe(false);
    expect(callsTo('/api/auth/reset-password')[0].body).toEqual({
      token: 'rst123',
      newPassword: 'quiet lantern orbit',
    });
  });
});
