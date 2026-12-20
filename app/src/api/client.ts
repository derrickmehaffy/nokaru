import * as SecureStore from 'expo-secure-store';
import type { ZodType } from 'zod';
import { resolveServerUrl } from '../state/serverUrl';
import { isAllowedServerUrl } from './guardUrl';
import { userAgent } from './userAgent';

export const AUTH_TOKEN_KEY = 'auth.token';
export const REQUEST_TIMEOUT_MS = 20_000;

export type ApiErrorKind =
  | 'offline'
  | 'unauthorized'
  | 'forbidden'
  | 'conflict'
  | 'invalid'
  | 'server';

export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status?: number;
  readonly issues?: unknown[];
  readonly body?: unknown;
  /** The error's code: `error.details.code` (Strapi) or `code` (Better Auth, under /api/auth). */
  readonly code?: string;
  /** A 429's wait, from `Retry-After` or `X-Retry-After` (seconds), when the server sends one. */
  readonly retryAfterS?: number;

  constructor(
    kind: ApiErrorKind,
    opts: { status?: number; issues?: unknown[]; body?: unknown; message?: string; retryAfterS?: number } = {},
  ) {
    super(opts.message ?? `API error: ${kind}${opts.status ? ` (${opts.status})` : ''}`);
    this.name = 'ApiError';
    this.kind = kind;
    this.status = opts.status;
    this.issues = opts.issues;
    this.body = opts.body;
    this.code = errorCodeOf(opts.body);
    this.retryAfterS = opts.retryAfterS;
  }
}

/** `error.details.code` (Strapi's shape) or a top-level `code` (Better Auth's, under /api/auth). */
export function errorCodeOf(body: unknown): string | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const b = body as { code?: unknown; error?: { details?: { code?: unknown } } };
  const nested = b.error?.details?.code;
  if (typeof nested === 'string') return nested;
  return typeof b.code === 'string' ? b.code : undefined;
}

/** A session of a two-step user that skipped the second step (contract, Phase 4). */
export const TWO_FACTOR_REQUIRED = 'TWO_FACTOR_REQUIRED';
/** A 401 with one of these codes asks for a step-up: the session stays (never a sign-out). */
export const STEP_UP_CODES: ReadonlySet<string> = new Set(['step_up_required', 'step_up_failed']);

/** The longest wait the app shows or uses: a day. A server's larger value is cut to this (SEC-060). */
export const MAX_RETRY_AFTER_S = 86_400;

/** A wait in seconds, at most MAX_RETRY_AFTER_S (an endless or absurd value included). */
export const clampRetryAfter = (s: number): number => Math.min(s, MAX_RETRY_AFTER_S);

/** `Retry-After` / `X-Retry-After` in seconds (a positive number only; dates are ignored), at most a day. */
export function retryAfterOf(headers: Headers): number | undefined {
  for (const name of ['retry-after', 'x-retry-after']) {
    const raw = headers.get(name);
    if (raw && /^\d+$/.test(raw.trim())) {
      const n = Number(raw.trim());
      if (n > 0) return clampRetryAfter(n);
    }
  }
  return undefined;
}

type Listener = () => void;
const unauthorizedListeners = new Set<Listener>();
const forbiddenListeners = new Set<Listener>();
const twoFactorListeners = new Set<Listener>();
let unauthorizedFired = false;
let twoFactorFired = false;

/** Fires once per session on the first 401, until resetUnauthorized(). Returns unsubscribe. */
export function onUnauthorized(listener: Listener): () => void {
  unauthorizedListeners.add(listener);
  return () => void unauthorizedListeners.delete(listener);
}

/** Fires on every 403. Returns unsubscribe. */
export function onForbidden(listener: Listener): () => void {
  forbiddenListeners.add(listener);
  return () => void forbiddenListeners.delete(listener);
}

/**
 * Fires once per session on the first 403 TWO_FACTOR_REQUIRED (from apiFetch or the auth
 * client), until resetUnauthorized(). The gate signs out and shows sign-in with a note.
 */
