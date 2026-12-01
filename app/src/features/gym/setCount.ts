/**
 * How many sets a session did, the one rule everywhere it is shown (Move's recent sessions, the
 * session review and History, the "Session saved" card): done working sets. Warm-up sets and
 * sets not done don't count.
 */
export interface CountedSet {
  done: boolean;
  warmup: boolean;
}

/** A set that counts: done, and not a warm-up. */
export const isDoneWorkingSet = (s: CountedSet): boolean => s.done && !s.warmup;

/** Done working sets in a session's (or an exercise's) sets. */
export function doneWorkingSets(sets: readonly CountedSet[]): number {
  return sets.filter(isDoneWorkingSet).length;
}
