/**
 * The app's User-Agent (docs/contracts/auth-endpoints.md, Phase 4 › Sessions):
 * `Nokaru/<version> (Android <release>; <model>)`, on every request the app makes: apiFetch,
 * every auth-client call, and the developer health check.
 */
import * as SecureStore from 'expo-secure-store';

import { apiFetch } from '@/api/client';
import { buildUserAgent, userAgent } from '@/api/userAgent';
import { requestCode, requestReset, resendVerification, signIn, signOut, signUp, toAuthError, verifyEmail } from '@/auth/client';
import { testConnection } from '@/features/settings/serverSwitch';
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

// The server's own parser (server/src/lib/device-label.ts): what the app sends must match it.
const SERVER_APP_UA = /^Nokaru\/([0-9A-Za-z.+-]{1,20}) \(Android ([0-9.]{1,10}); ([^)]{1,40})\)/;

describe('buildUserAgent', () => {
  it('uses the installed version, the Android release and the model', () => {
    const ua = buildUserAgent({ nativeApplicationVersion: '1.2.0' }, { constants: { Release: '16', Model: 'SM-F966' } }, '9.9.9');
    expect(ua).toBe('Nokaru/1.2.0 (Android 16; SM-F966)');
    expect(SERVER_APP_UA.exec(ua)?.slice(1)).toEqual(['1.2.0', '16', 'SM-F966']);
  });

  it('falls back to the app.config version when native info is missing', () => {
    expect(buildUserAgent({ nativeApplicationVersion: null }, { constants: { Release: '15', Model: 'Pixel 9' } }, '0.4.1')).toBe(
      'Nokaru/0.4.1 (Android 15; Pixel 9)',
    );
  });

  it('never breaks the header: odd characters are dropped, parts are capped, blanks are filled', () => {
    const ua = buildUserAgent(
      { nativeApplicationVersion: '1.0.0 (beta)\n' },
      { constants: { Release: '16 QPR1', Model: 'Phone (Pro); “Ünïcode”\r\nX-Evil: 1 and a very long model name indeed, more than forty' } },
      undefined,
    );
    expect(ua).toMatch(/^[\x20-\x7e]+$/);
    const m = SERVER_APP_UA.exec(ua);
    expect(m).not.toBeNull();
    expect(m![1]).toBe('1.0.0beta');
    expect(m![2]).toBe('16');
    expect(m![3].length).toBeLessThanOrEqual(40);
    expect(m![3]).not.toMatch(/[();\r\n]/);
    expect(buildUserAgent({ nativeApplicationVersion: null }, {}, undefined)).toBe('Nokaru/0 (Android 0; unknown)');
  });

  it('userAgent() is the same string every time', () => {
    expect(userAgent()).toBe(userAgent());
    expect(userAgent()).toMatch(SERVER_APP_UA);
  });
});

describe('the User-Agent is on every request', () => {
  const seen: { path: string; ua: string | null }[] = [];
  beforeEach(() => {
    seen.length = 0;
    secure.__store.clear();
    secure.__store.set('auth.token', 'tok_test');
    setServerUrl('http://localhost:1337');
    (globalThis as { fetch: unknown }).fetch = jest.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(typeof input === 'string' ? input : input.toString());
      seen.push({ path: url.pathname, ua: new Headers(init.headers).get('user-agent') });
      if (url.pathname === '/api/health') return new Response(JSON.stringify({ ok: true, strapiVersion: '5.9.0' }), { status: 200 });
      if (url.pathname === '/api/me') return new Response(JSON.stringify({ user: { documentId: 'sam1', name: null, email: 'sam@example.com' }, role: 'Pending', profile: null }), { status: 200 });
      return new Response(JSON.stringify({ status: true }), { status: 200, headers: { 'content-type': 'application/json' } });
    });
  });

  it('apiFetch, every auth-client call and the health check', async () => {
    await apiFetch('/api/me/sessions');
    await apiFetch('/api/recipes', { auth: false });
    await signUp({ name: 'Sam Example', email: 'sam@example.com', password: 'correct horse battery' });
    await signIn('sam@example.com', 'correct horse battery');
    await requestCode('sam@example.com');
    await resendVerification('sam@example.com');
    await requestReset('sam@example.com');
    await verifyEmail('t.o.k');
    await signOut();
    await testConnection('https://api.nokaru.app');
    const paths = seen.map((s) => s.path);
    for (const p of [
      '/api/me/sessions',
      '/api/recipes',
      '/api/auth/sign-up/email',
      '/api/auth/sign-in/email',
      '/api/auth/email-otp/send-verification-otp',
      '/api/auth/send-verification-email',
      '/api/auth/request-password-reset',
      '/api/auth/verify-email',
      '/api/auth/sign-out',
      '/api/health',
    ]) {
      expect(paths).toContain(p);
    }
    for (const s of seen) expect(`${s.path}: ${s.ua}`).toBe(`${s.path}: ${userAgent()}`);
  });
});

describe('security error codes in the auth client', () => {
  it('maps PASSWORD_SIGN_IN_REQUIRED, TWO_FACTOR_REQUIRED and 429 TOO_MANY_ATTEMPTS', () => {
    expect(toAuthError({ status: 403, code: 'PASSWORD_SIGN_IN_REQUIRED' }, { signIn: true }).kind).toBe('passwordSignInRequired');
    expect(toAuthError({ status: 403, code: 'TWO_FACTOR_REQUIRED' }).kind).toBe('twoFactorRequired');
    expect(toAuthError({ status: 429, code: 'TOO_MANY_ATTEMPTS' }).kind).toBe('tryLater');
    // Other limits keep their message
    expect(toAuthError({ status: 429 }).kind).toBe('rateLimited');
    expect(toAuthError({ status: 429, code: 'TOO_MANY_ATTEMPTS', retryAfterS: 90 }).retryAfterS).toBe(90);
  });

  it('a 429 from the auth client carries the server’s X-Retry-After', async () => {
    (globalThis as { fetch: unknown }).fetch = jest.fn(
      async () =>
        new Response(JSON.stringify({ code: 'TOO_MANY_REQUESTS', message: 'slow down' }), {
          status: 429,
          headers: { 'content-type': 'application/json', 'X-Retry-After': '120' },
        }),
    );
    // The email-send limit (TOO_MANY_REQUESTS) has its own kind and the contract's wording
    await expect(requestCode('sam@example.com')).rejects.toMatchObject({ kind: 'tooManyEmails', retryAfterS: 120 });
  });
});
