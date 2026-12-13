import * as SecureStore from 'expo-secure-store';
import { Stack } from 'expo-router';
import { Text } from 'react-native';
import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import Storage from 'expo-sqlite/kv-store';
import { sql } from 'drizzle-orm';

import AuthStackLayout from '@/app/(auth)/_layout';
import Login from '@/app/(auth)/login';
import Pending from '@/app/(auth)/pending';
import DeleteAccountRoute from '@/app/settings/delete-account';
import SettingsIndex from '@/app/settings/index';
import SettingsAccount from '@/app/settings/account';
import Setup1 from '@/app/setup/1';
import { apiFetch, ApiError, AUTH_TOKEN_KEY, onForbidden, onUnauthorized } from '@/api/client';
import { START_SEEDED_KEY, USER_ID_KEY } from '@/auth/accountGuard';
import { AuthGate } from '@/auth/gate';
import { ME_CACHE_KEY, useAuth } from '@/auth/state';
import { createDb, type Db } from '@/data/db';
import { userTables } from '@/data/localTables';
import { dayOffs, mealEntries, outbox, savedMeals, syncState, weightEntries } from '@/data/schema';
import { syncAll } from '@/data/sync';
import { PROFILE_CACHE_KEY } from '@/features/settings/serverSwitch';
import { SERVER_URL_KEY, setServerUrl } from '@/state/serverUrl';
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

let mockDb: Db;
jest.mock('@/data/DbProvider', () => ({
  useDb: () => mockDb,
  useOptionalDb: () => mockDb,
}));
jest.mock('expo-sqlite', () => ({
  addDatabaseChangeListener: () => ({ remove: () => undefined }),
}));

// Fictional sample user only (the repo is public).
const SAM = { documentId: 'sam1', name: 'Sam Example', email: 'sam@example.com' };
const PROFILE = {
  sex: 'average',
  birthDate: '2003-11-23',
  heightCm: 191,
  startWeightKg: 72,
  goalWeightKg: 54,
  activityLevel: 'sedentary',
  timezone: 'UTC',
  calorieTarget: null,
  proteinTargetG: null,
};
const TOKEN = 'tok_abcdefghijklmnopqrstuvwxyz';
const PASSWORD = 'correct horse battery';
const NOW = '2026-11-28T12:00:00.000Z';
const SERVER = 'http://localhost:1337';

type Handler = (body: unknown) => Response | Promise<Response>;
let handlers: Record<string, Handler>;
let role: 'Pending' | 'Member';
let hasProfile: boolean;
const calls: { method: string; path: string; rawBody: string | undefined; auth: string | null }[] = [];
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const strapiError = (status: number, message: string, code?: string) =>
  json(status, { data: null, error: { status, name: 'Error', message, details: code ? { code } : {} } });

const fetchMock = jest.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.toString());
  const method = (init.method ?? 'GET').toUpperCase();
  const rawBody = typeof init.body === 'string' ? init.body : undefined;
  calls.push({ method, path: url.pathname, rawBody, auth: new Headers(init.headers).get('authorization') });
  const h = handlers[`${method} ${url.pathname}`];
  if (h) return h(rawBody ? JSON.parse(rawBody) : undefined);
  if (method === 'GET' && url.pathname === '/api/me') return json(200, { user: SAM, role, profile: role === 'Member' && hasProfile ? PROFILE : null });
  return json(404, {});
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
  '(auth)/pending': Pending,
  'settings/index': SettingsIndex,
  'settings/account': SettingsAccount,
  'settings/delete-account': DeleteAccountRoute,
  'setup/1': Setup1,
  '(tabs)/index': () => <Text>Today screen</Text>,
};

const rowCount = (db: Db, table: string) =>
  (db.get(sql.raw(`select count(*) as n from "${table}"`)) as { n: number }).n;

