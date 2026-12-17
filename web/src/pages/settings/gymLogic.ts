/**
 * Gym editing helpers, ported from the app's pure modules: app/src/features/gyms/equipment.ts,
 * equipmentNames.ts, summary.ts, preview.ts, plates.ts and hours.ts. The shared rules
 * (`selectExercise`, `selectCardio`, the presets) decide what each gym means for the plan.
 */
import { EQUIPMENT_FAMILIES, PRESET_IDS, PRESETS, selectCardio, selectExercise, SLOTS, type EquipmentFamily, type EquipmentProfileValue, type PresetId, type Selection } from '@nokaru/shared/gym/equipment';
import { EQUIPMENT_DATA } from '@nokaru/shared/gym/equipment-data';
import { GymPlates, PLATE_FAMILIES, sortedPlates, type PlateFamily, type WeeklyHours } from '@nokaru/shared/schemas';
import type { Row } from '../../data/api';

export { PRESET_IDS, PLATE_FAMILIES };
export type { EquipmentFamily, EquipmentProfileValue, PresetId, PlateFamily, WeeklyHours };
export type PlatesValue = GymPlates;

export type CheckIn = 'app' | 'card' | 'key-fob' | 'code' | 'front-desk' | 'other';
export type GymRow = Row & {
  clientId: string;
  name: string;
  location: string | null;
  hours: WeeklyHours | null;
  holidayNotes: string | null;
  planName: string | null;
  monthlyCost: number | null;
  currency: string | null;
  renewalDate: string | null;
  checkIn: CheckIn | null;
  equipment: EquipmentProfileValue;
  preset: PresetId | null;
  isDefault: boolean;
  notes: string | null;
  plates?: GymPlates | null;
};

export const MAX_GYMS = 20;

export const CHECK_IN_WORD: Record<CheckIn, string> = { app: 'App', card: 'Card', 'key-fob': 'Key fob', code: 'Code', 'front-desk': 'Front desk', other: 'Other' };

/* ---------- presets and names ---------- */

export const PRESET_LABELS: Record<PresetId, string> = {
  'big-box': 'Big-box gym',
  hotel: 'Hotel gym',
  'home-dumbbells': 'Home: dumbbells',
  bodyweight: 'Bodyweight only',
  'bodyweight-bands': 'Bodyweight + bands',
};
export const PRESET_DESCRIPTIONS: Record<PresetId, string> = {
  'big-box': 'Machines, cables, dumbbells, cardio',
  hotel: 'Dumbbells, a flat bench, a bike or treadmill',
  'home-dumbbells': 'Dumbbells and an adjustable bench',
  bodyweight: 'Floor and a sturdy chair or wall',
  'bodyweight-bands': 'Resistance bands with a door anchor',
};

const NAMES: Record<string, string> = {
  'leg-press': 'Leg press machine',
  'chest-press': 'Chest press machine',
  'seated-row': 'Seated row machine',
  'lat-pulldown': 'Lat pulldown machine',
  'leg-curl': 'Leg curl machine',
  'shoulder-press': 'Shoulder press machine',
  'assisted-pullup': 'Assisted pull-up / dip machine',
  cable: 'Cable station',
  dumbbells: 'Dumbbells',
  bench: 'Weight bench',
  bands: 'Resistance bands',
  barbell: 'Barbell',
  rack: 'Squat or power rack',
  smith: 'Smith machine',
  'ez-bar': 'EZ curl bar',
  kettlebells: 'Kettlebells',
  'pullup-bar': 'Pull-up bar',
  'dip-station': "Dip station / captain's chair",
  'hack-squat': 'Hack squat machine',
  'leg-extension': 'Leg extension machine',
  'calf-raise': 'Calf raise machine',
  'hip-abductor': 'Hip abductor machine',
  'hip-adductor': 'Hip adductor machine',
  'back-extension': 'Back extension bench',
  'pec-deck': 'Pec deck / rear-delt fly',
  'preacher-curl': 'Preacher curl bench',
  bike: 'Bike',
  elliptical: 'Elliptical',
  treadmill: 'Treadmill',
  'brisk-walk-or-march': 'Brisk walk, marching or seated marching',
};
export const equipmentName = (id: string): string => NAMES[id] ?? 'Other equipment';

