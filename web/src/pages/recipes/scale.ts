// Copied from app/src/features/recipes/scale.ts (pure). Ingredient amounts at a factor.
/**
 * "Cooking for 1 · 2" on a recipe page: the ingredient amounts for two people. Display only; it is
 * never stored or synced, and "I made this" still logs only the servings in the log sheet.
 */
import { servingsText } from './logic';

/** The switch's two choices. It opens on 1 every time. */
export const COOK_FOR = [1, 2] as const;
export type CookFor = (typeof COOK_FOR)[number];

/**
 * How much to multiply the written amounts by: 1 when cooking for one (the recipe as written),
 * otherwise `servings` each for `cookFor` people out of the recipe's own servings.
 */
export function cookFactor(cookFor: CookFor, servings: number, recipeServings: number): number {
  if (cookFor === 1) return 1;
  const base = recipeServings > 0 ? recipeServings : 1;
  return (servings * cookFor) / base;
}

const GLYPHS: Record<string, number> = { '½': 1 / 2, '¼': 1 / 4, '¾': 3 / 4, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 1 / 8 };
/** Fractions printed as a glyph when the written amount used fractions (eighths only for ⅛, the smallest spoon). */
const PRINTED: readonly [number, string][] = [
  [1 / 8, '⅛'],
  [1 / 4, '¼'],
  [1 / 3, '⅓'],
  [1 / 2, '½'],
  [2 / 3, '⅔'],
  [3 / 4, '¾'],
];
const EPS = 1e-6;

export interface ParsedQty {
  /** The leading amount. */
  value: number;
  /** Whether it was written as a fraction ("½", "1/2", "1 1/2", "1½"). */
  fraction: boolean;
  /** Everything after it, exactly as written (the unit and any note). */
  rest: string;
}

/**
 * The leading amount of a written quantity: whole numbers, decimals, "1,000", "½ ¼ ¾ ⅓ ⅔", "1/2",
 * "1 1/2" and "1½" (and ⅛). Null when there is none ("a pinch", "to taste", ""), or for a range ("2-3"),
 * which can't be scaled as one number.
 */
export function parseQty(qty: string): ParsedQty | null {
  const s = qty.trimStart();
  let m: RegExpMatchArray | null;
  let value: number;
  let fraction = true;
  if ((m = s.match(/^(\d+)\s+(\d+)\/(\d+)/))) {
    if (Number(m[3]) === 0) return null;
    value = Number(m[1]) + Number(m[2]) / Number(m[3]);
  } else if ((m = s.match(/^(\d+)\s?([½¼¾⅓⅔⅛])/))) {
    value = Number(m[1]) + GLYPHS[m[2]];
  } else if ((m = s.match(/^([½¼¾⅓⅔⅛])/))) {
    value = GLYPHS[m[1]];
  } else if ((m = s.match(/^(\d+)\/(\d+)/))) {
    if (Number(m[2]) === 0) return null;
    value = Number(m[1]) / Number(m[2]);
  } else if ((m = s.match(/^(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?|\.\d+)/))) {
    value = Number(m[1].replace(/,/g, ''));
    fraction = false;
  } else {
    return null;
  }
  const rest = s.slice(m[0].length);
  // "2-3 cloves", "2 to 3", "1/2/3": not one number
  if (/^\s*([-–]\s*\d|to\s+\d)/.test(rest) || /^([\d/]|[.,]\d)/.test(rest)) return null;
  return { value, fraction, rest };
}

/**
 * An amount printed for reading: halves, thirds, quarters and ⅛ as a glyph ("1½") when `fraction`,
 * otherwise at most one decimal ("0.5", "2", "1.3"). A small amount that would round to 0 keeps a
 * second decimal.
 */
export function formatQty(n: number, fraction: boolean): string {
  if (fraction) {
    const whole = Math.floor(n + EPS);
    const part = n - whole;
    if (Math.abs(part) < EPS) return String(whole);
    const glyph = PRINTED.find(([v]) => Math.abs(v - part) < EPS);
    if (glyph) return whole > 0 ? `${whole}${glyph[1]}` : glyph[1];
  }
  const one = Math.round((n + Number.EPSILON) * 10) / 10;
  if (one === 0 && n > 0) return String(Math.round((n + Number.EPSILON) * 100) / 100);
  return String(one);
}

/** "× 2", "× ½", "× 1.5": the multiplier, for an amount that can't be scaled. */
export const factorText = (factor: number) => `× ${formatQty(factor, true)}`;

/** Unit words written out in full, singular → plural. Abbreviations (tbsp, oz, g) never change. */
const UNIT_PLURALS: Record<string, string> = {
  cup: 'cups',
  can: 'cans',
  jar: 'jars',
  tin: 'tins',
  pack: 'packs',
  packet: 'packets',
  bag: 'bags',
  box: 'boxes',
  bottle: 'bottles',
  carton: 'cartons',
  tub: 'tubs',
  slice: 'slices',
  clove: 'cloves',
  scoop: 'scoops',
  block: 'blocks',
  stalk: 'stalks',
  piece: 'pieces',
  handful: 'handfuls',
  sprig: 'sprigs',
};
const UNIT_SINGULARS: Record<string, string> = Object.fromEntries(Object.entries(UNIT_PLURALS).map(([one, many]) => [many, one]));