function seedEverything(db: Db) {
  const base = { updatedAt: NOW, deletedAt: null };
  db.insert(mealEntries)
    .values({ ...base, clientId: 'm1', eatenAt: NOW, localDate: '2026-11-28', slot: 'lunch', description: 'Soup', source: 'text' } as never)
    .run();
  db.insert(weightEntries)
    .values({ ...base, clientId: 'w1', measuredAt: NOW, localDate: '2026-11-28', weightKg: 72, source: 'manual' } as never)
    .run();
  db.insert(savedMeals)
    .values({ ...base, clientId: 's1', name: 'Bowl', description: 'Bowl', items: [], calories: 400, proteinG: 30 } as never)
    .run();
  db.insert(dayOffs).values({ ...base, clientId: 'd1', localDate: '2026-11-27', note: null } as never).run();
  db.insert(syncState).values({ entity: 'meal_entries', cursorUpdatedAt: NOW, cursorDocumentId: 'x' }).run();
  db.run(
    sql`insert into workout_sessions (clientId, updatedAt, localDate, startedAt, sequenceNo, planWeek, sets, cardio) values ('g1', ${NOW}, '2026-11-28', ${NOW}, 1, 1, '[]', '[]')`,
  );
  db.insert(outbox)
    .values({ entity: 'meal_entries', clientId: 'm1', op: 'create', payload: {}, createdAt: NOW, status: 'pending' })
    .run();
  Storage.setItemSync(PROFILE_CACHE_KEY, '{}');
  Storage.setItemSync(USER_ID_KEY, 'sam1');
  Storage.setItemSync(START_SEEDED_KEY, 'sam1');
}

const tablesWithRows = () => userTables(mockDb).filter((t) => rowCount(mockDb, t) > 0);
const deleteCalls = () => calls.filter((c) => c.method === 'DELETE' && c.path === '/api/me');
const meCalls = () => calls.filter((c) => c.method === 'GET' && c.path === '/api/me');

let unauthorizedSpy: jest.Mock;
let forbiddenSpy: jest.Mock;
let offListeners: (() => void)[] = [];

beforeEach(() => {
  mockDb = createDb('memory');
  secure.__store.clear();
  secure.__store.set(AUTH_TOKEN_KEY, TOKEN);
  for (const k of [ME_CACHE_KEY, PROFILE_CACHE_KEY, USER_ID_KEY, START_SEEDED_KEY]) Storage.removeItemSync(k);
  setServerUrl(SERVER);
  role = 'Member';
  hasProfile = true;
  handlers = {};
  calls.length = 0;
  fetchMock.mockClear();
  global.fetch = fetchMock as unknown as typeof fetch;
  useSession.setState({ role: null, expired: false });
  useAuth.getState().reset();
  unauthorizedSpy = jest.fn();
  forbiddenSpy = jest.fn();
  offListeners = [onUnauthorized(unauthorizedSpy), onForbidden(forbiddenSpy)];
});
afterEach(() => {
  offListeners.forEach((off) => off());
});

/** Signed-in Member at Settings, through the row, to step 1 with the password typed. */
async function openFlowAndType(password = PASSWORD) {
  await renderRouter(routes, { initialUrl: '/settings/account' });
  await waitFor(() => expect(useAuth.getState().status).toBe('member'));
  await fireEvent.press(await screen.findByRole('button', { name: /^Delete account/ }));
  await waitFor(() => expect(screen).toHavePathname('/settings/delete-account'));
  expect(screen.getByText(/Deleting your account removes all your entries, weights, workouts and meal photos/)).toBeOnTheScreen();
  await fireEvent.changeText(screen.getByLabelText('Password'), password);
}

async function confirm() {
  await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
  expect(screen.getByText("This can't be undone.")).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: 'Delete my account' }));
}

