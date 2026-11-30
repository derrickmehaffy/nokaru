/**
 * The exercise library as the gym screens read it, from @nokaru/shared's EXERCISE_LIBRARY (one
 * copy, server-owned; phase 2, D6). Only lookups and display values live here; the rules (weekOf,
 * setsFor, progressionHint, selectExercise) are the shared ones.
 */
import { EQUIPMENT_DATA, EXERCISE_LIBRARY, SLOTS } from '@nokaru/shared';

export type SlotId = (typeof SLOTS)[number];

export interface ExerciseInfo {
  id: string;
  slot: SlotId;
  isMain: boolean;
  name: string;
  equipment: string;
  cues: readonly string[];
  commonMistake: string;
  imageId: string;
  /** A swap inherits its slot's rep range and warm-up set. */
  repRange: readonly [number, number];
  warmupSet: boolean;
  /** Why a swap is offered (the swap sheet's detail line); null for a slot's main exercise. */
  reason: string | null;
}

const BY_ID = new Map<string, ExerciseInfo>();
for (const main of EXERCISE_LIBRARY.exercises) {
  const slot = main.id as SlotId;
  const shared = { slot, repRange: main.repRange as readonly [number, number], warmupSet: main.warmupSet };
  BY_ID.set(main.id, {
    ...shared,
    id: main.id,
    isMain: true,
    name: main.name,
    equipment: main.equipment,
    cues: main.cues,
    commonMistake: main.commonMistake,
    imageId: main.imageId,
    reason: null,
  });
  for (const s of main.swaps) {
    BY_ID.set(s.id, {
      ...shared,
      id: s.id,
      isMain: false,
      name: s.name,
      equipment: s.equipment,
      cues: s.cues,
      commonMistake: s.commonMistake,
      imageId: s.imageId,
      reason: s.reason,
    });
  }
}

/** A library exercise or swap by id, or null for an id the library doesn't have. */
export function exerciseInfo(id: string): ExerciseInfo | null {
  return BY_ID.get(id) ?? null;
}

/** The 6 slots' main exercises, in program order. */
export const SLOT_EXERCISES: readonly ExerciseInfo[] = SLOTS.map((slot) => BY_ID.get(slot)!);

/** A slot's candidates: the main exercise, then its swaps, in library order. */
export function candidatesFor(slot: SlotId): readonly ExerciseInfo[] {
  return EQUIPMENT_DATA.slotCandidates[slot].map((id) => BY_ID.get(id)!);
}

/** Reps in reserve for a plan week (display copy): the library's volume ramp, week 1 or 2+. */
export function rirFor(planWeek: number): string {
  return EXERCISE_LIBRARY.program.volumeRamp[planWeek <= 1 ? 0 : 1].rir;
}

const CARDIO = EXERCISE_LIBRARY.cardio as readonly { id: string; durationMinutes?: number }[];
const cardioMinutes = (id: string, fallback: number) => CARDIO.find((c) => c.id === id)?.durationMinutes ?? fallback;

export const WARMUP_MINUTES: number = cardioMinutes('warmup-bike', 5);
export const FINISHER_MINUTES: number = cardioMinutes('finisher-easy', 10);

/** The quick readiness check's description, tiers and "learn more" link. */
export const READINESS: typeof EXERCISE_LIBRARY.readiness = EXERCISE_LIBRARY.readiness;

/** The library's stop-sign ids (each maps to copy, see stopSignKeys). */
export const STOP_SIGN_IDS: readonly string[] = Object.keys(EXERCISE_LIBRARY.stopSigns);
