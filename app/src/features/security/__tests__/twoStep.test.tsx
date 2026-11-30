/**
 * Settings › Security, PR-B: two-step sign-in (an authenticator app only), backup codes, change
 * password, against the fake account-security server (fakeAuthServer.ts, shaped by
 * docs/contracts/auth-endpoints.md › Phase 4). Covers every contract row in scope: set-up with
 * the token swap; sign-in with a code, a backup code, a wrong code, the lockout, an expired
 * challenge and the Origin; new backup codes; turning it off with each error code; change of
 * password with each case; the per-endpoint 429; and the email-send 429 wording. The challenge
 * cookie is never persisted or logged, and secrets are copied with the sensitive flag.
 */
import * as Clipboard from 'expo-clipboard';
import * as SecureStore from 'expo-secure-store';
import { Stack } from 'expo-router';
import { Linking, Text, StyleSheet } from 'react-native';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import Storage from 'expo-sqlite/kv-store';

import AuthStackLayout from '@/app/(auth)/_layout';
import Code from '@/app/(auth)/code';
import Login from '@/app/(auth)/login';
import TwoStepRoute from '@/app/(auth)/two-step';
import SecurityIndex from '@/app/settings/security/index';
import SecurityEmail from '@/app/settings/security/email';
import SecurityPassword from '@/app/settings/security/password';
import SecurityTwoStep from '@/app/settings/security/two-step';
import { ApiError, apiFetch, AUTH_TOKEN_KEY, MAX_RETRY_AFTER_S, onUnauthorized, resetUnauthorized, retryAfterOf } from '@/api/client';
import { USER_ID_KEY } from '@/auth/accountGuard';
import { AuthError, bodyRetryAfterOf, getMe } from '@/auth/client';
import { AuthGate } from '@/auth/gate';
import { ME_CACHE_KEY, useAuth } from '@/auth/state';
import { changePassword, confirmTwoStep, groupKey, newBackupCodes, setupKeyOf, startTwoStep, turnOffTwoStep } from '@/auth/twoStep';
import { clearChallenge } from '@/auth/twoStepChallenge';
import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { setServerUrl } from '@/state/serverUrl';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { lockedMessage } from '../api';
import { cancelClipboardClear } from '../clipboard';
import { isScreenSecure } from '../secureScreen';
import { PM_COPY_NEEDED, securityCopy, sfmt, SHOW_APPS_DISCONNECTED } from '../copy';
import { APP_CODE, FAKE_ORIGIN, FakeAuthServer, SETUP_KEY, TEST_PASSWORD } from './fakeAuthServer';

jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    __store: store,
    getItemAsync: jest.fn(async (k: string) => store.get(k) ?? null),
    setItemAsync: jest.fn(async (k: string, v: string) => void store.set(k, v)),
    deleteItemAsync: jest.fn(async (k: string) => void store.delete(k)),
  };
});
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true), getStringAsync: jest.fn(async () => '') }));
// The local FLAG_SECURE module (modules/nokaru-flag-secure): setSecure(true) blocks capture.
jest.mock('../../../../modules/nokaru-flag-secure', () => ({ __esModule: true, default: { setSecure: jest.fn() } }));
jest.mock('expo-crypto', () => ({
  ...jest.requireActual('expo-crypto'),
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  digestStringAsync: jest.fn(async () => 'digest'),
}));
const setSecure = (jest.requireMock('../../../../modules/nokaru-flag-secure') as { default: { setSecure: jest.Mock } }).default
  .setSecure;
const secureCalls = (on: boolean) => setSecure.mock.calls.filter(([v]) => v === on).length;
const secure = SecureStore as unknown as { __store: Map<string, string>; setItemAsync: jest.Mock };

let mockDb: Db;
jest.mock('@/data/DbProvider', () => ({
  useDb: () => mockDb,
  useOptionalDb: () => mockDb,
}));

// Fictional sample users only (the repo is public).
const SAM = { documentId: 'sam1', name: 'Sam Example', email: 'sam@example.com' };
const TOKEN = 'tok_this_phone_abcdefghijklmnopqrstu';
const NOW = Date.parse('2026-11-30T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();

let server: FakeAuthServer;
let clock = NOW;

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
  '(auth)/code': Code,
  '(auth)/two-step': TwoStepRoute,
  'settings/security/index': SecurityIndex,
  'settings/security/email': SecurityEmail,
  'settings/security/password': SecurityPassword,
  'settings/security/two-step': SecurityTwoStep,
  '(tabs)/index': () => <Text>Today screen</Text>,
};

const requests = (method: string, path: string) => server.requests.filter((r) => r.method === method && r.path === path);
const press = async (name: string) => fireEvent.press(await screen.findByRole('button', { name }));
const type = async (label: string, text: string) => fireEvent.changeText(await screen.findByLabelText(label), text);

beforeEach(() => {
  mockDb = createDb('memory');
  clock = NOW;
  setClock(() => clock);
  secure.__store.clear();
  secure.__store.set(AUTH_TOKEN_KEY, TOKEN);
  secure.setItemAsync.mockClear();
  Storage.removeItemSync(ME_CACHE_KEY);
  Storage.removeItemSync(USER_ID_KEY);
  setServerUrl('http://localhost:1337');
  useSession.setState({ role: null, expired: false });
  useAuth.getState().reset();
  resetUnauthorized();
  clearChallenge();
  server = new FakeAuthServer();
  server.clock = () => clock;
  server.users = [{ ...SAM }];
  server.addSession('sam1', TOKEN, 'Nokaru 1.2.0 · Android 16 · SM-F966', ago(0));
  server.addSession('sam1', 'tok_laptop', 'Chrome on Linux', ago(2 * 3600_000));
  (globalThis as { fetch: unknown }).fetch = jest.fn(server.fetch);
  (Clipboard.setStringAsync as jest.Mock).mockClear();
  setSecure.mockClear();
});
afterEach(() => {
  cancelClipboardClear();
  setClock(null);
  jest.restoreAllMocks();
});

