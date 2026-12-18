/**
 * The web app's only way to the server.
 *
 * Two ways to hold the session (docs/server-proposal.md §3, Security's decision 2026-12-17):
 * - **Cookie (every hosted build, option B):** the API sets an HttpOnly cookie at sign-in; the app
 *   never sees a token. Every call is `fetch(API_BASE + path, { credentials: 'include' })` to the
 *   exact API origin, and every write sends `X-Nokaru-Web: 1` (the browser sets Origin).
 * - **Token (local development and the LAN preview only, option A):** the app's Bearer flow against a
 *   local Strapi through the Vite proxy, kept in sessionStorage. It exists only when the build has
 *   no VITE_API_BASE: `__NOKARU_TOKEN_AUTH__` is a build-time constant (vite.config.ts), so a hosted
 *   build has none of this code in it, and scripts/check-bundle.mjs proves that.
 */

/** True only in local builds (no VITE_API_BASE). A constant, so the other mode's code is removed. */
export const TOKEN_AUTH: boolean = __NOKARU_TOKEN_AUTH__;

/**
 * Where the API is. Unset (local development and the LAN preview): relative `/api`, proxied by Vite
 * to a local Strapi. A hosted build sets `VITE_API_BASE` (e.g. https://api.nokaru.app) at build time.
 * Only the public URL is in the bundle, never a secret.
 */
export const API_BASE: string = (import.meta.env.VITE_API_BASE as string | undefined)?.replace(/\/$/, '') ?? '';
const url = (path: string) => API_BASE + path;

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** `error.details.code` when the server sent one (e.g. `date_out_of_range`, `too_many_kept_lifts`). */
    readonly code: string | null = null,
    /** The server's validation issues, by field path. */
    readonly issues: { path: (string | number)[]; message: string }[] = [],
  ) {
    super(message);
  }
}

export class AuthError extends ApiError {}

/* ---------- token mode (local only; removed from hosted builds) ---------- */

