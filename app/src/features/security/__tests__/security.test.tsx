/**
 * Settings › Security (phase 4, PR-A) against the fake account-security server
 * (fakeAuthServer.ts, shaped by docs/contracts/auth-endpoints.md › Phase 4):
 * sessions (list, sign out one, sign out this phone, sign out everywhere else, 404, 429),
 * change of email (step 1, then the step 2 and 3 App Links, signed out, another account, expired),
 * and the security error codes (TWO_FACTOR_REQUIRED, PASSWORD_SIGN_IN_REQUIRED, TOO_MANY_ATTEMPTS).
 * Every request carries the app's User-Agent.
 */
import * as SecureStore from 'expo-secure-store';
import { router, Stack } from 'expo-router';
import { Text } from 'react-native';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import Storage from 'expo-sqlite/kv-store';
import { sql } from 'drizzle-orm';

import AuthStackLayout from '@/app/(auth)/_layout';
import Code from '@/app/(auth)/code';
import Login from '@/app/(auth)/login';
import ApiVerify from '@/app/api/auth/verify-email';
import SecurityIndex from '@/app/settings/security/index';
import SecurityEmail from '@/app/settings/security/email';
import SecuritySessions from '@/app/settings/security/sessions';
import NativeVerify from '@/app/verify-email';
import { AUTH_TOKEN_KEY, resetUnauthorized } from '@/api/client';
import { USER_ID_KEY } from '@/auth/accountGuard';
import { AuthGate } from '@/auth/gate';
import { ME_CACHE_KEY, useAuth } from '@/auth/state';
import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { outbox } from '@/data/schema';
import { setServerUrl } from '@/state/serverUrl';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { openEmailLink } from '../api';
import { securityCopy, sfmt } from '../copy';
import { FakeAuthServer, fakeJwt } from './fakeAuthServer';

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

let mockDb: Db;
jest.mock('@/data/DbProvider', () => ({
  useDb: () => mockDb,
  useOptionalDb: () => mockDb,
}));

// Fictional sample users only (the repo is public).
const SAM = { documentId: 'sam1', name: 'Sam Example', email: 'sam@example.com' };
const ALEX = { documentId: 'alex1', name: 'Alex Example', email: 'alex@example.com' };
const TOKEN = 'tok_this_phone_abcdefghijklmnopqrstu';
const NOW = Date.parse('2026-11-30T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const UA = /^Nokaru\/[0-9A-Za-z.+-]+ \(Android [0-9.]+; [^()]+\)$/;

let server: FakeAuthServer;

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
  'api/auth/verify-email': ApiVerify,
  'verify-email': NativeVerify,
  'settings/security/index': SecurityIndex,
  'settings/security/sessions': SecuritySessions,
  'settings/security/email': SecurityEmail,
  'settings/claude': () => <Text>Claude access screen</Text>,
  '(tabs)/index': () => <Text>Today screen</Text>,
};

const requests = (method: string, path: string) => server.requests.filter((r) => r.method === method && r.path === path);
const outboxCount = () => (mockDb.get(sql`select count(*) as n from outbox`) as { n: number }).n;

beforeEach(() => {
  mockDb = createDb('memory');
  setClock(() => NOW);
  secure.__store.clear();
  secure.__store.set(AUTH_TOKEN_KEY, TOKEN);
  Storage.removeItemSync(ME_CACHE_KEY);
  Storage.removeItemSync(USER_ID_KEY);
  setServerUrl('http://localhost:1337');
  useSession.setState({ role: null, expired: false });
  useAuth.getState().reset();
  // The 401 / TWO_FACTOR_REQUIRED hooks fire once per session: a fresh session per test
  resetUnauthorized();
  server = new FakeAuthServer();
  server.users = [{ ...SAM }, { ...ALEX }];
  server.addSession('sam1', TOKEN, 'Nokaru 1.2.0 · Android 16 · SM-F966', ago(0));
  server.addSession('sam1', 'tok_laptop', 'Chrome on Linux', ago(2 * 3600_000));
  server.addSession('alex1', 'tok_alex', 'Firefox on Windows', ago(60_000));
  (globalThis as { fetch: unknown }).fetch = jest.fn(server.fetch);
});
afterEach(() => setClock(null));