export function onTwoFactorRequired(listener: Listener): () => void {
  twoFactorListeners.add(listener);
  return () => void twoFactorListeners.delete(listener);
}

/** The auth client reports a TWO_FACTOR_REQUIRED it got under /api/auth here too. */
export function reportTwoFactorRequired(): void {
  if (twoFactorFired) return;
  twoFactorFired = true;
  emit(twoFactorListeners);
}

/** Call after a successful sign-in so the next 401 (or TWO_FACTOR_REQUIRED) fires again. */
export function resetUnauthorized(): void {
  unauthorizedFired = false;
  twoFactorFired = false;
}

function emit(listeners: Set<Listener>): void {
  for (const l of [...listeners]) {
    try {
      l();
    } catch {
      // a faulty listener must not break request handling
    }
  }
}

/**
 * Token swaps (contract, Phase 4): turning two-step sign-in on or off and changing the password
 * answer with a new `set-auth-token`, and the old token answers 401 at once. While such a call is
 * in flight every other request waits here, so none goes out with a token that is about to die;
 * the swap stores the new token before it releases them.
 */
let tokenSwap: Promise<void> | null = null;
const MAX_SWAP_WAITS = 1000;

/**
 * Counts completed token swaps (SEC-060). A request notes the count it left under; a 401 is put
 * down to a swap race, and sent again, only when a swap completed after the request left.
 */
let swapGeneration = 0;

/** How many token swaps have completed (a refused swap doesn't count). */
export const tokenSwapGeneration = (): number => swapGeneration;

/** Resolves once no token swap is in flight (requests read the token only after this). */
export async function settledTokenSwap(): Promise<void> {
  for (let i = 0; tokenSwap; i++) {
    if (i >= MAX_SWAP_WAITS) throw new Error('settledTokenSwap: too many swaps in a row');
    await tokenSwap;
  }
}

/**
 * Runs `fn` with the current token while every other request waits. `fn` sends the call that
 * rotates the session and stores the new token before it returns (or throws).
 */
export async function withTokenSwap<T>(fn: (token: string | null) => Promise<T>): Promise<T> {
  await settledTokenSwap();
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  tokenSwap = held;
  try {
    let token: string | null = null;
    try {
      token = await SecureStore.getItemAsync(AUTH_TOKEN_KEY);
    } catch {
      token = null;
    }
    const result = await fn(token);
    // Completed: the new token is stored. Requests that left before this may 401 and go again.
    swapGeneration++;
    return result;
  } finally {
    if (tokenSwap === held) tokenSwap = null;
    release();
  }
}

function baseUrl(): string {
  return resolveServerUrl();
}

/**
 * An owner-only image on the server (a meal's thumbnail, docs/contracts/photo.md) as an `<Image>`
 * source: the URL and the Bearer header, under the same server-URL check as apiFetch. Null with no
 * allowed server or no token. The token goes only to the configured server, as on every request.
 */
export async function authorizedImage(path: string): Promise<{ uri: string; headers: Record<string, string> } | null> {
  const base = baseUrl();
  if (!base || !isAllowedServerUrl(base)) return null;
  await settledTokenSwap();
  let token: string | null = null;
  try {
    token = await SecureStore.getItemAsync(AUTH_TOKEN_KEY);
  } catch (e) {
    console.warn('authorizedImage: could not read auth token', e);
  }
  if (!token) return null;
  return { uri: `${base}${path.startsWith('/') ? path : `/${path}`}`, headers: { Authorization: `Bearer ${token}` } };
}

/**
 * The same URL and Bearer header for a native download from the server (the data export streamed
 * to a file, #1039): the token in the header only, never in the URL (Security on #1100).
 */
export const authorizedUrl = authorizedImage;

