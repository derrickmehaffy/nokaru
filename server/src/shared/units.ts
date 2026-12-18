import type { WeightUnit } from './gym/rules';

/** Pounds per kilogram is defined exactly: 1 lb = 0.45359237 kg. */
const KG_PER_LB = 0.45359237;

const round = (value: number, dp: number): number => {
  const f = 10 ** dp;
  return Math.round((value + Number.EPSILON) * f) / f;
};

export type Units = 'imperial' | 'metric';

/** Kilograms to pounds, unrounded (round only for display). */
export const kgToLb = (kg: number): number => kg / KG_PER_LB;

/**
 * Pounds to kilograms, rounded to 3 dp: what is stored. Every tenth of a pound survives the
 * round trip (`kgToLb(lbToKg(150.4))` rounds to 150.4), since 0.001 kg is under 0.0023 lb.
 */
export const lbToKg = (lb: number): number => round(lb * KG_PER_LB, 3);

/** `'150.4 lb'` or `'68.2 kg'`: one decimal, in the user's units. */
export const formatWeight = (kg: number, units: Units): string =>
  units === 'imperial' ? `${round(kgToLb(kg), 1).toFixed(1)} lb` : `${round(kg, 1).toFixed(1)} kg`;

/**
 * preferences.md §3: one module for every measure the phone, the web and Claude's `say` show, so the
 * figures never drift. Pure: no Node or RN imports, no Intl.
 *
 * Each kind says what `value` is stored as; `storedUnit` names it where a row carries its own unit
 * (a lift set, a gym's plates, a food amount). `units` is the user's system (profile `units`;
 * `imperial` when there's no profile), `showBoth` their "Show both".
 */
export type MeasureKind =
  | 'bodyWeight'
  | 'height'
  | 'water'
  | 'distance'
  | 'food'
  | 'calories'
  | 'protein'
  | 'lift'
  | 'liftFigure'
  | 'volume'
  | 'plates'
  | 'equipment'
  | 'bodyLength'
  | 'pace'
  | 'speed';
export type FoodAmountUnit = 'g' | 'oz' | 'ml' | 'fl_oz';
export interface MeasureOpts {
  units: Units;
  showBoth?: boolean;
  /** The row's own unit: a lift set's or a gym's (lb, kg), a food amount's (g, oz, ml, fl_oz). */
  storedUnit?: WeightUnit | FoodAmountUnit;
  /** Kind `lift` only: the stored figure first (the open gym card's entry rows, App 1). */
  storedFirst?: boolean;
}
export interface MeasureParts {
  main: string;
  other: string | null;
}

/** The exact factors: 1 lb = 0.45359237 kg, 1 in = 2.54 cm, 1 mi = 1609.344 m, 1 US fl oz = 29.5735295625 ml, 1 oz = 28.349523125 g. */
const CM_PER_IN = 2.54;
const M_PER_MI = 1609.344;
const ML_PER_FL_OZ = 29.5735295625;
const G_PER_OZ = 28.349523125;

