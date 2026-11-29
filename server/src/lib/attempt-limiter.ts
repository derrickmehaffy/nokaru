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
    fail(key: string, now = Date.now()): void {
      failures.set(key, [...recent(key, now), now]);
    },
    reset(key: string): void {
      failures.delete(key);
    },
  };
}
