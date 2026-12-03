/**
 * The sessions the weekly effort view needs (P13), from the device: finished gym sessions (minutes
 * from start to end) and activities (moving minutes), live rows only. Read-only.
 */
import { and, between, isNotNull, isNull } from 'drizzle-orm';

import type { Db } from '@/data/db';
import { workoutSessions } from '@/features/gym/schema';
import type { EffortSession } from './effort';
import { activitySessions } from './schema';

/** A gym session this long or longer is a phone left running, not a workout: capped. */
const MAX_GYM_MINUTES = 4 * 60;

export function effortSessions(db: Db, from: string, to: string): EffortSession[] {
  const gym = db
    .select({ localDate: workoutSessions.localDate, startedAt: workoutSessions.startedAt, endedAt: workoutSessions.endedAt, effort: workoutSessions.effort })
    .from(workoutSessions)
    .where(and(isNull(workoutSessions.deletedAt), isNotNull(workoutSessions.endedAt), between(workoutSessions.localDate, from, to)))
    .all()
    .map((r): EffortSession => ({
      localDate: r.localDate,
      minutes: Math.min(MAX_GYM_MINUTES, Math.max(0, (Date.parse(r.endedAt!) - Date.parse(r.startedAt)) / 60_000)),
      kind: 'gym',
      type: null,
      effort: r.effort,
    }));
  const acts = db
    .select({ localDate: activitySessions.localDate, movingSeconds: activitySessions.movingSeconds, type: activitySessions.type, effort: activitySessions.effort, feel: activitySessions.feel })
    .from(activitySessions)
    .where(and(isNull(activitySessions.deletedAt), between(activitySessions.localDate, from, to)))
    .all()
    .map((r): EffortSession => ({ localDate: r.localDate, minutes: r.movingSeconds / 60, kind: 'activity', type: r.type, effort: r.effort, feel: r.feel }));
  return [...gym, ...acts];
}
