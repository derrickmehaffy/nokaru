/**
 * The widget token is rotated, and the widget redrawn signed out, on every way the account leaves
 * the phone: sign-out (button and forced), account delete, server switch, and the account guard's
 * wipe. Each test goes through the real path.
 */
import * as SecureStore from 'expo-secure-store';
import Storage from 'expo-sqlite/kv-store';

import { AUTH_TOKEN_KEY, resetUnauthorized } from '@/api/client';
import { createAccountGuard, USER_ID_KEY } from '@/auth/accountGuard';
import { signOut } from '@/auth/client';
import { expireSession } from '@/auth/state';
import { createDb, type Db } from '@/data/db';
import { deleteAccount } from '@/features/settings/deleteAccount';
import { switchServer } from '@/features/settings/serverSwitch';
import { setServerUrl } from '@/state/serverUrl';

import { installWidgetSync, readWidgetMode, redrawIfColoursChanged, setWidgetMode, updateQuickLogWidget, WIDGET_MODE_KEY, widgetModeFor } from '../store';
import { ensureWidgetToken, readWidgetToken } from '../token';

jest.mock('expo-crypto', () => ({
  getRandomBytes: (n: number) => new Uint8Array(jest.requireActual<typeof import('crypto')>('crypto').randomBytes(n)),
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
const mockUpdate = jest.fn(async () => undefined);
jest.mock('react-native-android-widget', () => ({
  ...jest.requireActual<object>('react-native-android-widget'),
  requestWidgetUpdate: () => mockUpdate(),
}));
const secure = SecureStore as unknown as { __store: Map<string, string> };

let db: Db;
let before: string;
beforeEach(() => {
  db = createDb('memory');
  secure.__store.clear();
  secure.__store.set(AUTH_TOKEN_KEY, 'test-token');
  setServerUrl('http://localhost:1337');
  resetUnauthorized();
  (globalThis as { fetch: unknown }).fetch = jest.fn(async () => new Response(null, { status: 204 }));
  Storage.setItemSync(WIDGET_MODE_KEY, 'ready');
  before = ensureWidgetToken()!;
  mockUpdate.mockClear();
});

const expectRotatedAndSignedOut = () => {
  const after = readWidgetToken();
  expect(after).toMatch(/^[0-9a-f]{64}$/);
  expect(after).not.toBe(before);
  expect(readWidgetMode()).toBe('signedOut');
  expect(mockUpdate).toHaveBeenCalled();
};

it('the Sign out button', async () => {
  await signOut();
  expectRotatedAndSignedOut();
});

it('a forced sign-out (401)', async () => {
  await expireSession();
  expectRotatedAndSignedOut();
});

it('account delete', async () => {
  await expect(deleteAccount(db, 'correct horse')).resolves.toBe('deleted');
  expectRotatedAndSignedOut();
});

it('a server switch', async () => {
  const res = await switchServer(db, 'http://10.0.2.2:1337', { allowHttp: true, discard: true });
  expect(res.ok).toBe(true);
  expectRotatedAndSignedOut();
});

it("the account guard's wipe (another account signs in)", async () => {
  Storage.setItemSync(USER_ID_KEY, 'account-a');
  await expect(createAccountGuard(db).check('account-b')).resolves.toEqual({ ok: true });
  expectRotatedAndSignedOut();
});

describe('the widget follows the auth status', () => {
  it('member → ready; every other settled status → signed out; loading keeps what is stored', () => {
    expect(widgetModeFor('member')).toBe('ready');
    for (const s of ['signedOut', 'pending', 'needsSetup', 'unreachable', 'accountSwitch'] as const) {
      expect(widgetModeFor(s)).toBe('signedOut');
    }
    expect(widgetModeFor('loading')).toBeNull();
  });

  it('redraws only when the mode changes', () => {
    let listener: ((s: Parameters<typeof widgetModeFor>[0]) => void) | null = null;
    const off = jest.fn();
    const unsubscribe = installWidgetSync((l) => ((listener = l), off), 'loading');
    expect(mockUpdate).not.toHaveBeenCalled();
    listener!('member');
    expect(mockUpdate).not.toHaveBeenCalled(); // already ready
    // Each change redraws both widgets: quick log and left today (#1022)
    listener!('needsSetup');
    expect(readWidgetMode()).toBe('signedOut');
    expect(mockUpdate).toHaveBeenCalledTimes(2);
    listener!('member');
    expect(readWidgetMode()).toBe('ready');
    expect(mockUpdate).toHaveBeenCalledTimes(4);
    unsubscribe();
    expect(off).toHaveBeenCalled();
  });

  it('on resume, redraws only when the system colours changed since the last draw (#1020)', async () => {
    mockUpdate.mockClear();
    await updateQuickLogWidget();
    expect(mockUpdate).toHaveBeenCalledTimes(1);
    // Same colours (no system palette here: the app's): nothing to redraw
    redrawIfColoursChanged();
    expect(mockUpdate).toHaveBeenCalledTimes(1);
  });

  it('the store holds only the mode and a random token: nothing about the account', () => {
    setWidgetMode('ready');
    const keys = ['widget.mode', 'widget.token'];
    expect(Storage.getItemSync('widget.mode')).toBe('ready');
    for (const k of keys) expect(Storage.getItemSync(k) ?? '').not.toMatch(/@|prof|account/);
  });
});