afterEach(() => {
  // Every request on every path carried the app's User-Agent.
  for (const r of server.requests) expect(`${r.method} ${r.path} ${r.userAgent}`).toMatch(new RegExp(`^${r.method} ${r.path} Nokaru/`));
  for (const r of server.requests) expect(r.userAgent).toMatch(UA);
});

async function openSessions() {
  await renderRouter(routes, { initialUrl: '/settings/security/sessions' });
  return screen.findByText('Chrome on Linux');
}

describe('Settings › Security home', () => {
  it('lists sessions, email (with the current address), password, two-step and connected apps', async () => {
    await renderRouter(routes, { initialUrl: '/settings/security' });
    expect(await screen.findByText('sam@example.com')).toBeOnTheScreen();
    expect(screen.getByText(securityCopy['security.title'])).toBeOnTheScreen();
    // PR-B: no longer "Coming soon"
    expect(screen.queryByText('Coming soon')).toBeNull();
    expect(screen.getByRole('button', { name: securityCopy['security.password.row'] })).toBeEnabled();
    expect(await screen.findByText(securityCopy['security.twoStep.row.off'])).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: securityCopy['security.connectedApps.row'] }));
    expect(await screen.findByText('Claude access screen')).toBeOnTheScreen();
  });

  it('opens Where you’re signed in and Change email', async () => {
    await renderRouter(routes, { initialUrl: '/settings/security' });
    await fireEvent.press(await screen.findByRole('button', { name: securityCopy['security.sessions.row'] }));
    expect(await screen.findByText('Chrome on Linux')).toBeOnTheScreen();
    expect(screen).toHavePathname('/settings/security/sessions');
  });
});

