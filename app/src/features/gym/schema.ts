/**
 * workout_sessions (contract: docs/contracts-draft-gym.md, `workout-session`).
 * Same common sync columns as every other per-user table (src/data/schema.ts).
 */
import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export interface WorkoutSet {
  exerciseId: string;
  swapId?: string;
  setIndex: number;
  warmup: boolean;
  /** As entered, in `unit`. Never converted. */
  weight: number;
  unit: 'lb' | 'kg';
  /** 0-50, or null when the set wasn't done. */
  reps: number | null;
  done: boolean;
}

export interface WorkoutCardio {
  kind: 'warmup' | 'finisher' | 'incline_walk';
  minutes: number;
  inclinePct?: number;
  speed?: number;
}

export const workoutSessions = sqliteTable(
  'workout_sessions',
  {
    clientId: text('clientId').primaryKey(),
    documentId: text('documentId').unique(),
    updatedAt: text('updatedAt').notNull(),
    deletedAt: text('deletedAt'),
    localDate: text('localDate').notNull(),
    startedAt: text('startedAt').notNull(),
    endedAt: text('endedAt'),
    sequenceNo: integer('sequenceNo').notNull(),
    planWeek: integer('planWeek').notNull(),
    sets: text('sets', { mode: 'json' }).$type<WorkoutSet[]>().notNull(),
    cardio: text('cardio', { mode: 'json' }).$type<WorkoutCardio[]>().notNull(),
    notes: text('notes'),
  },
  (t) => [index('workout_sessions_sequenceNo_idx').on(t.sequenceNo)],
);

export type WorkoutSessionRow = typeof workoutSessions.$inferSelect;
