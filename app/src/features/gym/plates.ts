/**
 * Plate math for plate-loaded machines (spec 2026-12-01-gym-plates-design.md §4; contract gym.md,
 * "Plates", proposed for 1.5). Pure, app-side.
 *
 * PM rulings (2026-12-01):
 *  - The logged weight is the total, including the sled. Per side = (total − base) / 2.
 *    An unknown base (0) is treated as 0: "Plates only".
 *  - Progression keeps its 5 lb / 2.5 kg grid. A target that isn't loadable shows "Closest you can
 *    load", at or below it, and is never snapped silently.
 *  - Barbells are out of scope.
 *
 * `GymPlates` mirrors the contract until the shared schema lands (Build: Server); then this local
 * schema gives way to `@nokaru/shared`. Every number is worked in hundredths, so 2.5 + 1.25 never
 * drifts (0.1 + 0.2 style).
 */
import type { WeightUnit } from '@nokaru/shared';
import { z } from 'zod';

import { familiesNeededBy } from '@/features/gyms/equipment';
import { copy, fmt } from './copy';
import { formatWeight } from './plan';

/** The machine families that can be loaded with plates (contract: `plates.machines` keys). */
export const PLATE_LOADABLE_FAMILIES = ['leg-press', 'chest-press', 'seated-row', 'shoulder-press', 'lat-pulldown', 'leg-curl'] as const;
export type PlateLoadableFamily = (typeof PLATE_LOADABLE_FAMILIES)[number];

/** The plate sizes the app offers by default (the server never invents them). High → low. */
export const DEFAULT_PLATES: Readonly<Record<WeightUnit, readonly number[]>> = {
  lb: [45, 35, 25, 10, 5, 2.5],
  kg: [25, 20, 15, 10, 5, 2.5, 1.25],
};

/** The gym's plate data, exactly as the contract has it (gym.md, "Plates"). */
export interface GymPlates {
  /** The unit of every number below. */
  unit: WeightUnit;
  /** Plate sizes on hand, one entry per size (pairs are assumed). */
  available: number[];
  /** The plate-loaded machines and their empty (sled) weight in `unit`; 0 = unknown or none. */
  machines: Partial<Record<PlateLoadableFamily, { base: number }>>;
}

const isPlateLoadable = (f: string): f is PlateLoadableFamily => (PLATE_LOADABLE_FAMILIES as readonly string[]).includes(f);

/** The contract's rules, strict and bounded, until `@nokaru/shared` has `GymPlates`. */
export const GymPlatesSchema = z
  .object({
    unit: z.enum(['lb', 'kg']),
    available: z
      .array(z.number().positive().max(100).multipleOf(0.25))
      .max(12)
      .refine((a) => new Set(a).size === a.length, { message: 'plate sizes must be unique' }),
    // Own keys are checked first: zod's record lets an own `__proto__` key through (QA 1), and the
    // contract allows only the six families.
    machines: z
      .custom<unknown>((v) => v === null || typeof v !== 'object' || Object.keys(v).every((k) => isPlateLoadable(k)))
      .pipe(z.partialRecord(z.enum(PLATE_LOADABLE_FAMILIES), z.object({ base: z.number().min(0).max(500).multipleOf(0.5) }).strict()))
      .default({}),
  })
  .strict();

/**
 * The gym row's `plates`, checked: null when absent, null, or not what the contract allows.
 * Until the shared schema lands the local gym row never stores it, so this is null in practice
 * and the gym day shows no plate math.
 */
export function gymPlatesOf(gym: unknown): GymPlates | null {
  if (gym === null || typeof gym !== 'object' || !('plates' in gym)) return null;
  const raw = (gym as { plates?: unknown }).plates;
  if (raw == null) return null;
  const parsed = GymPlatesSchema.safeParse(raw);
  return parsed.success ? (parsed.data as GymPlates) : null;
}