/** Half away from zero at `dp` places, robust to float noise (0.05 → 0.1). */
const roundHalf = (value: number, dp: number): number => {
  const f = 10 ** dp;
  return (Math.sign(value) * Math.round(Math.abs(value) * f + 1e-9)) / f;
};
/** A number with `dp` decimals; `whole` drops ".0" when the rounded figure is whole. */
const fixed = (value: number, dp: number, whole = false): string => {
  const r = roundHalf(value, dp);
  return whole && Number.isInteger(r) ? String(r) : r.toFixed(dp);
};
/** Thousands with commas ("12,450"), whole numbers only. */
const grouped = (value: number): string => {
  const r = Math.round(value);
  const sign = r < 0 ? '-' : '';
  return sign + String(Math.abs(r)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
};

const otherSystem = (units: Units): Units => (units === 'imperial' ? 'metric' : 'imperial');
const weightUnitOf = (units: Units): WeightUnit => (units === 'imperial' ? 'lb' : 'kg');
/** A weight in another unit, unrounded. */
const convertWeight = (value: number, from: WeightUnit, to: WeightUnit): number => (from === to ? value : to === 'lb' ? kgToLb(value) : value * 0.45359237);

/** A lift weight as its figure is written: 1 decimal, whole when whole ("45 lb", "20.4 kg"). */
const liftText = (value: number, unit: WeightUnit) => `${fixed(value, 1, true)} ${unit}`;
const heightText = (cm: number, units: Units): string => {
  if (units === 'metric') return `${fixed(cm, 0)} cm`;
  // Total inches first, then split: 182.8 cm is 72 in, "6 ft 0 in" (never "5 ft 12 in")
  const inches = Math.round(cm / CM_PER_IN);
  return `${Math.floor(inches / 12)} ft ${inches % 12} in`;
};
/** Thousands commas in a figure's whole part ("2260.5" → "2,260.5"), as volume writes them (Site on #896). */
const commas = (text: string): string => text.replace(/^(-?\d+)/, (whole) => whole.replace(/\B(?=(\d{3})+(?!\d))/g, ','));
const waterText = (ml: number, units: Units): string => {
  if (units === 'imperial') return `${commas(fixed(ml / ML_PER_FL_OZ, 0))} fl oz`;
  return Math.round(ml) < 1000 ? `${fixed(ml, 0)} ml` : `${fixed(ml / 1000, 1)} L`;
};
const FOOD_LABEL: Record<FoodAmountUnit, string> = { g: 'g', oz: 'oz', ml: 'ml', fl_oz: 'fl oz' };
const FOOD_OTHER: Record<FoodAmountUnit, [FoodAmountUnit, number]> = { g: ['oz', 1 / G_PER_OZ], oz: ['g', G_PER_OZ], ml: ['fl_oz', 1 / ML_PER_FL_OZ], fl_oz: ['ml', ML_PER_FL_OZ] };
/** Pace from seconds per km: "m:ss /mi" or "/km", in the system only. */
/** Shown for a pace or speed that can't be one (App 1 on #896): spoken as "not available". */
const NO_FIGURE = '—';
const paceText = (secPerKm: number, units: Units): string => {
  // Stopped, or a GPS gap: never "0:00 /km" or "Infinity:NaN"
  if (!Number.isFinite(secPerKm) || secPerKm <= 0) return NO_FIGURE;
  const sec = Math.round(units === 'imperial' ? secPerKm * (M_PER_MI / 1000) : secPerKm);
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')} /${units === 'imperial' ? 'mi' : 'km'}`;
};

const weightUnit = (u: MeasureOpts['storedUnit'], fallback: WeightUnit): WeightUnit => (u === 'lb' || u === 'kg' ? u : fallback);
const foodUnit = (u: MeasureOpts['storedUnit']): FoodAmountUnit => (u === 'oz' || u === 'ml' || u === 'fl_oz' ? u : 'g');

/**
 * The figure in the user's system and, when it's shown, the other one, without brackets
 * (preferences.md §3). Dense tables put `other` on a second line; charts use `main`'s unit.
 */
export function measureParts(kind: MeasureKind, value: number, opts: MeasureOpts): MeasureParts {
  const { units } = opts;
  const both = opts.showBoth === true;
  const other = otherSystem(units);
  switch (kind) {
    case 'bodyWeight': {
      const text = (u: Units) => `${fixed(u === 'imperial' ? kgToLb(value) : value, 1)} ${weightUnitOf(u)}`;
      return { main: text(units), other: both ? text(other) : null };
    }
    case 'height':
      return { main: heightText(value, units), other: both ? heightText(value, other) : null };
    case 'water':
      return { main: waterText(value, units), other: both ? waterText(value, other) : null };
    case 'distance': {
      const text = (u: Units) => (u === 'imperial' ? `${fixed(value / M_PER_MI, 2)} mi` : `${fixed(value / 1000, 2)} km`);
      return { main: text(units), other: both ? text(other) : null };
    }
    case 'bodyLength': {
      const text = (u: Units) => (u === 'imperial' ? `${fixed(value / CM_PER_IN, 1)} in` : `${fixed(value, 1)} cm`);
      return { main: text(units), other: both ? text(other) : null };
    }
    case 'food': {
      // As logged; Show both adds the other unit to 1 decimal. A portion's own text is never rewritten
      const unit = foodUnit(opts.storedUnit);
      const [to, factor] = FOOD_OTHER[unit];
      return { main: `${commas(fixed(value, 1, true))} ${FOOD_LABEL[unit]}`, other: both ? `${commas(fixed(value * factor, 1))} ${FOOD_LABEL[to]}` : null };
    }
    case 'calories':
      return { main: `${commas(fixed(value, 0))} kcal`, other: null };
    case 'protein':
      return { main: `${fixed(value, 1, true)} g`, other: null };
    case 'lift': {
      const stored = weightUnit(opts.storedUnit, weightUnitOf(units));
      const system = weightUnitOf(units);
      const storedText = liftText(value, stored);
      const systemText = liftText(convertWeight(value, stored, system), system);
      if (opts.storedFirst === true) {
        // The open gym card: the figure the user types first; the other when the units differ or with Show both
        const otherUnit: WeightUnit = stored === 'lb' ? 'kg' : 'lb';
        return { main: storedText, other: stored !== system || both ? liftText(convertWeight(value, stored, otherUnit), otherUnit) : null };
      }
      // Read-only places: the system first; the stored figure whenever it differs, whatever Show both says
      if (stored !== system) return { main: systemText, other: storedText };
      const otherUnit = weightUnitOf(other);
      return { main: systemText, other: both ? liftText(convertWeight(value, stored, otherUnit), otherUnit) : null };
    }
    case 'liftFigure': {
      // A derived figure (e1RM, best set): no stored figure exists; Show both adds the other system
      const from = weightUnit(opts.storedUnit, 'kg');
      const text = (u: Units) => liftText(convertWeight(value, from, weightUnitOf(u)), weightUnitOf(u));
      return { main: text(units), other: both ? text(other) : null };
    }
    case 'volume': {
      const from = weightUnit(opts.storedUnit, 'kg');
      const text = (u: Units) => `${grouped(convertWeight(value, from, weightUnitOf(u)))} ${weightUnitOf(u)}`;
      return { main: text(units), other: both ? text(other) : null };
    }
    case 'plates':
    case 'equipment': {
      // The gym's own unit first, always; the other only with Show both
      const gym = weightUnit(opts.storedUnit, weightUnitOf(units));
      const otherUnit: WeightUnit = gym === 'lb' ? 'kg' : 'lb';
      // The other figure is written as the first one is, whole when whole (QA 3 on #896)
      return { main: liftText(value, gym), other: both ? liftText(convertWeight(value, gym, otherUnit), otherUnit) : null };
    }
    case 'pace':
      return { main: paceText(value, units), other: null };
    case 'speed':
      // 0 is a real reading (stopped); a negative or missing one isn't
      if (!Number.isFinite(value) || value < 0) return { main: NO_FIGURE, other: null };
      return { main: units === 'imperial' ? `${fixed(value / (M_PER_MI / 1000), 1)} mph` : `${fixed(value, 1)} km/h`, other: null };
  }
}

/** `main`, then ` (other)` when there is one: built on {@link measureParts}, so the two never disagree. */
export function formatMeasure(kind: MeasureKind, value: number, opts: MeasureOpts): string {
  const { main, other } = measureParts(kind, value, opts);
  return other === null ? main : `${main} (${other})`;
}

/**
 * The number in the user's system, rounded as `main` is, for chart axes and sorting. Height is total
 * inches in imperial; water is ml in metric; pace is seconds per mile or km; plates and equipment stay
 * in the gym's unit; food in its logged unit.
 */
export function toSystem(kind: MeasureKind, value: number, units: Units, storedUnit?: MeasureOpts['storedUnit']): number {
  switch (kind) {
    case 'bodyWeight':
      return roundHalf(units === 'imperial' ? kgToLb(value) : value, 1);
    case 'height':
      return units === 'imperial' ? Math.round(value / CM_PER_IN) : roundHalf(value, 0);
    case 'water':
      return units === 'imperial' ? roundHalf(value / ML_PER_FL_OZ, 0) : roundHalf(value, 0);
    case 'distance':
      return roundHalf(units === 'imperial' ? value / M_PER_MI : value / 1000, 2);
    case 'bodyLength':
      return roundHalf(units === 'imperial' ? value / CM_PER_IN : value, 1);
    case 'food':
    case 'protein':
      return roundHalf(value, 1);
    case 'calories':
      return roundHalf(value, 0);
    case 'lift':
    case 'liftFigure':
      return roundHalf(convertWeight(value, weightUnit(storedUnit, kind === 'lift' ? weightUnitOf(units) : 'kg'), weightUnitOf(units)), 1);
    case 'volume':
      return Math.round(convertWeight(value, weightUnit(storedUnit, 'kg'), weightUnitOf(units)));
    case 'plates':
    case 'equipment':
      return roundHalf(value, 1);
    case 'pace':
      return Math.round(units === 'imperial' ? value * (M_PER_MI / 1000) : value);
    case 'speed':
      return roundHalf(units === 'imperial' ? value / (M_PER_MI / 1000) : value, 1);
  }
}

/** The unit `main` writes for a kind, for axes and column heads. */
export function unitLabel(kind: MeasureKind, units: Units, storedUnit?: MeasureOpts['storedUnit']): string {
  const imperial = units === 'imperial';
  switch (kind) {
    case 'bodyWeight':
    case 'lift':
    case 'liftFigure':
    case 'volume':
      return imperial ? 'lb' : 'kg';
    case 'height':
    case 'bodyLength':
      return imperial ? 'in' : 'cm';
    case 'water':
      return imperial ? 'fl oz' : 'ml';
    case 'distance':
      return imperial ? 'mi' : 'km';
    case 'food':
      return FOOD_LABEL[foodUnit(storedUnit)];
    case 'calories':
      return 'kcal';
    case 'protein':
      return 'g';
    case 'plates':
    case 'equipment':
      return weightUnit(storedUnit, imperial ? 'lb' : 'kg');
    case 'pace':
      return imperial ? '/mi' : '/km';
    case 'speed':
      return imperial ? 'mph' : 'km/h';
  }
}

/** Unit words for screen readers: [singular, plural]. */
const WORDS: Record<string, [string, string]> = {
  lb: ['pound', 'pounds'],
  kg: ['kilogram', 'kilograms'],
  cm: ['centimeter', 'centimeters'],
  in: ['inch', 'inches'],
  ft: ['foot', 'feet'],
  'fl oz': ['fluid ounce', 'fluid ounces'],
  ml: ['milliliter', 'milliliters'],
  L: ['liter', 'liters'],
  mi: ['mile', 'miles'],
  km: ['kilometer', 'kilometers'],
  g: ['gram', 'grams'],
  oz: ['ounce', 'ounces'],
  kcal: ['calorie', 'calories'],
  mph: ['mile per hour', 'miles per hour'],
  'km/h': ['kilometer per hour', 'kilometers per hour'],
};
/** A figure without trailing zeros ("1.00" → "1", "20.40" → "20.4", "12,450" → "12450"). */
const spokenNumber = (text: string): string => String(Number(text.replace(/,/g, '')));
/** One written part in words: singular only when the shown figure is exactly 1 (QA 3, App 1). */
function spokenPart(part: string): string {
  if (part === NO_FIGURE) return 'not available';
  const feet = /^(\d+) ft (\d+) in$/.exec(part);
  if (feet) {
    const ft = Number(feet[1]);
    const inch = Number(feet[2]);
    const ftWords = `${ft} ${ft === 1 ? 'foot' : 'feet'}`;
    // "6 feet", never "6 feet 0 inches"
    return inch === 0 ? ftWords : `${ftWords} ${inch} ${inch === 1 ? 'inch' : 'inches'}`;
  }
  const pace = /^(\d+):(\d{2}) \/(mi|km)$/.exec(part);
  if (pace) {
    const m = Number(pace[1]);
    const s = Number(pace[2]);
    const per = pace[3] === 'mi' ? 'mile' : 'kilometer';
    return `${m} ${m === 1 ? 'minute' : 'minutes'}${s ? ` ${s} ${s === 1 ? 'second' : 'seconds'}` : ''} per ${per}`;
  }
  const m = /^(-?[\d,]+(?:\.\d+)?) (.+)$/.exec(part);
  if (!m) return part;
  const n = spokenNumber(m[1]);
  const words = WORDS[m[2]];
  if (!words) return `${n} ${m[2]}`;
  return `${n} ${Number(n) === 1 ? words[0] : words[1]}`;
}

/**
 * The same figures in words, for screen readers, the web's labels and Claude's `say`: "45 pounds,
 * 20.4 kilograms", "5 feet 6 inches", "64 fluid ounces". Never an abbreviation or a bracket.
 */
export function measureSpoken(kind: MeasureKind, value: number, opts: MeasureOpts): string {
  const { main, other } = measureParts(kind, value, opts);
  return other === null ? spokenPart(main) : `${spokenPart(main)}, ${spokenPart(other)}`;
}
