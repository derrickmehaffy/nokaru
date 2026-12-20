/**
 * The exercise library as the gym screens read it, from @nokaru/shared's EXERCISE_LIBRARY (one
 * copy, server-owned; phase 2, D6). Only lookups and display values live here; the rules (weekOf,
 * setsFor, progressionHint, selectExercise) are the shared ones.
 */
import { EQUIPMENT_DATA, EXERCISE_LIBRARY, SLOTS, type BodyArea } from '@nokaru/shared';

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

/** Every library exercise and swap, mains first (#955: matching an import's names). */
export const LIBRARY_EXERCISES: readonly ExerciseInfo[] = [...BY_ID.values()];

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

/**
 * A catalogue lift as the gym screens read it (lift library, docs/contracts/gym.md "Lift library"):
 * every lift "Add a lift" offers, the plan's own lifts and swaps included. `slot` is the plan slot
 * when the id is a slot's main exercise or one of its swaps, else null (a lift only the catalogue has).
 */
export interface LiftInfo {
  id: string;
  name: string;
  equipment: string;
  cues: readonly string[];
  commonMistake: string;
  imageId: string;
  repRange: readonly [number, number];
  warmupSet: boolean;
  bodyArea: BodyArea;
  equipmentFamily: readonly string[];
  /** A path into READINESS.tierNotes (`tierNotes.barbell-compound`), or null. */
  tierNote: string | null;
  /** The first-time starting-weight line, or null where the entry has none. */
  startingLoad: string | null;
  stopSigns: readonly string[];
  slot: SlotId | null;
  /** The movement ("squat (push, legs)"), or null where the entry has none. */
  pattern: string | null;
}

/** The catalogue's fields as read here: every entry has the first group, some the rest. */
interface CatalogFields {
  id: string;
  name: string;
  equipment: string;
  cues: readonly string[];
  commonMistake: string;
  imageId?: string;
  repRange?: readonly number[];
  warmupSet?: boolean;
  bodyArea: BodyArea;
  equipmentFamily?: readonly string[];
  tierNote?: string;
  startingLoad?: string;
  stopSigns?: readonly string[];
  pattern?: string;
}

const LIFTS = new Map<string, LiftInfo>();
for (const raw of EXERCISE_LIBRARY.catalog as readonly unknown[]) {
  const e = raw as CatalogFields;
  const plan = BY_ID.get(e.id);
  const range = e.repRange && e.repRange.length === 2 ? (e.repRange as readonly [number, number]) : (plan?.repRange ?? [10, 12]);
  LIFTS.set(e.id, {
    id: e.id,
    name: e.name,
    equipment: e.equipment,
    cues: e.cues,
    commonMistake: e.commonMistake,
    imageId: e.imageId ?? e.id,
    repRange: range,
    warmupSet: e.warmupSet ?? plan?.warmupSet ?? false,
    bodyArea: e.bodyArea,
    equipmentFamily: e.equipmentFamily ?? [],
    tierNote: e.tierNote ?? null,
    startingLoad: e.startingLoad ?? null,
    stopSigns: e.stopSigns ?? [],
    slot: plan?.slot ?? null,
    pattern: e.pattern ?? null,
  });
}

/** A catalogue lift by id, or null for an id the catalogue doesn't have. */
export function liftInfo(id: string): LiftInfo | null {
  return LIFTS.get(id) ?? null;
}

/** Every catalogue lift, in catalogue order. */
export const ALL_LIFTS: readonly LiftInfo[] = [...LIFTS.values()];

/** An exercise's name: the plan's (a slot or a swap), else the catalogue's, else the id itself. */
export function liftName(id: string): string {
  return BY_ID.get(id)?.name ?? LIFTS.get(id)?.name ?? id;
}

/**
 * A catalogue lift in the shape the gym day's row and card read (an added lift): its own name, cues
 * and rep range; never a swap. `slot` is the plan slot when it has one, else its own id (the card
 * uses it only as a key).
 */
export function liftAsExercise(id: string): ExerciseInfo | null {
  const l = LIFTS.get(id);
  if (!l) return null;
  return {
    id,
    slot: (l.slot ?? id) as SlotId,
    isMain: true,
    name: l.name,
    equipment: l.equipment,
    cues: l.cues,
    commonMistake: l.commonMistake,
    imageId: l.imageId,
    repRange: l.repRange,
    warmupSet: l.warmupSet,
    reason: null,
  };
}

/**
 * What `id` is when it's done in `slot`'s place: the plan's own exercise or swap, else a catalogue
 * lift taken as a swap from the swap sheet (the PM, 2026-12-16: bench press for chest press). A
 * catalogue swap is a swap like any other: it keeps the slot's rep range and warm-up set (its sets
 * follow the slot), with the lift's own name, equipment, cues and image. Null for an unknown id.
 */
export function swapInfo(id: string, slot: SlotId): ExerciseInfo | null {
  const known = BY_ID.get(id);
  if (known) return known;
  const l = LIFTS.get(id);
  // A custom plan's catalogue lift has no library slot: the swap keeps its own range and warm-up
  const main = BY_ID.get(slot);
  if (!l) return null;
  return {
    id,
    slot,
    isMain: false,
    name: l.name,
    equipment: l.equipment,
    cues: l.cues,
    commonMistake: l.commonMistake,
    imageId: l.imageId,
    repRange: main?.repRange ?? l.repRange,
    warmupSet: main?.warmupSet ?? l.warmupSet,
    reason: null,
  };
}
