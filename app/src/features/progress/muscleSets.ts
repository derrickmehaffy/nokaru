/**
 * LOCAL STAND-IN for the shared P5 pieces (design 2026-12-02-p5-progress-sets §1), so the Progress
 * card can be built while Build: Server's shared PR lands. When `@nokaru/shared/gym` exports
 * `MUSCLE_GROUPS`, `muscleMapFor` and `weeklySetsByMuscle`, this file is deleted and its importers
 * switch to the shared ones: the names and shapes here are the agreed ones, so nothing else
 * changes. The mapping is Research's table (docs/reference/muscle-map.md §2, #431).
 */
import type { WorkoutSet } from '@nokaru/shared';

export const MUSCLE_GROUPS = ['back', 'chest', 'front_shoulders', 'rear_shoulders', 'biceps', 'triceps', 'quads', 'glutes', 'hamstrings', 'inner_thighs', 'core'] as const;
export type MuscleGroup = (typeof MUSCLE_GROUPS)[number];
export interface MuscleMap {
  primary: MuscleGroup[];
  secondary: MuscleGroup[];
}

const m = (primary: MuscleGroup[], secondary: MuscleGroup[] = []): MuscleMap => ({ primary, secondary });
const SQUAT = m(['quads'], ['glutes', 'inner_thighs']);
const PRESS = m(['chest'], ['front_shoulders', 'triceps']);
const ROW = m(['back'], ['rear_shoulders', 'biceps']);
const PULL = m(['back'], ['biceps', 'rear_shoulders']);
const OVERHEAD = m(['front_shoulders'], ['triceps', 'chest']);

const MAP: Record<string, MuscleMap> = {
  'leg-press': SQUAT,
  'goblet-squat': SQUAT,
  'box-squat-bw': SQUAT,
  'chest-press': PRESS,
  'db-bench': PRESS,
  'incline-pushup': PRESS,
  'seated-row': ROW,
  'db-row': ROW,
  'cable-row': ROW,
  'band-row': ROW,
  'lat-pulldown': PULL,
  'assisted-pullup': PULL,
  'cable-pulldown-1arm': PULL,
  'db-pullover': m(['back'], ['chest']),
  'band-pulldown': PULL,
  'seated-leg-curl': m(['hamstrings']),
  'lying-leg-curl': m(['hamstrings']),
  'db-rdl': m(['hamstrings', 'glutes']),
  'glute-bridge': m(['glutes'], ['hamstrings']),
  'shoulder-press': OVERHEAD,
  'db-shoulder-press': OVERHEAD,
  'high-incline-db-press': m(['front_shoulders'], ['chest', 'triceps']),
  'standing-db-press': OVERHEAD,
  'band-overhead-press': OVERHEAD,
};

export const muscleMapFor = (id: string): MuscleMap | null => MAP[id] ?? null;

export interface MuscleWeek {
  groups: { group: MuscleGroup; sets: number; exercises: { id: string; sets: number }[] }[];
  other: number;
}

/** Done working sets per muscle group for sessions dated from..to (inclusive): primary 1, secondary ½. */
export function weeklySetsByMuscle(sessions: readonly { localDate: string; deletedAt: string | null; sets: readonly WorkoutSet[] }[], from: string, to: string): MuscleWeek {
  const counted = MUSCLE_GROUPS.filter((g) => g !== 'core');
  const byGroup = new Map(counted.map((g) => [g, new Map<string, number>()]));
  let other = 0;
  for (const s of sessions) {
    if (s.deletedAt || s.localDate < from || s.localDate > to) continue;
    for (const set of s.sets) {
      if (!set.done || set.warmup) continue;
      const id = set.swapId ?? set.exerciseId;
      const map = muscleMapFor(id);
      if (!map) {
        other++;
        continue;
      }
      const add = (g: MuscleGroup, w: number) => {
        const ex = byGroup.get(g as (typeof counted)[number]);
        if (ex) ex.set(id, (ex.get(id) ?? 0) + w);
      };
      for (const g of map.primary) add(g, 1);
      for (const g of map.secondary) add(g, 0.5);
    }
  }
  return {
    groups: counted.map((group) => {
      const ex = byGroup.get(group)!;
      return { group, sets: [...ex.values()].reduce((a, b) => a + b, 0), exercises: [...ex].map(([id, sets]) => ({ id, sets })) };
    }),
    other,
  };
}