describe('Security home', () => {
  it('Password and Two-step sign-in are live rows; two-step says Off or On', async () => {
    await renderRouter(routes, { initialUrl: '/settings/security' });
    expect(await screen.findByText(securityCopy['security.twoStep.row.off'])).toBeOnTheScreen();
    await press(securityCopy['security.password.row']);
    expect(await screen.findByText(securityCopy['password.current.label'])).toBeOnTheScreen();
    // get-session with Bearer tells on from off
    expect(requests('GET', '/api/auth/get-session')[0].auth).toBe(`Bearer ${TOKEN}`);
  });

  it('shows On · authenticator app when it is on', async () => {
    server.enableTwoStep('sam1');
    await renderRouter(routes, { initialUrl: '/settings/security' });
    expect(await screen.findByText(securityCopy['security.twoStep.row.on'])).toBeOnTheScreen();
  });
});

describe('turning two-step sign-in on', () => {
  it('password, the key (grouped, copied sensitive), the code, then the backup codes once; the token is swapped', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await renderRouter(routes, { initialUrl: '/settings/security/two-step' });
    expect(await screen.findByText(securityCopy['twoStep.intro'])).toBeOnTheScreen();
    await press(securityCopy['twoStep.start']);
    await type(securityCopy['twoStep.password.label'], TEST_PASSWORD);
    await press(securityCopy['twoStep.continue']);

    // The key screen: no QR code, an Open button and the grouped key
    expect(await screen.findByText(securityCopy['twoStep.add.title'])).toBeOnTheScreen();
    expect(screen.getByTestId('two-step-key')).toHaveTextContent(groupKey(SETUP_KEY));
    await press(securityCopy['twoStep.add.open']);
    expect(open).toHaveBeenCalledWith(expect.stringMatching(/^otpauth:\/\/totp\//));
    await press(securityCopy['twoStep.add.copyKey']);
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith(SETUP_KEY, expect.objectContaining({ android: { isSensitive: true } }));
    expect(await screen.findByText(securityCopy['twoStep.add.copied'])).toBeOnTheScreen();

    await press(securityCopy['twoStep.continue']);
    // A wrong code: calm retry line, still off
    await type(securityCopy['twoStep.verify.label'], '000000');
    await press(securityCopy['twoStep.verify.submit']);
    expect(await screen.findByText(securityCopy['signin.code.wrong'])).toBeOnTheScreen();
    expect(secure.__store.get(AUTH_TOKEN_KEY)).toBe(TOKEN);

    await type(securityCopy['twoStep.verify.label'], APP_CODE);
    await press(securityCopy['twoStep.verify.submit']);
    expect(await screen.findByText(securityCopy['twoStep.on'])).toBeOnTheScreen();
    expect(screen.getByText(securityCopy['twoStep.on.othersSignedOut'])).toBeOnTheScreen();
    expect(screen.getByText(securityCopy['backup.body'])).toBeOnTheScreen();
    expect(screen.getByTestId('backup-codes').children).toHaveLength(10);
    // A monospace face keeps I, l and 1 apart (PM ruling); the codes are shown exactly as issued
    const first = screen.getByText(server.twoFactor.get('sam1')!.backupCodes[0]);
    expect(StyleSheet.flatten(first.props.style).fontFamily).toBe('monospace');

    // The token was swapped; the old one and every other session are dead
    const next = secure.__store.get(AUTH_TOKEN_KEY)!;
    expect(next).not.toBe(TOKEN);
    expect(server.sessionsOf('sam1').map((s) => s.token)).toEqual([next]);
    expect(useAuth.getState().status).toBe('member');

    await press(securityCopy['backup.copy']);
    const [copied, opts] = (Clipboard.setStringAsync as jest.Mock).mock.calls.at(-1)!;
    expect(copied.split('\n')).toHaveLength(10);
    expect(opts).toEqual(expect.objectContaining({ android: { isSensitive: true } }));

    await press(securityCopy['backup.done']);
    expect(await screen.findByText(securityCopy['security.twoStep.row.on'])).toBeOnTheScreen();
    // The codes are gone from the screen
    expect(screen.queryByTestId('backup-codes')).toBeNull();
    // Nothing but tokens went to SecureStore
    for (const [key] of secure.setItemAsync.mock.calls) expect(key).toBe(AUTH_TOKEN_KEY);
  });

  it('no app opens the link: a calm note, and the key is right there', async () => {
    jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('No activity found'));
    await renderRouter(routes, { initialUrl: '/settings/security/two-step' });
    await press(securityCopy['twoStep.start']);
    await type(securityCopy['twoStep.password.label'], TEST_PASSWORD);
    await press(securityCopy['twoStep.continue']);
    await press(securityCopy['twoStep.add.open']);
    expect(await screen.findByText(securityCopy['twoStep.add.noApp'])).toBeOnTheScreen();
    expect(screen.getByTestId('two-step-key')).toBeOnTheScreen();
  });

  it('a wrong password: the deck’s line, nothing set up', async () => {
    await renderRouter(routes, { initialUrl: '/settings/security/two-step' });
    await press(securityCopy['twoStep.start']);
    await type(securityCopy['twoStep.password.label'], 'not it');
    await press(securityCopy['twoStep.continue']);
    expect(await screen.findByText(securityCopy['password.err.current'])).toBeOnTheScreen();
    expect(server.twoFactor.has('sam1')).toBe(false);
  });

  it('the 5-per-hour limit is per endpoint: a 6th enable is "try again later", turning off still works', async () => {
    for (let i = 0; i < 5; i++) await startTwoStep(TEST_PASSWORD).catch(() => undefined);
    await expect(startTwoStep(TEST_PASSWORD)).rejects.toMatchObject({ kind: 'tryLater', code: 'TOO_MANY_ATTEMPTS' });
    await renderRouter(routes, { initialUrl: '/settings/security/two-step' });
    await press(securityCopy['twoStep.start']);
    await type(securityCopy['twoStep.password.label'], TEST_PASSWORD);
    await press(securityCopy['twoStep.continue']);
    expect(await screen.findByText(securityCopy['limit.later'])).toBeOnTheScreen();
    // Another endpoint's budget is untouched
    server.enableTwoStep('sam1');
    await expect(turnOffTwoStep(TEST_PASSWORD, APP_CODE)).resolves.toBeUndefined();
  });
});

