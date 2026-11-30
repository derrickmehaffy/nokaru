/**
 * Limits on the calls that send an email to an address someone types: a password reset, a
 * verification resend or sign-up, a sign-in code, and a change of email. They're keyed by the
 * **target address**, never by the caller's IP, so a caller who changes the address they appear to
 * come from (or a proxy count set wrong) still can't flood one mailbox. Better Auth's own per-IP
 * limits stay as they are; these are added on top.
 *
 * - **Per address and purpose:** 3 per 15 minutes and 30 per day. The purposes are reset,
 *   verify (sign-up included), sign-in and change-email; every route of a purpose shares one budget.
 *   The address is trimmed and lower-cased, and plus-addressing is kept (`sam+a@x` and `sam@x` are
 *   two keys here).
 * - **Per mailbox:** 30 per day over every purpose. The mailbox key drops a `+suffix` and, for
 *   Gmail, the dots, so the variants that land in one inbox share it. It's used for counting only:
 *   the address itself is never changed.
 * - **Everything together:** a daily ceiling (`EMAIL_SEND_DAILY_CEILING`, 500 by default); past
 *   it every send is refused and a warning is logged.
 * - The refusal is the same 429 whether or not the address has an account (no enumeration): the
 *   limits count calls, they never look the address up.
 *
 * The trade-off: someone who knows an address can use up its budget for the day, so its owner may
 * have to wait for a reset or a code. That is the price of bounding the mail one inbox receives.
 */
import type { BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthMiddleware } from 'better-auth/api';

import { createAttemptLimiter } from '../lib/attempt-limiter';

type Body = Record<string, unknown>;
type Purpose = 'reset' | 'verify' | 'sign-in' | 'change-email';

/** The email OTP plugin's `type`, as a purpose. Anything else counts as a reset (the strictest). */
const otpPurpose = (b: Body): Purpose => (b.type === 'email-verification' ? 'verify' : b.type === 'sign-in' ? 'sign-in' : 'reset');

/**
 * Every call that emails an address given in its body, and the purpose budget it counts against.
 * The routes of one purpose share a budget, so switching route never doubles the allowance.
 */
export const EMAIL_SEND_ROUTES: Record<string, { field: 'email' | 'newEmail'; purpose: (body: Body) => Purpose }> = {
  '/request-password-reset': { field: 'email', purpose: () => 'reset' },
  '/email-otp/request-password-reset': { field: 'email', purpose: () => 'reset' },
  '/forget-password/email-otp': { field: 'email', purpose: () => 'reset' },
  '/send-verification-email': { field: 'email', purpose: () => 'verify' },
  '/sign-up/email': { field: 'email', purpose: () => 'verify' },
  '/email-otp/send-verification-otp': { field: 'email', purpose: otpPurpose },
  '/email-otp/request-email-change': { field: 'newEmail', purpose: () => 'change-email' },
  '/change-email': { field: 'newEmail', purpose: () => 'change-email' },
};
export const EMAIL_SEND_PATHS = Object.keys(EMAIL_SEND_ROUTES);

/**
 * The Better Auth endpoints that can send an email but not to an address the caller types, and
 * why they're not limited here. The coverage test fails on any sending endpoint in neither list.
 */
export const NOT_A_TYPED_ADDRESS: Record<string, string> = {
  '/sign-in/email': 'sends a verification link only after the right password',
  '/sign-in/username': 'sends a verification link only after the right password',
  '/verify-email': 'sends only to an address inside a signed token it is given',
  '/delete-user': "emails the signed-in user's own address",
  '/email-otp/change-email': 'redeems a code; sends nothing',
  '/two-factor/enable': "emails the signed-in user's own address",
  '/two-factor/disable': "emails the signed-in user's own address",
  '/two-factor/send-otp': 'emails the address of the account in the two-factor challenge',
  '/two-factor/verify-otp': 'checks a code; sends nothing',
};

/** A plausible address to count: a string of at most 254 characters with one `@` in it. */
export const countable = (v: unknown): v is string =>
  typeof v === 'string' && v.trim().length > 2 && v.length <= 254 && v.split('@').length === 2;

/** The address as the per-address limit counts it: trimmed and lower-cased; nothing else. */
export const normalizeAddress = (email: string): string => email.normalize('NFC').trim().toLowerCase();

const GMAIL = new Set(['gmail.com', 'googlemail.com']);