describe('Delete account', () => {
  it('204 wipes every local table, the outbox and the token, then routes to sign-in with the notice', async () => {
    seedEverything(mockDb);
    handlers['DELETE /api/me'] = () => new Response(null, { status: 204 });
    await openFlowAndType();
    expect(tablesWithRows()).toEqual(expect.arrayContaining(['outbox', 'workout_sessions', 'meal_entries', 'sync_state']));
    await confirm();

    await waitFor(() => expect(screen).toHavePathname('/login'));
    expect(await screen.findByText('Your account has been deleted.')).toBeOnTheScreen();
    expect(tablesWithRows()).toEqual([]);
    expect(secure.__store.has(AUTH_TOKEN_KEY)).toBe(false);
    for (const k of [ME_CACHE_KEY, PROFILE_CACHE_KEY, USER_ID_KEY, START_SEEDED_KEY]) expect(Storage.getItemSync(k)).toBeNull();
    // The server choice belongs to the device, not the account.
    expect(Storage.getItemSync(SERVER_URL_KEY)).toBe(SERVER);
    expect(useAuth.getState().status).toBe('signedOut');
    expect(useSession.getState().role).toBeNull();

    const [del] = deleteCalls();
    expect(deleteCalls()).toHaveLength(1);
    expect(JSON.parse(del.rawBody!)).toEqual({ password: PASSWORD });
    expect(del.auth).toBe(`Bearer ${TOKEN}`);
  });

  it('the confirm step is required: no request goes out from step 1 alone', async () => {
    handlers['DELETE /api/me'] = () => new Response(null, { status: 204 });
    await openFlowAndType();
    await fireEvent(screen.getByLabelText('Password'), 'submitEditing');
    expect(deleteCalls()).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Delete my account' })).toBeOnTheScreen();
    // Cancel leaves without deleting.
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    // Back to Settings › Account, where Delete account is (UX deep dive #8)
    await waitFor(() => expect(screen).toHavePathname('/settings/account'));
    expect(deleteCalls()).toHaveLength(0);
    expect(secure.__store.get(AUTH_TOKEN_KEY)).toBe(TOKEN);
  });

  it('Continue needs a password', async () => {
    await openFlowAndType('');
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
  });

  it('403 shows the generic message, wipes nothing, keeps the session and fires no global handler', async () => {
    seedEverything(mockDb);
    handlers['DELETE /api/me'] = () => strapiError(403, 'Your password could not be verified', 'password_not_verified');
    await openFlowAndType('wrong password');
    const before = tablesWithRows();
    const meBefore = meCalls().length;
    await confirm();

    expect(await screen.findByText("Your password couldn't be verified.")).toBeOnTheScreen();
    expect(screen).toHavePathname('/settings/delete-account');
    // Back on step 1, password cleared.
    expect(screen.getByLabelText('Password')).toHaveDisplayValue('');
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    expect(tablesWithRows()).toEqual(before);
    expect(secure.__store.get(AUTH_TOKEN_KEY)).toBe(TOKEN);
    expect(useAuth.getState().status).toBe('member');
    expect(forbiddenSpy).not.toHaveBeenCalled();
    expect(unauthorizedSpy).not.toHaveBeenCalled();
    expect(meCalls().length).toBe(meBefore);
  });

  it('429 shows try-later', async () => {
    handlers['DELETE /api/me'] = () => strapiError(429, 'Too many attempts: try again later', 'too_many_attempts');
    await openFlowAndType();
    await confirm();
    expect(await screen.findByText('Too many tries. Please wait a few minutes and try again.')).toBeOnTheScreen();
    expect(secure.__store.get(AUTH_TOKEN_KEY)).toBe(TOKEN);
  });

  it('400 shows the field error', async () => {
    handlers['DELETE /api/me'] = () =>
      json(400, { data: null, error: { status: 400, name: 'ValidationError', message: 'The current password is required', details: { issues: [{ path: ['password'], message: 'Required' }] } } });
    await openFlowAndType();
    await confirm();
    expect(await screen.findByText(/Enter your current password/)).toBeOnTheScreen();
  });

  it('offline wipes nothing', async () => {
    seedEverything(mockDb);
    handlers['DELETE /api/me'] = () => {
      throw new TypeError('Network request failed');
    };
    await openFlowAndType();
    const before = tablesWithRows();
    await confirm();
    expect(await screen.findByText("Can't reach the server. Try again in a moment.")).toBeOnTheScreen();
    expect(screen.queryByText(/deleted/)).toBeNull();
    expect(tablesWithRows()).toEqual(before);
    expect(secure.__store.get(AUTH_TOKEN_KEY)).toBe(TOKEN);
    expect(Storage.getItemSync(USER_ID_KEY)).toBe('sam1');
    expect(useAuth.getState().status).toBe('member');
  });

  it.each([
    ['401', () => strapiError(401, 'Missing or invalid credentials')],
    ['403 without the password code', () => strapiError(403, 'Forbidden')],
  ])('%s: signed out and routed to sign-in, nothing wiped, no global handler', async (_name, answer) => {
    seedEverything(mockDb);
    handlers['DELETE /api/me'] = answer;
    await openFlowAndType();
    const before = tablesWithRows();
    await confirm();
    await waitFor(() => expect(screen).toHavePathname('/login'));
    expect(tablesWithRows()).toEqual(before);
    expect(Storage.getItemSync(USER_ID_KEY)).toBe('sam1');
    expect(secure.__store.has(AUTH_TOKEN_KEY)).toBe(false);
    expect(unauthorizedSpy).not.toHaveBeenCalled();
    expect(forbiddenSpy).not.toHaveBeenCalled();
    expect(screen.queryByText('Your account has been deleted.')).toBeNull();
  });

  it('403 TWO_FACTOR_REQUIRED: signed out with the "sign in again with your code" note, nothing wiped', async () => {
    seedEverything(mockDb);
    handlers['DELETE /api/me'] = () => strapiError(403, 'Two-factor verification required', 'TWO_FACTOR_REQUIRED');
    await openFlowAndType();
    const before = tablesWithRows();
    await confirm();
    await waitFor(() => expect(screen).toHavePathname('/login'));
    expect(useAuth.getState().notice).toBe('twoFactorRequired');
    expect(tablesWithRows()).toEqual(before);
    expect(secure.__store.has(AUTH_TOKEN_KEY)).toBe(false);
    expect(screen.queryByText('Your account has been deleted.')).toBeNull();
  });

  it('the password goes only into this call, is never logged, and is cleared after it', async () => {
    const logged: unknown[] = [];
    const spies = (['log', 'warn', 'error', 'info', 'debug'] as const).map((m) =>
      jest.spyOn(console, m).mockImplementation((...args: unknown[]) => void logged.push(...args)),
    );
    try {
      handlers['DELETE /api/me'] = () => strapiError(403, 'Your password could not be verified', 'password_not_verified');
      await openFlowAndType();
      await confirm();
      await screen.findByText("Your password couldn't be verified.");
      const carrying = calls.filter((c) => (c.rawBody ?? '').includes(PASSWORD) || (c.auth ?? '').includes(PASSWORD));
      expect(carrying.map((c) => `${c.method} ${c.path}`)).toEqual(['DELETE /api/me']);
      expect(JSON.stringify(logged.map(String))).not.toContain(PASSWORD);
      expect(screen.getByLabelText('Password')).toHaveDisplayValue('');
      expect(screen.queryByDisplayValue(PASSWORD)).toBeNull();
    } finally {
      spies.forEach((s) => s.mockRestore());
    }
  });

  it('a server error makes no claim about the account either', async () => {
    handlers['DELETE /api/me'] = () => strapiError(500, 'Internal Server Error');
    await openFlowAndType();
    await confirm();
    expect(await screen.findByText("Can't reach the server. Try again in a moment.")).toBeOnTheScreen();
    expect(secure.__store.get(AUTH_TOKEN_KEY)).toBe(TOKEN);
  });

  it('sync is held while the DELETE is in flight and resumes after a non-204', async () => {
    seedEverything(mockDb); // one pending outbox op
    const syncApi = jest.fn(async () => {
      throw new ApiError('offline');
    });
    const runSync = () => syncAll(mockDb, syncApi as never).catch(() => undefined);
    handlers['DELETE /api/me'] = async () => {
      // A flush triggered mid-request (a write, a timer, the app coming back) sends nothing.
      await runSync();
      expect(syncApi).not.toHaveBeenCalled();
      return strapiError(403, 'Your password could not be verified', 'password_not_verified');
    };
    await openFlowAndType();
    await confirm();
    await screen.findByText("Your password couldn't be verified.");
    expect(deleteCalls()).toHaveLength(1);
    expect(syncApi).not.toHaveBeenCalled();
    // Released: the next pass runs again.
    await runSync();
    expect(syncApi).toHaveBeenCalled();
  });

  it('a 204 never lets a sync pass run in between, so the notice stays', async () => {
    seedEverything(mockDb);
    const syncApi = jest.fn(async () => {
      throw new ApiError('unauthorized', { status: 401 });
    });
    handlers['DELETE /api/me'] = async () => {
      void syncAll(mockDb, syncApi as never).catch(() => undefined);
      return new Response(null, { status: 204 });
    };
    await openFlowAndType();
    await confirm();
    await waitFor(() => expect(screen).toHavePathname('/login'));
    expect(syncApi).not.toHaveBeenCalled();
    expect(useAuth.getState().notice).toBe('accountDeleted');
    expect(useSession.getState().expired).toBe(false);
    expect(await screen.findByText('Your account has been deleted.')).toBeOnTheScreen();
  });

  it('a Member still in setup reaches the flow from setup step 1', async () => {
    hasProfile = false;
    handlers['DELETE /api/me'] = () => new Response(null, { status: 204 });
    await renderRouter(routes, { initialUrl: '/setup/1' });
    await waitFor(() => expect(useAuth.getState().status).toBe('needsSetup'));
    await fireEvent.press(await screen.findByRole('link', { name: 'Delete account' }));
    await waitFor(() => expect(screen).toHavePathname('/settings/delete-account'));
    await fireEvent.changeText(screen.getByLabelText('Password'), PASSWORD);
    await confirm();
    await waitFor(() => expect(screen).toHavePathname('/login'));
    expect(await screen.findByText('Your account has been deleted.')).toBeOnTheScreen();
  });

  it('a Pending user reaches the flow from the Pending screen and can delete', async () => {
    role = 'Pending';
    handlers['DELETE /api/me'] = () => new Response(null, { status: 204 });
    await renderRouter(routes, { initialUrl: '/pending' });
    await waitFor(() => expect(useAuth.getState().status).toBe('pending'));
    await fireEvent.press(await screen.findByRole('link', { name: 'Delete account' }));
    await waitFor(() => expect(screen).toHavePathname('/settings/delete-account'));
    await fireEvent.changeText(screen.getByLabelText('Password'), PASSWORD);
    await confirm();
    await waitFor(() => expect(screen).toHavePathname('/login'));
    expect(await screen.findByText('Your account has been deleted.')).toBeOnTheScreen();
    expect(deleteCalls()).toHaveLength(1);
  });
});

describe('apiFetch handleAuthErrors: false', () => {
  it.each([401, 403])('a %s keeps the token and fires neither global handler', async (status) => {
    handlers['GET /api/x'] = () => strapiError(status, 'no');
    await expect(apiFetch('/api/x', { handleAuthErrors: false })).rejects.toBeInstanceOf(ApiError);
    expect(secure.__store.get(AUTH_TOKEN_KEY)).toBe(TOKEN);
    expect(unauthorizedSpy).not.toHaveBeenCalled();
    expect(forbiddenSpy).not.toHaveBeenCalled();
  });

  it('by default a 403 still fires onForbidden', async () => {
    handlers['GET /api/x'] = () => strapiError(403, 'no');
    await expect(apiFetch('/api/x')).rejects.toMatchObject({ kind: 'forbidden' });
    expect(forbiddenSpy).toHaveBeenCalledTimes(1);
  });
});