describe('token swaps', () => {
  it('no request goes out with the old token while the swap is in flight', async () => {
    server.enableTwoStep('sam1');
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    (globalThis as { fetch: unknown }).fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/two-factor/disable')) await gate;
      return server.fetch(input, init);
    });
    const off = turnOffTwoStep(TEST_PASSWORD, APP_CODE);
    await act(async () => undefined);
    const me = getMe();
    await act(async () => undefined);
    // /api/me waits for the swap
    expect(requests('GET', '/api/me')).toHaveLength(0);
    release();
    await off;
    await me;
    const next = secure.__store.get(AUTH_TOKEN_KEY);
    expect(next).not.toBe(TOKEN);
    expect(requests('GET', '/api/me').map((r) => r.auth)).toEqual([`Bearer ${next}`]);
  });

  it('a request that raced the swap and got 401 is sent again with the new token; nobody is signed out', async () => {
    const fired = jest.fn();
    const offListener = onUnauthorized(fired);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let held = true;
    (globalThis as { fetch: unknown }).fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      // The first /api/me left with the old token; it reaches the server after the swap
      if (String(input).endsWith('/api/me') && held) {
        held = false;
        await gate;
      }
      return server.fetch(input, init);
    });
    const me = apiFetch<{ user: { email: string } }>('/api/me');
    await act(async () => undefined);
    await changePassword(TEST_PASSWORD, 'a brand new passphrase');
    release();
    await expect(me).resolves.toMatchObject({ user: { email: 'sam@example.com' } });
    const calls = requests('GET', '/api/me');
    expect(calls.map((r) => r.auth)).toEqual([`Bearer ${TOKEN}`, `Bearer ${secure.__store.get(AUTH_TOKEN_KEY)}`]);
    expect(fired).not.toHaveBeenCalled();
    expect(useSession.getState().expired).toBe(false);
    expect(secure.__store.get(AUTH_TOKEN_KEY)).not.toBe(TOKEN);
    offListener();
  });

  /** fetch where /api/me answers 401 (its first `n401` times), counting the calls and their tokens. */
  function meAnswers401(n401: number, hold?: Promise<void>) {
    const sent: (string | null)[] = [];
    (globalThis as { fetch: unknown }).fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/api/me')) {
        sent.push(new Headers(init?.headers).get('Authorization'));
        if (sent.length === 1 && hold) await hold;
        if (sent.length <= n401) {
          return new Response(JSON.stringify({ error: { status: 401, name: 'UnauthorizedError' } }), {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
          });
        }
      }
      return server.fetch(input, init);
    });
    return sent;
  }

  it('SEC-060: a 401 with no swap since the request left is not resent: today’s path (token forgotten, sign-in)', async () => {
    const fired = jest.fn();
    const offListener = onUnauthorized(fired);
    const sent = meAnswers401(1);
    await expect(apiFetch('/api/me')).rejects.toMatchObject({ kind: 'unauthorized', status: 401 });
    expect(sent).toEqual([`Bearer ${TOKEN}`]);
    expect(secure.__store.get(AUTH_TOKEN_KEY)).toBeUndefined();
    expect(fired).toHaveBeenCalledTimes(1);
    offListener();
  });

  it('SEC-060: a refused swap is no swap: the raced 401 is not resent', async () => {
    const fired = jest.fn();
    const offListener = onUnauthorized(fired);
    let release!: () => void;
    const sent = meAnswers401(1, new Promise<void>((r) => (release = r)));
    const me = apiFetch('/api/me');
    await act(async () => undefined);
    await expect(changePassword('not it', 'a brand new passphrase')).rejects.toMatchObject({ kind: 'wrongPassword' });
    release();
    await expect(me).rejects.toMatchObject({ kind: 'unauthorized' });
    expect(sent).toEqual([`Bearer ${TOKEN}`]);
    expect(fired).toHaveBeenCalledTimes(1);
    offListener();
  });

  it('SEC-060: resent at most once; a 401 on the resend follows today’s path', async () => {
    const fired = jest.fn();
    const offListener = onUnauthorized(fired);
    let release!: () => void;
    const sent = meAnswers401(5, new Promise<void>((r) => (release = r)));
    const me = apiFetch('/api/me');
    await act(async () => undefined);
    await changePassword(TEST_PASSWORD, 'a brand new passphrase');
    const next = secure.__store.get(AUTH_TOKEN_KEY)!;
    release();
    await expect(me).rejects.toMatchObject({ kind: 'unauthorized' });
    // The old token, then the new one once; never a third send
    expect(sent).toEqual([`Bearer ${TOKEN}`, `Bearer ${next}`]);
    // The resend left after the swap: its 401 is a real one
    expect(secure.__store.get(AUTH_TOKEN_KEY)).toBeUndefined();
    expect(fired).toHaveBeenCalledTimes(1);
    offListener();
  });
});

