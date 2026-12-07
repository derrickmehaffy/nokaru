/**
 * /api/me carries the push-up rung (profile.md `pushupRung`): with the app-config flag, refreshAuth
 * puts the server's rung on the phone (QA 1 on #699, M14).
 */
import * as SecureStore from 'expo-secure-store';
import Storage from 'expo-sqlite/kv-store';

import { refreshAuth, useAuth } from '@/auth/state';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { loadRung, PUSHUP_RUNG_KEY, saveRung } from '@/features/gym/pushupLadder';
import { RUNG_BY_CLAUDE_KEY, RUNG_SEEDED_KEY, rungByClaude } from '@/features/gym/rungSync';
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

let profile: Record<string, unknown>;
beforeEach(() => {
  for (const k of [PUSHUP_RUNG_KEY, RUNG_SEEDED_KEY, RUNG_BY_CLAUDE_KEY, 'auth.me']) Storage.removeItemSync(k);
  secure.__store.clear();
  secure.__store.set('auth.token', 'test-token');
  setServerUrl('https://api.example.test');
  useAuth.getState().reset();
  profile = { timezone: 'UTC' };
  (globalThis as { fetch: unknown }).fetch = jest.fn(async (input: RequestInfo | URL) => {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    if (url.pathname === '/api/me') {
      return new Response(JSON.stringify({ user: { documentId: 'u1', name: 'Sam Example', email: 'sam@example.com' }, role: 'Member', profile }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } });
  });
});
afterEach(() => useAppConfig.setState({ pushupRung: false }));

it("with the flag, the server's rung and marker from /api/me reach the phone", async () => {
  useAppConfig.setState({ pushupRung: true });
  Storage.setItemSync(RUNG_SEEDED_KEY, '1');
  saveRung('counter');
  profile = { timezone: 'UTC', pushupRung: 'bench', pushupRungBy: 'mcp' };
  expect(await refreshAuth()).toBe('member');
  expect(loadRung()).toBe('bench');
  expect(rungByClaude()).toBe(true);
});

it('without the flag, the phone keeps its own rung', async () => {
  Storage.setItemSync(RUNG_SEEDED_KEY, '1');
  saveRung('counter');
  profile = { timezone: 'UTC', pushupRung: 'bench', pushupRungBy: 'mcp' };
  expect(await refreshAuth()).toBe('member');
  expect(loadRung()).toBe('counter');
});
