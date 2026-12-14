/**
 * Muscle groups and weekly sets per muscle (P5; docs/reference/muscle-map.md, the design's §1). Pure:
 * the app works the week out on the device from synced sessions; nothing here reaches the server.
 */
import type { WorkoutSet } from '../schemas';
import { EXERCISE_LIBRARY } from './library';

/** The fifteen groups, in display order for ties (four added for the lift library, 2026-12-13). Ids only: the app owns the labels. */
export const MUSCLE_GROUPS = ['back', 'lower_back', 'chest', 'front_shoulders', 'side_shoulders', 'rear_shoulders', 'biceps', 'triceps', 'forearms', 'quads', 'glutes', 'hamstrings', 'inner_thighs', 'calves', 'core'] as const;
export type MuscleGroup = (typeof MUSCLE_GROUPS)[number];

/** The groups weekly sets count. `core` is drawn on the outline but never counted (muscle-map §2). */
export const COUNTED_MUSCLE_GROUPS = MUSCLE_GROUPS.filter((g): g is Exclude<MuscleGroup, 'core'> => g !== 'core');

/** What an exercise trains: a primary group counts a set as 1, a secondary one as ½. */
export interface MuscleMap {
  primary: readonly MuscleGroup[];
  secondary: readonly MuscleGroup[];
}

/**
 * Every id's map: the lift catalogue first, then the main exercises and swaps, so those win for the
 * catalogue's by-ref ids (the generator gives a ref the same map anyway).
 */
const MAPS = new Map<string, MuscleMap>([
  ...EXERCISE_LIBRARY.catalog.map((e): [string, MuscleMap] => [e.id, e.muscleMap]),
  ...EXERCISE_LIBRARY.exercises.flatMap((e) => [e, ...e.swaps]).map((e): [string, MuscleMap] => [e.id, e.muscleMap]),
]);

/** The muscle map of a library exercise, swap or catalogue lift; null for an id the library doesn't have (retired or custom). */
export function muscleMapFor(id: string): MuscleMap | null {
  return MAPS.get(id) ?? null;
}

/** A session as the count reads it: its day, whether it's deleted, and its sets. */
export interface SetsSession {
  localDate: string;
  deletedAt: string | null;
  sets: readonly Pick<WorkoutSet, 'exerciseId' | 'swapId' | 'done' | 'warmup'>[];
}

export interface WeeklyMuscleSets {
  /** Every counted group, zeros included, in {@link MUSCLE_GROUPS} order; never `core`. */
  groups: { group: Exclude<MuscleGroup, 'core'>; sets: number; exercises: { id: string; sets: number }[] }[];
  /** Done working sets of ids with no muscle map. */
  other: number;
  /**
   * Done working sets of ids whose map trains only `core` (dead bug, crunches…). Core is never a
   * counted group, but logged work never silently drops out of Progress (the PM on #769): the app
   * shows these with `other` as "Core and other".
   */
  coreOnly: number;
}

/**
 * Weekly sets per muscle group between `from` and `to` (inclusive `YYYY-MM-DD`). A set counts when
 * it's done and not a warm-up, under `swapId ?? exerciseId`: 1 for each primary group and ½ for each
 * secondary one. Deleted sessions and sessions outside the range are skipped; a running session's
 * done sets count. Sets of an id with no map go to `other`; sets of an id that trains only core go
 * to `coreOnly`. Each group lists the exercises behind it
 * with their contribution, largest first (ties by id).
 */
export function weeklySetsByMuscle(sessions: readonly SetsSession[], from: string, to: string): WeeklyMuscleSets {
  const totals = new Map<MuscleGroup, Map<string, number>>(COUNTED_MUSCLE_GROUPS.map((g) => [g, new Map()]));
  let other = 0;
  let coreOnly = 0;
  const add = (group: MuscleGroup, id: string, amount: number) => {
    const byId = totals.get(group);
    if (byId) byId.set(id, (byId.get(id) ?? 0) + amount);
  };
  for (const session of sessions) {
    if (session.deletedAt !== null || session.localDate < from || session.localDate > to) continue;
    for (const set of session.sets) {
      if (!set.done || set.warmup) continue;
      const id = set.swapId ?? set.exerciseId;
      const map = muscleMapFor(id);
      if (!map) {
        other += 1;
        continue;
      }
      const groups = [...map.primary, ...map.secondary];
      // An empty map trains nothing we know of: it stays in `other` (Research on #769)
      if (groups.length === 0) {
        other += 1;
        continue;
      }
      if (groups.every((g) => g === 'core')) {
        coreOnly += 1;
        continue;
      }
      for (const group of map.primary) add(group, id, 1);
      for (const group of map.secondary) add(group, id, 0.5);
    }
  }
  return {
    groups: COUNTED_MUSCLE_GROUPS.map((group) => {
      const exercises = [...totals.get(group)!].map(([id, sets]) => ({ id, sets })).sort((a, b) => b.sets - a.sets || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      return { group, sets: exercises.reduce((sum, e) => sum + e.sets, 0), exercises };
    }),
    other,
    coreOnly,
  };
}