describe('sessions', () => {
  it('lists every device, this phone marked, last active relative, with the Bearer token', async () => {
    server.addSession('sam1', 'tok_old', '', ago(3 * 86_400_000));
    await openSessions();
    expect(screen.getByText('Nokaru 1.2.0 · Android 16 · SM-F966')).toBeOnTheScreen();
    expect(screen.getByText(securityCopy['sessions.item.current'])).toBeOnTheScreen();
    expect(screen.getByText('Last active 2 h ago')).toBeOnTheScreen();
    // No user agent: "Unknown device"
    expect(screen.getByText(securityCopy['sessions.item.unknownDevice'])).toBeOnTheScreen();
    expect(screen.getByText('Last active 3 days ago')).toBeOnTheScreen();
    expect(screen.getByText(securityCopy['sessions.help'])).toBeOnTheScreen();
    // Another user's session is never listed
    expect(screen.queryByText('Firefox on Windows')).toBeNull();
    expect(requests('GET', '/api/me/sessions')[0].auth).toBe(`Bearer ${TOKEN}`);
  });

  it('this phone first, then the others most recently active first', async () => {
    server.addSession('sam1', 'tok_tablet', 'Nokaru 1.3.0 · Android 15 · SM-X710', ago(60_000));
    // The server answers most recently active first; this phone is not the most recent here
    server.sessions[0].lastActiveAt = ago(5 * 3600_000);
    await openSessions();
    const rows = screen.getAllByTestId(/^session-/).map((r) => r.props.testID);
    const id = (token: string) => `session-${server.sessions.find((x) => x.token === token)!.id}`;
    expect(rows).toEqual([id(TOKEN), id('tok_tablet'), id('tok_laptop')]);
  });

  it('shows a lowercase device label with its first letter capitalised, and leaves a capitalised one as it is', async () => {
    server.addSession('sam1', 'tok_tablet', 'the Nokaru app on Android 16 (SM-F966)', ago(60_000));
    server.addSession('sam1', 'tok_unknown', 'an unknown device', ago(90_000));
    await openSessions();
    expect(screen.getByText('The Nokaru app on Android 16 (SM-F966)')).toBeOnTheScreen();
    expect(screen.getByText('An unknown device')).toBeOnTheScreen();
    // Already capitalised: unchanged
    expect(screen.getByText('Chrome on Linux')).toBeOnTheScreen();
    expect(screen.getByText('Nokaru 1.2.0 · Android 16 · SM-F966')).toBeOnTheScreen();
    expect(screen.queryByText('the Nokaru app on Android 16 (SM-F966)')).toBeNull();
  });

  it('signs out one other device after a confirm, says so, and reads the list again', async () => {
    await openSessions();
    await fireEvent.press(screen.getByRole('button', { name: 'Sign out, Chrome on Linux' }));
    expect(screen.getByText(sfmt('sessions.signOut.confirm.title', { device: 'Chrome on Linux' }))).toBeOnTheScreen();
    expect(screen.getByText(securityCopy['sessions.signOut.confirm.body'])).toBeOnTheScreen();
    expect(requests('DELETE', `/api/me/sessions/${server.sessionsOf('sam1')[1].id}`)).toHaveLength(0);
    const buttons = screen.getAllByRole('button', { name: 'Sign out' });
    await fireEvent.press(buttons[buttons.length - 1]);
    expect(await screen.findByText('Signed out of Chrome on Linux.')).toBeOnTheScreen();
    await waitFor(() => expect(screen.queryByText('Chrome on Linux')).toBeNull());
    expect(server.sessionsOf('sam1')).toHaveLength(1);
    expect(requests('GET', '/api/me/sessions').length).toBe(2);
    // This phone is still signed in
    expect(useAuth.getState().status).toBe('member');
    expect(secure.__store.get(AUTH_TOKEN_KEY)).toBe(TOKEN);
    expect(screen.getByText(securityCopy['sessions.none'])).toBeOnTheScreen();
  });

  it('this phone’s Sign out is the normal sign-out: server sign-out, token gone, outbox kept', async () => {
    mockDb
      .insert(outbox)
      .values({ entity: 'meal_entries', clientId: 'm1', op: 'create', payload: {}, createdAt: ago(0), status: 'pending' })
      .run();
    await openSessions();
    await fireEvent.press(screen.getByRole('button', { name: 'Sign out, Nokaru 1.2.0 · Android 16 · SM-F966' }));
    expect(screen.getByText('Sign out?')).toBeOnTheScreen();
    expect(screen.getByText("1 entry hasn't synced. It's kept on this device until you sign in again.")).toBeOnTheScreen();
    const buttons = screen.getAllByRole('button', { name: 'Sign out' });
    await fireEvent.press(buttons[buttons.length - 1]);
    await waitFor(() => expect(useAuth.getState().status).toBe('signedOut'));
    expect(requests('POST', '/api/auth/sign-out')).toHaveLength(1);
    expect(server.requests.some((r) => r.method === 'DELETE')).toBe(false);
    expect(secure.__store.has(AUTH_TOKEN_KEY)).toBe(false);
    expect(outboxCount()).toBe(1);
    await waitFor(() => expect(screen).toHavePathname('/login'));
  });

  it('signs out everywhere else after a confirm that says connected apps stay connected', async () => {
    server.addSession('sam1', 'tok_tablet', 'Nokaru 1.2.0 · Android 15 · SM-X710', ago(86_400_000));
    await openSessions();
    await fireEvent.press(screen.getByRole('button', { name: securityCopy['sessions.signOutOthers'] }));
    expect(screen.getByText(securityCopy['sessions.signOutOthers.confirm.title'])).toBeOnTheScreen();
    expect(
      screen.getByText(/Connected apps like Claude stay connected; manage them in Connected apps/),
    ).toBeOnTheScreen();
    expect(requests('POST', '/api/me/sessions/revoke-others')).toHaveLength(0);
    await fireEvent.press(screen.getByRole('button', { name: securityCopy['sessions.signOutOthers.confirm.ok'] }));
    expect(await screen.findByText('Signed out of 2 other devices.')).toBeOnTheScreen();
    await waitFor(() => expect(screen.getByText(securityCopy['sessions.none'])).toBeOnTheScreen());
    expect(server.sessionsOf('sam1').map((s) => s.token)).toEqual([TOKEN]);
    expect(useAuth.getState().status).toBe('member');
  });

  it('one other device: "Signed out of 1 other device."', async () => {
    await openSessions();
    await fireEvent.press(screen.getByRole('button', { name: securityCopy['sessions.signOutOthers'] }));
    await fireEvent.press(screen.getByRole('button', { name: securityCopy['sessions.signOutOthers.confirm.ok'] }));
    expect(await screen.findByText(securityCopy['sessions.signOutOthers.doneOne'])).toBeOnTheScreen();
  });

  it('only this phone: says so and offers no "Sign out everywhere else"', async () => {
    server.sessions = server.sessions.filter((s) => s.token !== 'tok_laptop');
    await renderRouter(routes, { initialUrl: '/settings/security/sessions' });
    expect(await screen.findByText(securityCopy['sessions.none'])).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: securityCopy['sessions.signOutOthers'] })).toBeNull();
  });

  it('a 404 (already signed out elsewhere) just reads the list again', async () => {
    await openSessions();
    // Gone on the server before the tap
    server.sessions = server.sessions.filter((s) => s.token !== 'tok_laptop');
    await fireEvent.press(screen.getByRole('button', { name: 'Sign out, Chrome on Linux' }));
    const buttons = screen.getAllByRole('button', { name: 'Sign out' });
    await fireEvent.press(buttons[buttons.length - 1]);
    await waitFor(() => expect(screen.queryByText('Chrome on Linux')).toBeNull());
    expect(requests('GET', '/api/me/sessions').length).toBe(2);
    expect(screen.queryByText(securityCopy['security.err.generic'])).toBeNull();
    expect(useAuth.getState().status).toBe('member');
  });

  it('a 429 too_many_requests says to try again later and changes nothing', async () => {
    await openSessions();
    server.sessionLimit = server.sessionCalls;
    await fireEvent.press(screen.getByRole('button', { name: securityCopy['sessions.signOutOthers'] }));
    await fireEvent.press(screen.getByRole('button', { name: securityCopy['sessions.signOutOthers.confirm.ok'] }));
    expect(await screen.findByText(securityCopy['limit.later'])).toBeOnTheScreen();
    expect(server.sessionsOf('sam1')).toHaveLength(2);
    expect(useAuth.getState().status).toBe('member');
  });

  it('a 429 with Retry-After shows the real wait', async () => {
    await openSessions();
    server.sessionLimit = server.sessionCalls;
    server.retryAfterS = 50;
    await fireEvent.press(screen.getByRole('button', { name: 'Sign out, Chrome on Linux' }));
    const buttons = screen.getAllByRole('button', { name: 'Sign out' });
    await fireEvent.press(buttons[buttons.length - 1]);
    expect(await screen.findByText(sfmt('limit.wait', { minutes: 1 }))).toBeOnTheScreen();
  });

  it('a list that can’t load offers Try again', async () => {
    server.offline = true;
    // Offline with a cached /api/me: the gate keeps this phone signed in; the list shows its own line
    Storage.setItemSync(ME_CACHE_KEY, JSON.stringify({ role: 'Member', hasProfile: true }));
    await renderRouter(routes, { initialUrl: '/settings/security/sessions' });
    expect(await screen.findByText(securityCopy['sessions.err.load'])).toBeOnTheScreen();
    server.offline = false;
    await fireEvent.press(screen.getByRole('button', { name: securityCopy['sessions.retry'] }));
    expect(await screen.findByText('Chrome on Linux')).toBeOnTheScreen();
  });
});

