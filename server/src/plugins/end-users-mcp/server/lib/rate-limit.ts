/**
 * A sliding-window limiter per key, in memory (Strapi Cloud runs one instance). `consume` checks and
 * counts in one synchronous step, so concurrent calls can't all pass.
 */
export function createRateLimiter({ max, windowMs }: { max: number; windowMs: number }) {
  const hits = new Map<string, number[]>();
  return {
    /** `ok`, or the seconds until the oldest counted call leaves the window. */
    consume(key: string, now = Date.now()): { ok: true } | { ok: false; retryAfter: number } {
      const kept = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
      if (kept.length >= max) {
        hits.set(key, kept);
        return { ok: false, retryAfter: Math.max(1, Math.ceil((kept[0] + windowMs - now) / 1000)) };
      }
      kept.push(now);
      hits.set(key, kept);
      return { ok: true };
    },
    reset(key?: string) {
      if (key === undefined) hits.clear();
      else hits.delete(key);
    },
  };
}