export const EQUIP_GROUPS: { key: string; title: string; families: EquipmentFamily[] }[] = [
  {
    key: 'machines',
    title: 'Machines',
    families: ['leg-press', 'chest-press', 'seated-row', 'lat-pulldown', 'leg-curl', 'shoulder-press', 'assisted-pullup', 'smith', 'hack-squat', 'leg-extension', 'calf-raise', 'hip-abductor', 'hip-adductor', 'pec-deck'],
  },
  { key: 'free', title: 'Free weights and stations', families: ['cable', 'dumbbells', 'bench', 'bands', 'barbell', 'rack', 'ez-bar', 'kettlebells', 'pullup-bar', 'dip-station', 'back-extension', 'preacher-curl'] },
  { key: 'cardio', title: 'Cardio', families: ['bike', 'elliptical', 'treadmill'] },
];

/* ---------- the equipment profile ---------- */

type Loose = Record<string, unknown>;
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const KNOWN = new Set<string>(EQUIPMENT_FAMILIES);

export const NOT_SURE_FALLBACK: Record<string, Loose> = {
  'leg-curl': { variants: ['seated', 'lying'] },
  dumbbells: { maxLb: 50 },
  bench: { adjustable: false },
  treadmill: { maxInclinePct: 12 },
  rack: { safeties: false },
  kettlebells: { maxLb: 35 },
  'calf-raise': { variants: ['standing', 'seated'] },
};

export function toggleFamily(eq: EquipmentProfileValue, f: EquipmentFamily, on: boolean, from: PresetId | null): EquipmentProfileValue {
  const next = clone(eq) as Loose;
  if (!on) {
    delete next[f];
    return next as EquipmentProfileValue;
  }
  if (next[f] !== undefined) return next as EquipmentProfileValue;
  const preset = from ? (PRESETS[from] as Loose)[f] : undefined;
  next[f] = preset !== undefined ? clone(preset) : NOT_SURE_FALLBACK[f] ? clone(NOT_SURE_FALLBACK[f]) : {};
  return next as EquipmentProfileValue;
}

export function setAttrs(eq: EquipmentProfileValue, f: EquipmentFamily, attrs: Loose): EquipmentProfileValue {
  return { ...clone(eq), [f]: attrs } as EquipmentProfileValue;
}

export const unknownFamilies = (eq: Loose): string[] => Object.keys(eq).filter((k) => !KNOWN.has(k));

const KG_PER_LB = 0.45359237;
export const roundLb = (lb: number) => Math.min(200, Math.max(5, Math.round(lb / 5) * 5));
/** The heaviest pair in the user's units: lb as stored, or kg rounded to 2 kg. */
export const lbForDisplay = (maxLb: number, units: 'imperial' | 'metric') => (units === 'imperial' ? maxLb : Math.round((maxLb * KG_PER_LB) / 2) * 2);
export const lbFromDisplay = (v: number, units: 'imperial' | 'metric') => roundLb(units === 'imperial' ? v : v / KG_PER_LB);

function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Loose;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v);
}
export const sameValue = (a: unknown, b: unknown) => canonical(a) === canonical(b);
export const isPresetEquipment = (p: PresetId, eq: EquipmentProfileValue) => sameValue(PRESETS[p], eq);

export function presetSummary(g: Pick<GymRow, 'preset' | 'equipment'>): string {
  if (!g.preset || !(g.preset in PRESET_LABELS)) {
    const match = PRESET_IDS.find((id) => isPresetEquipment(id, g.equipment));
    return match ? PRESET_LABELS[match] : 'Custom';
  }
  const label = PRESET_LABELS[g.preset];
  return isPresetEquipment(g.preset, g.equipment) ? label : `Custom (from ${label})`;
}

export const presetEquipment = (id: PresetId): EquipmentProfileValue => clone(PRESETS[id]);

/* ---------- what it means for the plan (preview.ts) ---------- */

const REQUIREMENTS = EQUIPMENT_DATA.requirements as unknown as Record<string, readonly (readonly [string, unknown])[]>;
const familiesOf = (id: string) => (REQUIREMENTS[id] ?? []).map(([f]) => f);

