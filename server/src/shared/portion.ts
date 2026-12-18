/**
 * Food amounts (docs/contracts/meal-finetune.md §B): read an amount from a portion, convert it,
 * rescale an item to a new amount, and write it back for display. Pure, exact arithmetic (BigInt
 * fractions), pinned by server/tests/fixtures/food-units/food-units-vectors.json, which the server
 * and the app both run.
 *
 * - Units convert only mass↔mass and volume↔volume, with the exact US customary factors. Never
 *   mass↔volume. `scoop`, `serving`, `slice` and `piece` scale only to themselves.
 * - "oz" is mass ("fl oz" for drinks). oz→oz on one item is a plain ratio, whatever was meant.
 * - The parser is strict: anything it can't read is `null`, and the portion stays free text.
 * - Calories round half-up to a whole number, protein to 0.1 g, the quantity to 3 decimals.
 */

/** The 14 units, in contract order. */
export const FOOD_UNITS = ['g', 'kg', 'oz', 'lb', 'ml', 'l', 'fl_oz', 'cup', 'tbsp', 'tsp', 'scoop', 'serving', 'slice', 'piece'] as const;
export type FoodUnitName = (typeof FOOD_UNITS)[number];

/** Above this, a quantity is refused (contract §B). */
export const MAX_QUANTITY = 10000;

export interface Amount {
  quantity: number;
  unit: FoodUnitName;
}

// ---------------------------------------------------------------------------
// Exact fractions (BigInt), just what this file needs.

type Frac = { n: bigint; d: bigint };
const babs = (a: bigint) => (a < 0n ? -a : a);
const gcd = (a: bigint, b: bigint): bigint => {
  a = babs(a);
  b = babs(b);
  while (b) [a, b] = [b, a % b];
  return a || 1n;
};
const frac = (n: bigint, d: bigint = 1n): Frac => {
  if (d < 0n) [n, d] = [-n, -d];
  const g = gcd(n, d);
  return { n: n / g, d: d / g };
};
const mul = (a: Frac, b: Frac) => frac(a.n * b.n, a.d * b.d);
const div = (a: Frac, b: Frac) => frac(a.n * b.d, a.d * b.n);
const add = (a: Frac, b: Frac) => frac(a.n * b.d + b.n * a.d, a.d * b.d);
const sub = (a: Frac, b: Frac) => frac(a.n * b.d - b.n * a.d, a.d * b.d);
const cmp = (a: Frac, b: Frac) => {
  const x = a.n * b.d - b.n * a.d;
  return x < 0n ? -1 : x > 0n ? 1 : 0;
};
const floorF = (a: Frac): bigint => {
  const q = a.n / a.d;
  return a.n % a.d !== 0n && a.n < 0n ? q - 1n : q;
};
const fabs = (a: Frac) => frac(babs(a.n), a.d);

/** A decimal string ("1.5", ".25", "28.349523125") as an exact fraction. */
function decimal(s: string): Frac | null {
  const m = /^(\d*)(?:\.(\d+))?$/.exec(s);
  if (!m || (m[1] === '' && !m[2])) return null;
  const digits = m[2] ?? '';
  return frac(BigInt((m[1] || '0') + digits), 10n ** BigInt(digits.length));
}
/** A JS number as an exact fraction of its shortest decimal form (what it prints as). */
function fromNumber(x: number): Frac {
  const s = String(x);
  if (/e/i.test(s)) {
    const [mant, exp] = s.toLowerCase().split('e');
    const base = decimal(mant.replace('-', ''))!;
    const e = Number(exp);
    const scaled = e >= 0 ? mul(base, frac(10n ** BigInt(e))) : div(base, frac(10n ** BigInt(-e)));
    return mant.startsWith('-') ? frac(-scaled.n, scaled.d) : scaled;
  }
  const neg = s.startsWith('-');
  const f = decimal(neg ? s.slice(1) : s)!;
  return neg ? frac(-f.n, f.d) : f;
}
/** Half-up (half away from zero for the non-negative values used here) to `dp` decimals. */
function roundTo(x: Frac, dp: number): number {
  const f = 10n ** BigInt(dp);
  const v = floorF(add(mul(x, frac(f)), frac(1n, 2n)));
  return Number(v) / Number(f);
}

// ---------------------------------------------------------------------------
// Units

