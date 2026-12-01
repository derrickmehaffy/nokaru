/**
 * Step-up freshness for raising a connector area in the app (M7, docs/contracts/mcp-write.md §2.2).
 *
 * A raise needs the app session's **last credential check** within FRESH_MS: the later of the
 * session's `createdAt` (written at sign-in, after the password, or the code and the 2FA step) and
 * its last successful step-up, recorded here. A session refresh moves `updatedAt` or `expiresAt`,
 * never `createdAt`, so it never counts (security C, relying on SEC-061: no endpoint mints a session
 * but sign-in).
 *
 * In memory (one instance: Strapi Cloud runs one): a restart only means asking again. Keyed by the
 * session's id, never its token (security A). Bounded: entries past FRESH_MS are dropped on every
 * write, and past MAX_ENTRIES the oldest go first.
 */
export const FRESH_MS = 10 * 60 * 1000;
const MAX_ENTRIES = 10_000;

// On a global key, not module-local: Strapi loads the compiled copy of this file (dist/), and a test
// may load another copy; every copy must see the same map (as connectedAppsRevokers does)
const KEY = Symbol.for('nokaru.stepUps');
const holder = globalThis as unknown as Record<symbol, Map<string, { at: number; userId: string }> | undefined>;
const stepped: Map<string, { at: number; userId: string }> = (holder[KEY] ??= new Map());

const prune = (now: number) => {
  for (const [id, entry] of stepped) if (now - entry.at >= FRESH_MS) stepped.delete(id);
  // Insertion order is oldest first (record re-inserts)
  while (stepped.size >= MAX_ENTRIES) {
    const oldest = stepped.keys().next().value;
    if (oldest === undefined) break;
    stepped.delete(oldest);
  }
};

/** A successful step-up for this session (only the step-up endpoint calls it). */
export function recordStepUp(sessionId: string, userId: string, now = Date.now()): void {
  prune(now);
  stepped.delete(sessionId);
  stepped.set(sessionId, { at: now, userId });
}

/** Forgets every step-up of a user: on sign-out and on any session revoke (security A). */
export function clearStepUpsOf(userId: string): void {
  for (const [id, entry] of stepped) if (entry.userId === userId) stepped.delete(id);
}

/** Whether the session's last credential check is within FRESH_MS. */
export function isFresh(session: { id: string; createdAt: Date | string }, now = Date.now()): boolean {
  const created = new Date(session.createdAt).getTime();
  const step = stepped.get(session.id);
  const last = Math.max(Number.isFinite(created) ? created : 0, step && now - step.at < FRESH_MS ? step.at : 0);
  return now - last < FRESH_MS;
}

/** Tests only. */
export const resetStepUps = (): void => stepped.clear();
