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

/**
 * A set progression reads (eased-sets.md §3): done, not a warm-up, and not eased (a lighter set, the
 * user's choice or a scheduled lighter week's). "Last time", personal bests and e1RM use it; the set
 * count doesn't (an eased set was still done).
 */
export const isProgressSet = (s: CountedSet & { eased?: boolean }): boolean => s.done && !s.warmup && s.eased !== true;

/** Done working sets in a session's (or an exercise's) sets. */
export function doneWorkingSets(sets: readonly CountedSet[]): number {
  return sets.filter(isDoneWorkingSet).length;
}