export function previewFor(equipment: EquipmentProfileValue) {
  const slots = SLOTS.map((slot) => ({ slot: slot as string, selection: selectExercise({ equipment, slot }) as Selection }));
  return {
    slots,
    onMachine: slots.filter((s) => s.selection.status === 'main').length,
    possible: slots.filter((s) => s.selection.exercise !== null).length,
    warmup: selectCardio({ equipment, kind: 'warmup' }),
    inclineWalk: selectCardio({ equipment, kind: 'incline-walk' }),
  };
}

export function planLine(equipment: EquipmentProfileValue): string {
  const p = previewFor(equipment);
  const total = p.slots.length;
  if (p.onMachine === total) return 'All 6 lifts on their usual machines';
  if (p.possible === 0) return 'None of the 6 lifts are possible here';
  if (p.possible < total) return `${p.possible} of 6 lifts; the rest are skipped`;
  const picks = p.slots.map((s) => familiesOf(s.selection.exercise!));
  if (picks.every((f) => f.includes('dumbbells'))) return 'All 6 lifts, using dumbbell versions';
  if (picks.every((f) => f.every((x) => x === 'bands'))) return 'All 6 lifts, using bodyweight and bands';
  return 'All 6 lifts, some using other equipment';
}

/* ---------- plates (plates.ts) ---------- */

export type WeightUnit = 'lb' | 'kg';
export const DEFAULT_PLATES: Record<WeightUnit, readonly number[]> = { lb: [45, 35, 25, 10, 5, 2.5], kg: [25, 20, 15, 10, 5, 2.5, 1.25] };
export const PLATE_CHOICES: Record<WeightUnit, readonly number[]> = { lb: [100, 55, 45, 35, 25, 15, 10, 5, 2.5, 1.25], kg: [50, 25, 20, 15, 10, 5, 2.5, 2, 1.25, 1, 0.5] };
export const MAX_PLATE_SIZES = 12;
export const isPlateFamily = (f: string): f is PlateFamily => (PLATE_FAMILIES as readonly string[]).includes(f);
export const newPlates = (unit: WeightUnit): GymPlates => ({ unit, available: [...DEFAULT_PLATES[unit]], machines: {} });
export const snapBase = (b: number) => (Number.isFinite(b) ? Math.min(500, Math.max(0, Math.round(b / 0.5) * 0.5)) : 0);

export function setMachine(p: GymPlates | null, f: PlateFamily, on: boolean, unit: WeightUnit): GymPlates | null {
  if (on) {
    const x = p ?? newPlates(unit);
    return x.machines[f] ? x : { ...x, machines: { ...x.machines, [f]: { base: 0 } } };
  }
  if (!p || !p.machines[f]) return p;
  const machines = { ...p.machines };
  delete machines[f];
  return { ...p, machines };
}

export const setBase = (p: GymPlates | null, f: PlateFamily, base: number): GymPlates | null =>
  !p || !p.machines[f] ? p : { ...p, machines: { ...p.machines, [f]: { base: snapBase(base) } } };

export function toggleSize(p: GymPlates | null, size: number, unit: WeightUnit): GymPlates | null {
  const x = p ?? { unit, available: [], machines: {} };
  if (x.available.includes(size)) return { ...x, available: x.available.filter((s) => s !== size) };
  if (x.available.length >= MAX_PLATE_SIZES) return p;
  return { ...x, available: sortedPlates([...x.available, size]) };
}

/** Sizes restart at the new unit's defaults; each sled is converted once, rounded to 0.5. */
export function setPlateUnit(p: GymPlates | null, unit: WeightUnit): GymPlates {
  if (!p) return newPlates(unit);
  if (p.unit === unit) return p;
  const factor = unit === 'kg' ? 1 / 2.2046226218 : 2.2046226218;
  const machines: GymPlates['machines'] = {};
  for (const [f, m] of Object.entries(p.machines) as [PlateFamily, { base: number }][]) machines[f] = { base: snapBase(m.base * factor) };
  return { unit, available: [...DEFAULT_PLATES[unit]], machines };
}

export const platesOffered = (p: GymPlates | null, unit: WeightUnit): number[] => sortedPlates([...new Set([...PLATE_CHOICES[unit], ...(p && p.unit === unit ? p.available : [])])]);