async function parseBody(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function originOf(url: string): string | null {
  const m = /^(https?:\/\/[^/?#]+)/i.exec(url);
  return m ? m[1].toLowerCase() : null;
}

function isRedirectedAway(res: Response, base: string): boolean {
  if (res.status >= 300 && res.status < 400) return true;
  if (res.type === 'opaqueredirect' || res.status === 0) return true;
  if (res.url) {
    if (originOf(res.url) !== originOf(base)) return true;
    if (!isAllowedServerUrl(res.url)) return true;
  }
  return false;
}

function extractIssues(body: unknown): unknown[] | undefined {
  const issues = (body as { error?: { details?: { issues?: unknown } } } | undefined)?.error
    ?.details?.issues;
  return Array.isArray(issues) ? issues : undefined;
}

/**
 * JSON fetch against the configured server (a FormData body goes as multipart). Throws ApiError:
 * a base URL failing isAllowedServerUrl (or missing) → kind 'invalid' without any network call.
 * A 401 deletes the stored token (SecureStore `auth.token`) before onUnauthorized fires;
 * the listener routes to sign-in. Outbox ops are never touched here.
 */
export async function apiFetch<T = unknown>(
  path: string,
  init: RequestInit & {
    schema?: ZodType<T>;
    /**
     * Default true. false: no Authorization header and SecureStore isn't read.
     * Public reads (recipes) must go without a token so the server's response cache serves them.
     */
    auth?: boolean;
    /**
     * Default true. false: a 401 or 403 is only thrown as an ApiError. The token is not deleted
     * and neither onUnauthorized nor onForbidden fires: the caller handles them itself (DELETE
     * /api/me, whose 403 means a wrong password, not a role change).
     */
    handleAuthErrors?: boolean;
    /** Default REQUEST_TIMEOUT_MS. Longer for a call that waits on a model (a photo read). */
    timeoutMs?: number;
    /**
     * Default 'json'. 'bytes': a 2xx body is returned as a Uint8Array (the data export's zip,
     * export.md); an error answer is still parsed as JSON, so its ApiError is the usual one.
     */
    responseAs?: 'json' | 'bytes';
  } = {},
  /** Internal: this is the one resend after a token swap race (see the 401 handling). */
  retried = false,
): Promise<T> {
  const {
    schema,
    auth = true,
    handleAuthErrors = true,
    headers: initHeaders,
    signal: callerSignal,
    timeoutMs = REQUEST_TIMEOUT_MS,
    responseAs = 'json',
    ...rest
  } = init;
  const base = baseUrl();
  if (!base || !isAllowedServerUrl(base)) {
    throw new ApiError('invalid', { message: 'Server URL is missing or not allowed' });
  }

  const headers = new Headers(initHeaders);
  headers.set('Accept', responseAs === 'bytes' ? 'application/zip, application/json' : 'application/json');
  headers.set('User-Agent', userAgent());
  // A FormData body (a photo upload) sets its own multipart Content-Type with the boundary.
  if (rest.body != null && !(rest.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  let sentToken: string | null = null;
  let sentGeneration = swapGeneration;
  if (auth) {
    // A token swap in flight: wait for the new token rather than send the old one.
    await settledTokenSwap();
    // Noted before the token is read: a swap that completes from here on counts as "after".
    sentGeneration = swapGeneration;
    let token: string | null = null;
    try {
      token = await SecureStore.getItemAsync(AUTH_TOKEN_KEY);
    } catch (e) {
      console.warn('apiFetch: could not read auth token', e);
    }
    if (token) headers.set('Authorization', `Bearer ${token}`);
    sentToken = token;
  } else {
    // Never forward a caller-supplied token on a public request either.
    headers.delete('Authorization');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onCallerAbort = () => controller.abort();
  if (callerSignal?.aborted) controller.abort();
  else callerSignal?.addEventListener('abort', onCallerAbort, { once: true });

  let res: Response;
  let body: unknown;
  try {
    res = await fetch(`${base}${path.startsWith('/') ? path : `/${path}`}`, {
      ...rest,
      headers,
      // Honoured by fetch implementations that support it; see redirect check below.
      redirect: 'manual',
      // Never send cookies (OkHttp keeps a cookie jar); auth is the Bearer header only.
      credentials: 'omit',
      signal: controller.signal,
    });
  } catch (e) {
    // TypeError (network failure) or AbortError (timeout / caller abort). The message is the
    // error's own ("Network request failed"), never the request.
    throw new ApiError('offline', { message: e instanceof Error ? `offline: ${e.name}: ${e.message}` : undefined });
  } finally {
    clearTimeout(timer);
    callerSignal?.removeEventListener('abort', onCallerAbort);
  }

  // Redirects. RN's fetch (whatwg-fetch over the native XHR/OkHttp stack) does not honour
  // redirect:'manual' and follows redirects itself, so the Authorization header may already
  // have been sent to the target; we cannot prevent that, only refuse to use the response.
  // We therefore reject any 3xx / opaque redirect, and any response whose final URL
  // (res.url, set from xhr.responseURL) leaves the base origin or fails the guard.
  // Never parse the body of such a response.
  if (isRedirectedAway(res, base)) {
    throw new ApiError('server', { status: res.status, message: 'Unexpected redirect' });
  }
  if (res.ok && responseAs === 'bytes') {
    try {
      return new Uint8Array(await res.arrayBuffer()) as T;
    } catch {
      // The body was cut partway (export.md §1: a failure mid-stream aborts the connection)
      throw new ApiError('offline');
    }
  }
  try {
    body = await parseBody(res);
  } catch {
    throw new ApiError('offline');
  }

  if (res.ok) {
    if (!schema) return body as T;
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      throw new ApiError('invalid', {
        status: res.status,
        issues: parsed.error.issues,
        body,
        message: 'Response failed schema validation',
      });
    }
    return parsed.data;
  }

  const status = res.status;
  // A public request sent no token: its 401/403 says nothing about the session.
  // A caller that handles them itself gets them as they are.
  if ((!auth || !handleAuthErrors) && (status === 401 || status === 403)) {
    throw new ApiError(status === 401 ? 'unauthorized' : 'forbidden', { status, body });
  }
  // "Confirm it's you" (a step-up, e.g. raising a connected app's access, mcp-write.md §2): the
  // session is fine, the request needs a fresh credential. Never a sign-out; the caller asks for it.
  if (status === 401 && STEP_UP_CODES.has(errorCodeOf(body) ?? '')) {
    throw new ApiError('unauthorized', { status, body });
  }
  if (status === 401) {
    const stored = await SecureStore.getItemAsync(AUTH_TOKEN_KEY).catch(() => null);
    // A race with a token swap: a swap completed after this request left (with the old token).
    // That 401 says nothing about the session now: send it again once with the new token (the
    // server refused it, so nothing was done), and never sign out for it. Never a second resend.
    if (sentToken && swapGeneration !== sentGeneration) {
      if (stored && stored !== sentToken && !retried) return apiFetch<T>(path, init, true);
      throw new ApiError('unauthorized', { status, body });
    }
    // No swap since it left, but the stored token isn't the one sent (signed out, or signed in
    // again, meanwhile): not resent, nobody signed out, and the token stored now isn't touched.
    if (sentToken && stored !== sentToken) {
      throw new ApiError('unauthorized', { status, body });
    }
    // The token is invalid or expired: forget it here, so no later request re-sends it.
    try {
      await SecureStore.deleteItemAsync(AUTH_TOKEN_KEY);
    } catch (e) {
      console.warn('apiFetch: could not delete auth token after 401', e);
    }
    if (!unauthorizedFired) {
      unauthorizedFired = true;
      emit(unauthorizedListeners);
    }
    throw new ApiError('unauthorized', { status, body });
  }
  if (status === 403) {
    // Not a role change: this session never passed the second step. Sign in again.
    if (errorCodeOf(body) === TWO_FACTOR_REQUIRED) reportTwoFactorRequired();
    else emit(forbiddenListeners);
    throw new ApiError('forbidden', { status, body });
  }
  if (status === 409) throw new ApiError('conflict', { status, body });
  if (status === 400) throw new ApiError('invalid', { status, body, issues: extractIssues(body) });
  throw new ApiError('server', { status, body, retryAfterS: status === 429 ? retryAfterOf(res.headers) : undefined });
}
