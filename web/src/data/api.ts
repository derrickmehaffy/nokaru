/**
 * The web app's only way to the server: relative /api paths on the same origin, which the Vite dev or
 * preview server forwards to a LOCAL Strapi (vite.config.ts refuses any other target). Never
 * production.
 *
 * Auth is the app's Bearer flow (auth-endpoints.md): sign in with email and password, take the
 * `set-auth-token` header and send it as Bearer (see getToken for where it's kept). A real web app
 * would use an HttpOnly cookie instead (docs/server-proposal.md §3).
 */

const TOKEN_KEY = 'nokaru.web.token';

/**
 * Where the API is. Unset (local development and the LAN preview): relative `/api`, proxied by Vite
 * to a local Strapi. A built bundle for real hosting sets `VITE_API_BASE` (e.g.
 * https://api.nokaru.app) at build time. Only the public URL is in the bundle, never a secret.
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

/**
 * Where the token lives. Local development and the LAN preview (no VITE_API_BASE, a local server and
 * a throwaway @example.test account): sessionStorage, so a reload on the phone keeps you signed in.
 * Any hosted build (VITE_API_BASE set): memory only, until the HttpOnly cookie session in
 * docs/server-proposal.md §3 exists. Script-readable storage is never used against a real server.
 */
const PERSIST = API_BASE === '';
let memoryToken: string | null = null;

export function getToken(): string | null {
  if (!PERSIST) return memoryToken;
  try {
    return sessionStorage.getItem(TOKEN_KEY);
  } catch {
    return memoryToken;
  }
}

function setToken(t: string | null): void {
  memoryToken = t;
  if (!PERSIST) return;
  try {
    if (t) sessionStorage.setItem(TOKEN_KEY, t);
    else sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    /* private mode: memory only */
  }
}

/** The prototype only ever signs in to throwaway local accounts. */
export const TEST_EMAIL = /^[^\s@]+@example\.test$/i;

export async function signIn(email: string, password: string): Promise<void> {
  if (!TEST_EMAIL.test(email.trim())) {
    throw new AuthError('Use an @example.test account on your local server.', 400);
  }
  const res = await fetch(url('/api/auth/sign-in/email'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-nokaru-web': '1' },
    credentials: 'omit',
    body: JSON.stringify({ email: email.trim(), password }),
  });
  if (res.status === 401 || res.status === 403) throw new AuthError('That email and password didn’t match an approved account.', res.status);
  if (res.status === 429) throw new AuthError('Too many tries. Wait a minute, then try again.', 429);
  if (!res.ok) throw new AuthError(`The local server answered ${res.status}. Is it running?`, res.status);
  const body = (await res.json().catch(() => ({}))) as { twoFactorRedirect?: boolean };
  if (body.twoFactorRedirect) throw new AuthError('This account has two-step sign-in on. The web version doesn’t do that step yet.', 400);
  const t = res.headers.get('set-auth-token');
  if (!t) throw new AuthError('Signed in, but the server sent no token.', 500);
  setToken(t);
}

export async function signOut(): Promise<void> {
  const t = getToken();
  setToken(null);
  if (t) {
    await fetch(url('/api/auth/sign-out'), { method: 'POST', headers: { authorization: `Bearer ${t}`, 'x-nokaru-web': '1' }, credentials: 'omit' }).catch(() => undefined);
  }
}

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

/** One authenticated call. Throws ApiError (AuthError on 401) with the server's message and code. */
export async function api<T = unknown>(method: Method, path: string, body?: unknown, opts: { auth?: boolean } = {}): Promise<T> {
  const auth = opts.auth ?? true;
  const t = getToken();
  if (auth && !t) throw new AuthError('Not signed in.', 401);
  const headers: Record<string, string> = {};
  if (auth && t) headers.authorization = `Bearer ${t}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  // Every write says it's the web app (server-proposal.md §3, the CSRF check for cookie sessions).
  // The browser sets the exact Origin itself; nothing here can change it.
  if (method !== 'GET') headers['x-nokaru-web'] = '1';
  const res = await fetch(url(path), { method, headers, credentials: 'omit', body: body === undefined ? undefined : JSON.stringify(body) });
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
      setToken(null);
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
