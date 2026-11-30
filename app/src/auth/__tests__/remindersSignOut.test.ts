/**
 * The reminders are the signed-in account's: every way the account leaves the phone cancels them,
 * so a signed-out phone never nudges and the next account opts in itself. Each test goes through a
 * real path and fails if its clearReminders call (direct or via clearAccountDeviceState) is removed:
 * - the Sign out button (signOut);
 * - a forced sign-out: a 401 on any request (expired or revoked session) → expireSession;
 * - an account switch (the account guard's wipe, silent or "discard");
 * - an account wipe (wipeLocal: server switch, account delete).
 */
import * as SecureStore from 'expo-secure-store';
import Storage from 'expo-sqlite/kv-store';

import { apiFetch, AUTH_TOKEN_KEY, onUnauthorized, resetUnauthorized } from '@/api/client';
import { createAccountGuard, USER_ID_KEY } from '@/auth/accountGuard';
import { signOut } from '@/auth/client';
import { expireSession } from '@/auth/state';
import { createDb, type Db } from '@/data/db';
import { clearReminders } from '@/features/reminders/notify';
import { wipeLocal } from '@/features/settings/serverSwitch';
import { setServerUrl } from '@/state/serverUrl';

jest.mock('@/features/reminders/notify', () => ({
  ...jest.requireActual<object>('@/features/reminders/notify'),
  clearReminders: jest.fn(),
}));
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
const cleared = clearReminders as jest.Mock;

let db: Db;
beforeEach(() => {
  cleared.mockClear();
  db = createDb('memory');
  secure.__store.clear();
  secure.__store.set(AUTH_TOKEN_KEY, 'test-token');
  setServerUrl('http://localhost:1337');
  resetUnauthorized();
  (globalThis as { fetch: unknown }).fetch = jest.fn(async () => new Response(null, { status: 204 }));
});

it('the Sign out button cancels the reminders', async () => {
  await signOut();
  expect(cleared).toHaveBeenCalledTimes(1);
});

it('a forced sign-out (a 401: expired or revoked session) cancels them too', async () => {
  // The auth gate wires a 401 to expireSession exactly like this (auth/gate.tsx)
  const off = onUnauthorized(() => void expireSession());
  (globalThis as { fetch: unknown }).fetch = jest.fn(async () => new Response('{}', { status: 401 }));
  await expect(apiFetch('/api/me')).rejects.toBeTruthy();
  await new Promise((r) => setTimeout(r, 0));
  expect(cleared).toHaveBeenCalled();
  off();

  cleared.mockClear();
  await expireSession();
  expect(cleared).toHaveBeenCalledTimes(1);
});

it('the auth gate sends a 401 to expireSession (the forced path above)', () => {
  const fs = jest.requireActual<typeof import('fs')>('fs');
  const src = fs.readFileSync(require.resolve('@/auth/gate'), 'utf8');
  expect(src).toMatch(/onUnauthorized\(\(\) => void expireSession\(\)\)/);
});

it('an account switch cancels them: a silent wipe, and "discard"', async () => {
  Storage.setItemSync(USER_ID_KEY, 'account-a');
  const guard = createAccountGuard(db);
  await expect(guard.check('account-b')).resolves.toEqual({ ok: true });
  expect(cleared).toHaveBeenCalledTimes(1);

  cleared.mockClear();
  await guard.discard('account-c');
  expect(cleared).toHaveBeenCalledTimes(1);
});

it('an account wipe (server switch, account delete) cancels them', () => {
  wipeLocal(db);
  expect(cleared).toHaveBeenCalledTimes(1);
});
