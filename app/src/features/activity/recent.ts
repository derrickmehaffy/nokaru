/**
 * Recent workouts on Move (owner request 2026-12-07): the last workouts of every kind, newest first.
 * Gym sessions (plan, repeat, a bonus walk or finisher) and ad-hoc workouts (Nokaru's own and
 * Health Connect imports) together; deleted ones and a gym session still in progress never show.
 */
import { and, desc, isNotNull, isNull } from 'drizzle-orm';

import type { Db } from '@/data/db';
import { shortDate } from '@/features/gym/plan';
import { workoutSessions, type WorkoutSessionRow } from '@/features/gym/schema';
import { activityCopy, typeName } from './copy';
import { movingMinutes } from './minutes';
import { activitySessions, type ActivitySessionRow } from './schema';

export type RecentWorkout = { kind: 'gym'; row: WorkoutSessionRow } | { kind: 'activity'; row: ActivitySessionRow };

/** How many Move lists (owner request: the last 7). */
export const RECENT_WORKOUTS = 7;

/** The last `limit` workouts of every kind, newest start first. */
export function recentWorkouts(db: Db, limit = RECENT_WORKOUTS): RecentWorkout[] {
  const gym = db
    .select()
    .from(workoutSessions)
    // Finished sessions only: one still in progress is the Move card's Resume, not a past workout
    .where(and(isNull(workoutSessions.deletedAt), isNotNull(workoutSessions.endedAt)))
    .orderBy(desc(workoutSessions.startedAt), desc(workoutSessions.sequenceNo))
    .limit(limit)
    .all();
  const activities = db
    .select()
    .from(activitySessions)
    .where(isNull(activitySessions.deletedAt))
    .orderBy(desc(activitySessions.startedAt))
    .limit(limit)
    .all();
  const all: RecentWorkout[] = [
    ...gym.map((row) => ({ kind: 'gym' as const, row })),
    ...activities.map((row) => ({ kind: 'activity' as const, row })),
  ];
  return all.sort((a, b) => Date.parse(b.row.startedAt) - Date.parse(a.row.startedAt)).slice(0, limit);
}

/** "Run · Dec 3 · 32 min · 3.10 mi": the type, its day, moving time and the distance when there is one. */
export function activityRecentRow(r: ActivitySessionRow, units: 'imperial' | 'metric'): string {
  const parts = [typeName(r.type), shortDate(r.localDate), `${movingMinutes(r)} min`];
  if (r.distanceM != null) parts.push(units === 'metric' ? activityCopy.km(r.distanceM / 1000) : activityCopy.mi(r.distanceM / 1609.344));
  return parts.join(' · ');
}
