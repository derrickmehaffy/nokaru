/**
 * Sign-out closes the open live gym session first (mcp-live-gym.md §4): the pending voice commands
 * are refused and the snapshot's DELETE goes before the server sign-out, while the token works. A
 * failing or slow DELETE never stops the sign-out, and a 401 on it never runs the forced path (no
 * "your photos were removed" notice on a sign-out the user chose: App 2's rule).
 */
import * as SecureStore from 'expo-secure-store';
import Storage from 'expo-sqlite/kv-store';

import { AUTH_TOKEN_KEY, onUnauthorized, resetUnauthorized } from '@/api/client';
import { signOut } from '@/auth/client';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { DRAFT_KEY, saveDraft } from '@/features/gym/draft';
import { LIVE_OUTBOX_KEY, liveFlushing } from '@/features/gym/live/outbox';
import { resetLiveState } from '@/features/gym/live/session';
import { liveDraft, SESSION, uuid } from '@/features/gym/live/testing';
import { PHOTOS_REMOVED_KEY, setPhotosOn } from '@/features/progress/body/photos/files';
import { setServerUrl } from '@/state/serverUrl';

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

/** What the server answers each live call with; the sign-out itself is always fine. */
let deleteAnswer: () => Promise<Response>;
let calls: string[];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
  calls = [];
  mockNames.length = 0;
  secure.__store.clear();
  secure.__store.set(AUTH_TOKEN_KEY, 'test-token');
  setServerUrl('http://localhost:1337');
  resetUnauthorized();
  resetLiveState();
  useAppConfig.setState({ liveCommands: true });
  Storage.removeItemSync(PHOTOS_REMOVED_KEY);
  saveDraft({ ...liveDraft(), live: { version: 2 } });
  deleteAnswer = async () => new Response(null, { status: 204 });
  (globalThis as { fetch: unknown }).fetch = jest.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const path = new URL(url).pathname;
    calls.push(`${method} ${path}`);
    if (path === '/api/me/live-commands') return json({ commands: [{ clientId: uuid(1) }] });
    if (path.startsWith('/api/me/live-commands/')) return json({ clientId: uuid(1), status: 'refused', refusal: 'session_closed' });
    if (path === '/api/me/live-session') return deleteAnswer();
    return json({ success: true });
  });
});
afterEach(() => {
  useAppConfig.setState({ liveCommands: false });
  Storage.removeItemSync(DRAFT_KEY);
  Storage.removeItemSync(LIVE_OUTBOX_KEY);
});

const signOutIndex = () => calls.findIndex((c) => c.endsWith('/sign-out'));

it("refuses the session's pending commands and DELETEs its snapshot before the server sign-out", async () => {
  await signOut();
  const del = calls.indexOf('DELETE /api/me/live-session');
  expect(calls.indexOf(`POST /api/me/live-commands/${uuid(1)}/result`)).toBeGreaterThanOrEqual(0);
  expect(del).toBeGreaterThanOrEqual(0);
  expect(signOutIndex()).toBeGreaterThan(del);
  const url = ((globalThis as unknown as { fetch: jest.Mock }).fetch.mock.calls as [string][]).find(([u]) => u.includes('/api/me/live-session'))![0];
  expect(new URL(url).searchParams.get('session')).toBe(SESSION);
  expect(secure.__store.has(AUTH_TOKEN_KEY)).toBe(false);
});

it('a failing DELETE still signs out, and nothing is left queued for the next account', async () => {
  deleteAnswer = async () => new Response(null, { status: 503 });
  await signOut();
  expect(signOutIndex()).toBeGreaterThanOrEqual(0);
  expect(secure.__store.has(AUTH_TOKEN_KEY)).toBe(false);
  expect(Storage.getItemSync(LIVE_OUTBOX_KEY)).toBeNull();
});


it("a chosen sign-out with photos and a 401 on the live DELETE leaves no 'photos removed' notice (App 2)", async () => {
  setPhotosOn(true);
  mockNames.push(`${'a'.repeat(32)}.jpg`);
  deleteAnswer = async () => json({ error: { status: 401 } }, 401);
  // The app's 401 handling (auth/gate.tsx: expireSession) never hears it (QA 1 on #562)
  const unauthorized = jest.fn();
  const off = onUnauthorized(unauthorized);
  try {
    await signOut();
  } finally {
    off();
  }
  expect(unauthorized).not.toHaveBeenCalled();
  expect(calls).toContain('DELETE /api/me/live-session');
  expect(Storage.getItemSync(PHOTOS_REMOVED_KEY)).toBeNull();
  expect(secure.__store.has(AUTH_TOKEN_KEY)).toBe(false);
});

it('the flag off: no live call at all', async () => {
  useAppConfig.setState({ liveCommands: false });
  await signOut();
  expect(calls.filter((c) => c.includes('/api/me/live'))).toEqual([]);
});

it('a slow DELETE still signs out (capped)', async () => {
  // The DELETE hangs until the test ends it: then the request fails as a dropped connection, so
  // apiFetch clears its own timeout and nothing outlives the test.
  const hung = new AbortController();
  deleteAnswer = () => new Promise<Response>((_, reject) => hung.signal.addEventListener('abort', () => reject(new TypeError('Network request failed'))));
  try {
    const started = Date.now();
    await signOut();
    expect(Date.now() - started).toBeLessThan(8_000);
    expect(signOutIndex()).toBeGreaterThanOrEqual(0);
    expect(secure.__store.has(AUTH_TOKEN_KEY)).toBe(false);
  } finally {
    hung.abort();
    await liveFlushing();
  }
}, 15_000);