describe('SEC-060: secrets on screen and on the clipboard', () => {
  it('turning it on: capture is blocked on the key step and the codes step only, and allowed again after each', async () => {
    await renderRouter(routes, { initialUrl: '/settings/security/two-step' });
    expect(await screen.findByText(securityCopy['twoStep.intro'])).toBeOnTheScreen();
    await press(securityCopy['twoStep.start']);
    await type(securityCopy['twoStep.password.label'], TEST_PASSWORD);
    expect(setSecure).not.toHaveBeenCalled();
    await press(securityCopy['twoStep.continue']);

    // The setup key
    expect(await screen.findByText(securityCopy['twoStep.add.title'])).toBeOnTheScreen();
    await waitFor(() => expect(setSecure).toHaveBeenLastCalledWith(true));
    expect(isScreenSecure()).toBe(true);
    expect(secureCalls(false)).toBe(0);

    // The verify step shows no secret
    await press(securityCopy['twoStep.continue']);
    expect(await screen.findByText(securityCopy['twoStep.verify.title'])).toBeOnTheScreen();
    await waitFor(() => expect(setSecure).toHaveBeenLastCalledWith(false));
    expect(isScreenSecure()).toBe(false);
    expect(secureCalls(true)).toBe(1);

    // The backup codes
    await type(securityCopy['twoStep.verify.label'], APP_CODE);
    await press(securityCopy['twoStep.verify.submit']);
    expect(await screen.findByTestId('backup-codes')).toBeOnTheScreen();
    await waitFor(() => expect(setSecure).toHaveBeenLastCalledWith(true));
    expect(isScreenSecure()).toBe(true);

    await press(securityCopy['backup.done']);
    expect(await screen.findByText(securityCopy['security.twoStep.row.on'])).toBeOnTheScreen();
    await waitFor(() => expect(setSecure).toHaveBeenLastCalledWith(false));
    expect(isScreenSecure()).toBe(false);
    expect(secureCalls(true)).toBe(2);
    expect(secureCalls(false)).toBe(2);
  });

  it('new backup codes: blocked while shown, allowed again when the screen goes', async () => {
    server.enableTwoStep('sam1');
    await renderRouter(routes, { initialUrl: '/settings/security/two-step' });
    await press(securityCopy['backup.regenerate']);
    await type(securityCopy['twoStep.password.label'], TEST_PASSWORD);
    await type(securityCopy['twoStep.code.label'], APP_CODE);
    expect(setSecure).not.toHaveBeenCalled();
    await press(securityCopy['backup.regenerate.submit']);
    expect(await screen.findByText(securityCopy['backup.regenerate.done'])).toBeOnTheScreen();
    await waitFor(() => expect(setSecure).toHaveBeenLastCalledWith(true));
    expect(secureCalls(false)).toBe(0);
    // The screen is gone: capture is allowed again
    await screen.unmount();
    expect(setSecure).toHaveBeenLastCalledWith(false);
    expect(isScreenSecure()).toBe(false);
  });

  it('no other screen touches screen capture: Security and change password', async () => {
    server.enableTwoStep('sam1');
    await renderRouter(routes, { initialUrl: '/settings/security' });
    expect(await screen.findByText(securityCopy['security.twoStep.row.on'])).toBeOnTheScreen();
    await press(securityCopy['security.password.row']);
    expect(await screen.findByText(securityCopy['password.current.label'])).toBeOnTheScreen();
    expect(setSecure).not.toHaveBeenCalled();
  });

  it('nor do the on step and the turn-off confirm', async () => {
    server.enableTwoStep('sam1');
    await renderRouter(routes, { initialUrl: '/settings/security/two-step' });
    await press(securityCopy['twoStep.off.button']);
    expect(await screen.findByText(securityCopy['twoStep.off.confirm.title'])).toBeOnTheScreen();
    expect(setSecure).not.toHaveBeenCalled();
  });

  it('the sign-in code screen does not touch screen capture either', async () => {
    await signInWithPassword();
    expect(setSecure).not.toHaveBeenCalled();
  });

  it('copying says it is cleared in a minute, still with the sensitive flag', async () => {
    expect(securityCopy['twoStep.add.copied']).toBe("Copied. It's cleared from the clipboard in a minute.");
    expect(securityCopy['backup.copied']).toBe("Copied. It's cleared from the clipboard in a minute.");
    server.enableTwoStep('sam1');
    await renderRouter(routes, { initialUrl: '/settings/security/two-step' });
    await press(securityCopy['backup.regenerate']);
    await type(securityCopy['twoStep.password.label'], TEST_PASSWORD);
    await type(securityCopy['twoStep.code.label'], APP_CODE);
    await press(securityCopy['backup.regenerate.submit']);
    await press(securityCopy['backup.copy']);
    expect(await screen.findByText("Copied. It's cleared from the clipboard in a minute.")).toBeOnTheScreen();
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith(
      expect.stringContaining('new0-00000'),
      expect.objectContaining({ android: { isSensitive: true } }),
    );
  });
});

describe('SEC-060: a wait is at most a day', () => {
  it('a huge body `retryAfter` or Retry-After header is clamped to 24 hours', () => {
    expect(MAX_RETRY_AFTER_S).toBe(86_400);
    expect(bodyRetryAfterOf({ retryAfter: 1e12 })).toBe(86_400);
    expect(bodyRetryAfterOf({ retryAfter: Number.MAX_VALUE })).toBe(86_400);
    expect(retryAfterOf(new Headers({ 'Retry-After': '9'.repeat(400) }))).toBe(86_400);
    expect(retryAfterOf(new Headers({ 'X-Retry-After': '31536000' }))).toBe(86_400);
    expect(retryAfterOf(new Headers({ 'Retry-After': '120' }))).toBe(120);
  });

  it('apiFetch: a 429 with a year-long Retry-After carries a day at most', async () => {
    (globalThis as { fetch: unknown }).fetch = jest.fn(
      async () => new Response('{}', { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '31536000' } }),
    );
    const e = await apiFetch('/api/me').catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect((e as ApiError).retryAfterS).toBe(86_400);
  });

  it('the lockout shows a time within a day, and the limit at most 1440 minutes', async () => {
    await signInWithPassword();
    server.twoFactor.get('sam1')!.lockedUntil = NOW + 15 * 60_000;
    server.lockoutBodyRetryAfterS = 1e9;
    await type(securityCopy['signin.code.label'], APP_CODE);
    await press(securityCopy['signin.code.submit']);
    const at = new Date(NOW + 86_400_000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    expect(await screen.findByText(sfmt('signin.code.locked.time', { time: at }))).toBeOnTheScreen();
    expect(lockedMessage(1e12)).toBe(sfmt('signin.code.locked.time', { time: at }));
  });

  it('change password: a 429 with an absurd wait reads 1440 minutes at most', async () => {
    server.changePasswordCalls = 3;
    server.retryAfterS = 1e9;
    await renderRouter(routes, { initialUrl: '/settings/security/password' });
    await type(securityCopy['password.current.label'], TEST_PASSWORD);
    await type(securityCopy['password.new.label'], 'a brand new passphrase');
    await press(securityCopy['password.submit']);
    expect(await screen.findByText(sfmt('limit.wait', { minutes: 1440 }))).toBeOnTheScreen();
  });
});

