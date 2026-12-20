import { createHmac, timingSafeEqual } from 'node:crypto';

import type { Core } from '@strapi/strapi';

import { notWebSessions, SESSION_UID, type SessionKind } from '../auth/web-session';
import { isWebOrigin } from '../lib/site';
import { PLUGIN_PATH } from '../plugins/end-users-mcp/server/config';
import { routePath } from './two-factor-required';

/**
 * The web session (docs/contracts/web-session.md). Runs before the router, the end-users strategy and
 * `two-factor-required`, on every `/api` request:
 *
 * - **The web cookie** (`__Host-nokaru.web`, the signed session token) is read only on the content
 *   API, `get-session` and `sign-out`. There it must belong to a live `web` session and pass CSRF;
 *   then it's handed on as a Bearer, so the strategy and `two-factor-required` see an ordinary session.
 *   Anywhere else (the connector, Better Auth's other routes) it's taken off the request, unread.
 * - **A web session as a Bearer** answers 401 on every route: the token never reaches a client (§2).
 * - **From a web origin, `/api/auth/*`** answers only §3's routes; a web sign-in or verify sets the web
 *   cookie and carries no token, and `get-session` answers without `session.token`.
 * - **`/api/me/*`** is deny by default for a web session (§6).
 */

export const WEB_COOKIE = '__Host-nokaru.web';
/** Binds a two-step challenge started from the web to that challenge (§3). */
export const WEB_CHALLENGE_COOKIE = '__Host-nokaru.web2fa';

export const WEB_IDLE_MS = 12 * 60 * 60 * 1000;
export const WEB_MAX_MS = 7 * 24 * 60 * 60 * 1000;
/** `lastActiveAt` is written at most this often. */
const TOUCH_MS = 5 * 60 * 1000;
const CHALLENGE_MAX_AGE = 10 * 60;

/** §3: what a web origin may call under /api/auth. */
const WEB_AUTH_ROUTES = new Set([
  '/api/auth/sign-in/email',
  '/api/auth/two-factor/verify-totp',
  '/api/auth/two-factor/verify-backup-code',
  '/api/auth/sign-out',
  '/api/auth/get-session',
]);
const VERIFY_ROUTES = new Set(['/api/auth/two-factor/verify-totp', '/api/auth/two-factor/verify-backup-code']);

/**
 * §6: what a web session may call under /api/me (method and path). Everything else there answers 403
 * `WEB_NOT_ALLOWED`. `ME_ROUTES_REFUSED` lists the refused ones the guard test knows about: a route
 * that's in neither list fails that test.
 */
/**
 * App-only routes outside /api/me, in families otherwise open to the web: refused for a web session by
 * this middleware (and again by their own controller). gym.md "Imported sessions" (Security on #1042).
 */
export const WEB_ROUTES_REFUSED: ReadonlyArray<readonly [string, RegExp]> = [['POST', /^\/api\/workout-sessions\/import\/?$/]];

export const ME_ROUTES_ALLOWED: ReadonlyArray<readonly [string, RegExp]> = [
  ['GET', /^\/api\/me$/],
  ['PATCH', /^\/api\/me\/profile$/],
  ['GET', /^\/api\/me\/food-profile$/],
  ['PATCH', /^\/api\/me\/food-profile$/],
  ['GET', /^\/api\/me\/claude-changes$/],
  ['POST', /^\/api\/me\/claude-changes\/[^/]+\/undo$/],
];

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

/** `meal-entries` for `/api/meal-entries/abc`: the route family a path belongs to. */
export const familyOf = (path: string): string => path.split('/')[2]?.toLowerCase() ?? '';

type Ctx = {
  method: string;
  path: string;
  status: number;
  body: unknown;
  type: string;
  state: Record<string, unknown>;
  request: { headers: Record<string, string | string[] | undefined> };
  response: { get(name: string): string | string[] | undefined };
  get(name: string): string;
  set(name: string, value: string | string[]): void;
  remove(name: string): void;
  append(name: string, value: string | string[]): void;
};

type Engine = {
  lookupSession(headers: Headers): Promise<{ session: { id: string; userId: string } | null }>;
  revokeSession(userId: string, sessionId: string): Promise<void>;
};
type Row = { documentId: string; userId?: string; kind?: string | null; createdAt: string | Date; lastActiveAt?: string | Date | null; token?: string };

const header = (ctx: Ctx, name: string): string | undefined => {
  const v = ctx.request.headers[name];
  return Array.isArray(v) ? v[0] : v;
};

