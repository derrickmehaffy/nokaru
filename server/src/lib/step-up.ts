import { randomBytes, timingSafeEqual } from 'node:crypto';

import type { Core } from '@strapi/strapi';

import { stepUps } from './shared-attempts';

/**
 * Step-up freshness for raising a connector area in the app (M7, docs/contracts/mcp-write.md §2.2).
 *
 * A raise needs the app session's **last credential check** within FRESH_MS: the later of the
 * session's `createdAt` (written at sign-in, after the password, or the code and the 2FA step) and
 * its last successful step-up, recorded here. A session refresh moves `updatedAt` or `expiresAt`,
 * never `createdAt`, so it never counts (security C, relying on SEC-061: no endpoint mints a session
 * but sign-in).
 *
 * Stored in the shared `attempts` table (lib/shared-attempts.ts, SEC-064), so every instance sees a
 * step-up and a restart keeps it; keyed by the session's id (hashed), never its token (security A),
 * and kept FRESH_MS. Where no database runs (unit tests), an in-memory map instead: bounded, with
 * entries past FRESH_MS dropped on every write and past MAX_ENTRIES the oldest going first.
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

const live = (): Core.Strapi | undefined => {
  const s = (globalThis as { strapi?: Core.Strapi }).strapi;
  return s?.db ? s : undefined;
};

/** A successful step-up for this session (only the step-up endpoint calls it). */
export async function recordStepUp(sessionId: string, userId: string, now = Date.now()): Promise<void> {
  const s = live();
  if (s) return stepUps.record(s, sessionId, userId, FRESH_MS, now);
  prune(now);
  stepped.delete(sessionId);
  stepped.set(sessionId, { at: now, userId });
}

/** Forgets every step-up of a user: on sign-out and on any session revoke (security A). */
export async function clearStepUpsOf(userId: string): Promise<void> {
  const s = live();
  if (s) return stepUps.clearUser(s, userId);
  for (const [id, entry] of stepped) if (entry.userId === userId) stepped.delete(id);
}

/** Whether the session's last credential check is within FRESH_MS. */
export async function isFresh(session: { id: string; createdAt: Date | string }, now = Date.now()): Promise<boolean> {
  const created = new Date(session.createdAt).getTime();
  const s = live();
  const memory = stepped.get(session.id);
  const step = s ? await stepUps.latest(s, session.id, FRESH_MS, now) : memory && now - memory.at < FRESH_MS ? memory.at : null;
  const last = Math.max(Number.isFinite(created) ? created : 0, step ?? 0);
  return now - last < FRESH_MS;
}

/** Tests only. */
export const resetStepUps = async (): Promise<void> => {
  stepped.clear();
  const s = live();
  if (s) await stepUps.clearAll(s);
};

/**
 * The header the settings PATCH sends its in-process step-up call with (QA 1 on #262): the step-up
 * endpoint answers only calls carrying it, so a client can't call it directly and pick its own
 * x-forwarded-for for the per-IP limiter. Only the PATCH, which sets that header from the address
 * Koa resolved, reaches it.
 */
export const INTERNAL_HEADER = 'x-nokaru-step-up';

// A random secret per process, on a global key so every loaded copy of this file shares it. Never
// logged, never sent anywhere but in-process (engine.handle), and changed on every restart
const SECRET_KEY = Symbol.for('nokaru.stepUpInternal');
const secretHolder = globalThis as unknown as Record<symbol, string | undefined>;

/** The process's internal step-up secret. */
export const internalStepUpSecret = (): string => (secretHolder[SECRET_KEY] ??= randomBytes(32).toString('hex'));

/** Whether `value` is the internal secret, compared in constant time. */
export function isInternalStepUp(value: string | null | undefined): boolean {
  if (typeof value !== 'string') return false;
  const expected = Buffer.from(internalStepUpSecret());
  const given = Buffer.from(value);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
