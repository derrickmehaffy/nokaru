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
// TODO(PR #20): import { WorkoutSessionInput } from '@nokaru/shared' once the app
// resolves the shared lib's zod (single-zod wiring). Until then this is an exact
// mirror of server/src/shared/schemas.ts (main 76e4e97); keep them in step.

const MAX_SETS = 60;
const MAX_CARDIO = 4;
const Nullable = <T extends z.ZodType>(schema: T) => schema.nullable().optional();
const IsoDateTime = z.iso.datetime({ offset: true });
const ClientId = z.uuid({ version: 'v4' });
const LocalDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD')
  .refine((s) => {
    const [y, m, d] = s.split('-').map(Number);
    const date = new Date(Date.UTC(y, m - 1, d));
    return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
  }, 'Not a calendar date');
const ExerciseId = z.string().trim().min(1).max(64);

export const WorkoutSetInput = z.object({
  exerciseId: ExerciseId,
  swapId: Nullable(ExerciseId),
  setIndex: z.int().min(0).max(MAX_SETS - 1),
  warmup: z.boolean(),
  weight: z.number().min(0).max(2000),
  unit: z.enum(['lb', 'kg']),
  reps: z.int().min(0).max(50).nullable(),
  done: z.boolean(),
});

export const CardioBlockInput = z.object({
  kind: z.enum(['warmup', 'finisher', 'incline_walk']),
  minutes: z.number().min(0).max(90),
  inclinePct: Nullable(z.number().min(0).max(8)),
  speed: Nullable(z.number().min(0).max(25)),
});

export const WorkoutSessionInput = z.object({
  clientId: ClientId,
  localDate: LocalDate,
  startedAt: IsoDateTime,
  endedAt: Nullable(IsoDateTime),
  sequenceNo: z.int().min(1).max(100_000),
  planWeek: z.int().min(1).max(12),
  sets: z.array(WorkoutSetInput).max(MAX_SETS).default([]),
  cardio: z.array(CardioBlockInput).max(MAX_CARDIO).default([]),
  notes: Nullable(z.string().trim().max(500)),
});

// eslint-disable-next-line @typescript-eslint/no-redeclare -- value + type pair, as in @nokaru/shared
export type WorkoutSessionInput = z.input<typeof WorkoutSessionInput>;
