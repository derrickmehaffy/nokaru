/**
 * "Did anything hurt?" on a gym session's review (#994; gym.md "Slot outcomes and something hurt"):
 * the user's own answer, set, changed or cleared (null) at any time. The usual offline write: the
 * local row and a `workout_sessions` update carrying `somethingHurt` alone (outbox.enqueue), so
 * nothing else on the session is touched.
 *
 * Health data: owner-only, in export and deletion with the session, never on the connector, and
 * **never logged**. The answer is parsed with the shared schema before it is queued, so a bad value
 * is refused here; the RangeError names the rule, never what was typed.
 */
import { SomethingHurt } from '@nokaru/shared';

import type { Db } from '@/data/db';
import { enqueue } from '@/data/outbox';

export type HurtAnswer = SomethingHurt;
export type HurtArea = NonNullable<SomethingHurt['area']>;
export const HURT_AREAS: readonly HurtArea[] = ['knee', 'back', 'shoulder', 'other'];
export const HURT_NOTE_MAX = 100;

/** A note as stored: trimmed, at most 100 characters; blank is none. */
export function cleanNote(raw: string): string | null {
  const t = raw.trim().slice(0, HURT_NOTE_MAX).trim();
  return t === '' ? null : t;
}

/** Sets (or, with null, clears) a session's answer. Throws a RangeError, naming no value, on a refused one. */
export async function setSomethingHurt(db: Db, clientId: string, hurt: HurtAnswer | null): Promise<void> {
  let value: HurtAnswer | null = null;
  if (hurt !== null) {
    const parsed = SomethingHurt.safeParse(hurt);
    if (!parsed.success) throw new RangeError('somethingHurt: area and note only with yes; a note is 1–100 characters');
    value = parsed.data;
  }
  await enqueue(db, { entity: 'workout_sessions', clientId, op: 'update', payload: { somethingHurt: value } });
}
