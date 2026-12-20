import type { Core } from '@strapi/strapi';

import { FOOD_PROFILE_FIELD_NAMES, FoodProfileAnswers, type FoodProfile, type FoodProfilePatch } from '../shared/food-profile';
import { acquireLocalLock, sharedLockInTransaction } from './owner-lock';

/**
 * The food profile (docs/contracts/food-profile.md): one row per user, owner-only. The server stores
 * and returns it; it never ranks. The answers are private user text: never logged (counts only).
 */
export const FOOD_PROFILE = 'api::food-profile.food-profile';

/**
 * FOOD_PROFILE_LIVE (§6): the feature is announced (`foodProfile: true`) and its endpoints answer
 * only while it's on. A code switch, never an env flag (owner rule, 2026-12-06: no env feature
 * flags), as `DAY_TAG_WRITES_LIVE` was. On since Site's "Food preferences" privacy line (#674) went
 * live (2026-12-20, §8.5), with Security's three §8.5 conditions met.
 */
export const FOOD_PROFILE_LIVE = true;
let live: boolean = FOOD_PROFILE_LIVE;
/** Tests only: switch the feature on in this module copy (tests/helpers/food-profile-live.ts does both copies). */
export const setFoodProfileLive = (on: boolean): void => {
  live = on;
};
export const foodProfileOn = (): boolean => live;

type Row = { id: number; answeredAt: string | Date | null; updatedAt: string | Date } & Record<string, unknown>;

const SELECT = ['id', ...FOOD_PROFILE_FIELD_NAMES, 'answeredAt', 'updatedAt'];

const iso = (v: string | Date) => new Date(v).toISOString();

/** The row as the app reads it (§2): every field, `null` for a skipped one. */
const profileOf = (row: Row): FoodProfile => {
  const out: Record<string, unknown> = {};
  for (const name of FOOD_PROFILE_FIELD_NAMES) out[name] = row[name] ?? null;
  return { ...(out as FoodProfileAnswers), answeredAt: row.answeredAt ? iso(row.answeredAt) : null, updatedAt: iso(row.updatedAt) };
};

/** Claude's change rows (mcp-changes.ts); the profile's are `type: 'food_profile'`. */
const FOOD_PROFILE_CHANGES = 'api::mcp-change.mcp-change';

const read = async (strapi: Core.Strapi, userId: number): Promise<Row | null> =>
  (await strapi.db.query(FOOD_PROFILE).findOne({ where: { ownerId: userId }, select: SELECT })) as Row | null;

export async function getFoodProfile(strapi: Core.Strapi, userId: number): Promise<FoodProfile | null> {
  const row = await read(strapi, userId);
  return row ? profileOf(row) : null;
}

/** The owner's write lock: on this instance and, on Postgres, across instances, until the transaction ends. */
async function withProfileLock<T>(strapi: Core.Strapi, userId: number, body: () => Promise<T>): Promise<T> {
  const key = `food-profile:${userId}`;
  const release = await acquireLocalLock(key);
  try {
    return await strapi.db.transaction(async ({ trx, onCommit, onRollback }: { trx: unknown; onCommit(cb: () => void): void; onRollback(cb: () => void): void }) => {
      await sharedLockInTransaction(strapi, trx, key);
      onCommit(release);
      onRollback(release);
      return body();
    });
  } catch (error) {
    release();
    throw error;
  }
}

/** The database's unique index refused a second row for the owner (SQLite or Postgres). */
const isOwnerConflict = (error: unknown): boolean => {
  const e = error as { code?: string; message?: string } | null;
  if (!e || typeof e !== 'object') return false;
  return e.code === 'SQLITE_CONSTRAINT_UNIQUE' || e.code === '23505' || /UNIQUE constraint failed|duplicate key/i.test(e.message ?? '');
};

export type PatchOutcome = { ok: true; profile: FoodProfile | null } | { ok: false; issues: Array<{ path: PropertyKey[]; code: string }> };