async function signInWithPassword() {
  secure.__store.clear();
  server.enableTwoStep('sam1');
  await renderRouter(routes, { initialUrl: '/login' });
  await type('Email', SAM.email);
  await type('Password', TEST_PASSWORD);
  await press('Sign in');
  expect(await screen.findByText(securityCopy['signin.code.title'])).toBeOnTheScreen();
}

describe('signing in with a second step', () => {
  it('a password sign-in asks for the code; a wrong one is calm; the right one signs in (cookie + Origin, no token)', async () => {
    const log = ['log', 'info', 'warn', 'error', 'debug'].map((m) => jest.spyOn(console, m as 'log'));
    const kvSet = jest.spyOn(Storage, 'setItemSync');
    const kvSetAsync = jest.spyOn(Storage, 'setItem');
    await signInWithPassword();
    // No token yet
    expect(secure.__store.get(AUTH_TOKEN_KEY)).toBeUndefined();
    const cookieValue = [...server.challenges.keys()][0];

    await type(securityCopy['signin.code.label'], '111111');
    await press(securityCopy['signin.code.submit']);
    expect(await screen.findByText(securityCopy['signin.code.wrong'])).toBeOnTheScreen();

    await type(securityCopy['signin.code.label'], APP_CODE);
    await press(securityCopy['signin.code.submit']);
    expect(await screen.findByText('Today screen')).toBeOnTheScreen();

    const verify = requests('POST', '/api/auth/two-factor/verify-totp');
    expect(verify).toHaveLength(2);
    for (const r of verify) {
      expect(r.cookie).toBe(`strapi.two_factor=${cookieValue}`);
      expect(r.origin).toBe(FAKE_ORIGIN);
      expect(r.auth).toBeNull();
    }
    // The token from set-auth-token, never the strapi.session_token cookie
    const token = secure.__store.get(AUTH_TOKEN_KEY)!;
    expect(server.sessions.some((s) => s.token === token)).toBe(true);
    expect(token).not.toMatch(/cookie/);

    // The challenge cookie was never persisted nor logged
    const persisted = [
      ...secure.setItemAsync.mock.calls.map((c) => String(c[1])),
      ...kvSet.mock.calls.map((c) => String(c[1])),
      ...kvSetAsync.mock.calls.map((c) => String(c[1])),
    ];
    for (const v of persisted) expect(v).not.toContain(cookieValue);
    for (const spy of log) for (const call of spy.mock.calls) expect(JSON.stringify(call)).not.toContain(cookieValue);
  });

  it('a { twoFactorRedirect: true } answer always opens the code screen, never silent, never signed in without a token', async () => {
    await signInWithPassword();
    await waitFor(() => expect(screen).toHavePathname('/two-step'));
    expect(secure.__store.get(AUTH_TOKEN_KEY)).toBeUndefined();
    expect(useAuth.getState().status).toBe('signedOut');
    // Not treated as a sign-in: /api/me was never asked
    expect(requests('GET', '/api/me')).toHaveLength(0);
  });

  it('a twoFactorRedirect with no challenge cookie is an error on Login, not a silent stay', async () => {
    secure.__store.clear();
    (globalThis as { fetch: unknown }).fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
      String(input).endsWith('/api/auth/sign-in/email')
        ? new Response(JSON.stringify({ twoFactorRedirect: true, twoFactorMethods: ['totp'] }), { status: 200 })
        : server.fetch(input, init),
    );
    await renderRouter(routes, { initialUrl: '/login' });
    await type('Email', SAM.email);
    await type('Password', TEST_PASSWORD);
    await press('Sign in');
    expect(await screen.findByText('Something went wrong on the server. Try again in a moment.')).toBeOnTheScreen();
    expect(screen).toHavePathname('/login');
    expect(secure.__store.get(AUTH_TOKEN_KEY)).toBeUndefined();
    expect(useAuth.getState().status).toBe('signedOut');
  });

  it('with a backup code: works once, then the deck’s backup line', async () => {
    await signInWithPassword();
    await fireEvent.press(await screen.findByRole('link', { name: securityCopy['signin.code.useBackup'] }));
    expect(await screen.findByText(securityCopy['signin.backup.title'])).toBeOnTheScreen();
    await type(securityCopy['signin.backup.label'], 'aaaaa-11111');
    await press(securityCopy['signin.code.submit']);
    expect(await screen.findByText('Today screen')).toBeOnTheScreen();
    expect(server.twoFactor.get('sam1')!.backupCodes).not.toContain('aaaaa-11111');
    expect(requests('POST', '/api/auth/two-factor/verify-backup-code')[0].origin).toBe(FAKE_ORIGIN);
  });

  it('a used or wrong backup code: "That backup code didn’t work"', async () => {
    await signInWithPassword();
    await fireEvent.press(await screen.findByRole('link', { name: securityCopy['signin.code.useBackup'] }));
    await type(securityCopy['signin.backup.label'], 'zzzzz-99999');
    await press(securityCopy['signin.code.submit']);
    expect(await screen.findByText(securityCopy['signin.backup.wrong'])).toBeOnTheScreen();
    await fireEvent.press(await screen.findByRole('link', { name: securityCopy['signin.backup.useApp'] }));
    expect(await screen.findByText(securityCopy['signin.code.title'])).toBeOnTheScreen();
  });

  it('after 10 wrong codes: the lockout line (separate from the rate limit), with the real time when sent', async () => {
    await signInWithPassword();
    server.twoFactor.get('sam1')!.failures = 9;
    await type(securityCopy['signin.code.label'], '111111');
    await press(securityCopy['signin.code.submit']);
    expect(await screen.findByText(securityCopy['signin.code.wrong'])).toBeOnTheScreen();
    await type(securityCopy['signin.code.label'], APP_CODE);
    await press(securityCopy['signin.code.submit']);
    expect(await screen.findByText(securityCopy['signin.code.locked'])).toBeOnTheScreen();
    expect(screen.queryByText(securityCopy['limit.later'])).toBeNull();

    server.lockoutRetryAfterS = 600;
    await type(securityCopy['signin.code.label'], APP_CODE);
    await press(securityCopy['signin.code.submit']);
    const at = new Date(NOW + 600_000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    expect(await screen.findByText(sfmt('signin.code.locked.time', { time: at }))).toBeOnTheScreen();
    expect(secure.__store.get(AUTH_TOKEN_KEY)).toBeUndefined();
  });

  it('the lockout wait from the body (`retryAfter`, the server follow-up) wins; junk falls back to 15 minutes', async () => {
    await signInWithPassword();
    server.twoFactor.get('sam1')!.lockedUntil = NOW + 15 * 60_000;
    server.lockoutBodyRetryAfterS = 240;
    await type(securityCopy['signin.code.label'], APP_CODE);
    await press(securityCopy['signin.code.submit']);
    const at = new Date(NOW + 240_000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    expect(await screen.findByText(sfmt('signin.code.locked.time', { time: at }))).toBeOnTheScreen();
  });

  it('bodyRetryAfterOf takes a positive number of seconds only', () => {
    expect(bodyRetryAfterOf({ retryAfter: 90 })).toBe(90);
    for (const junk of [{ retryAfter: 0 }, { retryAfter: -5 }, { retryAfter: '90' }, { retryAfter: Infinity }, {}, null, 'x'])
      expect(bodyRetryAfterOf(junk)).toBeUndefined();
  });

  it('a challenge past its 10 minutes: back to the password sign-in, prefilled, with a note', async () => {
    await signInWithPassword();
    clock = NOW + 11 * 60_000;
    await type(securityCopy['signin.code.label'], APP_CODE);
    await press(securityCopy['signin.code.submit']);
    await waitFor(() => expect(screen).toHavePathname('/login'));
    expect(await screen.findByText(securityCopy['signin.code.restart'])).toBeOnTheScreen();
    expect(screen.getByLabelText('Email').props.value).toBe(SAM.email);
    // Expired here: nothing was sent
    expect(requests('POST', '/api/auth/two-factor/verify-totp')).toHaveLength(0);
  });

  it('a challenge the server no longer knows (INVALID_TWO_FACTOR_COOKIE): the same', async () => {
    await signInWithPassword();
    server.challenges.clear();
    await type(securityCopy['signin.code.label'], APP_CODE);
    await press(securityCopy['signin.code.submit']);
    await waitFor(() => expect(screen).toHavePathname('/login'));
    expect(await screen.findByText(securityCopy['signin.code.restart'])).toBeOnTheScreen();
  });

  it('the code screen opened with no challenge goes back to the password sign-in', async () => {
    secure.__store.clear();
    await renderRouter(routes, { initialUrl: '/two-step' });
    await waitFor(() => expect(screen).toHavePathname('/login'));
  });

  it('the server refuses a verify without the Origin (MISSING_OR_NULL_ORIGIN); the app always sends it', async () => {
    server.enableTwoStep('sam1');
    server.challenges.set('c1', { userId: 'sam1', expiresAt: NOW + 60_000 });
    const res = await server.fetch(`${FAKE_ORIGIN}/api/auth/two-factor/verify-totp`, {
      method: 'POST',
      headers: { Cookie: 'strapi.two_factor=c1' },
      body: JSON.stringify({ code: APP_CODE }),
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: 'MISSING_OR_NULL_ORIGIN' });
  });

  it('an email-code sign-in for a two-step account lands on the password sign-in, which then asks for the code', async () => {
    secure.__store.clear();
    server.enableTwoStep('sam1');
    await renderRouter(routes, { initialUrl: '/code?email=sam%40example.com' });
    await type('6-digit code', '123456');
    await press('Sign in');
    await waitFor(() => expect(screen).toHavePathname('/login'));
    await type('Password', TEST_PASSWORD);
    await press('Sign in');
    expect(await screen.findByText(securityCopy['signin.code.title'])).toBeOnTheScreen();
  });

  it('after a TWO_FACTOR_REQUIRED sign-out, signing in again works with the code', async () => {
    server.enableTwoStep('sam1');
    server.twoStepPending.add(TOKEN);
    await renderRouter(routes, { initialUrl: '/' });
    await waitFor(() => expect(screen).toHavePathname('/login'));
    expect(await screen.findByText(securityCopy['signin.twoStepRequired'])).toBeOnTheScreen();
    await type('Email', SAM.email);
    await type('Password', TEST_PASSWORD);
    await press('Sign in');
    await type(securityCopy['signin.code.label'], APP_CODE);
    await press(securityCopy['signin.code.submit']);
    expect(await screen.findByText('Today screen')).toBeOnTheScreen();
  });
});

describe('new backup codes', () => {
  beforeEach(() => server.enableTwoStep('sam1'));

  async function openRegenerate() {
    await renderRouter(routes, { initialUrl: '/settings/security/two-step' });
    await press(securityCopy['backup.regenerate']);
    expect(await screen.findByText(securityCopy['backup.regenerate.body'])).toBeOnTheScreen();
  }

  it('password and a code: new codes shown once; the old ones stop working (said so)', async () => {
    await openRegenerate();
    await type(securityCopy['twoStep.password.label'], TEST_PASSWORD);
    await type(securityCopy['twoStep.code.label'], APP_CODE);
    await press(securityCopy['backup.regenerate.submit']);
    expect(await screen.findByText(securityCopy['backup.regenerate.done'])).toBeOnTheScreen();
    expect(screen.getByText('new0-00000')).toBeOnTheScreen();
    expect(server.twoFactor.get('sam1')!.backupCodes).not.toContain('aaaaa-11111');
    // No token swap here
    expect(secure.__store.get(AUTH_TOKEN_KEY)).toBe(TOKEN);
  });

  it('a wrong code (403 INVALID_CODE): the deck’s code line', async () => {
    await openRegenerate();
    await type(securityCopy['twoStep.password.label'], TEST_PASSWORD);
    await type(securityCopy['twoStep.code.label'], '999999');
    await press(securityCopy['backup.regenerate.submit']);
    expect(await screen.findByText(securityCopy['signin.code.wrong'])).toBeOnTheScreen();
  });

  it('a wrong password, a missing code and the hourly limit', async () => {
    await expect(newBackupCodes('nope', APP_CODE)).rejects.toMatchObject({ kind: 'wrongPassword' });
    await expect(newBackupCodes(TEST_PASSWORD, ' ')).rejects.toMatchObject({ kind: 'wrongTwoStepCode', code: 'CODE_REQUIRED' });
    for (let i = 0; i < 3; i++) await newBackupCodes(TEST_PASSWORD, APP_CODE);
    await expect(newBackupCodes(TEST_PASSWORD, APP_CODE)).rejects.toMatchObject({ kind: 'tryLater' });
  });
});

describe('turning two-step sign-in off', () => {
  beforeEach(() => server.enableTwoStep('sam1'));

  async function openConfirm() {
    await renderRouter(routes, { initialUrl: '/settings/security/two-step' });
    await press(securityCopy['twoStep.off.button']);
    expect(await screen.findByText(securityCopy['twoStep.off.confirm.body'])).toBeOnTheScreen();
  }

  it('confirms first (says what changes), then turns it off and swaps the token', async () => {
    await openConfirm();
    await type(securityCopy['twoStep.password.label'], TEST_PASSWORD);
    await type(securityCopy['twoStep.code.label'], 'bbbbb-22222');
    await press(securityCopy['twoStep.off.submit']);
    expect(await screen.findByText(securityCopy['twoStep.off.done'])).toBeOnTheScreen();
    expect(screen.getByText(securityCopy['twoStep.intro'])).toBeOnTheScreen();
    const next = secure.__store.get(AUTH_TOKEN_KEY)!;
    expect(next).not.toBe(TOKEN);
    // The old token answers 401 at once; the app is still signed in with the new one
    expect((await server.fetch(`${FAKE_ORIGIN}/api/me`, { headers: { Authorization: `Bearer ${TOKEN}` } })).status).toBe(401);
    await expect(getMe()).resolves.toMatchObject({ user: { email: SAM.email } });
    expect(useAuth.getState().status).toBe('member');
  });

  it('Keep it on closes the confirm and changes nothing', async () => {
    await openConfirm();
    await press(securityCopy['twoStep.off.cancel']);
    await waitFor(() => expect(screen.queryByText(securityCopy['twoStep.off.confirm.body'])).toBeNull());
    expect(requests('POST', '/api/auth/two-factor/disable')).toHaveLength(0);
  });

  it('403 INVALID_CODE and 429 ACCOUNT_TEMPORARILY_LOCKED each get their line', async () => {
    await openConfirm();
    await type(securityCopy['twoStep.password.label'], TEST_PASSWORD);
    await type(securityCopy['twoStep.code.label'], '999999');
    await press(securityCopy['twoStep.off.submit']);
    expect(await screen.findByText(securityCopy['signin.code.wrong'])).toBeOnTheScreen();
    server.twoFactor.get('sam1')!.lockedUntil = NOW + 15 * 60_000;
    await type(securityCopy['twoStep.code.label'], APP_CODE);
    await press(securityCopy['twoStep.off.submit']);
    expect(await screen.findByText(securityCopy['signin.code.locked'])).toBeOnTheScreen();
    expect(secure.__store.get(AUTH_TOKEN_KEY)).toBe(TOKEN);
  });

  it('400 CODE_REQUIRED and a wrong password', async () => {
    await expect(turnOffTwoStep(TEST_PASSWORD, '')).rejects.toMatchObject({ kind: 'wrongTwoStepCode', code: 'CODE_REQUIRED' });
    await expect(turnOffTwoStep('nope', APP_CODE)).rejects.toMatchObject({ kind: 'wrongPassword' });
    // A refusal never swaps the token
    expect(secure.__store.get(AUTH_TOKEN_KEY)).toBe(TOKEN);
  });
});

describe('change password', () => {
  async function openPassword() {
    await renderRouter(routes, { initialUrl: '/settings/security/password' });
    expect(await screen.findByText(sfmt('password.new.help', { n: 8 }))).toBeOnTheScreen();
  }

  it('changes it, swaps the token, says other devices were signed out (connected apps line off)', async () => {
    await openPassword();
    await type(securityCopy['password.current.label'], TEST_PASSWORD);
    await type(securityCopy['password.new.label'], 'a brand new passphrase');
    await press(securityCopy['password.submit']);
    expect(await screen.findByText(securityCopy['password.done'])).toBeOnTheScreen();
    expect(screen.getByText(securityCopy['password.done.othersSignedOut'])).toBeOnTheScreen();
    expect(SHOW_APPS_DISCONNECTED).toBe(false);
    expect(screen.queryByText(securityCopy['password.done.appsDisconnected'])).toBeNull();
    const next = secure.__store.get(AUTH_TOKEN_KEY)!;
    expect(next).not.toBe(TOKEN);
    expect(server.sessionsOf('sam1').map((s) => s.token)).toEqual([next]);
    expect(requests('POST', '/api/auth/change-password')[0]).toMatchObject({
      auth: `Bearer ${TOKEN}`,
      body: { currentPassword: TEST_PASSWORD, newPassword: 'a brand new passphrase' },
    });
    expect(useAuth.getState().status).toBe('member');
  });

  it('a wrong current password: the deck’s line on that field', async () => {
    await openPassword();
    await type(securityCopy['password.current.label'], 'not it at all');
    await type(securityCopy['password.new.label'], 'a brand new passphrase');
    await press(securityCopy['password.submit']);
    expect(await screen.findByText(securityCopy['password.err.current'])).toBeOnTheScreen();
    expect(secure.__store.get(AUTH_TOKEN_KEY)).toBe(TOKEN);
  });

  it('too short: the server’s minimum, checked before sending; and the server’s own PASSWORD_TOO_WEAK', async () => {
    await openPassword();
    await type(securityCopy['password.current.label'], TEST_PASSWORD);
    await type(securityCopy['password.new.label'], 'short');
    await press(securityCopy['password.submit']);
    expect(await screen.findByText(sfmt('password.err.short', { n: 8 }))).toBeOnTheScreen();
    expect(requests('POST', '/api/auth/change-password')).toHaveLength(0);
    await expect(changePassword(TEST_PASSWORD, 'x')).rejects.toMatchObject({ kind: 'weakPassword', code: 'PASSWORD_TOO_WEAK' });
  });

  it('429 (3 per 10 s): the real wait', async () => {
    server.changePasswordCalls = 3;
    server.retryAfterS = 120;
    await openPassword();
    await type(securityCopy['password.current.label'], TEST_PASSWORD);
    await type(securityCopy['password.new.label'], 'a brand new passphrase');
    await press(securityCopy['password.submit']);
    expect(await screen.findByText(sfmt('limit.wait', { minutes: 2 }))).toBeOnTheScreen();
    expect(secure.__store.get(AUTH_TOKEN_KEY)).toBe(TOKEN);
  });

  it('a missing field (VALIDATION_ERROR) and offline', async () => {
    await expect(changePassword(TEST_PASSWORD, undefined as unknown as string)).rejects.toMatchObject({ kind: 'invalidInput' });
    server.offline = true;
    await expect(changePassword(TEST_PASSWORD, 'a brand new passphrase')).rejects.toMatchObject({ kind: 'offline' });
    expect(secure.__store.get(AUTH_TOKEN_KEY)).toBe(TOKEN);
  });
});

describe('the email-send limit (429 TOO_MANY_REQUESTS)', () => {
  it('reads "Too many emails for now. Try again later." on the sign-in code screen', async () => {
    secure.__store.clear();
    server.emailLimited = true;
    await renderRouter(routes, { initialUrl: '/code?email=sam%40example.com' });
    expect(await screen.findByText('Too many emails for now. Try again later.')).toBeOnTheScreen();
  });

  it('and on change of email, step 1', async () => {
    (globalThis as { fetch: unknown }).fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
      String(input).endsWith('/api/auth/change-email')
        ? new Response(JSON.stringify({ code: 'TOO_MANY_REQUESTS', message: 'Too many' }), { status: 429 })
        : server.fetch(input, init),
    );
    await renderRouter(routes, { initialUrl: '/settings/security/email' });
    await type(securityCopy['email.new.label'], 'new@example.com');
    await press(securityCopy['email.submit']);
    expect(await screen.findByText('Too many emails for now. Try again later.')).toBeOnTheScreen();
  });
});