const TOKEN_KEY = 'nokaru.web.token';
const readToken = (): string | null => {
  if (!__NOKARU_TOKEN_AUTH__) return null;
  try {
    return sessionStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
};
const writeToken = (t: string | null): void => {
  if (!__NOKARU_TOKEN_AUTH__) return;
  try {
    if (t) sessionStorage.setItem(TOKEN_KEY, t);
    else sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    /* private mode: nothing kept */
  }
};

/**
 * Whether a session might exist when the page loads. Token mode: a token is stored. Cookie mode: the
 * app can't see the HttpOnly cookie, so it starts signed out and asks `hasWebSession()` once.
 */
export const mightBeSignedIn = (): boolean => (__NOKARU_TOKEN_AUTH__ ? readToken() !== null : false);

/**
 * Cookie mode, on load: whether the web cookie names a live session (web-session.md §3, `get-session`).
 * No cookie answers 200 with `null`, an ended one 401; either is signed out. Content routes can't tell
 * us this: with no cookie Strapi answers them 403 like any unauthenticated call. Throws when the
 * server can't be reached or answers anything else, so the caller can't mistake that for signed out.
 */
export async function hasWebSession(): Promise<boolean> {
  const res = await fetch(url('/api/auth/get-session'), init('GET', {}));
  if (res.status === 401) return false;
  if (!res.ok) throw new ApiError(`The server answered ${res.status}. Try again.`, res.status);
  const body = (await res.json().catch(() => null)) as { session?: unknown } | null;
  return Boolean(body && body.session);
}

/** Local builds sign in only to throwaway accounts. */
export const TEST_EMAIL = /^[^\s@]+@example\.test$/i;

/** The fetch options every call uses, by mode. */
function init(method: string, headers: Record<string, string>, body?: string): RequestInit {
  if (method !== 'GET') headers['x-nokaru-web'] = '1';
  if (__NOKARU_TOKEN_AUTH__) {
    const t = readToken();
    if (t) headers.authorization = `Bearer ${t}`;
    return { method, headers, body, credentials: 'omit' };
  }
  // Cookie mode: the HttpOnly session cookie goes to the exact API origin, and nowhere else.
  return { method, headers, body, credentials: 'include' };
}

/** An auth error body's code: Better Auth's `{ code }`, or Strapi's `{ error: { details: { code } } }`. */
async function authCode(res: Response): Promise<{ code: string | null; retryAfter: number | null }> {
  const j = (await res.json().catch(() => null)) as { code?: unknown; retryAfter?: unknown; error?: { details?: { code?: unknown } } } | null;
  const code = typeof j?.code === 'string' ? j.code : typeof j?.error?.details?.code === 'string' ? j.error.details.code : null;
  const retryAfter = typeof j?.retryAfter === 'number' && Number.isFinite(j.retryAfter) ? Math.max(0, Math.ceil(j.retryAfter)) : null;
  return { code, retryAfter };
}

const waitText = (s: number) => (s >= 90 ? `${Math.ceil(s / 60)} minutes` : `${s} seconds`);

/**
 * The two sign-in calls. Hosted: the exact API origin with the cookie (init). Local token builds: the
 * Vite proxy is this page's own origin, so `same-origin` lets the browser keep Better Auth's short-lived
 * two-step challenge cookie between the two calls (it can't act as a session).
 */
function signInInit(body: unknown): RequestInit {
  const req = init('POST', { 'content-type': 'application/json' }, JSON.stringify(body));
  if (__NOKARU_TOKEN_AUTH__) req.credentials = 'same-origin';
  return req;
}

function keepToken(res: Response) {
  if (!__NOKARU_TOKEN_AUTH__) return;
  const t = res.headers.get('set-auth-token');
  if (!t) throw new AuthError('Signed in, but the server sent no token.', 500);
  writeToken(t);
}

/** Signs in. `'code'`: the account has two-step sign-in on, and `verifyTwoStep` finishes it. */
export async function signIn(email: string, password: string): Promise<'done' | 'code'> {
  if (__NOKARU_TOKEN_AUTH__ && !TEST_EMAIL.test(email.trim())) {
    throw new AuthError('Use an @example.test account on your local server.', 400);
  }
  const res = await fetch(url('/api/auth/sign-in/email'), signInInit({ email: email.trim(), password }));
  if (res.status === 403) {
    const { code } = await authCode(res);
    if (code === 'ACCOUNT_LOCKED') throw new AuthError('This account is locked for now after too many tries. Try again later.', 403);
    throw new AuthError('That email and password didn’t match an approved account.', 403);
  }
  if (res.status === 401) throw new AuthError('That email and password didn’t match an approved account.', 401);
  if (res.status === 429) throw new AuthError('Too many tries. Wait a minute, then try again.', 429);
  if (!res.ok) throw new AuthError(`The server answered ${res.status}. Is it running?`, res.status);
  const body = (await res.clone().json().catch(() => ({}))) as { twoFactorRedirect?: boolean };
  if (body.twoFactorRedirect === true) return 'code';
  keepToken(res);
  return 'done';
}

/** Thrown when the challenge is used up: the screen goes back to the password step. */
export class TwoStepRestart extends AuthError {}

/**
 * Two-step sign-in's second call (web-session.md §3): the code from the authenticator app, or a
 * backup code. A wrong code is 401; more than 5 tries on one challenge means signing in again; 10
 * wrong codes lock the account for `retryAfter` seconds.
 */
export async function verifyTwoStep(code: string, kind: 'totp' | 'backup'): Promise<void> {
  const path = kind === 'totp' ? '/api/auth/two-factor/verify-totp' : '/api/auth/two-factor/verify-backup-code';
  const res = await fetch(url(path), signInInit({ code: code.replace(/\s+/g, '') }));
  if (res.ok) {
    keepToken(res);
    return;
  }
  const { code: c, retryAfter } = await authCode(res);
  if (res.status === 429 || c === 'ACCOUNT_TEMPORARILY_LOCKED') {
    throw new TwoStepRestart(retryAfter ? `Too many wrong codes. Try again in ${waitText(retryAfter)}.` : 'Too many wrong codes. Try again later.', 429);
  }
  if (c === 'TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE' || c === 'INVALID_TWO_FACTOR_COOKIE' || res.status === 400) {
    throw new TwoStepRestart('Too many tries for this sign-in. Enter your password again.', res.status);
  }
  if (res.status === 401) throw new AuthError(kind === 'totp' ? 'That code didn’t match. Check the app and try again.' : 'That backup code didn’t match.', 401);
  throw new AuthError(`The server answered ${res.status}. Try again.`, res.status);
}

/**
 * Ends the session on the server first. Only the server can end the HttpOnly cookie, so if that call
 * fails (offline, a 5xx) nothing is cleared and the caller says so, rather than looking signed out
 * while the session stays alive (Security, 2026-12-17). A 401 means it had already ended.
 */
export async function signOut(): Promise<void> {
  let res: Response;
  try {
    res = await fetch(url('/api/auth/sign-out'), init('POST', {}));
  } catch {
    throw new ApiError('Couldn’t sign out on the server. Check your connection and try again.', 0, 'sign_out_failed');
  }
  if (!res.ok && res.status !== 401) throw new ApiError('Couldn’t sign out on the server. Try again.', res.status, 'sign_out_failed');
  writeToken(null);
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** One call to the API. Throws ApiError (AuthError on 401) with the server's message and code. */
export async function api<T = unknown>(method: Method, path: string, body?: unknown, opts: { auth?: boolean } = {}): Promise<T> {
  const auth = opts.auth ?? true;
  if (__NOKARU_TOKEN_AUTH__ && auth && !readToken()) throw new AuthError('Not signed in.', 401);
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  const req = init(method, headers, body === undefined ? undefined : JSON.stringify(body));
  if (!auth) {
    // Public reads (recipes, app-config) carry no credential in either mode.
    delete (req.headers as Record<string, string>).authorization;
    req.credentials = 'omit';
  }
  const res = await fetch(url(path), req);
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    const err = (json as { error?: { message?: string; details?: { code?: string; issues?: { path: (string | number)[]; message: string }[] } } } | null)?.error;
    const msg = err?.message ?? `${method} ${path} answered ${res.status}`;
    if (res.status === 401) {
      writeToken(null);
      throw new AuthError('Your session ended. Sign in again.', 401);
    }
    throw new ApiError(msg, res.status, err?.details?.code ?? null, err?.details?.issues ?? []);
  }
  return json as T;
}

/** A per-user row as the server sends it: the type's own fields plus the synced ones. */
export type Row = Record<string, unknown> & { documentId: string; clientId?: string; updatedAt: string; deletedAt?: string | null };

/** Every row of one per-user type, by the keyset pull in sync.md. Tombstones are left out. */
export async function pullAll(type: string): Promise<Row[]> {
  const out: Row[] = [];
  let cursor: { t: string; id: string } | null = null;
  for (let page = 0; page < 100; page++) {
    const q = new URLSearchParams({
      'sort[0]': 'updatedAt:asc',
      'sort[1]': 'documentId:asc',
      'pagination[start]': '0',
      'pagination[limit]': '200',
      'pagination[withCount]': 'false',
    });
    if (cursor) {
      q.set('filters[$or][0][updatedAt][$gt]', cursor.t);
      q.set('filters[$or][1][$and][0][updatedAt][$eq]', cursor.t);
      q.set('filters[$or][1][$and][1][documentId][$gt]', cursor.id);
    }
    const { data } = await api<{ data: Row[] }>('GET', `/api/${type}?${q}`);
    out.push(...data);
    if (data.length < 200) break;
    const last = data[data.length - 1];
    cursor = { t: last.updatedAt, id: last.documentId };
  }
  return out.filter((r) => !r.deletedAt);
}

/** A friendly one-line message for an error from any call. */
export function errorText(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.code === 'date_out_of_range') return 'That date is too far back or ahead.';
    if (e.issues.length) return e.issues.map((i) => `${i.path.join('.') || 'value'}: ${i.message}`).join('; ');
    return e.message;
  }
  if (e instanceof TypeError) return 'Can’t reach the server. Check it’s running.';
  return e instanceof Error ? e.message : 'Something went wrong.';
}

/** A multipart upload (a photo to estimate). Same credentials and errors as `api()`; the browser sets the boundary. */
export async function apiForm<T = unknown>(path: string, form: FormData): Promise<T> {
  if (__NOKARU_TOKEN_AUTH__ && !readToken()) throw new AuthError('Not signed in.', 401);
  const res = await fetch(url(path), { ...init('POST', {}), body: form });
  const json = (await res.json().catch(() => null)) as { error?: { message?: string; details?: { code?: string } } } | null;
  if (res.status === 401) {
    writeToken(null);
    throw new AuthError('Your session ended. Sign in again.', 401);
  }
  if (!res.ok) throw new ApiError(json?.error?.message ?? `The server answered ${res.status}`, res.status, json?.error?.details?.code ?? null);
  return json as T;
}