/**
 * `PATCH` (§4), already parsed: read, merge the fields sent (an array replaced whole), validate the
 * merged answers, write, in one transaction under the owner's lock. `finished` sets `answeredAt` from
 * the server's clock. `{}` changes nothing, and with no profile creates nothing (answers null).
 */
/**
 * mcp-food-profile.md §4: a connector write's checks and its change row, inside the same lock and
 * transaction as the write. `guard` sees the stored profile first (it may throw, or answer `skip`
 * to write nothing); `after` runs once the row is written.
 */
export interface PatchHooks {
  /** `skip`: write nothing (the same value). `preview`: write nothing, the caller asks first (a sentinel, never a throw across the transaction). */
  guard?(held: FoodProfile | null): Promise<'skip' | 'preview' | void> | 'skip' | 'preview' | void;
  after?(before: FoodProfile | null, saved: FoodProfile | null): Promise<void>;
}

async function applyOnce(strapi: Core.Strapi, userId: number, patch: FoodProfilePatch, now: Date, hooks: PatchHooks = {}): Promise<PatchOutcome> {
  return withProfileLock(strapi, userId, async () => {
    const held = await read(strapi, userId);
    const before = held ? profileOf(held) : null;
    const verdict = hooks.guard ? await hooks.guard(before) : undefined;
    if (verdict === 'skip' || verdict === 'preview') return { ok: true, profile: before };
    const { finished, ...fields } = patch;
    const changed = Object.keys(fields).length > 0 || finished === true;
    if (!changed) return { ok: true, profile: held ? profileOf(held) : null };

    const merged: Record<string, unknown> = {};
    for (const name of FOOD_PROFILE_FIELD_NAMES) merged[name] = name in fields ? (fields as Record<string, unknown>)[name] : (held?.[name] ?? null);
    const valid = FoodProfileAnswers.safeParse(merged);
    if (!valid.success) return { ok: false, issues: valid.error.issues };

    const data: Record<string, unknown> = { ...valid.data };
    if (finished) data.answeredAt = now;
    if (held) {
      await strapi.db.query(FOOD_PROFILE).update({ where: { id: held.id }, data });
    } else {
      await strapi.db.query(FOOD_PROFILE).create({ data: { ...data, owner: userId, ownerId: userId } });
    }
    const saved = await read(strapi, userId);
    const profile = saved ? profileOf(saved) : null;
    if (hooks.after) await hooks.after(before, profile);
    return { ok: true, profile };
  });
}

/**
 * `PATCH` with the race rule of §2: when two first patches race and the database refuses the second
 * row (the unique `ownerId`), the loser re-reads and applies its patch to the winner's row. The lock
 * makes that rare; the unique index makes a second row impossible.
 */
export async function patchFoodProfile(strapi: Core.Strapi, userId: number, patch: FoodProfilePatch, now = new Date(), hooks: PatchHooks = {}): Promise<PatchOutcome> {
  try {
    return await applyOnce(strapi, userId, patch, now, hooks);
  } catch (error) {
    if (!isOwnerConflict(error)) throw error;
    return applyOnce(strapi, userId, patch, now, hooks);
  }
}

/**
 * `DELETE` (§4): a hard delete of the owner's row, not a tombstone. Nothing there is fine. With it,
 * in the same transaction, the owner's Claude change rows for the profile (mcp-food-profile.md §4,
 * QA 3 and Security on #1077): their snapshots hold earlier answers, so none survives a clear, and
 * there's nothing left to undo.
 */
export async function deleteFoodProfile(strapi: Core.Strapi, userId: number): Promise<void> {
  await withProfileLock(strapi, userId, async () => {
    await strapi.db.query(FOOD_PROFILE).deleteMany({ where: { ownerId: userId } });
    await strapi.db.query(FOOD_PROFILE_CHANGES).deleteMany({ where: { owner: { id: userId }, type: 'food_profile' } });
  });
}
