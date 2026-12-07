/**
 * Progress photos never outlive the account on this phone (P10 PR B, Security S5). Each test goes
 * through a real path and fails if its photo deletion is removed:
 * - the Sign out button (signOut): the files are deleted and photos are off again;
 * - an account switch (the account guard's wipe, silent or "discard"): files and rows;
 * - an account wipe (wipeLocal: server switch, account delete): files and rows.
 * The PM's final rule on #475 (with Security):
 * - two-step now required (a 403) keeps them: the same person signs back in;
 * - any 401 deletes them (it can't tell an expired session from a revoke, the lost-phone case), and
 *   so does a reset password (every session ends); the sign-in screen then says they were removed;
 * - a different account gets the account-switch sheet whenever photos exist, even with nothing
 *   unsynced, and nothing is wiped until it's confirmed.
 */
import * as SecureStore from 'expo-secure-store';
import Storage from 'expo-sqlite/kv-store';

import { AUTH_TOKEN_KEY, resetUnauthorized } from '@/api/client';
import { createAccountGuard, USER_ID_KEY } from '@/auth/accountGuard';
import { resetPassword, signOut } from '@/auth/client';
import { clearLocalSession, expireSession } from '@/auth/state';
import { RECOVERY_KEY } from '@/features/health/recovery/store';
import { createDb, type Db } from '@/data/db';
import { PHOTOS_ON_KEY, PHOTOS_REMOVED_KEY, setPhotosOn } from '@/features/progress/body/photos/files';
import { bodyPhotos } from '@/features/progress/body/photos/schema';
import { wipeLocal } from '@/features/settings/serverSwitch';
import { setServerUrl } from '@/state/serverUrl';
import BodyCamera from '../../../modules/nokaru-body-camera';

const mockNames: string[] = [];
jest.mock('../../../modules/nokaru-body-camera', () => ({
  __esModule: true,
  default: { photosUri: () => 'file:///nb/body', keep: jest.fn(), remove: jest.fn(), names: jest.fn(() => [...mockNames]), clear: jest.fn(() => (mockNames.length = 0)) },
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
  mockNames.length = 0;
  db = createDb('memory');
  secure.__store.clear();
  secure.__store.set(AUTH_TOKEN_KEY, 'test-token');
  setServerUrl('http://localhost:1337');
  resetUnauthorized();
  setPhotosOn(true);
  (globalThis as { fetch: unknown }).fetch = jest.fn(async () => new Response(null, { status: 204 }));
});

it('the Sign out button deletes the photos and turns them off, with no "removed" notice (it warned first)', async () => {
  mockNames.push(`${'a'.repeat(32)}.jpg`);
  Storage.removeItemSync(PHOTOS_REMOVED_KEY);
  await signOut();
  expect(clear).toHaveBeenCalled();
  expect(mockNames).toEqual([]);
  expect(Storage.getItemSync(PHOTOS_ON_KEY)).toBeNull();
  expect(Storage.getItemSync(PHOTOS_REMOVED_KEY)).toBeNull();
});

describe('forced sign-outs', () => {
  beforeEach(() => {
    mockNames.push(`${'a'.repeat(32)}.jpg`);
    Storage.removeItemSync(PHOTOS_REMOVED_KEY);
    // The recovery hint's nights (P11) follow the photo rule (PM, #493)
    Storage.setItemSync(RECOVERY_KEY, JSON.stringify({ on: true, nights: [{ localDate: '2026-12-01', restingBpm: 50, hrvLn: 4 }] }));
  });

  it('two-step now required (the gate signs out with that notice) keeps them', async () => {
    await signOut('twoFactorRequired');
    expect(clear).not.toHaveBeenCalled();
    expect(Storage.getItemSync(PHOTOS_ON_KEY)).toBe('1');
    expect(Storage.getItemSync(PHOTOS_REMOVED_KEY)).toBeNull();
    // Unlike photos, the recovery nights go: this sign-out forgets the Health Connect connection
    // (as every signOut does), and they're rebuilt from Health Connect when it's connected again
    expect(Storage.getItemSync(RECOVERY_KEY)).toBeNull();
    const fs = jest.requireActual<typeof import('fs')>('fs');
    expect(fs.readFileSync(require.resolve('@/auth/gate'), 'utf8')).toMatch(/onTwoFactorRequired\(\(\) => void signOut\('twoFactorRequired'\)\)/);
  });

  it('a 401 (expired, or revoked on another device or by the server) deletes them and leaves the sign-in notice', async () => {
    await expireSession();
    expect(clear).toHaveBeenCalledTimes(1);
    expect(Storage.getItemSync(PHOTOS_ON_KEY)).toBeNull();
    expect(Storage.getItemSync(PHOTOS_REMOVED_KEY)).toBe('1');
    expect(Storage.getItemSync(RECOVERY_KEY)).toBeNull();
  });

  it('a reset password (every session ends) deletes them and leaves the notice', async () => {
    await resetPassword('reset-token', 'a-new-long-password');
    expect(clear).toHaveBeenCalledTimes(1);
    expect(Storage.getItemSync(PHOTOS_REMOVED_KEY)).toBe('1');
    expect(Storage.getItemSync(RECOVERY_KEY)).toBeNull();
  });

  it('a failed local account check (fail closed) deletes them too: every forced sign-out but two-step', async () => {
    await clearLocalSession('guardError');
    expect(clear).toHaveBeenCalledTimes(1);
    expect(Storage.getItemSync(PHOTOS_REMOVED_KEY)).toBe('1');
    expect(Storage.getItemSync(RECOVERY_KEY)).toBeNull();
  });

  it('two-step required through clearLocalSession too (account delete needing two-step) keeps them', async () => {
    await clearLocalSession('twoFactorRequired');
    expect(clear).not.toHaveBeenCalled();
    expect(Storage.getItemSync(RECOVERY_KEY)).not.toBeNull();
  });

  it('a 401 with no photos on the phone leaves no notice', async () => {
    mockNames.length = 0;
    await expireSession();
    expect(Storage.getItemSync(PHOTOS_REMOVED_KEY)).toBeNull();
  });
});

it('two-step required, then a different account with nothing unsynced: the switch sheet, and the photos go only on Discard', async () => {
  Storage.setItemSync(USER_ID_KEY, 'account-a');
  addRow();
  mockNames.push(`${'a'.repeat(32)}.jpg`);
  await signOut('twoFactorRequired');
  expect(clear).not.toHaveBeenCalled();
  const guard = createAccountGuard(db);
  // Nothing unsynced, but photos on the phone: never a silent wipe
  await expect(guard.check('account-b')).resolves.toEqual({ ok: false, reason: 'otherAccount', pending: 0 });
  expect(clear).not.toHaveBeenCalled();
  expect(db.select().from(bodyPhotos).all()).toHaveLength(1);
  expect(Storage.getItemSync(USER_ID_KEY)).toBe('account-a');
  await guard.discard('account-b');
  expect(clear).toHaveBeenCalled();
  expect(db.select().from(bodyPhotos).all()).toEqual([]);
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