/**
 * The plate-loadable family an exercise is done on, from the shared equipment data's requirements
 * (`EQUIPMENT_DATA.requirements`): `leg-press` → leg-press, `seated-leg-curl` → leg-curl. Null for
 * dumbbells, cables, bands, bodyweight and unknown ids. Pass the exercise actually shown (a swap).
 */
export function plateFamilyOf(exerciseId: string): PlateLoadableFamily | null {
  return familiesNeededBy(exerciseId).find(isPlateLoadable) ?? null;
}

/** What the gym day needs for one lift's plates, or null when plate math doesn't apply. */
export interface PlateSetup {
  family: PlateLoadableFamily;
  base: number;
  available: number[];
  /** The plates' unit (the gym's). */
  unit: WeightUnit;
  /** The lift is logged in another unit: the sheet says so and does no math (PM: no conversion). */
  unitMismatch: boolean;
}

/**
 * Plate math applies to this lift: the gym has plate data, the exercise shown is on a plate-loaded
 * machine the gym lists, and there are plates to load. A lift logged in another unit than the
 * plates still gets the button; the sheet then only says which unit the plates are in (PM).
 */
export function plateSetupFor(plates: GymPlates | null, exerciseId: string, liftUnit: WeightUnit): PlateSetup | null {
  if (!plates || plates.available.length === 0) return null;
  const family = plateFamilyOf(exerciseId);
  const machine = family ? plates.machines[family] : undefined;
  if (!family || !machine) return null;
  return { family, base: machine.base, available: plates.available, unit: plates.unit, unitMismatch: plates.unit !== liftUnit };
}

export interface PlatesResult {
  /** The plates on one side, heaviest first (the other side matches). */
  perSide: number[];
  /** The target loads exactly. */
  exact: boolean;
  /** What these plates load in total, sled included: the target when exact, else at or below it (or the sled alone). */
  loadable: number;
}

const toH = (x: number) => (Number.isFinite(x) ? Math.round(x * 100) : 0);
const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/** The fewest plates that make the most at or below `side` (hundredths), when greedy fell short. */
function bestFill(side: number, sizes: number[]): number[] {
  const g = sizes.reduce(gcd);
  const units = Math.floor(side / g);
  const steps = sizes.map((s) => s / g);
  const count = new Array<number>(units + 1).fill(Infinity);
  const pick = new Array<number>(units + 1).fill(-1);
  count[0] = 0;
  for (let v = 1; v <= units; v++) {
    // Heaviest first, so a tie keeps the bigger plates.
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i];
      if (s <= v && count[v - s] + 1 < count[v]) {
        count[v] = count[v - s] + 1;
        pick[v] = i;
      }
    }
  }
  let v = units;
  while (v > 0 && count[v] === Infinity) v--;
  const out: number[] = [];
  while (v > 0) {
    out.push(sizes[pick[v]]);
    v -= steps[pick[v]];
  }
  return out;
}

/**
 * What to put on each side for `total` (the logged weight, sled included): greedy from the largest
 * plate, pairs assumed, any number of each size. Not exact: `loadable` is the heaviest loadable total
 * at or below the target, never above. The one exception (PM): a target below the sled itself, where
 * the lightest loadable is the sled (`loadable` is the sled, above the target).
 */
export function platesPerSide({ total, base, available }: { total: number; base: number; available: readonly number[] }): PlatesResult {
  const t = Math.max(0, toH(total));
  const b = Math.max(0, toH(base));
  if (t <= b) return { perSide: [], exact: t === b, loadable: b / 100 };
  const sizes = [...new Set(available.map(toH).filter((s) => s > 0))].sort((x, y) => y - x);
  // An odd hundredth can't split into two equal sides: round the side down.
  const side = Math.floor((t - b) / 2);
  let rest = side;
  let perSide: number[] = [];
  for (const s of sizes) {
    while (rest >= s) {
      perSide.push(s);
      rest -= s;
    }
  }
  // Greedy can miss with some sets (35 and 25 for 50 a side): find the best fill instead.
  if (rest > 0 && sizes.length > 0) {
    const best = bestFill(side, sizes);
    const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
    if (sum(best) > sum(perSide)) perSide = best.sort((x, y) => y - x);
  }
  const loadedH = b + 2 * perSide.reduce((x, y) => x + y, 0);
  return { perSide: perSide.map((s) => s / 100), exact: loadedH === t, loadable: loadedH / 100 };
}

