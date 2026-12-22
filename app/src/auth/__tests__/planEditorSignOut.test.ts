/**
 * The plan editor's open draft (training-plans.md §7a) is the signed-in account's plan and text,
 * held in memory: every way the account leaves the phone drops it, so a Save after the next sign-in
 * can never write it into another account. Each path is a real one:
 * - the Sign out button (signOut) and a forced sign-out (expireSession), through clearLocalSession;
 * - an account switch (the account guard's wipe);
 * - an account wipe (wipeLocal: server switch, account delete).
 */
import * as SecureStore from 'expo-secure-store';
import Storage from 'expo-sqlite/kv-store';

import { AUTH_TOKEN_KEY, resetUnauthorized } from '@/api/client';
import { createAccountGuard, USER_ID_KEY } from '@/auth/accountGuard';
import { signOut } from '@/auth/client';
import { expireSession } from '@/auth/state';
import { createDb, type Db } from '@/data/db';
import { blankDraft } from '@/features/gym/planEditor';
import { usePlanEditor } from '@/features/gym/planEditorStore';
import { wipeLocal } from '@/features/settings/serverSwitch';
import { setServerUrl } from '@/state/serverUrl';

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
const openDraft = () => usePlanEditor.getState().open({ ...blankDraft('Day A'), name: 'Example plan' });
beforeEach(() => {
  db = createDb('memory');
  secure.__store.clear();
  secure.__store.set(AUTH_TOKEN_KEY, 'test-token');
  setServerUrl('http://localhost:1337');
  resetUnauthorized();
  (globalThis as { fetch: unknown }).fetch = jest.fn(async () => new Response(null, { status: 204 }));
  openDraft();
});

it('the Sign out button drops it', async () => {
  await signOut();
  expect(usePlanEditor.getState().draft).toBeNull();
});

it('a forced sign-out drops it', async () => {
  await expireSession();
  expect(usePlanEditor.getState().draft).toBeNull();
});

it('an account switch drops it', async () => {
  Storage.setItemSync(USER_ID_KEY, 'account-a');
  const guard = createAccountGuard(db);
  await expect(guard.check('account-b')).resolves.toEqual({ ok: true });
  expect(usePlanEditor.getState().draft).toBeNull();
});

it('an account wipe (server switch, account delete) drops it', () => {
  wipeLocal(db);
  expect(usePlanEditor.getState().draft).toBeNull();
});
