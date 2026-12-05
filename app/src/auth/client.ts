/**
 * Auth client: Better Auth's React client (pinned to the server's 1.7.14)
 * against `<server>/api/auth`, with the Bearer token from SecureStore.
 * Shapes and codes follow docs/contracts/auth-endpoints.md.
 *
 * Every function throws AuthError on failure; screens branch on `kind`.
 * The Bearer token is sent only to /sign-out (the only session-bound route
 * the app calls here); sign-in, sign-up, verification, codes and reset go
 * without it.
 * React Native notes:
 *  - No cookies: the token comes from the `set-auth-token` response header and
 *    is stored as is; `credentials: 'omit'`.
 *  - Better Auth's default redirect fetch plugin (window.location) is disabled.
 *  - The emailOTP routes go through `$fetch` instead of importing
 *    `better-auth/client/plugins`, whose barrel pulls in every client plugin.
 *  - Requests go through `guardedFetch`: the URL guard, a timeout, and the same
 *    redirect refusal as apiFetch.
 */
import * as SecureStore from 'expo-secure-store';
import { createAuthClient } from 'better-auth/react';

import {
  AUTH_TOKEN_KEY,
  clampRetryAfter,
  reportTwoFactorRequired,
  REQUEST_TIMEOUT_MS,
  retryAfterOf,
  settledTokenSwap,
  TWO_FACTOR_REQUIRED,
} from '../api/client';
import { isAllowedServerUrl } from '../api/guardUrl';
import { userAgent } from '../api/userAgent';
import { resolveServerUrl } from '../state/serverUrl';
import { getMe } from './me';
import { clearHealthConnection } from '../features/health/healthState';
import { clearBodyPhotos } from '../features/progress/body/photos/files';
import { signOutLiveApi } from '../features/gym/live/api';
import { endLiveForSignOut } from '../features/gym/live/session';
import { afterSignIn, clearLocalSession, type AuthNotice, type AuthStatus } from './state';
import { challengeCookieOf, clearChallenge, setChallenge } from './twoStepChallenge';

export { getMe };

export type AuthErrorKind =
  | 'offline'
  | 'noServer'
  | 'invalidCredentials'
  | 'locked'
  | 'notVerified'
  | 'rateLimited'
  | 'invalidCode'
  | 'codeExpired'
  | 'tooManyAttempts'
  | 'invalidToken'
  | 'weakPassword'
  | 'passwordTooLong'
  | 'invalidInput'
  /** 403 PASSWORD_SIGN_IN_REQUIRED: an email-code sign-in for an account with two-step sign-in on. */
  | 'passwordSignInRequired'
  /** 403 TWO_FACTOR_REQUIRED: this session never passed the second step (the app signs out). */
  | 'twoFactorRequired'
  /** 429 TOO_MANY_ATTEMPTS: an hourly per-user limit; "try again later", never "a minute". */
  | 'tryLater'
  /** 429 TOO_MANY_REQUESTS: the per-address email-send limit (codes, links, reset, change of email). */
  | 'tooManyEmails'
  /** 400 INVALID_PASSWORD: the password given to confirm a security change didn't match. */
  | 'wrongPassword'
  /** A two-step code that didn't work: 401 INVALID_CODE / INVALID_BACKUP_CODE, 403 INVALID_CODE, 400 CODE_REQUIRED. */
  | 'wrongTwoStepCode'
  /** 429 ACCOUNT_TEMPORARILY_LOCKED: too many wrong two-step codes; paused for 15 minutes. */
  | 'twoStepLocked'
  /** The sign-in challenge is gone (expired after 10 minutes, or its tries used up): sign in again. */
  | 'challengeExpired'
  /** The cross-account check couldn't read local state (fail closed). */
  | 'localCheck'
  | 'server';

export class AuthError extends Error {
  readonly kind: AuthErrorKind;
  readonly status?: number;
  readonly code?: string;
  /** A 429's wait in seconds, when the server sent `Retry-After` / `X-Retry-After`. */
  readonly retryAfterS?: number;

  constructor(kind: AuthErrorKind, opts: { status?: number; code?: string; retryAfterS?: number } = {}) {
    super(`Auth error: ${kind}${opts.code ? ` (${opts.code})` : ''}`);
    this.name = 'AuthError';
    this.kind = kind;
    this.status = opts.status;
    this.code = opts.code;
    this.retryAfterS = opts.retryAfterS;
  }
}

interface FetchError {
  status: number;
  code?: string;
  retryAfterS?: number;
}

/**
 * Contract error codes → kinds. Branch on `code`, never on `message`.
 * For sign-in routes, any other 401/403 is "could not sign in" (the contract
 * says to treat unknown sign-in codes that way).
 */