describe('change email', () => {
  async function openEmail() {
    await renderRouter(routes, { initialUrl: '/settings/security/email' });
    await screen.findByText('Current email: sam@example.com');
  }
  const typeAndSend = async (value: string) => {
    await fireEvent.changeText(screen.getByLabelText(securityCopy['email.new.label']), value);
    await fireEvent.press(screen.getByRole('button', { name: securityCopy['email.submit'] }));
  };

  it('step 1: sends the change and asks to approve from the current inbox (no hint whether the address is free)', async () => {
    await openEmail();
    await typeAndSend(' sam.new@example.com ');
    expect(await screen.findByText(securityCopy['email.step1.title'])).toBeOnTheScreen();
    expect(screen.getByText('We sent a link to sam@example.com. Open it to approve the change.')).toBeOnTheScreen();
    expect(requests('POST', '/api/auth/change-email')[0]).toMatchObject({ body: { newEmail: 'sam.new@example.com' }, auth: `Bearer ${TOKEN}` });
    expect(server.mail.at(-1)?.to).toBe('sam@example.com');
  });

  it('a taken address looks exactly the same', async () => {
    await openEmail();
    await typeAndSend('alex@example.com');
    expect(await screen.findByText(securityCopy['email.step1.title'])).toBeOnTheScreen();
    expect(server.mail).toHaveLength(0);
  });

  it('checks the address first: not an email, or the current one', async () => {
    await openEmail();
    await typeAndSend('not-an-email');
    expect(screen.getByText(securityCopy['email.err.invalid'])).toBeOnTheScreen();
    await typeAndSend('SAM@example.com');
    expect(screen.getByText(securityCopy['email.err.same'])).toBeOnTheScreen();
    expect(requests('POST', '/api/auth/change-email')).toHaveLength(0);
  });

  it('Send it again, then 429 TOO_MANY_ATTEMPTS: "try again later"', async () => {
    server.changeEmailCalls = 4;
    await openEmail();
    await typeAndSend('sam.new@example.com');
    await screen.findByText(securityCopy['email.step1.title']);
    await fireEvent.press(screen.getByRole('link', { name: securityCopy['email.resend'] }));
    expect(await screen.findByText(securityCopy['limit.later'])).toBeOnTheScreen();
    expect(requests('POST', '/api/auth/change-email')).toHaveLength(2);
  });

  it('offline: the security offline line', async () => {
    await openEmail();
    server.offline = true;
    await typeAndSend('sam.new@example.com');
    expect(await screen.findByText(securityCopy['security.err.offline'])).toBeOnTheScreen();
  });

  async function openLink(token: string, path = '/api/auth/verify-email') {
    await renderRouter(routes, { initialUrl: `${path}?token=${encodeURIComponent(token)}` });
  }
  const approveLink = () => fakeJwt({ email: 'sam@example.com', updateTo: 'sam.new@example.com', requestType: 'change-email-confirmation' });
  const confirmLink = () => fakeJwt({ email: 'sam@example.com', updateTo: 'sam.new@example.com', requestType: 'change-email-verification' });

  it('step 2: the approve link waits for a tap, then calls with Bearer and says to check the new inbox', async () => {
    await openLink(approveLink());
    await fireEvent.press(await screen.findByRole('button', { name: securityCopy['email.link.approve.button'] }));
    expect(await screen.findByText(securityCopy['email.step2.title'])).toBeOnTheScreen();
    expect(screen.getByText('We sent a link to sam.new@example.com. Open it to confirm this address.')).toBeOnTheScreen();
    const call = requests('GET', '/api/auth/verify-email');
    expect(call).toHaveLength(1);
    expect(call[0].auth).toBe(`Bearer ${TOKEN}`);
    expect(server.mail.at(-1)?.to).toBe('sam.new@example.com');
  });

  it('step 3: the confirm link changes the email, says other devices were signed out, and reads /api/me again', async () => {
    await openLink(confirmLink(), '/verify-email');
    await fireEvent.press(await screen.findByRole('button', { name: securityCopy['email.link.confirm.button'] }));
    expect(await screen.findByText(securityCopy['email.done.title'])).toBeOnTheScreen();
    expect(screen.getByText('Your email is now sam.new@example.com. Use it next time you sign in.')).toBeOnTheScreen();
    expect(screen.getByText(securityCopy['email.done.othersSignedOut'])).toBeOnTheScreen();
    expect(server.user('sam1')?.email).toBe('sam.new@example.com');
    expect(server.sessionsOf('sam1').map((s) => s.token)).toEqual([TOKEN]);
    const meCalls = requests('GET', '/api/me').length;
    await waitFor(() => expect(requests('GET', '/api/me').length).toBeGreaterThanOrEqual(2));
    expect(meCalls).toBeGreaterThanOrEqual(1);
    // This phone stays signed in, with its own token (the answer's is never stored)
    expect(secure.__store.get(AUTH_TOKEN_KEY)).toBe(TOKEN);
    await fireEvent.press(screen.getByRole('button', { name: securityCopy['email.link.done'] }));
    await waitFor(() => expect(screen).toHavePathname('/settings/security'));
  });

  it('the next link opened over this screen starts fresh (same screen, new token)', async () => {
    await openLink(approveLink());
    await fireEvent.press(await screen.findByRole('button', { name: securityCopy['email.link.approve.button'] }));
    await screen.findByText(securityCopy['email.step2.title']);
    // An incoming link to the route already shown only changes its params
    await act(async () => router.setParams({ token: confirmLink() }));
    expect(await screen.findByRole('button', { name: securityCopy['email.link.confirm.button'] })).toBeOnTheScreen();
    expect(screen.queryByText(securityCopy['email.step2.title'])).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: securityCopy['email.link.confirm.button'] }));
    expect(await screen.findByText('Your email is now sam.new@example.com. Use it next time you sign in.')).toBeOnTheScreen();
  });

  it('signed out: asks to sign in first and calls nothing', async () => {
    secure.__store.clear();
    await openLink(approveLink());
    expect(await screen.findByText(securityCopy['email.link.signedOut.title'])).toBeOnTheScreen();
    expect(screen.getByText(securityCopy['email.link.signedOut.body'])).toBeOnTheScreen();
    expect(requests('GET', '/api/auth/verify-email')).toHaveLength(0);
    await fireEvent.press(screen.getByRole('button', { name: 'Back to sign in' }));
    await waitFor(() => expect(screen).toHavePathname('/login'));
  });

  it('another account’s session: a calm line, nothing changed, still signed in', async () => {
    secure.__store.set(AUTH_TOKEN_KEY, 'tok_alex');
    await openLink(confirmLink());
    await fireEvent.press(await screen.findByRole('button', { name: securityCopy['email.link.confirm.button'] }));
    expect(await screen.findByText(securityCopy['email.link.otherAccount.title'])).toBeOnTheScreen();
    expect(server.user('sam1')?.email).toBe('sam@example.com');
    expect(secure.__store.get(AUTH_TOKEN_KEY)).toBe('tok_alex');
  });

  it('an expired link: the deck’s expired line, and the session is untouched (a 401 here is the link’s)', async () => {
    const token = approveLink();
    server.expiredLinks.add(token);
    await openLink(token);
    await fireEvent.press(await screen.findByRole('button', { name: securityCopy['email.link.approve.button'] }));
    expect(await screen.findByText(securityCopy['email.err.expired'])).toBeOnTheScreen();
    expect(secure.__store.get(AUTH_TOKEN_KEY)).toBe(TOKEN);
    expect(useAuth.getState().status).toBe('member');
  });

  it('a junk token keeps the sign-up path (Verify email, then link expired)', async () => {
    await openLink('not.a-jwt.at-all');
    await fireEvent.press(await screen.findByRole('button', { name: 'Verify email' }));
    expect(await screen.findByText('Link expired')).toBeOnTheScreen();
  });
});

