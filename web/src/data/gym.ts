/**
 * Lift facts for the web, from the shared library: names, body areas, rep ranges, what a weight
 * number means. Ported from the app's pure helpers (app/src/features/gym/library.ts and
 * weightBasis.ts) so the web says exactly what the phone says.
 */
import { EXERCISE_LIBRARY, exerciseLoad, type BodyArea, type ExerciseLoad } from '@nokaru/shared/gym/library';
import { EQUIPMENT_DATA } from '@nokaru/shared/gym/equipment-data';
import { dumbbellBasis } from '@nokaru/shared/gym/weightBasis';
import { PLATE_FAMILIES, type GymPlates, type PlateFamily } from '@nokaru/shared/schemas';

export { BODY_AREAS, type BodyArea } from '@nokaru/shared/gym/library';

export const BODY_AREA_LABEL: Record<BodyArea, string> = {
  legs: 'Legs',
  'glutes-hips': 'Glutes and hips',
  chest: 'Chest',
  back: 'Back',
  shoulders: 'Shoulders',
  arms: 'Arms',
  core: 'Core',
};

export interface Lift {
  id: string;
  name: string;
  equipment: string;
  load: ExerciseLoad;
  bodyArea: BodyArea | null;
  repRange: readonly [number, number];
  warmupSet: boolean;
  cues: readonly string[];
  commonMistake: string | null;
  /** The built-in plan slot this lift fills (a main lift or a swap), else null. */
  slot: string | null;
  /** True for the six built-in plan lifts themselves. */
  isMain: boolean;
  /** A readiness note means the picker asks before adding it (gym.md "Lift library"). */
  tierNote: string | null;
  inCatalogue: boolean;
}

type Raw = { id: string; name: string; equipment: string; load?: ExerciseLoad; repRange?: readonly number[]; warmupSet?: boolean; cues?: readonly string[]; commonMistake?: string; bodyArea?: BodyArea; tierNote?: string };

const LIFTS = new Map<string, Lift>();
for (const e of EXERCISE_LIBRARY.exercises as unknown as (Raw & { swaps: Raw[] })[]) {
  const base = { repRange: (e.repRange ?? [10, 12]) as readonly [number, number], warmupSet: Boolean(e.warmupSet) };
  LIFTS.set(e.id, { id: e.id, name: e.name, equipment: e.equipment, load: exerciseLoad(e.id), bodyArea: null, ...base, cues: e.cues ?? [], commonMistake: e.commonMistake ?? null, slot: e.id, isMain: true, tierNote: null, inCatalogue: false });
  for (const s of e.swaps) LIFTS.set(s.id, { id: s.id, name: s.name, equipment: s.equipment, load: exerciseLoad(s.id), bodyArea: null, ...base, cues: s.cues ?? [], commonMistake: s.commonMistake ?? null, slot: e.id, isMain: false, tierNote: null, inCatalogue: false });
}
for (const c of EXERCISE_LIBRARY.catalog as unknown as Raw[]) {
  const prev = LIFTS.get(c.id);
  const range = c.repRange && c.repRange.length === 2 ? (c.repRange as readonly [number, number]) : (prev?.repRange ?? [10, 12]);
  LIFTS.set(c.id, {
    id: c.id,
    name: c.name ?? prev?.name ?? c.id,
    equipment: c.equipment ?? prev?.equipment ?? '',
    load: exerciseLoad(c.id),
    bodyArea: c.bodyArea ?? null,
    repRange: range,
    warmupSet: c.warmupSet ?? prev?.warmupSet ?? false,
    cues: c.cues ?? prev?.cues ?? [],
    commonMistake: c.commonMistake ?? prev?.commonMistake ?? null,
    slot: prev?.slot ?? null,
    isMain: prev?.isMain ?? false,
    tierNote: c.tierNote ?? null,
    inCatalogue: true,
  });
}

export const ALL_LIFTS: readonly Lift[] = [...LIFTS.values()];
export const CATALOGUE: readonly Lift[] = ALL_LIFTS.filter((l) => l.inCatalogue);
export const liftInfo = (id: string): Lift | null => LIFTS.get(id) ?? null;
/** A lift's name, or the id itself for one the library doesn't know. */
export const liftName = (id: string): string => LIFTS.get(id)?.name ?? id;

/* ---------- what the weight number means (owner decision 2026-12-16) ---------- */

export type WeightBasis = 'per_dumbbell' | 'dumbbell' | 'with_bar' | 'plates_only' | 'with_sled' | 'stack';

const REQUIREMENTS = EQUIPMENT_DATA.requirements as unknown as Record<string, readonly (readonly [string, unknown])[]>;
export const familiesNeededBy = (id: string): string[] => (REQUIREMENTS[id] ?? []).map(([f]) => f);
const BAR_FAMILIES = ['barbell', 'ez-bar', 'smith'];
const STACK_FAMILIES = [...PLATE_FAMILIES, 'cable', 'leg-extension', 'hip-abductor', 'hip-adductor', 'pec-deck', 'preacher-curl'];
const isPlateFamily = (f: string): f is PlateFamily => (PLATE_FAMILIES as readonly string[]).includes(f);

/**
 * The meaning of a lift's weight at a gym with `plates` (null: none listed; undefined: no gym, so a
 * machine says nothing), or null to say nothing. As app/src/features/gym/weightBasis.ts:
 * one dumbbell for two-dumbbell lifts, the bar included, plates only when the sled is unknown, the
 * total with the sled when it's known, the pin on a stack.
 */
export function weightBasisOf(exerciseId: string, plates: GymPlates | null | undefined): WeightBasis | null {
  if (exerciseLoad(exerciseId) !== 'external') return null;
  const db = dumbbellBasis(exerciseId);
  if (db) return db === 'per_dumbbell' ? 'per_dumbbell' : 'dumbbell';
  const fams = familiesNeededBy(exerciseId);
  if (fams.some((f) => BAR_FAMILIES.includes(f))) return 'with_bar';
  if (plates === undefined) return null;
  const plate = fams.find(isPlateFamily);
  const machine = plate ? plates?.machines[plate] : undefined;
  if (machine) return machine.base > 0 ? 'with_sled' : 'plates_only';
  if (fams.some((f) => STACK_FAMILIES.includes(f))) return 'stack';
  return null;
}

/** The words under a weight, as the app says them. */
export const WEIGHT_BASIS_TEXT: Record<WeightBasis, string> = {
  per_dumbbell: 'per dumbbell',
  dumbbell: 'dumbbell',
  with_bar: 'with the bar',
  plates_only: 'plates only, not the sled',
  with_sled: 'with the sled',
  stack: 'stack',
};
export const weightBasisText = (b: WeightBasis | null): string | null => (b ? WEIGHT_BASIS_TEXT[b] : null);

/** A weight for display, in its own unit. */
export const fmtWeight = (w: number, unit: 'kg' | 'lb'): string => `${Number.isInteger(w) ? w : w.toFixed(1)} ${unit}`;