/** The request's cookies, by name (the first value of each). */
export const cookiesOf = (raw: string | undefined): Map<string, string> => {
  const out = new Map<string, string>();
  for (const part of (raw ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at <= 0) continue;
    const name = part.slice(0, at).trim();
    if (!out.has(name)) out.set(name, part.slice(at + 1).trim());
  }
  return out;
};

/** The Cookie header without the web cookies and without any Better Auth session cookie. */
const cookieHeaderWithout = (raw: string | undefined, drop: (name: string) => boolean): string | undefined => {
  const kept = (raw ?? '')
    .split(';')
    .map((p) => p.trim())
    .filter((p) => p !== '' && !drop(p.slice(0, Math.max(0, p.indexOf('=')))));
  return kept.length > 0 ? kept.join('; ') : undefined;
};
const isWebCookieName = (name: string) => name === WEB_COOKIE || name === WEB_CHALLENGE_COOKIE;
const isSessionCookieName = (name: string) => /(^|\.)session_(token|data)$/.test(name);

const clearCookie = (name: string) => `${name}=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Strict`;
const webCookie = (value: string, maxAgeSec: number) => `${WEB_COOKIE}=${value}; Max-Age=${Math.max(0, Math.floor(maxAgeSec))}; Path=/; Secure; HttpOnly; SameSite=Strict`;

/** The raw session token of a signed value as a client holds it (`<token>.<signature>`, URL-encoded). */
const rawToken = (signed: string): string | null => {
  let decoded: string;
  try {
    decoded = decodeURIComponent(signed);
  } catch {
    return null;
  }
  const dot = decoded.indexOf('.');
  return dot > 0 ? decoded.slice(0, dot) : null;
};

/**
 * Every value of every Better Auth session-token cookie the request carries (`strapi.session_token`,
 * `__Secure-…`), read from the raw header: a name sent twice is checked twice (QA 3 on #856), where
 * the first-value map would see one.
 */
export const sessionTokenCookies = (raw: string | undefined): string[] => {
  const out: string[] = [];
  for (const part of (raw ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && /(^|\.)session_token$/.test(part.slice(0, at).trim())) out.push(part.slice(at + 1).trim());
  }
  return out;
};

const bearerOf = (ctx: Ctx): string | null => {
  const parts = (header(ctx, 'authorization') ?? '').trim().split(/\s+/);
  return parts.length === 2 && parts[0].toLowerCase() === 'bearer' ? parts[1] : null;
};

const kindOf = (row: Pick<Row, 'kind'> | null): SessionKind => (row?.kind === 'web' ? 'web' : row?.kind === 'connector' ? 'connector' : 'app');
const time = (v: string | Date | null | undefined) => (v ? new Date(v).getTime() : NaN);

/** Strapi's error shape (the content API) or Better Auth's (`/api/auth`). */
const refuse = (ctx: Ctx, status: number, code: string, message: string, auth: boolean) => {
  ctx.status = status;
  ctx.body = auth ? { code, message } : { data: null, error: { status, name: status === 401 ? 'UnauthorizedError' : status === 400 ? 'ValidationError' : 'ForbiddenError', message, details: { code } } };
  ctx.set('Cache-Control', 'private, no-store');
};

/** Removes every `token` key, at any depth, and any string equal to the session's token. */
export const withoutTokens = (value: unknown, tokens: string[]): unknown => {
  if (Array.isArray(value)) return value.map((v) => withoutTokens(v, tokens));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([k, v]) => k !== 'token' && !(typeof v === 'string' && tokens.includes(v)))
        .map(([k, v]) => [k, withoutTokens(v, tokens)])
    );
  }
  return value;
};