describe('openEmailLink’s own guard', () => {
  const confirm = () => fakeJwt({ email: 'sam@example.com', updateTo: 'new@example.com', requestType: 'change-email-verification' });

  it('signed out: calls nothing', async () => {
    secure.__store.clear();
    await expect(openEmailLink(confirm())).resolves.toEqual({ result: 'signedOut' });
    expect(server.requests).toHaveLength(0);
  });

  it('another account’s link: calls nothing on the link (reads /api/me only)', async () => {
    secure.__store.set(AUTH_TOKEN_KEY, 'tok_alex');
    await expect(openEmailLink(confirm())).resolves.toEqual({ result: 'otherAccount' });
    expect(requests('GET', '/api/auth/verify-email')).toHaveLength(0);
    expect(server.user('sam1')?.email).toBe('sam@example.com');
  });

  it('a junk token: calls nothing', async () => {
    for (const junk of ['not.a-jwt.at-all', '', 'a.b', fakeJwt({ email: 'sam@example.com' })]) {
      await expect(openEmailLink(junk)).resolves.toEqual({ result: 'expired' });
    }
    expect(server.requests).toHaveLength(0);
  });

  it('the right account: the link is used', async () => {
    await expect(openEmailLink(confirm())).resolves.toMatchObject({ result: 'changed', email: 'new@example.com' });
    expect(requests('GET', '/api/auth/verify-email')).toHaveLength(1);
  });
});

