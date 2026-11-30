/**
 * Per-address limits on the calls that send an email to an address someone types: a password
 * reset, a verification resend, a sign-in code, and sign-up. They're keyed by the endpoint and the
 * **target address**, never by the caller's IP, so a caller who changes the address they appear to
 * come from (or a proxy count set wrong) still can't flood one mailbox. Better Auth's own per-IP
 * limits stay as they are; these are added on top.
 *
 * - 3 per address per 15 minutes, and 10 per address per day, for each endpoint.
 * - The address is trimmed and lower-cased. Plus-addressing is kept as it is (`sam+a@x` and `sam@x`
 *   are two addresses): providers differ, and guessing their rules would merge real addresses.
 * - The refusal is the same 429 whether or not the address has an account (no enumeration): the
 *   limit counts calls, it never looks the address up.
 */
import type { BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthMiddleware } from 'better-auth/api';

import { createAttemptLimiter } from '../lib/attempt-limiter';

export const EMAIL_SEND_PATHS = ['/request-password-reset', '/send-verification-email', '/email-otp/send-verification-otp', '/sign-up/email'] as const;

/**
 * The two windows, kept on a global key: Strapi loads the compiled copy of this file (dist/) and a
 * test may load another, and both must count against one budget.
 */
type Limiter = ReturnType<typeof createAttemptLimiter>;
const registry = globalThis as unknown as Record<symbol, { perQuarterHour: Limiter; perDay: Limiter } | undefined>;
const LIMITERS = Symbol.for('nokaru.emailSendLimits');
const limiters = (registry[LIMITERS] ??= {
  perQuarterHour: createAttemptLimiter({ max: 3, windowMs: 15 * 60 * 1000 }),
  perDay: createAttemptLimiter({ max: 10, windowMs: 24 * 60 * 60 * 1000 }),
});
export const { perQuarterHour, perDay } = limiters;

/** The address as the limit counts it: trimmed and lower-cased; nothing else is changed. */
export const normalizeAddress = (email: string): string => email.normalize('NFC').trim().toLowerCase();

const isPlain = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export const emailSendLimits = (): BetterAuthPlugin => ({
  id: 'nokaru-email-send-limits',
  hooks: {
    before: [
      {
        matcher: (c) => (EMAIL_SEND_PATHS as readonly string[]).includes(c.path as string),
        handler: createAuthMiddleware(async (ctx) => {
          const body = (ctx as { body?: unknown }).body;
          const email = isPlain(body) ? body.email : undefined;
          // Not an address: the endpoint's own validation answers
          if (typeof email !== 'string' || email.trim() === '') return;
          const key = `${ctx.path}:${normalizeAddress(email)}`;
          // Both windows are checked before either counts, so a refusal costs nothing
          if (perQuarterHour.blocked(key) || perDay.blocked(key)) {
            throw new APIError('TOO_MANY_REQUESTS', { code: 'TOO_MANY_REQUESTS', message: 'Too many requests for this address: try again later.' });
          }
          perQuarterHour.fail(key);
          perDay.fail(key);
        }),
      },
    ],
  },
});