describe('helpers', () => {
  it('reads the setup key from the otpauth link, and groups it in fours', () => {
    expect(setupKeyOf(`otpauth://totp/Nokaru:a%40b.c?secret=${SETUP_KEY}&issuer=Nokaru`)).toBe(SETUP_KEY);
    expect(setupKeyOf('otpauth://totp/Nokaru?issuer=Nokaru')).toBeNull();
    expect(setupKeyOf('otpauth://totp/x?secret=not base32!')).toBeNull();
    expect(groupKey('ABCDEFGHIJ')).toBe('ABCD EFGH IJ');
  });

  it('a malformed enable answer is a server error, not a crash', async () => {
    (globalThis as { fetch: unknown }).fetch = jest.fn(async () => new Response(JSON.stringify({ totpURI: 'https://x' }), { status: 200 }));
    await expect(startTwoStep(TEST_PASSWORD)).rejects.toBeInstanceOf(AuthError);
  });

  it('a set-up confirm with no token on the phone sends nothing', async () => {
    secure.__store.clear();
    await expect(confirmTwoStep(APP_CODE)).rejects.toMatchObject({ kind: 'server' });
    expect(requests('POST', '/api/auth/two-factor/verify-totp')).toHaveLength(0);
  });

  it('lists the strings waiting for the PM', () => {
    expect(PM_COPY_NEEDED).toEqual([]);
    expect(securityCopy['signin.code.restart']).toBe('That code has expired or had too many tries. Sign in again.');
    for (const key of PM_COPY_NEEDED) expect(securityCopy[key]).toBeTruthy();
  });

  it('user text never says 2FA, TOTP, MFA or session token', () => {
    for (const text of Object.values(securityCopy)) expect(text).not.toMatch(/2FA|TOTP|MFA|session token/i);
  });
});