export default (_config: unknown, { strapi }: { strapi: Core.Strapi }) => {
  const engine = () => strapi.plugin('end-users').service('engine').get() as Engine;
  const secret = () => String(strapi.plugin('end-users').config('secret') ?? '');
  const sessions = () => strapi.db.query(SESSION_UID);

  const challengeMac = (challenge: string) => createHmac('sha256', secret()).update(`web2fa:${challenge}`).digest('base64url');
  const sameMac = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

  /** The session behind a signed token, if it's good (signature, expiry), with its row. */
  const sessionOf = async (signed: string): Promise<{ id: string; userId: string; row: Row | null } | null> => {
    const { session } = await engine().lookupSession(new Headers({ authorization: `Bearer ${signed}` }));
    if (!session) return null;
    const row = (await sessions().findOne({ where: { documentId: session.id }, select: ['documentId', 'kind', 'createdAt', 'lastActiveAt'] })) as Row | null;
    return { id: session.id, userId: session.userId, row };
  };

  /** §2: a live web session, or the reason it isn't (and it's revoked when it ran out). */
  const liveWeb = async (signed: string): Promise<{ id: string; userId: string; row: Row } | null> => {
    const found = await sessionOf(signed);
    if (!found || !found.row || kindOf(found.row) !== 'web') return null;
    const now = Date.now();
    const created = time(found.row.createdAt);
    const active = time(found.row.lastActiveAt) || created;
    if (!(now - created < WEB_MAX_MS) || !(now - active < WEB_IDLE_MS)) {
      await engine().revokeSession(found.userId, found.id);
      return null;
    }
    if (now - active >= TOUCH_MS) await sessions().update({ where: { documentId: found.id }, data: { lastActiveAt: new Date(now) } });
    return { ...found, row: found.row };
  };

  /** §2: whether a carried token names a web session, read cheaply (the strategy checks the rest). */
  const isWebToken = async (signed: string): Promise<boolean> => {
    const token = rawToken(signed);
    if (!token) return false;
    const row = (await sessions().findOne({ where: { token }, select: ['kind', 'documentId'] })) as Pick<Row, 'kind' | 'documentId'> | null;
    if (!row) return false;
    if (kindOf(row) === 'web') return true;
    // Not web: the hook and the engine guard needn't read this row again in this request
    const known = notWebSessions(strapi);
    known?.add(`t:${token}`);
    known?.add(`d:${row.documentId}`);
    return false;
  };

  const setCookieValues = (ctx: Ctx): string[] => {
    const v = ctx.response.get('Set-Cookie');
    return Array.isArray(v) ? v : typeof v === 'string' && v !== '' ? [v] : [];
  };

  /** §3: from a web origin under /api/auth. */
  const webAuth = async (ctx: Ctx, path: string, cookies: Map<string, string>, next: () => Promise<unknown>) => {
    if (!WEB_AUTH_ROUTES.has(path)) return refuse(ctx, 403, 'WEB_NOT_ALLOWED', 'This is done in the Nokaru app.', true);
    const method = ctx.method.toUpperCase();
    if (!SAFE.has(method) && header(ctx, 'x-nokaru-web') !== '1') return refuse(ctx, 403, 'ORIGIN_NOT_TRUSTED', 'Missing web request header', true);

    const signed = cookies.get(WEB_COOKIE);
    const bearer = bearerOf(ctx);
    if (bearer) {
      // §2: no Bearer from the web. A web session as a Bearer is 401; any other one doesn't belong here
      return refuse(ctx, 401, 'UNAUTHORIZED', 'Not signed in', true);
    }

    // The web path: the session-lookup backstop lets a web session through only with this mark
    ctx.state.nokaruWeb = true;
    if (path === '/api/auth/sign-out') {
      const live = signed ? await sessionOf(signed) : null;
      if (live && live.row && kindOf(live.row) === 'web') await engine().revokeSession(live.userId, live.id);
      ctx.status = 200;
      ctx.body = { success: true };
      ctx.append('Set-Cookie', clearCookie(WEB_COOKIE));
      ctx.set('Cache-Control', 'private, no-store');
      return;
    }

    if (path === '/api/auth/get-session') {
      const live = signed ? await liveWeb(signed) : null;
      if (!live) {
        if (signed) ctx.append('Set-Cookie', clearCookie(WEB_COOKIE));
        // Better Auth's own signed-out answer: JSON null
        ctx.status = 200;
        ctx.type = 'application/json';
        ctx.body = 'null';
        ctx.set('Cache-Control', 'private, no-store');
        return;
      }
      ctx.request.headers.authorization = `Bearer ${signed}`;
    }

    if (VERIFY_ROUTES.has(path)) {
      // §3: a challenge started from the web, verified from the web
      const challenge = [...cookies.entries()].find(([name]) => /(^|\.)two_factor$/.test(name))?.[1] ?? '';
      const mac = cookies.get(WEB_CHALLENGE_COOKIE) ?? '';
      if (challenge === '' || mac === '' || !sameMac(mac, challengeMac(challenge))) {
        return refuse(ctx, 403, 'WEB_NOT_ALLOWED', 'Start signing in again from here.', true);
      }
    }

    // Past our own exact-origin check: Better Auth sees the server's own origin, and a request with no
    // session cookie of its own (the web never holds one)
    ctx.state.nokaruWeb = true;
    ctx.request.headers.origin = serverOrigin();
    delete ctx.request.headers.referer;
    const kept = cookieHeaderWithout(header(ctx, 'cookie'), (n) => isWebCookieName(n) || isSessionCookieName(n));
    if (kept) ctx.request.headers.cookie = kept;
    else delete ctx.request.headers.cookie;

    await next();

    // No answer to the web carries the session token (§3)
    const issued = ctx.response.get('set-auth-token');
    const issuedValue = typeof issued === 'string' && issued !== '' ? issued : null;
    ctx.remove('set-auth-token');
    const expose = ctx.response.get('Access-Control-Expose-Headers');
    if (typeof expose === 'string') {
      const rest = expose.split(',').map((h) => h.trim()).filter((h) => h !== '' && h.toLowerCase() !== 'set-auth-token');
      if (rest.length > 0) ctx.set('Access-Control-Expose-Headers', rest.join(', '));
      else ctx.remove('Access-Control-Expose-Headers');
    }
    const outCookies = setCookieValues(ctx);
    const challengeOut = outCookies.map((c) => /^((?:__Secure-)?[^=;]*two_factor)=([^;]*)/.exec(c)).find(Boolean);
    ctx.remove('Set-Cookie');
    const keptOut = outCookies.filter((c) => !isSessionCookieName(c.slice(0, c.indexOf('='))));
    if (keptOut.length > 0) ctx.append('Set-Cookie', keptOut);
    if (challengeOut && challengeOut[2] !== '') ctx.append('Set-Cookie', `${WEB_CHALLENGE_COOKIE}=${challengeMac(challengeOut[2])}; Max-Age=${CHALLENGE_MAX_AGE}; Path=/; Secure; HttpOnly; SameSite=Strict`);

    const tokens = [issuedValue, issuedValue ? rawToken(issuedValue) : null, signed ?? null, signed ? rawToken(signed) : null].filter((t): t is string => !!t);
    if (issuedValue && ctx.status >= 200 && ctx.status < 300) {
      ctx.append('Set-Cookie', webCookie(issuedValue, WEB_MAX_MS / 1000));
      if (VERIFY_ROUTES.has(path)) ctx.append('Set-Cookie', clearCookie(WEB_CHALLENGE_COOKIE));
    }
    if (path === '/api/auth/get-session' && signed) {
      // Max-Age shrinks with the session's age; the cookie never outlives the 7 days
      const found = await sessionOf(signed);
      if (found?.row) ctx.append('Set-Cookie', webCookie(signed, (WEB_MAX_MS - (Date.now() - time(found.row.createdAt))) / 1000));
    }
    const body = ctx.body;
    if (body !== null && body !== undefined && tokens.length > 0) {
      const text = Buffer.isBuffer(body) ? body.toString('utf8') : typeof body === 'string' ? body : JSON.stringify(body);
      try {
        ctx.body = withoutTokens(JSON.parse(text), tokens);
      } catch {
        // Not JSON: nothing of ours, but never pass a token through
        if (tokens.some((t) => text.includes(t))) ctx.body = null;
      }
    }
    ctx.set('Cache-Control', 'private, no-store');
  };

  /**
   * The first path segment of every route of the project's own APIs (`src/api/*`), `/me` aside: the
   * only content routes a web session may use outside `/api/me`. Read once from Strapi's route table.
   */
  let families: Set<string> | null = null;
  const webFamilies = () => {
    if (families) return families;
    const found = new Set<string>();
    for (const api of Object.values(strapi.apis as Record<string, { routes?: Record<string, { routes?: Array<{ path: string }> }> }>)) {
      for (const router of Object.values(api.routes ?? {})) {
        for (const r of router.routes ?? []) {
          const seg = familyOf(`/api${r.path}`);
          if (seg !== '' && seg !== 'me') found.add(seg);
        }
      }
    }
    families = found;
    return families;
  };

  let origin: string | null = null;
  const serverOrigin = () => {
    if (origin) return origin;
    const url = String(strapi.config.get('server.url') ?? '') || String(strapi.config.get('server.absoluteUrl') ?? '');
    origin = new URL(url).origin;
    return origin;
  };

  return async (ctx: Ctx, next: () => Promise<unknown>) => {
    const normalized = routePath(ctx.path);
    const path = normalized ?? ctx.path.toLowerCase();
    if (!path.startsWith('/api/')) return next();
    const cookies = cookiesOf(header(ctx, 'cookie'));
    const signed = cookies.get(WEB_COOKIE);
    const originHeader = header(ctx, 'origin');
    const fromWeb = isWebOrigin(originHeader);
    const isAuth = path.startsWith('/api/auth/');

    // §2: a web session counts only as __Host-nokaru.web through this middleware. Its token on any
    // other carrier (a Bearer, or Better Auth's own session cookie under any prefix) is 401 on every
    // /api route, /api/auth and the connector included (QA 3 and Security on #856)
    const bearer = bearerOf(ctx);
    for (const carried of [...(bearer ? [bearer] : []), ...sessionTokenCookies(header(ctx, 'cookie'))]) {
      if (await isWebToken(carried)) return refuse(ctx, 401, 'UNAUTHORIZED', 'Not signed in', isAuth || path.startsWith(`${PLUGIN_PATH}/`));
    }

    // The connector's routes never read the web cookie (§4)
    if (path.startsWith(`${PLUGIN_PATH}/`)) {
      if (signed !== undefined) {
        const kept = cookieHeaderWithout(header(ctx, 'cookie'), isWebCookieName);
        if (kept) ctx.request.headers.cookie = kept;
        else delete ctx.request.headers.cookie;
      }
      return next();
    }

    if (isAuth && fromWeb) return webAuth(ctx, path, cookies, next);

    if (isAuth) {
      // Not from the web: a two-step challenge the web started can't be finished here (§3)
      if (VERIFY_ROUTES.has(path) && cookies.has(WEB_CHALLENGE_COOKIE)) {
        return refuse(ctx, 403, 'WEB_NOT_ALLOWED', 'Finish signing in where you started.', true);
      }
      if (signed !== undefined) {
        // Only get-session and sign-out read the web cookie, and only from the web origin: §5
        if (path === '/api/auth/sign-out' && !SAFE.has(ctx.method.toUpperCase())) {
          return refuse(ctx, 403, 'ORIGIN_NOT_TRUSTED', 'Origin not trusted', true);
        }
        const kept = cookieHeaderWithout(header(ctx, 'cookie'), isWebCookieName);
        if (kept) ctx.request.headers.cookie = kept;
        else delete ctx.request.headers.cookie;
        if (path === '/api/auth/get-session' && originHeader === undefined) {
          // A read without Origin: the web cookie answers, as from the web
          return webAuth(ctx, path, cookies, next);
        }
      }
      return next();
    }

    // The content API
    if (signed === undefined) return next();
    const method = ctx.method.toUpperCase();
    if (SAFE.has(method)) {
      if (originHeader !== undefined && !fromWeb) return refuse(ctx, 403, 'ORIGIN_NOT_TRUSTED', 'Origin not trusted', false);
    } else if (!fromWeb || header(ctx, 'x-nokaru-web') !== '1') {
      return refuse(ctx, 403, 'ORIGIN_NOT_TRUSTED', 'Origin not trusted', false);
    }
    // Past CSRF: the web path. The session-lookup backstop lets a web session through only with this mark
    ctx.state.nokaruWebSession = true;
    const live = await liveWeb(signed);
    if (!live) {
      ctx.append('Set-Cookie', clearCookie(WEB_COOKIE));
      return refuse(ctx, 401, 'UNAUTHORIZED', 'Not signed in', false);
    }
    if (bearer) {
      const other = await sessionOf(bearer);
      if (!other || other.id !== live.id) return refuse(ctx, 400, 'SESSION_MISMATCH', 'Two different sessions were sent', false);
    }
    // §6, deny by default: /api/me by its own list; otherwise only the route families of the
    // project's own APIs (meals, gym, plans, recipes, app-config…). Every plugin route (end-users'
    // account routes, upload, anything added later) is refused
    const allowed =
      path.startsWith('/api/me/') || path === '/api/me'
        ? ME_ROUTES_ALLOWED.some(([m, re]) => m === method && re.test(path))
        : webFamilies().has(familyOf(path)) && !WEB_ROUTES_REFUSED.some(([m, re]) => m === method && re.test(path));
    if (!allowed) return refuse(ctx, 403, 'WEB_NOT_ALLOWED', 'This is done in the Nokaru app.', false);
    // Handed on as a Bearer: the strategy, two-factor-required and every controller see one session
    ctx.request.headers.authorization = `Bearer ${signed}`;
    const kept = cookieHeaderWithout(header(ctx, 'cookie'), (n) => isWebCookieName(n) || isSessionCookieName(n));
    if (kept) ctx.request.headers.cookie = kept;
    else delete ctx.request.headers.cookie;
    return next();
  };
};