/**
 * A wait the server put in the 429 body: `retryAfter` in seconds (the two-step lockout, PM ruling;
 * the header has none there). A positive finite number only, at most a day (SEC-060).
 */
export function bodyRetryAfterOf(body: unknown): number | undefined {
  const v = body && typeof body === 'object' ? (body as { retryAfter?: unknown }).retryAfter : undefined;
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? clampRetryAfter(v) : undefined;
}

export function toAuthError(err: FetchError, { signIn = false }: { signIn?: boolean } = {}): AuthError {
  const { status, code, retryAfterS } = err;
  const opts = { status, code, retryAfterS };
  if (status === 429) {
    if (code === 'TOO_MANY_ATTEMPTS') return new AuthError('tryLater', opts);
    if (code === 'TOO_MANY_REQUESTS') return new AuthError('tooManyEmails', opts);
    if (code === 'ACCOUNT_TEMPORARILY_LOCKED') return new AuthError('twoStepLocked', opts);
    return new AuthError('rateLimited', opts);
  }
  switch (code) {
    case 'INVALID_PASSWORD':
      return new AuthError('wrongPassword', opts);
    case 'INVALID_CODE':
    case 'INVALID_BACKUP_CODE':
    case 'CODE_REQUIRED':
      return new AuthError('wrongTwoStepCode', opts);
    case 'INVALID_TWO_FACTOR_COOKIE':
    case 'TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE':
      return new AuthError('challengeExpired', opts);
    case 'PASSWORD_SIGN_IN_REQUIRED':
      return new AuthError('passwordSignInRequired', opts);
    case TWO_FACTOR_REQUIRED:
      return new AuthError('twoFactorRequired', opts);
    case 'INVALID_EMAIL_OR_PASSWORD':
      return new AuthError('invalidCredentials', opts);
    case 'ACCOUNT_LOCKED':
      return new AuthError('locked', opts);
    case 'EMAIL_NOT_VERIFIED':
      return new AuthError('notVerified', opts);
    case 'INVALID_OTP':
      return new AuthError('invalidCode', opts);
    case 'OTP_EXPIRED':
      return new AuthError('codeExpired', opts);
    case 'TOO_MANY_ATTEMPTS':
      return new AuthError('tooManyAttempts', opts);
    case 'INVALID_TOKEN':
      return new AuthError('invalidToken', opts);
    case 'PASSWORD_TOO_LONG':
      return new AuthError('passwordTooLong', opts);
    case 'PASSWORD_TOO_SHORT':
    case 'PASSWORD_TOO_WEAK':
      return new AuthError('weakPassword', opts);
  }
  if (status === 401 || (signIn && status === 403)) return new AuthError('invalidCredentials', opts);
  if (status === 400) return new AuthError('invalidInput', opts);
  return new AuthError('server', opts);
}

function serverBase(): string {
  return resolveServerUrl();
}

