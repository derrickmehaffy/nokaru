/**
 * Last time's choice per slot, per gym (brief §3.2, A5): for each slot, what the most
 * recent session at the same gym did for it (`swapId ?? exerciseId`), so selectExercise
 * keeps it while it is still possible there. A session where the slot has no sets
 * (skipped) says nothing about it; the search goes on to the one before.
 *
 * "The same gym": a session names its gym by the gym's clientId (before it syncs), its
 * documentId, or (gymId null, backfill pending) its local gymClientId; all count. The
 * null gym is its own gym: sessions with no gym, phase 1 sessions included.
 */
import { and, desc, isNull, or, sql } from 'drizzle-orm';
import { SLOTS } from '@nokaru/shared';

import type { Db } from '@/data/db';
import type { GymRow } from '@/features/gyms/schema';
import type { SlotId } from './library';
import { workoutSessions } from './schema';

/**
 * #955 (gym.md "Imported sessions"): Nokaru's own sessions before imported ones, as the first sort
 * key. "Last time", the prefill and the hint use the latest Nokaru session that has the lift, and an
 * import only when none has it.
 */
export const nokaruFirst = sql`(${workoutSessions.importedFrom} is not null)`;

/** How many sessions at the gym to look back through for a slot not found yet. */
const LOOKBACK = 30;

/** A gym as a session names it: by its clientId, or its documentId once synced. */
export type GymKey = Pick<GymRow, 'clientId' | 'documentId'>;

/**
 * The SQL condition for "a session at this gym" (see the file comment); null is the null
 * gym. lastWeights uses it too.
 */
export function atGymWhere(gym: GymKey | null) {
  const ref = sql`coalesce(${workoutSessions.gymId}, ${workoutSessions.gymClientId})`;
  return gym
    ? gym.documentId
      ? or(sql`${ref} = ${gym.clientId}`, sql`${ref} = ${gym.documentId}`)
      : sql`${ref} = ${gym.clientId}`
    : and(isNull(workoutSessions.gymId), isNull(workoutSessions.gymClientId));
}

export function lastUsedBySlot(db: Db, gym: GymKey | null): Record<SlotId, string | null> {
  const out = Object.fromEntries(SLOTS.map((s) => [s, null])) as Record<SlotId, string | null>;
  const atGym = atGymWhere(gym);
  const rows = db
    .select({ sets: workoutSessions.sets })
    .from(workoutSessions)
    // Sessions with sets only: bonus walks say nothing about a slot (lastUsedAt still counts them).
    .where(and(isNull(workoutSessions.deletedAt), sql`json_array_length(${workoutSessions.sets}) > 0`, atGym))
    .orderBy(nokaruFirst, desc(workoutSessions.sequenceNo), desc(workoutSessions.startedAt))
    .limit(LOOKBACK)
    .all();
  let left = SLOTS.length;
  for (const { sets } of rows) {
    for (const slot of SLOTS as readonly SlotId[]) {
      if (out[slot] !== null) continue;
      const set = sets.find((s) => s.exerciseId === slot);
      if (!set) continue;
      out[slot] = set.swapId ?? set.exerciseId;
      left--;
    }
    if (left === 0) break;
  }
  return out;
}