/** `rest` with its first word, when it's a unit written out, plural above 1 and singular at or below it. */
function agreeUnit(rest: string, value: number): string {
  const m = rest.match(/^(\s+)([A-Za-z]+)/);
  if (!m) return rest;
  const word = m[2];
  const one = UNIT_SINGULARS[word] ?? (UNIT_PLURALS[word] ? word : null);
  if (!one) return rest;
  const wanted = value > 1 + EPS ? UNIT_PLURALS[one] : one;
  return `${m[1]}${wanted}${rest.slice(m[0].length)}`;
}

/** Units a bracketed amount can be scaled in: weights and volumes, not sizes ("10-inch"). */
const MEASURE = /^\s*(g|kg|oz|lbs?|ml|l|fl oz|cups?|tbsp|tsp)(?![A-Za-z])/i;
/** A row's unit is a measure: its bracket is the same amount another way ("1 cup (226 g)"), so it scales. */
const ROW_MEASURE = new Set(['cup', 'cups', 'tbsp', 'tsp', 'g', 'kg', 'ml', 'l', 'oz', 'lb', 'lbs']);

/**
 * A note in brackets on a scaled row. Only after a measure ("1 cup (226 g)", "55 g dry (about 150 g
 * cooked)") is it the same amount another way, so it scales; a number there it can't scale is
 * dropped rather than shown wrong. After a container ("2 cans (15 oz)") it's the size of one, and
 * anywhere else ("1 large (10-inch)"), it stays as written; so does one per item or with no number.
 */
function scaleBracket(rest: string, factor: number): string {
  const m = rest.match(/^([^(]*?)(\s*)\(([^)]*)\)(.*)$/);
  if (!m) return rest;
  const [, before, gap, inner, after] = m;
  const unit = /^\s*([A-Za-z]+)/.exec(before)?.[1].toLowerCase();
  if (!unit || !ROW_MEASURE.has(unit)) return rest;
  if (!/\d/.test(inner) || /\beach\b/i.test(inner)) return rest;
  const lead = /^(about\s+|~\s*)/i.exec(inner)?.[0] ?? '';
  const p = parseQty(inner.slice(lead.length));
  if (!p || !MEASURE.test(p.rest)) return `${before}${after}`;
  const value = p.value * factor;
  return `${before}${gap}(${lead}${formatQty(value, p.fraction)}${agreeUnit(p.rest, value)})${after}`;
}

/**
 * A written quantity at `factor`: its leading amount scaled, a unit written out made to agree, an
 * amount in brackets scaled too, and the rest kept as written ("1/2 cup" × 2 → "1 cup";
 * "1 cup (226 g)" × 2 → "2 cups (452 g)"). One that can't be scaled shows unchanged with the
 * multiplier after it ("a pinch × 2"). At 1 it is returned as written.
 */
export function scaleQty(qty: string, factor: number): string {
  if (Math.abs(factor - 1) < EPS) return qty;
  const p = parseQty(qty);
  if (!p) return qty.trim() ? `${qty.trim()} ${factorText(factor)}` : factorText(factor);
  const small = smallerSpoon(p.value * factor, p.rest);
  if (small === 'pinch') return 'a pinch';
  const { value, rest } = small;
  // Spoons read as fractions, however the amount was written: "1 tsp" at ¼ is "¼ tsp", not "0.3 tsp"
  const spoon = /^\s*(tbsp|tsp)(?![A-Za-z])/i.test(rest);
  return `${formatQty(value, p.fraction || spoon)}${scaleBracket(agreeUnit(rest, value), factor)}`;
}

/** Spoons per cup and per tablespoon. */
const TBSP_PER_CUP = 16;
const TSP_PER_TBSP = 3;
/** Below an eighth of a teaspoon it's a pinch. */
const PINCH_TSP = 1 / 8;

/**
 * A cup amount under a quarter cup becomes tablespoons, and a tablespoon amount under one becomes
 * teaspoons, so a small amount reads as a spoon ("1 tbsp", not "0.06 cup"); under ⅛ tsp, a pinch.
 * Anything else comes back as it was.
 */
function smallerSpoon(value: number, rest: string): { value: number; rest: string } | 'pinch' {
  const m = rest.match(/^(\s+)(cups?|tbsp|tsp)(?![A-Za-z])/i);
  if (!m) return { value, rest };
  let unit = m[2].toLowerCase();
  let n = value;
  if ((unit === 'cup' || unit === 'cups') && n < 1 / 4 - EPS) {
    n *= TBSP_PER_CUP;
    unit = 'tbsp';
  }
  if (unit === 'tbsp' && n < 1 - EPS) {
    n *= TSP_PER_TBSP;
    unit = 'tsp';
  }
  if (unit === 'tsp' && n < PINCH_TSP - EPS) return 'pinch';
  if (unit === m[2].toLowerCase() || (unit.startsWith('cup') && m[2].toLowerCase().startsWith('cup'))) return { value: n, rest };
  return { value: n, rest: `${m[1]}${unit}${rest.slice(m[0].length)}` };
}

/** The ingredients card's header. */
export function ingredientsHeader(cookFor: CookFor, servings: number, recipeServings: number): string {
  if (cookFor === 1) return `Ingredients · makes ${servingsText(recipeServings)} ${recipeServings === 1 ? 'serving' : 'servings'}`;
  return `Ingredients · for ${cookFor} people, ${servingsText(servings)} ${servings === 1 ? 'serving' : 'servings'} each`;
}

/** Under the servings stepper when cooking for 2: logging still counts only yours. */
export function cookingForLine(cookFor: CookFor, servings: number): string {
  return `Cooking for ${cookFor} · you log ${servingsText(servings)} ${servings === 1 ? 'serving' : 'servings'}`;
}
