/**
 * Ad-hoc workouts counted where workouts already show (design goal 7): active minutes by day for
 * Progress, the day's workouts for History and Today, and the week's for the check-in. Moving time
 * only (pauses left out), Nokaru's own and imported alike; deleted ones never count.
 */
import { and, asc, between, isNull } from 'drizzle-orm';

import type { Db } from '@/data/db';
import { workoutSessions } from '@/features/gym/schema';
import { activitySessions, type ActivitySessionRow } from './schema';

/** Live workouts in [from, to] (local dates), oldest first. */
export function activitiesBetween(db: Db, from: string, to: string): ActivitySessionRow[] {
  return db
    .select()
    .from(activitySessions)
    .where(and(isNull(activitySessions.deletedAt), between(activitySessions.localDate, from, to)))
    .orderBy(asc(activitySessions.startedAt))
    .all();
}

/** Whole minutes of moving time (rounded). */
export const movingMinutes = (r: Pick<ActivitySessionRow, 'movingSeconds'>) => Math.round(r.movingSeconds / 60);

/**
 * Active minutes per local date in [from, to]: gym sessions' cardio blocks plus ad-hoc workouts'
 * moving time. Days without any are absent.
 */
export function activeMinutesByDay(db: Db, from: string, to: string): Map<string, number> {
  const out = new Map<string, number>();
  const add = (date: string, n: number) => {
    if (n > 0) out.set(date, (out.get(date) ?? 0) + n);
  };
  const gym = db
    .select({ localDate: workoutSessions.localDate, cardio: workoutSessions.cardio })
    .from(workoutSessions)
    .where(and(isNull(workoutSessions.deletedAt), between(workoutSessions.localDate, from, to)))
    .all();
  for (const s of gym) add(s.localDate, s.cardio.reduce((sum, b) => sum + b.minutes, 0));
  for (const a of activitiesBetween(db, from, to)) add(a.localDate, a.movingSeconds / 60);
  for (const [d, n] of out) out.set(d, Math.round(n));
  return out;
}