describe('security error codes', () => {
  it('403 TWO_FACTOR_REQUIRED from a host route (error.details.code): signed out with a note, outbox kept', async () => {
    mockDb
      .insert(outbox)
      .values({ entity: 'meal_entries', clientId: 'm1', op: 'create', payload: {}, createdAt: ago(0), status: 'pending' })
      .run();
    await renderRouter(routes, { initialUrl: '/settings/security/sessions' });
    await screen.findByText('Chrome on Linux');
    server.twoStepPending.add(TOKEN);
    await fireEvent.press(screen.getByRole('button', { name: securityCopy['sessions.signOutOthers'] }));
    await fireEvent.press(screen.getByRole('button', { name: securityCopy['sessions.signOutOthers.confirm.ok'] }));
    await waitFor(() => expect(useAuth.getState().status).toBe('signedOut'));
    await waitFor(() => expect(screen).toHavePathname('/login'));
    expect(await screen.findByText(securityCopy['signin.twoStepRequired'])).toBeOnTheScreen();
    expect(useAuth.getState().notice).toBe('twoFactorRequired');
    expect(requests('POST', '/api/auth/sign-out')).toHaveLength(1);
    expect(secure.__store.has(AUTH_TOKEN_KEY)).toBe(false);
    expect(outboxCount()).toBe(1);
  });

  it('403 TWO_FACTOR_REQUIRED under /api/auth ({ code }): the same', async () => {
    await renderRouter(routes, { initialUrl: '/settings/security/email' });
    await screen.findByText('Current email: sam@example.com');
    server.twoStepPending.add(TOKEN);
    await fireEvent.changeText(screen.getByLabelText(securityCopy['email.new.label']), 'sam.new@example.com');
    await fireEvent.press(screen.getByRole('button', { name: securityCopy['email.submit'] }));
    await waitFor(() => expect(screen).toHavePathname('/login'));
    expect(await screen.findByText(securityCopy['signin.twoStepRequired'])).toBeOnTheScreen();
  });

  it('403 TWO_FACTOR_REQUIRED from /api/me at start-up: signed out with the note', async () => {
    server.twoStepPending.add(TOKEN);
    await renderRouter(routes, { initialUrl: '/' });
    await waitFor(() => expect(screen).toHavePathname('/login'));
    expect(await screen.findByText(securityCopy['signin.twoStepRequired'])).toBeOnTheScreen();
  });

  it('403 PASSWORD_SIGN_IN_REQUIRED on an email-code sign-in: the password sign-in, with a note', async () => {
    secure.__store.clear();
    server.users[0].twoFactorEnabled = true;
    await renderRouter(routes, { initialUrl: '/code?email=sam%40example.com' });
    const input = await screen.findByLabelText('6-digit code');
    await fireEvent.changeText(input, '123456');
    await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(screen).toHavePathname('/login'));
    expect(await screen.findByText(securityCopy['signin.emailCode.blocked'])).toBeOnTheScreen();
    expect(screen.getByLabelText('Email').props.value).toBe('sam@example.com');
  });

  it('the TWO_FACTOR_REQUIRED sign-out runs once per session', async () => {
    server.twoStepPending.add(TOKEN);
    await renderRouter(routes, { initialUrl: '/' });
    await waitFor(() => expect(screen).toHavePathname('/login'));
    await act(async () => undefined);
    expect(requests('POST', '/api/auth/sign-out')).toHaveLength(1);
  });
});
