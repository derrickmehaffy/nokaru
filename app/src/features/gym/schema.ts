/**
 * workout_sessions (contract: docs/contracts/gym.md, `workout-sessions`).
 * Same common sync columns as every other per-user table (src/data/schema.ts).
 */
import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { z } from 'zod';

export interface WorkoutSet {
  exerciseId: string;
  swapId?: string | null;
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
  inclinePct?: number | null;
  speed?: number | null;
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

// --- validation ---------------------------------------------------------------
// TODO(server PR #16): replace with WorkoutSessionInput from @nokaru/shared once
// it merges and resolves in the app. Caps match docs/contracts/gym.md exactly.

const isoDateTime = z.iso.datetime({ offset: true });
const libraryId = z.string().min(1).max(64);

export const WorkoutSetInput = z.object({
  exerciseId: libraryId,
  swapId: libraryId.nullable().optional(),
  setIndex: z.number().int().min(0).max(59),
  warmup: z.boolean(),
  weight: z.number().min(0).max(2000),
  unit: z.enum(['lb', 'kg']),
  reps: z.number().int().min(0).max(50).nullable(),
  done: z.boolean(),
});

export const CardioBlockInput = z.object({
  kind: z.enum(['warmup', 'finisher', 'incline_walk']),
  minutes: z.number().min(0).max(90),
  inclinePct: z.number().min(0).max(8).nullable().optional(),
  speed: z.number().min(0).max(25).nullable().optional(),
});

export const WorkoutSessionInput = z.object({
  clientId: z.uuid({ version: 'v4' }),
  localDate: z.iso.date(),
  startedAt: isoDateTime,
  endedAt: isoDateTime.nullable(),
  sequenceNo: z.number().int().min(1).max(100_000),
  planWeek: z.number().int().min(1).max(12),
  sets: z.array(WorkoutSetInput).max(60).default([]),
  cardio: z.array(CardioBlockInput).max(4).default([]),
  notes: z.string().trim().max(500).nullable().optional(),
});

export type WorkoutSessionInput = z.infer<typeof WorkoutSessionInput>;
