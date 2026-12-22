/**
 * #994: after "Did anything hurt?" says yes, increases hold only on the lifts that work that area,
 * not the whole session. Fail safe, never fail open (the PM):
 * - "Other", a yes with no area, or a lift with no muscle map (retired or custom) holds every lift;
 * - an area holds a lift when the lift works any of the area's muscle groups, primary or secondary,
 *   counted generously (over-holding is the safe side).
 * The hold only ever stops an increase: it never lowers a weight. The readiness hold (holdsIncrease)
 * still holds every lift, and the two together never unlock anything (holdOf: readiness wins).
 *
 * Where it comes from: the newest finished session with an answer. Yes holds its area until a later
 * session's answer changes it (No ends it; a newer Yes replaces the area). It's released only on the
 * phone, by that answer; voice has no tool for it. No diagnosis and no advice: just the hold and why.
 */
import { muscleMapFor, type MuscleGroup } from '@nokaru/shared';
import { and, desc, isNotNull, isNull } from 'drizzle-orm';

import type { Db } from '@/data/db';
import { workoutSessions } from './schema';
import type { HurtArea } from './sessionHurt';

/** The hurt area a session holds for; null: a yes with no area (held as "other"). */
export interface HurtHold {
  area: HurtArea | null;
}

/** What a draft holds increases for: none (false), every lift (true, readiness), or a hurt area. */
export type IncreaseHold = boolean | HurtHold;

/** The muscle groups each area holds (knee, back, shoulder); "other" holds everything. */
export const AREA_MUSCLES: Readonly<Record<Exclude<HurtArea, 'other'>, readonly MuscleGroup[]>> = {
  knee: ['quads', 'hamstrings', 'glutes', 'inner_thighs', 'calves'],
  back: ['back', 'lower_back', 'core', 'glutes', 'hamstrings'],
  shoulder: ['front_shoulders', 'side_shoulders', 'rear_shoulders', 'chest', 'back', 'triceps'],
};

/** Whether a hurt hold holds `exerciseId`: fail safe for "other", no area and unknown lifts. */
export function hurtHolds(h: HurtHold, exerciseId: string): boolean {
  if (h.area === null || h.area === 'other') return true;
  const groups = AREA_MUSCLES[h.area];
  if (!groups) return true;
  const map = muscleMapFor(exerciseId);
  if (!map) return true;
  return [...map.primary, ...map.secondary].some((g) => groups.includes(g));
}

/** Whether `hold` stops an increase on `exerciseId`. */
export function holdsFor(hold: IncreaseHold | undefined, exerciseId: string): boolean {
  if (hold === true) return true;
  if (!hold) return false;
  return hurtHolds(hold, exerciseId);
}

/** A draft's hold: readiness (every lift) wins over a hurt hold, so together they never unlock one. */
export function holdOf(d: { holdIncrease?: true | boolean; hurtHold?: HurtHold }): IncreaseHold {
  if (d.holdIncrease === true) return true;
  return d.hurtHold ?? false;
}

/** The hold a session's answer leaves: yes holds its area (none: "other"); no, or not asked, holds nothing. */
export function hurtHoldOf(hurt: { answer: 'none' | 'yes'; area?: HurtArea | null } | null | undefined): HurtHold | null {
  if (!hurt || hurt.answer !== 'yes') return null;
  return { area: hurt.area ?? null };
}

/** The hold now: from the newest finished, undeleted session that has an answer. */
export function latestHurtHold(db: Db): HurtHold | null {
  const row = db
    .select({ hurt: workoutSessions.somethingHurt })
    .from(workoutSessions)
    .where(and(isNull(workoutSessions.deletedAt), isNotNull(workoutSessions.endedAt), isNotNull(workoutSessions.somethingHurt)))
    .orderBy(desc(workoutSessions.startedAt))
    .limit(1)
    .get();
  return hurtHoldOf(row?.hurt);
}

/** A stored draft's hurtHold, checked: an area from the closed set, or null; anything else is dropped. */
export function parseHurtHold(raw: unknown): HurtHold | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const area = (raw as { area?: unknown }).area;
  if (area === null) return { area: null };
  return area === 'knee' || area === 'back' || area === 'shoulder' || area === 'other' ? { area } : undefined;
}