const FL_OZ_ML = frac(295735295625n, 10n ** 10n); // 231 in³ / 128, exact
type Dimension = 'mass' | 'volume' | 'scoop' | 'serving' | 'slice' | 'piece';
const TO_BASE: Record<FoodUnitName, [Dimension, Frac | null]> = {
  g: ['mass', frac(1n)],
  kg: ['mass', frac(1000n)],
  oz: ['mass', frac(28349523125n, 10n ** 9n)],
  lb: ['mass', frac(45359237n, 10n ** 5n)],
  ml: ['volume', frac(1n)],
  l: ['volume', frac(1000n)],
  fl_oz: ['volume', FL_OZ_ML],
  cup: ['volume', mul(frac(8n), FL_OZ_ML)],
  tbsp: ['volume', div(FL_OZ_ML, frac(2n))],
  tsp: ['volume', div(FL_OZ_ML, frac(6n))],
  scoop: ['scoop', null],
  serving: ['serving', null],
  slice: ['slice', null],
  piece: ['piece', null],
};

/** Unit words, longest patterns first, case-insensitive. */
const SYNONYMS: Array<[FoodUnitName, string]> = [
  ['fl_oz', String.raw`fl\.?\s*oz\.?|fluid\s+ounces?|floz`],
  ['tbsp', String.raw`tbsps?\.?|tbs\.?|tbls?\.?|tablespoons?`],
  ['tsp', String.raw`tsps?\.?|teaspoons?`],
  ['cup', String.raw`cups?`],
  ['kg', String.raw`kgs?|kilograms?|kilos?`],
  ['g', String.raw`g|grams?|grammes?`],
  ['oz', String.raw`oz\.?|ounces?`],
  ['lb', String.raw`lbs?\.?|pounds?`],
  ['ml', String.raw`ml|millilit(?:er|re)s?`],
  ['l', String.raw`l|lit(?:er|re)s?`],
  ['scoop', String.raw`scoops?`],
  ['slice', String.raw`slices?`],
  ['serving', String.raw`servings?`],
  ['piece', String.raw`pieces?|pcs?\.?`],
];
/** Measures this parser refuses rather than guess (and "x" multipliers, %). */
const BLOCKED = /^(?:gal(?:lon)?s?|pints?|pt|quarts?|qt|mg|mcg|µg|ug|kcal|cal(?:orie)?s?|dash(?:es)?|pinch(?:es)?|handfuls?|x|×|%)(?![a-z])/i;
const UNICODE: Record<string, Frac> = {
  '½': frac(1n, 2n),
  '¼': frac(1n, 4n),
  '¾': frac(3n, 4n),
  '⅓': frac(1n, 3n),
  '⅔': frac(2n, 3n),
  '⅛': frac(1n, 8n),
};
const NUM = String.raw`(?<num>(?:\d+\s+)?\d+\/\d+|\d+\s*[½¼¾⅓⅔⅛]|[½¼¾⅓⅔⅛]|\d+(?:\.\d+)?|\.\d+|an?|one)`;
const UNIT_GROUPS = SYNONYMS.map(([u, p]) => `(?<${u}>${p})`).join('|');
const PORTION = new RegExp(String.raw`^\s*${NUM}\s*(?:(?:${UNIT_GROUPS})(?![a-z])\.?)?\s*(?<rest>.*)$`, 'i');

function amountOf(raw: string): Frac | null {
  const s = raw.trim().toLowerCase();
  if (s === 'a' || s === 'an' || s === 'one') return frac(1n);
  let m = /^(\d+)\s*([½¼¾⅓⅔⅛])$/.exec(s);
  if (m) return add(frac(BigInt(m[1])), UNICODE[m[2]]);
  if (UNICODE[s]) return UNICODE[s];
  m = /^(?:(\d+)\s+)?(\d+)\/(\d+)$/.exec(s);
  if (m) {
    if (BigInt(m[3]) === 0n) return null;
    return add(frac(BigInt(m[1] ?? '0')), frac(BigInt(m[2]), BigInt(m[3])));
  }
  return decimal(s);
}

/** To 3 decimals, half-up: how a quantity is stored. */
const q3 = (x: Frac) => roundTo(x, 3);

/**
 * The amount at the start of a portion: "8oz", "1/2 cup", "1 1/2 cups", "1½ cup", "a cup of rice",
 * "1 cup (240 ml)" (the first amount), "2 eggs" (a count: `piece`). Ranges, a bare number, a
 * decimal comma, "2 x 100g", and measures it doesn't know (gallon, pint, mg, kcal, pinch,
 * handful) are `null`.
 */