// --- words ----------------------------------------------------------------------------------

const COUNT_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const countWord = (n: number) => COUNT_WORDS[n] ?? String(n);

/** [45, 45, 10] → [[45, 2], [10, 1]], heaviest first. */
function grouped(perSide: readonly number[]): [number, number][] {
  const out: [number, number][] = [];
  for (const p of [...perSide].sort((x, y) => y - x)) {
    const last = out[out.length - 1];
    if (last && last[0] === p) last[1]++;
    else out.push([p, 1]);
  }
  return out;
}

/** "2×25", "45 + 10", "2×45 + 2.5". */
export function platesText(perSide: readonly number[]): string {
  return grouped(perSide)
    .map(([p, n]) => (n === 1 ? formatWeight(p) : `${n}×${formatWeight(p)}`))
    .join(' + ');
}

/** "two 25 pound plates", "one 45 pound plate and one 10 pound plate". */
export function platesSpoken(perSide: readonly number[], unit: WeightUnit): string {
  const unitWord = unit === 'kg' ? copy['unit.kg.spoken.one'] : copy['unit.lb.spoken.one'];
  const parts = grouped(perSide).map(([p, n]) =>
    fmt(n === 1 ? 'plates.plate.spoken.one' : 'plates.plate.spoken', { count: countWord(n), size: formatWeight(p), unit: unitWord }),
  );
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} ${copy['plates.and.spoken']} ${parts[parts.length - 1]}`;
}

/** The sheet's main line: "Sled 90 + 2×25 per side", "Plates only: 2×25 per side", "Just the sled: 90". */
export function loadLine(r: PlatesResult, base: number): string {
  if (r.perSide.length === 0) return base > 0 ? fmt('plates.justSled', { base: formatWeight(base) }) : copy['plates.none'];
  const plates = platesText(r.perSide);
  return base > 0 ? fmt('plates.sled', { base: formatWeight(base), plates }) : fmt('plates.only', { plates });
}

/** The main line as a screen reader should say it, units in words. */
export function loadLineSpoken(r: PlatesResult, base: number, unit: WeightUnit): string {
  const unitWords = (w: number) => `${formatWeight(w)} ${w === 1 ? copy[unit === 'kg' ? 'unit.kg.spoken.one' : 'unit.lb.spoken.one'] : copy[unit === 'kg' ? 'unit.kg.spoken' : 'unit.lb.spoken']}`;
  if (r.perSide.length === 0) return base > 0 ? fmt('plates.justSled.spoken', { base: unitWords(base) }) : copy['plates.none'];
  const plates = platesSpoken(r.perSide, unit);
  return base > 0 ? fmt('plates.sled.spoken', { base: unitWords(base), plates }) : fmt('plates.only.spoken', { plates });
}

/**
 * The loadable weight against the target, in words (PM): "2.5 under", "10 over". With `unit`, the
 * spoken form: "2.5 pounds under". Never called for an exact target (no Closest line then).
 */
export function diffText(loadable: number, target: number, unit?: WeightUnit): string {
  const d = (toH(loadable) - toH(target)) / 100;
  const abs = Math.abs(d);
  const weight = unit ? `${formatWeight(abs)} ${spokenUnitOf(unit, abs)}` : formatWeight(abs);
  return fmt(d < 0 ? 'plates.diff.under' : 'plates.diff.over', { weight });
}

const spokenUnitOf = (unit: WeightUnit, w: number) =>
  copy[unit === 'kg' ? (w === 1 ? 'unit.kg.spoken.one' : 'unit.kg.spoken') : w === 1 ? 'unit.lb.spoken.one' : 'unit.lb.spoken'];
