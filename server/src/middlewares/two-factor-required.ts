import type { Core } from '@strapi/strapi';
import { PLUGIN_PATH } from '../plugins/end-users-mcp/server/config';

/**
 * SEC-041b: a user with two-factor on may use the API only from a session that passed it. Better Auth
 * asks for the second factor after a password sign-in only, so a session made any other way (an
 * emailed code, a magic link, an old token) would otherwise reach everything. The end-users plugin
 * does this only for roles that require two-factor; this does it for every user who turned it on.
 *
 * Refused with 403 `TWO_FACTOR_REQUIRED`, except signing out, reading the session and the sign-in
 * calls (which make a session rather than use one). Only requests that carry credentials are looked
 * at, and the user's setting is read only for a session that did not pass a second factor. It is
 * never cached: an "off" read just before an enrolment would let the next request through.
 */
const ALLOWED = new Set([
  '/api/auth/sign-out',
  '/api/auth/get-session',
  '/api/auth/sign-in/email',
  '/api/auth/sign-in/email-otp',
  '/api/auth/two-factor/verify-totp',
  '/api/auth/two-factor/verify-backup-code',
  '/api/auth/two-factor/verify-otp',
  '/api/auth/two-factor/send-otp',
]);

/**
 * The connector (`end-users-mcp`, served under PLUGIN_PATH, `/api/fitness`) checks for itself: `/mcp` takes only its own access tokens, never
 * a session, and the authorize page treats a session that skipped the second factor of a user who
 * has one as signed out (it asks for the code). Its answers are HTML pages and OAuth errors, which
 * this middleware's JSON 403 would break. `/.well-known/*` is outside `/api` already.
 */
const OWN_CHECK_PREFIXES = [`${PLUGIN_PATH}/`];

/**
 * The path the router will match, for deciding: decoded, lower-case (Strapi's router isn't
 * case-sensitive), runs of slashes collapsed, no trailing slash. Fails closed: a path that can't be
 * decoded, or has dot-segments, gets the check (null here means "check it"), and only exact
 * endpoints are let through.
 */
export const routePath = (raw: string): string | null => {
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  const path = decoded.toLowerCase().replace(/\/{2,}/g, '/').replace(/(.)\/$/, '$1');
  return /(^|\/)\.\.?(\/|$)/.test(path) ? null : path;
};

type Engine = {
  lookupSession(headers: Headers): Promise<{ session: { userId: string; passedSecondFactor?: boolean } | null }>;
};
type Ctx = {
  path: string;
  request: { headers: Record<string, string | string[] | undefined> };
  status: number;
  body: unknown;
};

const hasCredentials = (ctx: Ctx) => {
  const { authorization, cookie } = ctx.request.headers;
  return Boolean(authorization) || (typeof cookie === 'string' && cookie.includes('session_token'));
};

export default (_config: unknown, { strapi }: { strapi: Core.Strapi }) =>
  async (ctx: Ctx, next: () => Promise<unknown>) => {
    const path = routePath(ctx.path);
    // Outside the API (after normalising), an allowed endpoint, or no credentials: nothing to check.
    // A path that can't be normalised is checked.
    if (
      (path !== null && (!path.startsWith('/api/') || ALLOWED.has(path) || OWN_CHECK_PREFIXES.some((p) => path.startsWith(p)))) ||
      !hasCredentials(ctx)
    ) {
      return next();
    }
    const headers = new Headers();
    for (const [name, value] of Object.entries(ctx.request.headers)) {
      if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value);
    }
    const engine = strapi.plugin('end-users').service('engine').get() as Engine;
    const { session } = await engine.lookupSession(headers);
    if (!session || session.passedSecondFactor === true) return next();

    const row = (await strapi.db.query('plugin::end-users.user').findOne({
      where: { documentId: session.userId },
      select: ['twoFactorEnabled'],
    })) as { twoFactorEnabled?: boolean | null } | null;
    if (row?.twoFactorEnabled !== true) return next();

    const message = 'Sign in again with your authenticator app: this session did not use it.';
    ctx.status = 403;
    ctx.body = (path ?? ctx.path.toLowerCase()).startsWith('/api/auth/')
      ? { code: 'TWO_FACTOR_REQUIRED', message }
      : { data: null, error: { status: 403, name: 'ForbiddenError', message, details: { code: 'TWO_FACTOR_REQUIRED' } } };
  };
