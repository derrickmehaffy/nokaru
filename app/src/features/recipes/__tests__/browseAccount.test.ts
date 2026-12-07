/**
 * The Recipes list's search, filters and sort belong to the account: an account switch (the account
 * guard's wipe) and wipeLocal (server switch, account delete) put them back to the defaults, so the
 * next account doesn't inherit them in the same app run (QA 2 on #629).
 */
import * as SecureStore from 'expo-secure-store';
import Storage from 'expo-sqlite/kv-store';

import { AUTH_TOKEN_KEY } from '@/api/client';
import { createAccountGuard, USER_ID_KEY } from '@/auth/accountGuard';
import { createDb, type Db } from '@/data/db';
import { wipeLocal } from '@/features/settings/serverSwitch';
import { setServerUrl } from '@/state/serverUrl';

import { NO_FILTERS } from '../browse/model';
import { BROWSE_SORT_KEY, useBrowse } from '../browse/store';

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

let db: Db;

/** What the first account chose. */
function chooseSome() {
  useBrowse.getState().setQuery('tuna');
  useBrowse.getState().setFilters({ ...NO_FILTERS, highProtein: true, leaveOut: ['egg'] });
  useBrowse.getState().setSort('quickest');
  expect(Storage.getItemSync(BROWSE_SORT_KEY)).toBe('quickest');
}

function expectDefaults() {
  const s = useBrowse.getState();
  expect(s.query).toBe('');
  expect(s.filters).toEqual(NO_FILTERS);
  expect(s.sort).toBeNull();
  expect(Storage.getItemSync(BROWSE_SORT_KEY)).toBeNull();
}

beforeEach(() => {
  db = createDb('memory');
  secure.__store.clear();
  secure.__store.set(AUTH_TOKEN_KEY, 'test-token');
  setServerUrl('http://localhost:1337');
  (globalThis as { fetch: unknown }).fetch = jest.fn(async () => new Response(null, { status: 204 }));
});

it('another account signing in starts from the default search, filters and sort', async () => {
  Storage.setItemSync(USER_ID_KEY, 'account-a');
  chooseSome();
  await expect(createAccountGuard(db).check('account-b')).resolves.toEqual({ ok: true });
  expectDefaults();
});

it('a wipe (server switch, account delete) resets them too', () => {
  chooseSome();
  wipeLocal(db);
  expectDefaults();
});
