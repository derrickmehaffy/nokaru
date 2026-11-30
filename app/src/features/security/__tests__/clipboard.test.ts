/**
 * SEC-060: a copied secret is cleared from the clipboard about a minute later, but only while the
 * clipboard still holds exactly that copy. Kept with the sensitive flag; only a hash is kept.
 */
import { createHash } from 'crypto';
import * as Clipboard from 'expo-clipboard';
import * as Crypto from 'expo-crypto';
import { AppState } from 'react-native';

import { cancelClipboardClear, CLIPBOARD_CLEAR_MS, copySensitive } from '../clipboard';

let mockBoard = '';
jest.mock('expo-clipboard', () => ({
  setStringAsync: jest.fn(async (text: string) => {
    mockBoard = text;
    return true;
  }),
  getStringAsync: jest.fn(async () => mockBoard),
}));
jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  digestStringAsync: jest.fn(async (_alg: string, text: string) =>
    jest.requireActual<typeof import('crypto')>('crypto').createHash('sha256').update(text).digest('hex'),
  ),
}));

const set = Clipboard.setStringAsync as jest.Mock;
const digest = Crypto.digestStringAsync as jest.Mock;
const SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

/** Runs the timers up to `ms` and lets the clipboard's promises settle. */
async function advance(ms: number) {
  await jest.advanceTimersByTimeAsync(ms);
}

const setAppState = (s: string) => ((AppState as { currentState: string }).currentState = s);
beforeEach(() => {
  jest.useFakeTimers();
  mockBoard = '';
  set.mockClear();
  digest.mockClear();
  (Clipboard.getStringAsync as jest.Mock).mockClear();
  setAppState('active');
});
afterEach(() => {
  cancelClipboardClear();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it('copies with the sensitive flag', async () => {
  await expect(copySensitive(SECRET)).resolves.toBe(true);
  expect(set).toHaveBeenCalledWith(SECRET, { android: { isSensitive: true }, ios: { localOnly: true } });
  expect(mockBoard).toBe(SECRET);
});

it('clears the clipboard after about a minute when it still holds our copy', async () => {
  await copySensitive(SECRET);
  await advance(CLIPBOARD_CLEAR_MS - 1000);
  expect(mockBoard).toBe(SECRET);
  await advance(1000);
  expect(mockBoard).toBe('');
  expect(set).toHaveBeenLastCalledWith('');
});

it('leaves the clipboard alone when the user copied something else meanwhile', async () => {
  await copySensitive(SECRET);
  mockBoard = 'a shopping list';
  await advance(CLIPBOARD_CLEAR_MS);
  expect(mockBoard).toBe('a shopping list');
  expect(set).toHaveBeenCalledTimes(1);
});

it('compares hashes: only the SHA-256 of the copy is kept, never the text', async () => {
  await copySensitive(SECRET);
  expect(digest).toHaveBeenCalledWith('SHA-256', SECRET);
  digest.mockClear();
  await advance(CLIPBOARD_CLEAR_MS);
  // The clipboard's content is hashed to compare, and matches the copy's hash
  expect(digest).toHaveBeenCalledWith('SHA-256', SECRET);
  expect(await digest.mock.results[0].value).toBe(sha(SECRET));
});

it('a newer copy replaces the older check; the minute counts from the newest', async () => {
  await copySensitive(SECRET);
  await advance(30_000);
  await copySensitive('code-one\ncode-two');
  await advance(30_000);
  expect(mockBoard).toBe('code-one\ncode-two');
  await advance(30_000);
  expect(mockBoard).toBe('');
});

it('in the background when the minute is up: checks when the app is in front again', async () => {
  const listeners: ((s: string) => void)[] = [];
  const remove = jest.fn();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, l) => {
    listeners.push(l as (s: string) => void);
    return { remove } as unknown as ReturnType<typeof AppState.addEventListener>;
  });
  await copySensitive(SECRET);
  setAppState('background');
  await advance(CLIPBOARD_CLEAR_MS);
  // Not read from the background
  expect(Clipboard.getStringAsync).not.toHaveBeenCalled();
  expect(mockBoard).toBe(SECRET);
  setAppState('active');
  listeners.forEach((l) => l('active'));
  await advance(0);
  expect(mockBoard).toBe('');
  expect(remove).toHaveBeenCalled();
});

it('a copy that failed schedules nothing', async () => {
  set.mockResolvedValueOnce(false);
  await expect(copySensitive(SECRET)).resolves.toBe(false);
  await advance(CLIPBOARD_CLEAR_MS);
  expect(Clipboard.getStringAsync).not.toHaveBeenCalled();
});