export function parsePortion(text: string | null | undefined): Amount | null {
  if (text == null) return null;
  const m = PORTION.exec(text);
  if (!m?.groups) return null;
  const g = m.groups;
  const rest = g.rest ?? '';
  if (/^\s*[-–]\s*\d/.test(rest) || /^\s*to\s+\d/i.test(rest)) return null; // a range
  const n = amountOf(g.num);
  if (!n || cmp(n, frac(0n)) <= 0) return null;
  let unit = SYNONYMS.find(([u]) => g[u] !== undefined)?.[0] ?? null;
  if (unit == null) {
    if (/^(a|an|one)$/i.test(g.num.trim()) && !rest) return null;
    if (!rest || !/^[a-z]/i.test(rest)) return null;
    if (BLOCKED.test(rest)) return null;
    unit = 'piece';
  }
  if (cmp(n, frac(BigInt(MAX_QUANTITY))) > 0) return null;
  return { quantity: q3(n), unit };
}

/**
 * `quantity` of `from` in `to`, to 3 decimals; `null` across dimensions. A label or count unit
 * converts only to itself.
 */
export function convertQuantity(quantity: number, from: FoodUnitName, to: FoodUnitName): number | null {
  const [d0, f0] = TO_BASE[from];
  const [d1, f1] = TO_BASE[to];
  if (d0 !== d1) return null;
  if (f0 == null || f1 == null) return from === to ? q3(fromNumber(quantity)) : null;
  return q3(div(mul(fromNumber(quantity), f0), f1));
}

/** An item with the amount it was measured at (`quantity` and `unit`). */
export interface MeasuredItem {
  name: string;
  portion: string;
  calories: number;
  proteinG: number;
  quantity?: number | null;
  unit?: FoodUnitName | null;
  [key: string]: unknown;
}

/**
 * The item at a new amount: calories and protein scale by the ratio of the two amounts (converted
 * within one dimension), the new `quantity` and `unit` are set, and `portion` is left as it was
 * (the caller writes the new text). `null` when the item has no amount, the new one is zero or over
 * the cap, or the units are in different dimensions.
 */
export function scalePortion<T extends MeasuredItem>(item: T, quantity: number, unit: FoodUnitName): T | null {
  if (item.quantity == null || item.unit == null || !(quantity > 0) || quantity > MAX_QUANTITY) return null;
  const [d0, f0] = TO_BASE[item.unit];
  const [d1, f1] = TO_BASE[unit];
  if (d0 !== d1) return null;
  const q = fromNumber(quantity);
  const was = fromNumber(item.quantity);
  if (was.n <= 0n) return null;
  const ratio = f0 == null || f1 == null ? div(q, was) : div(mul(q, f1), mul(was, f0));
  return {
    ...item,
    quantity: q3(q),
    unit,
    calories: roundTo(mul(fromNumber(item.calories), ratio), 0),
    proteinG: roundTo(mul(fromNumber(item.proteinG), ratio), 1),
  };
}

/** The answers to "About how much?" (portion-questions.md §2). */
export const AMOUNT_SIZES = ['small', 'medium', 'large'] as const;
export type AmountSize = (typeof AMOUNT_SIZES)[number];
/** The factor of each answer: a starting point, tuned later through this helper and its vectors only. */
export const AMOUNT_FACTORS: Record<AmountSize, number> = { small: 0.6, medium: 1, large: 1.5 };
const AMOUNT_FRACS: Record<AmountSize, Frac> = { small: frac(3n, 5n), medium: frac(1n), large: frac(3n, 2n) };
/** The longest `portion` a row may have (the MealItem schema's bound). */
const MAX_PORTION = 200;

/**
 * An answer to "About how much?" on a guessed row (portion-questions.md §2), without a model call:
 * - `small` × 0.6 and `large` × 1.5 on calories (half-up to a whole number), protein (to 0.1 g) and
 *   `quantity` when the row has one (to 3 decimals, `unit` unchanged; a quantity the cap would
 *   refuse drops `quantity` and `unit` both, so the row stays valid with rescaling off);
 * - `portion` gets the size in brackets at its end: "1 bowl, assumed medium" → "1 bowl, assumed
 *   medium (small)" ("small" alone for an empty portion; a long portion is cut to fit 200);
 * - `medium` keeps the numbers and the portion;
 * - every answer removes `amountGuess`.
 */
