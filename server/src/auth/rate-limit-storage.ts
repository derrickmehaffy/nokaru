import type { Core } from '@strapi/strapi';

import { consumeCounter } from '../lib/shared-attempts';

/**
 * Better Auth's rate-limit storage (SEC-065 B), set through `defineAuth({ rateLimit: { customStorage } })`
 * in config/plugins.ts. Better Auth keys its limits on `<client ip>|<path>`; its own database storage
 * kept that key as sent, so each row held a raw IP. Here the key is only ever stored as
 * `keyHashOf(key)` (an HMAC under the attempts key) in the shared `attempts` table, as one counter row
 * per key with Better Auth's own semantics (the same window and max per rule; lib/shared-attempts.ts
 * `consumeCounter`), shared by every instance and purged hourly.
 *
 * Fails closed: if the count can't be read or written, the request is refused (rate limited for the
 * rule's window), never let through uncounted. The key is never logged.
 */
type Rule = { window: number; max: number };

export const AUTH_RATE_SCOPE = 'auth-rate';

export const authRateLimitStorage = {
  async consume(key: string, rule: Rule): Promise<{ allowed: boolean; retryAfter: number | null }> {
    const strapi = (globalThis as { strapi?: Core.Strapi }).strapi;
    try {
      if (!strapi?.db) throw new Error('no database');
      const verdict = await consumeCounter(strapi, AUTH_RATE_SCOPE, key, rule.max, rule.window * 1000);
      return verdict.ok ? { allowed: true, retryAfter: null } : { allowed: false, retryAfter: verdict.retryAfter };
    } catch (error) {
      strapi?.log?.error(`[auth-rate-limit] the count failed, so the request is refused: ${(error as Error).name}`);
      return { allowed: false, retryAfter: rule.window };
    }
  },
};
