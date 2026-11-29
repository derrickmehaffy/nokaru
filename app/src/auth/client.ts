/**
 * Auth client: Better Auth's React client (pinned to the server's 1.7.14)
 * against `<server>/api/auth`, with the Bearer token from SecureStore.
 * Shapes and codes follow docs/contracts/auth-endpoints.md.
 *
 * Every function throws AuthError on failure; screens branch on `kind`.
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

import { AUTH_TOKEN_KEY, REQUEST_TIMEOUT_MS } from '../api/client';
import { isAllowedServerUrl } from '../api/guardUrl';
import { getServerUrl } from '../state/serverUrl';
import { getMe } from './me';
import { afterSignIn, clearLocalSession, type AuthStatus } from './state';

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
  | 'invalidInput'
  | 'server';

export class AuthError extends Error {
  readonly kind: AuthErrorKind;
  readonly status?: number;
  readonly code?: string;

  constructor(kind: AuthErrorKind, opts: { status?: number; code?: string } = {}) {
    super(`Auth error: ${kind}${opts.code ? ` (${opts.code})` : ''}`);
    this.name = 'AuthError';
    this.kind = kind;
    this.status = opts.status;
    this.code = opts.code;
  }
}

interface FetchError {
  status: number;
  code?: string;
}

/** Contract error codes → kinds. Branch on `code`, never on `message`. */
export function toAuthError(err: FetchError): AuthError {
  const { status, code } = err;
  const opts = { status, code };
  if (status === 429) return new AuthError('rateLimited', opts);
  switch (code) {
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
    case 'PASSWORD_TOO_SHORT':
    case 'PASSWORD_TOO_LONG':
    case 'PASSWORD_TOO_WEAK':
      return new AuthError('weakPassword', opts);
  }
  if (status === 401) return new AuthError('invalidCredentials', opts);
  if (status === 400) return new AuthError('invalidInput', opts);
  return new AuthError('server', opts);
}

function serverBase(): string {
  return (getServerUrl() ?? process.env.EXPO_PUBLIC_SERVER_URL ?? '').trim().replace(/\/+$/, '');
}

const originOf = (url: string) => /^(https?:\/\/[^/?#]+)/i.exec(url)?.[1].toLowerCase() ?? null;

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
  try {
    // Read fetch at call time (not captured at client creation).
    res = await globalThis.fetch(input, { ...init, redirect: 'manual', signal: controller.signal });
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
  return res;
}

function makeClient(base: string) {
  return createAuthClient({
    baseURL: `${base}/api/auth`,
    disableDefaultFetchPlugins: true,
    fetchOptions: {
      credentials: 'omit',
      customFetchImpl: guardedFetch,
      auth: { type: 'Bearer', token: async () => (await SecureStore.getItemAsync(AUTH_TOKEN_KEY)) ?? undefined },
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

async function call<T>(fn: (c: Client) => Promise<FetchResult<T>>): Promise<T | null> {
  let res: FetchResult<T>;
  try {
    res = await fn(authClient());
  } catch (e) {
    if (e instanceof AuthError) throw e;
    throw new AuthError('offline');
  }
  if (res.error) throw toAuthError(res.error);
  return res.data;
}

const post = <T>(path: string, body: Record<string, unknown>) =>
  call<T>((c) => c.$fetch(path, { method: 'POST', body }) as Promise<FetchResult<T>>);

/** Email + password. On success the token is stored and status follows /api/me. */
export async function signIn(email: string, password: string): Promise<AuthStatus> {
  await call((c) => c.signIn.email({ email: email.trim(), password }));
  return afterSignIn();
}

/**
 * Always answers `{status:true}` (new or existing address; no enumeration).
 * Never read anything from the answer: show "Check your email".
 */
export async function signUp(input: { name: string; email: string; password: string }): Promise<void> {
  await call((c) => c.signUp.email({ name: input.name.trim(), email: input.email.trim(), password: input.password }));
}

/** Resend the verification link. */
export async function resendVerification(email: string): Promise<void> {
  await post('/send-verification-email', { email: email.trim() });
}

/** Best-effort server sign-out, then forget the token and role. Outbox ops are kept (E3 discards). */
export async function signOut(): Promise<void> {
  try {
    await post('/sign-out', {});
  } catch {
    // Offline or already invalid: signing out locally is what matters.
  }
  await clearLocalSession();
}

/** Send a 6-digit sign-in code. Answers the same for unknown addresses. */
export async function requestCode(email: string): Promise<void> {
  await post('/email-otp/send-verification-otp', { email: email.trim(), type: 'sign-in' });
}

export async function signInWithCode(email: string, otp: string): Promise<AuthStatus> {
  await post('/sign-in/email-otp', { email: email.trim(), otp });
  return afterSignIn();
}

/** Ask for a reset link. No `redirectTo`: a custom scheme is refused with 403 (App Links are C2). */
export async function requestReset(email: string): Promise<void> {
  await post('/request-password-reset', { email: email.trim() });
}

/** Set a new password. The server signs out every session, so this device signs in again. */
export async function resetPassword(token: string, newPassword: string): Promise<void> {
  await post('/reset-password', { token, newPassword });
  await clearLocalSession('passwordChanged');
}