export function answerAmount<T extends MeasuredItem>(item: T, size: AmountSize): T {
  const { amountGuess: _guess, ...rest } = item;
  const out = { ...rest } as T;
  if (size === 'medium') return out;
  const f = AMOUNT_FRACS[size];
  const record = out as MeasuredItem;
  record.calories = roundTo(mul(fromNumber(item.calories), f), 0);
  record.proteinG = roundTo(mul(fromNumber(item.proteinG), f), 1);
  if (item.quantity != null) {
    const quantity = q3(mul(fromNumber(item.quantity), f));
    if (quantity > 0 && quantity <= MAX_QUANTITY) record.quantity = quantity;
    else {
      delete record.quantity;
      delete record.unit;
    }
  }
  const suffix = ` (${size})`;
  const base = item.portion.trim();
  record.portion = base ? `${base.slice(0, MAX_PORTION - suffix.length).trimEnd()}${suffix}` : size;
  return out;
}

const FRACTIONS: Array<[Frac, string]> = [
  [frac(0n), ''],
  [frac(1n, 8n), '1/8'],
  [frac(1n, 4n), '1/4'],
  [frac(1n, 3n), '1/3'],
  [frac(1n, 2n), '1/2'],
  [frac(2n, 3n), '2/3'],
  [frac(3n, 4n), '3/4'],
  [frac(1n), ''],
];
const LABELS: Record<FoodUnitName, string | [string, string]> = {
  g: 'g',
  kg: 'kg',
  oz: 'oz',
  lb: 'lb',
  ml: 'ml',
  l: 'L',
  fl_oz: 'fl oz',
  cup: ['cup', 'cups'],
  tbsp: 'tbsp',
  tsp: 'tsp',
  scoop: ['scoop', 'scoops'],
  serving: ['serving', 'servings'],
  slice: ['slice', 'slices'],
  piece: ['piece', 'pieces'],
};
/** Rounded to `dp` decimals, without trailing zeros. */
const trimmed = (x: Frac, dp: number) => String(roundTo(x, dp));

/**
 * The amount as people write it: g and ml whole from 10 up; kg and l to 0.01; oz, fl oz and lb to
 * 0.1; cups, spoons, scoops and counts snap to ⅛ ¼ ⅓ ½ ⅔ ¾ within 0.02 ("1/3 cup", "1 1/2 cups",
 * "2 slices"), otherwise to 0.01.
 */
export function formatQuantity(quantity: number, unit: FoodUnitName): string {
  const q = fromNumber(quantity);
  let n: string;
  if (unit === 'g' || unit === 'ml') n = cmp(q, frac(10n)) >= 0 ? trimmed(q, 0) : trimmed(q, 1);
  else if (unit === 'kg' || unit === 'l') n = trimmed(q, 2);
  else if (unit === 'oz' || unit === 'fl_oz' || unit === 'lb') n = trimmed(q, 1);
  else {
    const whole = floorF(q);
    const part = sub(q, frac(whole));
    let best = FRACTIONS[0];
    for (const f of FRACTIONS) if (cmp(fabs(sub(f[0], part)), fabs(sub(best[0], part))) < 0) best = f;
    if (cmp(fabs(sub(best[0], part)), frac(2n, 100n)) <= 0) {
      const w = whole + (cmp(best[0], frac(1n)) === 0 ? 1n : 0n);
      const parts = w ? [String(w)] : [];
      if (best[1]) parts.push(best[1]);
      n = parts.join(' ') || '0';
    } else n = trimmed(q, 2);
  }
  const label = LABELS[unit];
  const word = typeof label === 'string' ? label : cmp(q, frac(1n)) <= 0 ? label[0] : label[1];
  return `${n} ${word}`;
}

/**
 * A row's numbers times `servings`, rounded as {@link scalePortion} rounds (mcp-food-tools.md §2):
 * calories half-up to a whole number, protein to 0.1 g, in exact fractions so the phone and the
 * server agree to the last digit.
 */
export function scaleByServings(calories: number, proteinG: number, servings: number): { calories: number; proteinG: number } {
  const s = fromNumber(servings);
  return { calories: roundTo(mul(fromNumber(calories), s), 0), proteinG: roundTo(mul(fromNumber(proteinG), s), 1) };
}