/** What's written: machines the gym no longer has dropped, null when nothing is left. */
export function platesToSave(p: GymPlates | null, equipment: EquipmentProfileValue): GymPlates | null {
  if (!p) return null;
  const has = equipment as Loose;
  const machines: GymPlates['machines'] = {};
  for (const [f, m] of Object.entries(p.machines) as [PlateFamily, { base: number }][]) if (isPlateFamily(f) && has[f] !== undefined) machines[f] = { base: snapBase(m.base) };
  const available = sortedPlates([...new Set(p.available)]);
  if (Object.keys(machines).length === 0 && available.length === 0) return null;
  return GymPlates.parse({ unit: p.unit, available, machines });
}

/* ---------- hours (hours.ts) ---------- */

export type DayKey = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';
export type Interval = { open: string; close: string };
export type DayState = 'hours' | 'closed' | 'unknown';
export const DAYS: readonly DayKey[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
export const DAY_NAME: Record<DayKey, string> = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };
export const MAX_INTERVALS = 3;
export const toMinutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const pad = (n: number) => String(n).padStart(2, '0');
export const fromMinutes = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
/** Every 15 minutes from 00:00 to 24:00. */
export const TIME_STEPS: readonly string[] = Array.from({ length: 97 }, (_, i) => fromMinutes(i * 15));

export function dayState(h: WeeklyHours | null, d: DayKey): DayState {
  const day = h?.[d];
  if (day === undefined) return 'unknown';
  return day.length === 0 ? 'closed' : 'hours';
}

/** "6:00 AM", "Midnight" for 24:00. */
export function timeText(t: string): string {
  if (t === '24:00') return 'Midnight';
  const d = new Date(2000, 0, 1, Number(t.slice(0, 2)), Number(t.slice(3, 5)));
  return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

export function dayText(h: WeeklyHours | null, d: DayKey): string {
  const s = dayState(h, d);
  if (s === 'unknown') return 'Not sure';
  if (s === 'closed') return 'Closed';
  const day = h![d]!;
  if (day.length === 1 && day[0].open === '00:00' && day[0].close === '24:00') return 'Open 24 hours';
  return day.map((i) => `${timeText(i.open)}–${timeText(i.close)}`).join(', ');
}

/** An interval's problem in words, or null (the contract's rules). */
export function dayError(day: Interval[]): string | null {
  if (day.length > MAX_INTERVALS) return 'Up to 3 sets of hours a day.';
  for (let i = 0; i < day.length; i++) {
    if (day[i].open === '24:00' || toMinutes(day[i].close) <= toMinutes(day[i].open)) return 'Closing time needs to be after opening.';
    if (i > 0 && toMinutes(day[i].open) < toMinutes(day[i - 1].close)) return 'These hours overlap. Adjust one of them.';
  }
  return null;
}

/** Where one more interval goes: after the latest close, 4 hours long, or null without room. */
export function nextInterval(day: Interval[]): Interval | null {
  if (day.length >= MAX_INTERVALS) return null;
  if (day.length === 0) return { open: '06:00', close: '22:00' };
  const last = Math.max(...day.map((i) => toMinutes(i.close)));
  if (last >= 24 * 60 - 15) return null;
  const open = last + 15;
  return { open: fromMinutes(open), close: fromMinutes(Math.min(24 * 60, open + 240)) };
}

/** Today's key in the browser's zone. */
export const todayKey = (): DayKey => DAYS[(new Date().getDay() + 6) % 7];

/** A short line for today: "Open until 10:00 PM", "Closed today", "Opens at 6:00 AM". */
export function todayLine(h: WeeklyHours | null): string | null {
  const d = todayKey();
  const s = dayState(h, d);
  if (s === 'unknown') return null;
  if (s === 'closed') return 'Closed today';
  const day = h![d]!;
  if (day.length === 1 && day[0].open === '00:00' && day[0].close === '24:00') return 'Open 24 hours';
  const now = new Date();
  const m = now.getHours() * 60 + now.getMinutes();
  const open = day.find((i) => toMinutes(i.open) <= m && m < toMinutes(i.close));
  if (open) return open.close === '24:00' ? 'Open until midnight' : `Open until ${timeText(open.close)}`;
  const later = day.find((i) => toMinutes(i.open) > m);
  return later ? `Opens at ${timeText(later.open)}` : 'Closed for today';
}
