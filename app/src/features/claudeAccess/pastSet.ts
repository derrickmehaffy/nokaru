/**
 * A past-session set edit in "Changes by Claude" (mcp-past-sets.md §4): the row's words from the
 * phone's own copy of the session. The server sends ids only (the session's documentId, the set's
 * exerciseId and setIndex, whether it was a warm-up): no weight, reps or exercise text.
 *
 * "Leg press, set 2 · Dec 1": the lift as the set is stored here now (its swap's name when it has
 * one), the working set's number among that lift's working sets, and the session's day. A removed
 * set isn't in the session any more, so it has no number; a warm-up reads "warm-up". A session
 * this phone doesn't have (not synced yet, or purged) has no words: the row shows the tool's line.
 * A lift changed or added (§7c, `pastLift`): "Dumbbell bench press → Barbell bench press · Dec 1",
 * or the added lift's name.
 */
import { eq } from 'drizzle-orm';

import type { Db } from '@/data/db';
import { shortDate } from '@/features/gym/plan';
import { liftName } from '@/features/gym/library';
import { workoutSessions, type WorkoutSet } from '@/features/gym/schema';
import type { ClaudeChange } from './api';
import { changesCopy } from './ChangesScreen';

type PastSetChange = Pick<ClaudeChange, 'documentId' | 'pastSet' | 'pastLift'>;

/** The row's words and whether the session is here, deleted, or not on this phone. */
export function pastSetEntry(db: Db, c: PastSetChange): { detail: string | null; state: 'live' | 'deleted' | 'unknown' } {
  // The row's clientId is the connector call's, never the session's: only the documentId finds it
  if (!c.documentId) return { detail: null, state: 'unknown' };
  const row = db
    .select({ localDate: workoutSessions.localDate, sets: workoutSessions.sets, deletedAt: workoutSessions.deletedAt })
    .from(workoutSessions)
    .where(eq(workoutSessions.documentId, c.documentId))
    .get();
  if (!row) return { detail: null, state: 'unknown' };
  const state = row.deletedAt ? 'deleted' : 'live';
  const day = shortDate(row.localDate);
  // A lift changed or added (§7c): its library names, ids the server and the schema both checked
  const l = c.pastLift;
  if (l) {
    const words = l.action === 'change' && l.from && l.to ? `${liftName(l.from)} → ${liftName(l.to)}` : l.to ? liftName(l.to) : null;
    return { detail: words ? `${words} · ${day}` : day, state };
  }
  const p = c.pastSet;
  // A row from before the server kept which set (pastSet null): the day only
  if (!p) return { detail: day, state };
  return { detail: `${setWords(row.sets ?? [], p)} · ${day}`, state };
}

function setWords(sets: readonly WorkoutSet[], p: NonNullable<ClaudeChange['pastSet']>): string {
  const mine = sets.filter((s) => s.exerciseId === p.exerciseId).sort((a, b) => a.setIndex - b.setIndex);
  const here = p.action === 'remove' ? undefined : mine.find((s) => s.setIndex === p.setIndex && s.warmup === p.warmup);
  const name = liftName(here?.swapId ?? p.exerciseId);
  if (p.warmup) return `${name}, ${changesCopy.pastSetWarmup}`;
  if (!here) return name;
  const n = mine.filter((s) => !s.warmup).indexOf(here) + 1;
  return `${name}, ${changesCopy.pastSetN.replace('{n}', String(n))}`;
}
