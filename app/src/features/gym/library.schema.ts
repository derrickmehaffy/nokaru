/**
 * Zod schema for the bundled exercise library (library.json, copied verbatim
 * from docs/research/library/exercise-library.json). Only the fields the app
 * reads are strict; everything else passes through.
 */
import { z } from 'zod';

const swap = z.looseObject({
  id: z.string().min(1),
  name: z.string().min(1),
  equipment: z.string(),
  reason: z.string(),
  cues: z.array(z.string()).min(1),
  commonMistake: z.string(),
  /** Optional image to show later; none bundled yet (placeholders only, by owner decision). */
  imageId: z.string().min(1).optional(),
});

export const strengthExercise = z.looseObject({
  id: z.string().min(1),
  name: z.string().min(1),
  category: z.literal('strength'),
  equipment: z.string(),
  repRange: z.tuple([z.number().int().positive(), z.number().int().positive()]),
  restSeconds: z.number().int().positive(),
  rirByWeek: z.record(z.string(), z.string()),
  startingLoad: z.string(),
  progression: z.string(),
  stopSigns: z.array(z.string()),
  warmupSet: z.boolean(),
  /** "always 2" pins the set count (no optional 3rd). */
  sets: z.string().optional(),
  cues: z.array(z.string()).min(1),
  commonMistake: z.string(),
  swaps: z.array(swap),
  /** Optional image to show later; none bundled yet. */
  imageId: z.string().min(1).optional(),
});

const cardio = z.looseObject({
  id: z.string().min(1),
  name: z.string().min(1),
  category: z.literal('cardio'),
  durationMinutes: z.number().positive().optional(),
  cues: z.array(z.string()).optional(),
  stopSigns: z.array(z.string()),
});

export const librarySchema = z.looseObject({
  schemaVersion: z.string(),
  program: z.looseObject({
    id: z.string(),
    daysPerWeek: z.number().int().positive(),
    order: z.array(z.string()).min(1),
    // Two entries: [0] is week 1, [1] is every later week. Never index by week.
    volumeRamp: z
      .array(z.looseObject({ weeks: z.string(), sets: z.string(), rir: z.string() }))
      .length(2),
  }),
  progressionRules: z.record(
    z.string(),
    z.looseObject({ rule: z.string(), backOff: z.string() }),
  ),
  stopSigns: z.record(z.string(), z.string()),
  readiness: z.looseObject({
    tool: z.string(),
    /** Where "Learn more" points (the official PAR-Q+ site); optional. */
    learnMore: z.url().optional(),
    tiers: z.looseObject({ hold: z.string(), refer: z.string(), caution: z.string() }),
  }),
  exercises: z.array(strengthExercise).length(6),
  cardio: z.array(cardio).min(2),
});

export type Library = z.infer<typeof librarySchema>;
export type StrengthExercise = z.infer<typeof strengthExercise>;
