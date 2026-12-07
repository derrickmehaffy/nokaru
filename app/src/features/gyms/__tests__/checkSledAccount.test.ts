/**
 * Security note on #402: the device-only "Check your sled weights" list (kv `gym.plates.checkSled`,
 * a list of gym ids) belongs to the account, like the rest of the gym's kv state. It is cleared
 * when another account signs in after a sign-out, when the account is deleted, and on a server
 * switch (clearGymAccountState via clearAccountDeviceState). Fictional data only.
 */
import * as SecureStore from 'expo-secure-store';
import Storage from 'expo-sqlite/kv-store';

import { AUTH_TOKEN_KEY } from '@/api/client';
import { createAccountGuard, USER_ID_KEY } from '@/auth/accountGuard';
import { signOut } from '@/auth/client';
import { createDb, type Db } from '@/data/db';
import { resetSyncRuntime } from '@/data/sync';
import { deleteAccount } from '@/features/settings/deleteAccount';
import { wipeLocal } from '@/features/settings/serverSwitch';
import { useSession } from '@/state/session';
import { CHECK_SLED_KEY, markCheckSled, takeCheckSled } from '../plates';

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

const GYM_A = 'c0000000-0000-4000-8000-00000000000a';
let db: Db;

/** The auth endpoints sign-out and account delete call answer 204. */
const fetchMock = jest.fn(async () => new Response(null, { status: 204 }));

async function accountAOwesTheNote(guard: ReturnType<typeof createAccountGuard>) {
  expect(await guard.check('userA')).toEqual({ ok: true });
  useSession.setState({ role: 'Member', expired: false });
  secure.__store.set(AUTH_TOKEN_KEY, 'tok_account_a_xxxxxxxxxxxxxxxx');
  markCheckSled(GYM_A);
  expect(Storage.getItemSync(CHECK_SLED_KEY)).not.toBeNull();
}

beforeEach(() => {
  resetSyncRuntime();
  db = createDb('memory');
  secure.__store.clear();
  for (const k of [CHECK_SLED_KEY, USER_ID_KEY]) Storage.removeItemSync(k);
  useSession.setState({ role: null, expired: false });
  fetchMock.mockClear();
  global.fetch = fetchMock as unknown as typeof fetch;
});

describe('"Check your sled weights" belongs to the account', () => {
  it('A signs out and B signs in: the list is gone', async () => {
    const guard = createAccountGuard(db);
    await accountAOwesTheNote(guard);
    await signOut();
    expect(await guard.check('userB')).toEqual({ ok: true });
    expect(Storage.getItemSync(CHECK_SLED_KEY)).toBeNull();
    expect(takeCheckSled(GYM_A)).toBe(false);
  });

  it('A deletes the account: the list is gone', async () => {
    const guard = createAccountGuard(db);
    await accountAOwesTheNote(guard);
    expect(await deleteAccount(db, 'a-password')).toBe('deleted');
    expect(Storage.getItemSync(CHECK_SLED_KEY)).toBeNull();
  });

  it('a server switch clears the list', async () => {
    const guard = createAccountGuard(db);
    await accountAOwesTheNote(guard);
    wipeLocal(db);
    expect(Storage.getItemSync(CHECK_SLED_KEY)).toBeNull();
  });
});