/**
 * The inbox an address lands in, for counting only: no `+suffix`, and for Gmail no dots and one
 * domain. It's never used to send or to look anything up.
 */
export const mailboxOf = (email: string): string => {
  const [local, domain] = normalizeAddress(email).split('@');
  let box = local.split('+')[0] || local;
  if (GMAIL.has(domain)) box = box.replace(/\./g, '') || box;
  return `${box}@${GMAIL.has(domain) ? 'gmail.com' : domain}`;
};

const DAY = 24 * 60 * 60 * 1000;
const ALL = 'all';

/**
 * The limiters, kept on a global key: Strapi loads the compiled copy of this file (dist/) and a
 * test may load another, and both must count against one budget.
 */
type Limiter = ReturnType<typeof createAttemptLimiter>;
type State = {
  perQuarterHour: Limiter;
  perDay: Limiter;
  perMailbox: Limiter;
  everything: Limiter;
  settings: { dailyCeiling: number; lastAlertAt: number };
};
const registry = globalThis as unknown as Record<symbol, State | undefined>;
const STATE = Symbol.for('nokaru.emailSendLimits');
const state = (registry[STATE] ??= {
  perQuarterHour: createAttemptLimiter({ max: 3, windowMs: 15 * 60 * 1000, maxKeys: 50_000 }),
  perDay: createAttemptLimiter({ max: 30, windowMs: DAY, maxKeys: 50_000 }),
  perMailbox: createAttemptLimiter({ max: 30, windowMs: DAY, maxKeys: 50_000 }),
  // One key; the ceiling is compared with its count, so it can come from the config
  everything: createAttemptLimiter({ max: Number.MAX_SAFE_INTEGER, windowMs: DAY, maxKeys: 1 }),
  settings: { dailyCeiling: 500, lastAlertAt: 0 },
});
export const { perQuarterHour, perDay, perMailbox, everything, settings } = state;

const isPlain = (v: unknown): v is Body => typeof v === 'object' && v !== null && !Array.isArray(v);

const tooMany = () =>
  new APIError('TOO_MANY_REQUESTS', { code: 'TOO_MANY_REQUESTS', message: 'Too many requests for this address: try again later.' });

/** Logs that the ceiling was reached, at most once an hour (no address in it). */
const alert = (ceiling: number, now: number) => {
  if (now - settings.lastAlertAt < 60 * 60 * 1000) return;
  settings.lastAlertAt = now;
  const log = (globalThis as { strapi?: { log?: { warn(m: string): void } } }).strapi?.log;
  const message = `[email-send-limits] the daily ceiling of ${ceiling} auth emails was reached: every send is refused until the oldest of them is a day old`;
  if (log) log.warn(message);
  else console.warn(message);
};

export const emailSendLimits = ({ dailyCeiling = 500 }: { dailyCeiling?: number } = {}): BetterAuthPlugin => {
  settings.dailyCeiling = dailyCeiling;
  return {
    id: 'nokaru-email-send-limits',
    hooks: {
      before: [
        {
          matcher: (c) => EMAIL_SEND_PATHS.includes(c.path as string),
          handler: createAuthMiddleware(async (ctx) => {
            const route = EMAIL_SEND_ROUTES[ctx.path as string];
            const body = (ctx as { body?: unknown }).body;
            if (!route || !isPlain(body)) return;
            const email = body[route.field];
            // Not a string: the endpoint's own validation answers (nothing would be sent)
            if (typeof email !== 'string') return;
            // A string we can't count is refused here, never sent uncounted (fails closed)
            if (!countable(email)) throw new APIError('BAD_REQUEST', { code: 'INVALID_EMAIL', message: 'Invalid email' });
            const now = Date.now();
            const key = `${route.purpose(body)}:${normalizeAddress(email)}`;
            const box = mailboxOf(email);
            if (everything.count(ALL, now) >= settings.dailyCeiling) {
              alert(settings.dailyCeiling, now);
              throw tooMany();
            }
            // Every limit is checked before any counts, so a refusal costs nothing
            if (perQuarterHour.blocked(key, now) || perDay.blocked(key, now) || perMailbox.blocked(box, now)) throw tooMany();
            perQuarterHour.fail(key, now);
            perDay.fail(key, now);
            perMailbox.fail(box, now);
            everything.fail(ALL, now);
          }),
        },
      ],
    },
  };
};
