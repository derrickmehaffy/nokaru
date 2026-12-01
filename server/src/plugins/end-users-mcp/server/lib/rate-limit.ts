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

/**
 * A store for the limits every instance must share (SEC-064), registered by the app at boot
 * (src/index.ts: the shared `attempts` table). On a global key, as every loaded copy of this file
 * must use the same one. Without it, each scope falls back to an in-memory limiter.
 */
export type RateStore = (scope: string, key: string, max: number, windowMs: number) => Promise<{ ok: true } | { ok: false; retryAfter: number }>;
const STORE = Symbol.for('end-users-mcp.rateStore');
type Shared = { store?: RateStore; memory: Map<string, ReturnType<typeof createRateLimiter>> };
const holder = globalThis as unknown as Record<symbol, Shared | undefined>;
const shared: Shared = (holder[STORE] ??= { memory: new Map() });

export const setRateStore = (store: RateStore | undefined): void => {
  shared.store = store;
};

/** One call against `scope`'s limit of `max` per `windowMs`, shared by every instance when a store is set. */
export async function consumeShared(scope: string, key: string, max: number, windowMs: number): Promise<{ ok: true } | { ok: false; retryAfter: number }> {
  const name = `${scope}:${max}:${windowMs}`;
  let limiter = shared.memory.get(name);
  if (!limiter) {
    limiter = createRateLimiter({ max, windowMs });
    shared.memory.set(name, limiter);
  }
  // This instance's own count first: a cheap gate, so a flood is refused without a database
  // transaction for every request (security on #341). The shared count then decides
  const local = limiter.consume(key);
  if (!local.ok || !shared.store) return local;
  return shared.store(scope, key, max, windowMs);
}
