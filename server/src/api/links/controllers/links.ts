import { OPEN_IN_APP_URL } from '../../../lib/site';

/** An auth flow's error code, as Better Auth appends it (`SIGN_IN_REQUIRED`, `TOKEN_EXPIRED`). */
const ERROR_CODE = /^[A-Z][A-Z0-9_]{0,63}$/;

/**
 * GET /api/links/open-in-app: no auth. Redirects a browser to the website's open-in-app page. The
 * target is fixed: nothing in the request chooses it. Only an `error` that is a plain error code is
 * passed on; any other parameter is dropped.
 */
export default {
  openInApp(ctx: { query?: Record<string, unknown>; status: number; redirect(url: string): void; set(name: string, value: string): void }) {
    const target = new URL(OPEN_IN_APP_URL);
    const error = ctx.query?.error;
    if (typeof error === 'string' && ERROR_CODE.test(error)) target.searchParams.set('error', error);
    ctx.set('Cache-Control', 'no-store');
    ctx.set('Referrer-Policy', 'no-referrer');
    ctx.status = 302;
    ctx.redirect(target.toString());
  },
};
