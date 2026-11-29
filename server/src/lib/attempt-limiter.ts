/**
 * Failed attempts per key in a sliding window, in memory (one instance: Strapi Cloud runs one).
 * Used where Better Auth's own limiter doesn't reach, such as `DELETE /api/me`'s password check.
 */
export function createAttemptLimiter({ max, windowMs }: { max: number; windowMs: number }) {
  const failures = new Map<string, number[]>();
  const recent = (key: string, now: number) => (failures.get(key) ?? []).filter((t) => now - t < windowMs);
  return {
    /** Whether `key` has used up its failed attempts. */
    blocked(key: string, now = Date.now()): boolean {
      const kept = recent(key, now);
      if (kept.length === 0) failures.delete(key);
      else failures.set(key, kept);
      return kept.length >= max;
    },
    /**
     * Checks and records one attempt in a single synchronous step: false when `key` is blocked,
     * else the attempt counts until `reset` (call it on success). With no await between the check
     * and the record, concurrent attempts can't all pass the check before any is counted.
     */
    consume(key: string, now = Date.now()): boolean {
      if (this.blocked(key, now)) return false;
      this.fail(key, now);
      return true;
    },
    fail(key: string, now = Date.now()): void {
      failures.set(key, [...recent(key, now), now]);
    },
    reset(key: string): void {
      failures.delete(key);
    },
  };
}
