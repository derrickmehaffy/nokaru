/**
 * Failed attempts per key in a sliding window, in memory: one instance's own count. Security limits
 * use lib/shared-attempts.ts instead, which every instance shares (SEC-064); this is its fallback
 * where no database is running (unit tests), and the soft per-instance limits (email sends, session
 * calls).
 */
export function createAttemptLimiter({ max, windowMs, maxKeys = 100_000 }: { max: number; windowMs: number; maxKeys?: number }) {
  const failures = new Map<string, number[]>();
  const recent = (key: string, now: number) => (failures.get(key) ?? []).filter((t) => now - t < windowMs);
  /**
   * Keys are chosen by callers (an address, a user id), so the map is bounded. At `maxKeys`, keys
   * with no attempt left in the window go first, then the keys whose last attempt is oldest. A key
   * that is blocked right now is never dropped (dropping it would lift the block), and a new key is
   * never refused: if every held key is blocked, the map grows past the cap instead.
   */
  const makeRoom = (now: number) => {
    if (failures.size < maxKeys) return;
    for (const [k, times] of failures) if (!times.some((t) => now - t < windowMs)) failures.delete(k);
    // The map's order is by last attempt, oldest first (fail re-inserts the key)
    for (const [k, times] of failures) {
      if (failures.size < maxKeys) break;
      if (times.filter((t) => now - t < windowMs).length < max) failures.delete(k);
    }
  };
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
      const kept = [...recent(key, now), now];
      if (!failures.has(key)) makeRoom(now);
      // Re-inserted, so the map's order is by last attempt, oldest first (what makeRoom drops)
      failures.delete(key);
      failures.set(key, kept);
    },
    /** How many attempts `key` has in the window now. */
    count(key: string, now = Date.now()): number {
      return recent(key, now).length;
    },
    /** How many keys are held (for tests and the cap). */
    size(): number {
      return failures.size;
    },
    reset(key: string): void {
      failures.delete(key);
    },
  };
}
