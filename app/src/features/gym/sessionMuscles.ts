/**
 * The muscles one gym session trained, for the session review's figure and list (P5;
 * docs/reference/muscle-map.md §3). Pure, from the saved sets and the shared library's `muscleMap`
 * (@nokaru/shared's muscleMapFor): nothing here is stored or sent.
 *
 * - Only done working sets count: warm-ups and sets not done are skipped.
 * - A swapped set counts under the swap's own mapping (`swapId ?? exerciseId`), as weeklySetsByMuscle.
 * - Ids with no muscle map (cardio blocks, the core and stretch finisher, retired or custom ids) are
 *   left out, and so is `core` (drawn by nobody in v1; muscle-map §2).
 * - A group that is primary for any exercise is primary; otherwise secondary if any exercise works it.
 */
import { COUNTED_MUSCLE_GROUPS, muscleMapFor, type MuscleGroup, type WorkoutSet } from '@nokaru/shared';

import { copy } from './copy';

export type CountedMuscleGroup = Exclude<MuscleGroup, 'core'>;

export interface SessionMuscles {
  /** In the shared display order (MUSCLE_GROUPS): "Back · Chest · Front shoulders". */
  primary: CountedMuscleGroup[];
  /** In the same order; never a group that is also primary. */
  secondary: CountedMuscleGroup[];
}

type CountedSet = Pick<WorkoutSet, 'exerciseId' | 'swapId' | 'done' | 'warmup'>;

export function sessionMuscles(sets: readonly CountedSet[]): SessionMuscles {
  const primary = new Set<MuscleGroup>();
  const secondary = new Set<MuscleGroup>();
  for (const set of sets) {
    if (!set.done || set.warmup) continue;
    const map = muscleMapFor(set.swapId ?? set.exerciseId);
    if (!map) continue;
    for (const g of map.primary) primary.add(g);
    for (const g of map.secondary) secondary.add(g);
  }
  return {
    primary: COUNTED_MUSCLE_GROUPS.filter((g) => primary.has(g)),
    secondary: COUNTED_MUSCLE_GROUPS.filter((g) => secondary.has(g) && !primary.has(g)),
  };
}

export function hasMuscles(m: SessionMuscles): boolean {
  return m.primary.length + m.secondary.length > 0;
}

/** A group's label, as Progress › This week's sets names it. */
export function muscleLabel(g: CountedMuscleGroup): string {
  return copy[`muscle.${g}`];
}

/** The one-line list: primary first, then secondary, "Back · Chest · Front shoulders". */
export function musclesLine(m: SessionMuscles): string {
  return [...m.primary, ...m.secondary].map(muscleLabel).join(' · ');
}

/** What TalkBack reads for the figure and list: "Muscles worked: mainly Back; also Biceps, Rear shoulders". */
export function musclesSpoken(m: SessionMuscles): string {
  const parts: string[] = [];
  if (m.primary.length) parts.push(copy['muscles.a11y.primary'].replace('{list}', m.primary.map(muscleLabel).join(', ')));
  if (m.secondary.length) parts.push(copy['muscles.a11y.secondary'].replace('{list}', m.secondary.map(muscleLabel).join(', ')));
  return `${copy['muscles.title']}: ${parts.join('; ')}`;
}
