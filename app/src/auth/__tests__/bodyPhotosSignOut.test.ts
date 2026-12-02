/**
 * Progress photos never outlive the account on this phone (P10 PR B, Security S5). Each test goes
 * through a real path and fails if its photo deletion is removed:
 * - the Sign out button (signOut): the files are deleted and photos are off again;
 * - an account switch (the account guard's wipe, silent or "discard"): files and rows;
 * - an account wipe (wipeLocal: server switch, account delete): files and rows.
 * A forced sign-out (a 401) keeps them, like every other local entry, until the next account's
 * check wipes them: the owner isn't asked first, so nothing is deleted without the warning.
 */
import * as SecureStore from 'expo-secure-store';
import Storage from 'expo-sqlite/kv-store';

import { AUTH_TOKEN_KEY, resetUnauthorized } from '@/api/client';
import { createAccountGuard, USER_ID_KEY } from '@/auth/accountGuard';
import { signOut } from '@/auth/client';
import { expireSession } from '@/auth/state';
import { createDb, type Db } from '@/data/db';
import { PHOTOS_ON_KEY, setPhotosOn } from '@/features/progress/body/photos/files';
import { bodyPhotos } from '@/features/progress/body/photos/schema';
import { wipeLocal } from '@/features/settings/serverSwitch';
import { setServerUrl } from '@/state/serverUrl';
import BodyCamera from '../../../modules/nokaru-body-camera';

jest.mock('../../../modules/nokaru-body-camera', () => ({
  __esModule: true,
  default: { photosUri: () => 'file:///nb/body', keep: jest.fn(), remove: jest.fn(), names: jest.fn(() => []), clear: jest.fn(() => 0) },
  BodyCameraView: null,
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
const clear = (BodyCamera as unknown as { clear: jest.Mock }).clear;

let db: Db;
const addRow = () => db.insert(bodyPhotos).values({ localDate: '2026-12-02', pose: 'front', file: `${'a'.repeat(32)}.jpg` }).run();
beforeEach(() => {
  clear.mockClear();
  db = createDb('memory');
  secure.__store.clear();
  secure.__store.set(AUTH_TOKEN_KEY, 'test-token');
  setServerUrl('http://localhost:1337');
  resetUnauthorized();
  setPhotosOn(true);
  (globalThis as { fetch: unknown }).fetch = jest.fn(async () => new Response(null, { status: 204 }));
});

it('the Sign out button deletes the photos and turns them off', async () => {
  await signOut();
  expect(clear).toHaveBeenCalledTimes(1);
  expect(Storage.getItemSync(PHOTOS_ON_KEY)).toBeNull();
});

it('a forced sign-out (401) deletes nothing: the next account check does', async () => {
  await expireSession();
  expect(clear).not.toHaveBeenCalled();
});

it('an account switch deletes files and rows: a silent wipe, and "discard"', async () => {
  Storage.setItemSync(USER_ID_KEY, 'account-a');
  addRow();
  const guard = createAccountGuard(db);
  await expect(guard.check('account-b')).resolves.toEqual({ ok: true });
  expect(clear).toHaveBeenCalledTimes(1);
  expect(db.select().from(bodyPhotos).all()).toEqual([]);

  clear.mockClear();
  addRow();
  await guard.discard('account-c');
  expect(clear).toHaveBeenCalledTimes(1);
  expect(db.select().from(bodyPhotos).all()).toEqual([]);
});

it('an account wipe (server switch, account delete) deletes files and rows', () => {
  addRow();
  wipeLocal(db);
  expect(clear).toHaveBeenCalled();
  expect(db.select().from(bodyPhotos).all()).toEqual([]);
});
