import type { Core } from '@strapi/strapi';

/** What every successful sign-up answers, new address or not. */
export const SIGN_UP_OK_BODY = { status: true } as const;

/**
 * A request path in one canonical form: percent-decoded, lower-cased, repeated slashes collapsed and
 * the trailing slash dropped. It is broader than what Better Auth's router accepts, on purpose: any
 * spelling that could reach the sign-up endpoint maps to the same string, and over-matching is
 * harmless because only 200 answers are rewritten (a path that doesn't route is a 404).
 */
export const canonicalPath = (originalUrl: string): string => {
  let pathname: string;
  try {
    pathname = new URL(originalUrl, 'http://localhost').pathname;
  } catch {
    pathname = originalUrl.split('?')[0] ?? '';
  }
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    // malformed escapes: keep the raw form
  }
  return decoded.toLowerCase().replace(/\/{2,}/g, '/').replace(/\/+$/, '');
};

/**
 * Global middleware: `POST /api/auth/sign-up/email` answers one constant body on every 200, so a
 * sign-up can't be used to find out whether an address has an account.
 *
 * Better Auth answers an existing address with a made-up user (better-auth
 * dist/api/routes/sign-up.mjs:161, the `requireEmailVerification` branch) whose id is 32 characters
 * from its own generator, where a real user's is a 24-character Strapi documentId, and whose
 * `role` is null. Replacing the whole 200 body (and dropping any token or cookie, though none is
 * set while verification is required) removes that difference. Errors (400 password policy, 429
 * rate limit, ...) pass through unchanged. Workaround for EU-001 in docs/end-users-feedback.md:
 * delete this file and its line in config/middlewares.ts once upstream answers both cases alike.
 */
export default (_config: unknown, { strapi }: { strapi: Core.Strapi }) => {
  const target = canonicalPath(`${strapi.config.get('api.rest.prefix', '/api')}/auth/sign-up/email`);

  return async (
    ctx: { method: string; originalUrl: string; status: number; body: unknown; remove(field: string): void },
    next: () => Promise<void>
  ) => {
    await next();
    if (ctx.status === 200 && ctx.method.toUpperCase() === 'POST' && canonicalPath(ctx.originalUrl) === target) {
      ctx.remove('set-auth-token');
      ctx.remove('set-cookie');
      ctx.body = { ...SIGN_UP_OK_BODY };
    }
  };
};
