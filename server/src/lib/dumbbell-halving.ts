/**
 * The 1.9.1 weight convention (owner decision, 2026-12-16): a dumbbell lift's weight is that of ONE
 * dumbbell; a barbell's is the total with the bar; a stack machine's is the pin; a plate-loaded
 * machine's is the plates only. The owner's earlier entries logged a two-dumbbell lift as the total
 * of both dumbbells, so those sets are halved once, here.
 *
 * Runs once per database (a marker in the core store, written in the same transaction as every
 * halved row), under a lock every instance shares, and only once the cutoff below has passed. Logs counts only, never a weight.
 */
import type { Core } from '@strapi/strapi';

import { TWO_DUMBBELL_LIFTS } from '../shared/gym/weightBasis';
import type { WorkoutSet } from '../shared/schemas';
import { withSharedLock } from './owner-lock';

const SESSION = 'api::workout-session.workout-session';

/**
 * Sets logged before this instant are halved; later ones already use the new convention. Set for 1.9.1
 * (PM, 2026-12-17): no dumbbell set is logged between it and installing 1.9.1. While it's null, or
 * still in the future, nothing runs and no marker is written, so the migration runs on the first boot
 * or hourly sweep after it.
 */
export const DUMBBELL_HALVING_CUTOFF: string | null = '2026-12-17T02:00:00Z';

/** The two-dumbbell lifts (shared/gym/weightBasis.ts): the only sets this halves. */
const TWO = new Set(TWO_DUMBBELL_LIFTS);

/** Stored weights keep two decimals (the app's stepper rounds to 0.01), in lb or kg alike. */
const half = (weight: number) => Math.round((weight / 2 + Number.EPSILON) * 100) / 100;

const ms = (v: unknown): number | null => {
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'string' && v !== '') {
    const t = Date.parse(v);
    return Number.isNaN(t) ? null : t;
  }
  return null;
};

/**
 * One session's sets with every two-dumbbell set logged before the cutoff halved: the lift done is
 * `swapId` when set, else `exerciseId`; when it was logged is the set's `doneAt`, else the session's
 * start. Warm-ups too (their weight is a dumbbell's as well). Anything else is returned as it was.
 */
export function halveSets(sets: unknown, sessionAt: number | null, cutoff: number): { sets: unknown; halved: number } {
  if (!Array.isArray(sets)) return { sets, halved: 0 };
  let halved = 0;
  const out = sets.map((raw) => {
    const set = raw as Partial<WorkoutSet> | null;
    if (!set || typeof set !== 'object' || typeof set.weight !== 'number' || !Number.isFinite(set.weight)) return raw;
    const lift = set.swapId ?? set.exerciseId;
    if (typeof lift !== 'string' || !TWO.has(lift)) return raw;
    const at = ms(set.doneAt) ?? sessionAt;
    if (at === null || at >= cutoff) return raw;
    halved += 1;
    return { ...set, weight: half(set.weight) };
  });
  return { sets: halved > 0 ? out : sets, halved };
}

const doneStore = (strapi: Core.Strapi) => strapi.store({ type: 'core', name: 'nokaru', key: 'dumbbell-halving-migration' });

export type HalvingResult = { ran: false; reason: 'no_cutoff' | 'before_cutoff' | 'already_done' } | { ran: true; sessions: number; sets: number };

/**
 * Halves the two-dumbbell sets logged before the cutoff, once. Each changed session gets a new
 * `updatedAt`, so every phone pulls it on its next sync. Sessions deleted (tombstoned) are left alone.
 */
export async function halveTwoDumbbellWeights(strapi: Core.Strapi, now = new Date(), cutoffIso: string | null = DUMBBELL_HALVING_CUTOFF): Promise<HalvingResult> {
  const cutoff = ms(cutoffIso);
  if (cutoff === null) return { ran: false, reason: 'no_cutoff' };
  if (now.getTime() < cutoff) return { ran: false, reason: 'before_cutoff' };
  const result = await withSharedLock(strapi, 'gym:dumbbell-halving-migration', () =>
    // One transaction for the whole walk and its marker: a throw, a restart or a dropped connection
    // part way rolls every row back, so the next run starts again from the totals and nothing is
    // ever halved twice (QA 3 on #814). The queries and the store join it (Strapi's transaction
    // context); the table is small.
    strapi.db.transaction(async (): Promise<HalvingResult> => {
      if (await doneStore(strapi).get()) return { ran: false, reason: 'already_done' };
      let sessions = 0;
      let sets = 0;
      let after = 0;
      for (;;) {
        const page = (await strapi.db.query(SESSION).findMany({
          where: { id: { $gt: after }, deletedAt: null },
          select: ['id', 'sets', 'startedAt', 'createdAt'],
          orderBy: { id: 'asc' },
          limit: 200,
        })) as Array<{ id: number; sets: unknown; startedAt: unknown; createdAt: unknown }>;
        if (page.length === 0) break;
        for (const row of page) {
          const { sets: next, halved } = halveSets(row.sets, ms(row.startedAt) ?? ms(row.createdAt), cutoff);
          if (halved === 0) continue;
          await strapi.db.query(SESSION).update({ where: { id: row.id }, data: { sets: next, updatedAt: new Date() } });
          sessions += 1;
          sets += halved;
        }
        after = page[page.length - 1].id;
      }
      await doneStore(strapi).set({ value: { at: new Date().toISOString(), sessions, sets } });
      return { ran: true, sessions, sets };
    }),
  );
  if (result.ran) strapi.log.info(`[migration] halved ${result.sets} two-dumbbell sets in ${result.sessions} workout sessions`);
  return result;
}
