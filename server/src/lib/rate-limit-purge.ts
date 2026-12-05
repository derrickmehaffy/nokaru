import type { Core } from '@strapi/strapi';

/**
 * Better Auth's sign-in rate limits, purged (SEC-065). Its database limiter keys each row on the
 * client IP and the path (`<ip>|<path>`), and prunes old rows only when some later request resets a
 * window, so on a quiet server a raw IP could stay for days. This job deletes every row whose
 * `lastRequest` is older than the longest window any rule uses: such a row restarts at 1 anyway, so
 * nothing about the limits changes.
 */
export const RATE_LIMIT = 'plugin::end-users.rate-limit';

/**
 * The longest window of Better Auth's own rules (its special rules and its plugins' rules), in
 * seconds. tests/lib/rate-limit-purge.test.ts reads the installed library and fails if any rule
 * there is longer, so an upgrade can't add a rule that outlives the purge unnoticed.
 */
export const BUILT_IN_MAX_WINDOW_S = 60;
/** Better Auth's default window when the config sets none. */
const DEFAULT_WINDOW_S = 10;

/** The longest window any rule uses, from the end-users plugin's `rateLimit` config, in ms. */
export function longestRateLimitWindowMs(strapi: Core.Strapi): number {
  const config = (strapi.config.get('plugin::end-users.rateLimit') ?? {}) as { window?: unknown; customRules?: Record<string, unknown> };
  const windows: number[] = [BUILT_IN_MAX_WINDOW_S, typeof config.window === 'number' ? config.window : DEFAULT_WINDOW_S];
  for (const rule of Object.values(config.customRules ?? {})) {
    const window = rule && typeof rule === 'object' ? (rule as { window?: unknown }).window : undefined;
    if (typeof window === 'number') windows.push(window);
  }
  return Math.max(...windows.filter((w) => Number.isFinite(w) && w > 0)) * 1000;
}

/** Deletes every rate-limit row whose window has run out; answers how many went. */
export async function purgeRateLimits(strapi: Core.Strapi, now = Date.now()): Promise<number> {
  const cutoff = now - longestRateLimitWindowMs(strapi);
  const { count } = (await strapi.db.query(RATE_LIMIT as never).deleteMany({ where: { lastRequest: { $lt: cutoff } } })) as { count: number };
  return count;
}