export const originOf = (url: string) => /^(https?:\/\/[^/?#]+)/i.exec(url)?.[1].toLowerCase() ?? null;

/**
 * The wait of the last 429 guardedFetch saw (Better Auth's limiter sends `X-Retry-After`), read
 * once by call(). Better Auth's error object carries no headers, so it is handed over here.
 */
let lastRetryAfterS: number | undefined;

/** fetch for the auth client: timeout, offline → AuthError, and no redirects off the server. */
async function guardedFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const base = serverBase();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const callerSignal = init.signal;
  const onAbort = () => controller.abort();
  if (callerSignal?.aborted) controller.abort();
  else callerSignal?.addEventListener('abort', onAbort, { once: true });
  let res: Response;
  // The app's User-Agent on every auth call too (the session list labels devices by it).
  const headers = new Headers(init.headers);
  headers.set('User-Agent', userAgent());
  try {
    // Read fetch at call time (not captured at client creation).
    res = await globalThis.fetch(input, { ...init, headers, redirect: 'manual', signal: controller.signal });
  } catch {
    throw new AuthError('offline');
  } finally {
    clearTimeout(timer);
    callerSignal?.removeEventListener('abort', onAbort);
  }
  const redirected =
    (res.status >= 300 && res.status < 400) ||
    res.type === 'opaqueredirect' ||
    res.status === 0 ||
    (!!res.url && (originOf(res.url) !== originOf(base) || !isAllowedServerUrl(res.url)));
  if (redirected) throw new AuthError('server', { status: res.status });
  if (res.status === 429) lastRetryAfterS = retryAfterOf(res.headers);
  return res;
}

function makeClient(base: string) {
  return createAuthClient({
    baseURL: `${base}/api/auth`,
    disableDefaultFetchPlugins: true,
    fetchOptions: {
      credentials: 'omit',
      customFetchImpl: guardedFetch,
      onSuccess: async (ctx) => {
        // The header is the usable token; the body's `token` is the stored form (refused).
        const token = ctx.response.headers.get('set-auth-token');
        if (token) await SecureStore.setItemAsync(AUTH_TOKEN_KEY, token);
      },
    },
  });
}

type Client = ReturnType<typeof makeClient>;
let cached: { base: string; client: Client } | null = null;

/** The client for the configured server (rebuilt if the server URL changes). */
function authClient(): Client {
  const base = serverBase();
  if (!base || !isAllowedServerUrl(base)) throw new AuthError('noServer');
  if (cached?.base !== base) cached = { base, client: makeClient(base) };
  return cached.client;
}

type FetchResult<T> = { data: T | null; error: (FetchError & { message?: string }) | null };

/** A network failure or abort that escaped guardedFetch (which already maps its own). */
function isNetworkError(e: unknown): boolean {
  if (!(e instanceof Error)) return false;
  return e.name === 'AbortError' || (e instanceof TypeError && /network|fetch/i.test(e.message));
}

async function call<T>(
  fn: (c: Client) => Promise<FetchResult<T>>,
  opts: { signIn?: boolean } = {},
): Promise<T | null> {
  let res: FetchResult<T>;
  lastRetryAfterS = undefined;
  try {
    res = await fn(authClient());
  } catch (e) {
    if (e instanceof AuthError) throw e;
    if (isNetworkError(e)) throw new AuthError('offline');
    console.warn('auth: unexpected client error', e);
    throw e;
  }
  if (res.error) {
    const retryAfterS = res.error.status === 429 ? (bodyRetryAfterOf(res.error) ?? lastRetryAfterS) : undefined;
    lastRetryAfterS = undefined;
    // Under /api/auth the code is top-level: the gate signs out and shows sign-in with a note.
    if (res.error.code === TWO_FACTOR_REQUIRED) reportTwoFactorRequired();
    throw toAuthError({ ...res.error, retryAfterS }, opts);
  }
  return res.data;
}

/** The Bearer token goes only to routes that act on the current session (sign-out). */
const bearer = {
  type: 'Bearer' as const,
  token: async () => {
    // Never the old token of a swap in flight
    await settledTokenSwap();
    return (await SecureStore.getItemAsync(AUTH_TOKEN_KEY)) ?? undefined;
  },
};

/**
 * A plain call under /api/auth through guardedFetch (timeout, User-Agent, no redirects), for the
 * calls whose headers matter: the two-step challenge needs `Cookie` and `Origin` sent and the
 * challenge cookie read, and the token swaps read `set-auth-token` themselves. No cookie jar
 * (`credentials: 'omit'`); the answer's other cookies (`strapi.session_token`) are ignored.
 * Never logs a body or a header.
 */
export async function authRequest<T = unknown>(
  path: string,
  opts: {
    method?: 'GET' | 'POST';
    body?: Record<string, unknown>;
    token?: string | null;
    cookie?: string;
    origin?: string;
    signIn?: boolean;
  } = {},
): Promise<{ data: T; headers: Headers }> {
  const base = serverBase();
  if (!base || !isAllowedServerUrl(base)) throw new AuthError('noServer');
  const headers = new Headers({ Accept: 'application/json' });
  if (opts.body) headers.set('Content-Type', 'application/json');
  if (opts.token) headers.set('Authorization', `Bearer ${opts.token}`);
  if (opts.cookie) headers.set('Cookie', opts.cookie);
  if (opts.origin) headers.set('Origin', opts.origin);
  const res = await guardedFetch(`${base}/api/auth${path}`, {
    method: opts.method ?? 'POST',
    headers,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    credentials: 'omit',
  });
  let data: unknown = null;
  try {
    const text = await res.text();
    data = text ? JSON.parse(text) : null;
  } catch {
    if (res.ok) throw new AuthError('server', { status: res.status });
  }
  if (!res.ok) {
    const code = data && typeof (data as { code?: unknown }).code === 'string' ? (data as { code: string }).code : undefined;
    // Under /api/auth the code is top-level: the gate signs out and shows sign-in with a note.
    if (code === TWO_FACTOR_REQUIRED) reportTwoFactorRequired();
    throw toAuthError(
      { status: res.status, code, retryAfterS: res.status === 429 ? (bodyRetryAfterOf(data) ?? retryAfterOf(res.headers)) : undefined },
      { signIn: opts.signIn },
    );
  }
  return { data: data as T, headers: res.headers };
}

const post = <T>(path: string, body: Record<string, unknown>, opts: { withToken?: boolean; signIn?: boolean } = {}) =>
  call<T>(
    (c) =>
      c.$fetch(path, { method: 'POST', body, ...(opts.withToken ? { auth: bearer } : {}) }) as Promise<FetchResult<T>>,
    { signIn: opts.signIn },
  );

/**
 * Email + password. On success the token is stored and status follows /api/me.
 * For an account with two-step sign-in on, the answer is `{ twoFactorRedirect: true }` with no
 * token and a challenge cookie: that cookie is kept in memory only (twoStepChallenge.ts) and
 * 'twoStep' is returned, so the screen asks for the code.
 */
export async function signIn(email: string, password: string): Promise<AuthStatus | 'twoStep'> {
  clearChallenge();
  const { data, headers } = await authRequest<{ twoFactorRedirect?: unknown } | null>('/sign-in/email', {
    body: { email: email.trim(), password },
    signIn: true,
  });
  if (data?.twoFactorRedirect === true) {
    const cookie = challengeCookieOf(headers);
    if (!cookie) throw new AuthError('server');
    setChallenge(cookie, email.trim());
    return 'twoStep';
  }
  // The header is the usable token; the body's `token` is the stored form (refused).
  const token = headers.get('set-auth-token');
  if (token) await SecureStore.setItemAsync(AUTH_TOKEN_KEY, token);
  return afterSignIn();
}

/**
 * Always answers `{status:true}` (new or existing address; no enumeration).
 * Never read anything from the answer: show "Check your email".
 */
export async function signUp(input: { name: string; email: string; password: string }): Promise<void> {
  await call((c) => c.signUp.email({ name: input.name.trim(), email: input.email.trim(), password: input.password }));
}

/**
 * Verify the address from the emailed link. No `callbackURL` (the server would
 * answer 302). 200 does not sign anyone in; 401 INVALID_TOKEN → 'invalidToken'.
 */
export async function verifyEmail(token: string): Promise<void> {
  await call((c) => c.$fetch('/verify-email', { method: 'GET', query: { token } }) as Promise<FetchResult<unknown>>);
}

/** Resend the verification link. */
export async function resendVerification(email: string): Promise<void> {
  await post('/send-verification-email', { email: email.trim() });
}

/**
 * Best-effort server sign-out, then forget the token and role. Outbox ops are kept (E3 discards),
 * and so is the pending profile patch (PM ruling, deviating from plan L5): the account guard and
 * the server switch count it as one unsynced entry.
 */
export async function signOut(notice: AuthNotice = null): Promise<void> {
  // The Health Connect connection is this account's: the next account to sign in on this phone
  // starts "not connected" (QA privacy blocker on #89). Outbox and pending profile patch stay.
  clearHealthConnection();
  // Progress photos (P10 S5, PM's final rule on #475): a sign-out the user chooses deletes them,
  // after the warning with the count (Settings, Sessions, "Can't reach the server", the switch
  // sheet). The one forced sign-out with a notice here, two-step now required (a 403), keeps them:
  // the same person signs back in. A 401 (auth/state.ts expireSession) and a reset password delete
  // them (auth/state.ts clearLocalSession).
  if (notice == null) clearBodyPhotos();
  // (The reminders are cleared by clearLocalSession below, as on every sign-out, forced ones too)
  // Live gym logging (mcp-live-gym.md §4): the open session's voice commands are refused and its
  // snapshot goes, while the token still works. After the photos (App 2): a 401 here must never
  // run the forced path while photos exist. Capped inside, and never throws or blocks sign-out.
  try {
    await endLiveForSignOut(signOutLiveApi);
  } catch {
    // Signing out is what matters.
  }
  try {
    await post('/sign-out', {}, { withToken: true });
  } catch {
    // Offline or already invalid: signing out locally is what matters.
  }
  await clearLocalSession(notice);
}

/** Send a 6-digit sign-in code. Answers the same for unknown addresses. */
export async function requestCode(email: string): Promise<void> {
  await post('/email-otp/send-verification-otp', { email: email.trim(), type: 'sign-in' });
}

export async function signInWithCode(email: string, otp: string): Promise<AuthStatus> {
  await post('/sign-in/email-otp', { email: email.trim(), otp }, { signIn: true });
  return afterSignIn();
}

/** Ask for a reset link. No `redirectTo`: a custom scheme is refused with 403 (the App Links of C2 are a separate flow). */
export async function requestReset(email: string): Promise<void> {
  await post('/request-password-reset', { email: email.trim() });
}

/** Set a new password. The server signs out every session, so this device signs in again. */
export async function resetPassword(token: string, newPassword: string): Promise<void> {
  await post('/reset-password', { token, newPassword });
  // Every session ends with it, as a revoke does: progress photos go too (clearLocalSession)
  await clearLocalSession('passwordChanged');
}
