/**
 * A sliding-window limiter per key, in memory (Strapi Cloud runs one instance). `consume` checks and
 * counts in one synchronous step, so concurrent calls can't all pass.
 */
export function createRateLimiter({ max, windowMs }: { max: number; windowMs: number }) {
  const hits = new Map<string, number[]>();
  let calls = 0;
  /** Drops keys with nothing left in the window, so the map can't grow without bound (SEC-026). */
  const prune = (now: number) => {
    for (const [key, times] of hits) if (times.length === 0 || now - times[times.length - 1] >= windowMs) hits.delete(key);
  };
  return {
    /** `ok`, or the seconds until the oldest counted call leaves the window. */
    consume(key: string, now = Date.now()): { ok: true } | { ok: false; retryAfter: number } {
      calls += 1;
      if (calls % 500 === 0) prune(now);
      const kept = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
      if (kept.length >= max) {
        hits.set(key, kept);
        return { ok: false, retryAfter: Math.max(1, Math.ceil((kept[0] + windowMs - now) / 1000)) };
      }
      kept.push(now);
      hits.set(key, kept);
      return { ok: true };
    },
    prune,
    size: () => hits.size,
    reset(key?: string) {
      if (key === undefined) hits.clear();
      else hits.delete(key);
    },
  };
}
