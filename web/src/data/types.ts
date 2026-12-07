/**
 * The web prototype's view of a user's data. Field names follow the server's per-user types
 * (server/src/shared/schemas.ts: MealEntry, WeightEntry, DailySteps, WaterEntry, WorkoutSession), cut
 * down to what the screens read. The web never writes the log (design spec §1.1), so these are
 * read shapes only.
 */

export type Slot = 'breakfast' | 'lunch' | 'dinner' | 'snack';
export const SLOTS: readonly Slot[] = ['breakfast', 'lunch', 'dinner', 'snack'];

/** As MealSource on the server. */
export type MealSource = 'ai' | 'recipe' | 'saved' | 'manual' | 'photo' | 'label';

export interface MealItem {
  name: string;
  portion: string;
  calories: number;
  proteinG: number;
}

export interface Meal {
  id: string;
  localDate: string;
  eatenAt: string;
  slot: Slot;
  description: string;
  items: MealItem[];
  calories: number;
  proteinG: number;
  source: MealSource;
  /** The user corrected Nokaru's estimate by hand. */
  edited: boolean;
}

export interface WeighIn {
  id: string;
  localDate: string;
  measuredAt: string;
  weightKg: number;
  source: 'manual' | 'photo' | 'health_connect';
}

export interface StepsDay {
  localDate: string;
  steps: number;
  source: 'health_connect' | 'manual';
}

export interface WaterDay {
  localDate: string;
  totalMl: number;
  drinks: number;
}

export interface WorkoutSet {
  exerciseId: string;
  swapId: string | null;
  setIndex: number;
  warmup: boolean;
  weight: number;
  unit: 'kg' | 'lb';
  reps: number | null;
  done: boolean;
}

export interface CardioBlock {
  kind: 'warmup' | 'finisher';
  equipment: string;
  minutes: number;
}

export interface Workout {
  id: string;
  localDate: string;
  startedAt: string;
  endedAt: string | null;
  sequenceNo: number;
  planWeek: number;
  gymName: string;
  sets: WorkoutSet[];
  cardio: CardioBlock[];
  /** 0–10 "how hard overall?" (session-effort.md). */
  effort: number | null;
  notes: string | null;
  deletedAt: string | null;
}

export interface Targets {
  calories: number;
  proteinG: number;
  steps: number;
  waterMl: number;
  goalWeightKg: number;
}

export interface Profile {
  displayName: string;
  email: string;
  units: 'kg' | 'lb';
  timeZone: string;
}

export interface DayOff {
  localDate: string;
}

export interface Dataset {
  /** Where this came from, shown in the header: synthetic sample data or a local server. */
  origin: { kind: 'sample' } | { kind: 'local'; url: string };
  /** The "today" the data is anchored to (YYYY-MM-DD). */
  today: string;
  profile: Profile;
  targets: Targets;
  meals: Meal[];
  weighIns: WeighIn[];
  steps: StepsDay[];
  water: WaterDay[];
  workouts: Workout[];
  daysOff: DayOff[];
}
