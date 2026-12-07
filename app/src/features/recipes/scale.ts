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

const GLYPHS: Record<string, number> = { '½': 1 / 2, '¼': 1 / 4, '¾': 3 / 4, '⅓': 1 / 3, '⅔': 2 / 3 };
/** Fractions printed as a glyph when the written amount used fractions. */
const PRINTED: readonly [number, string][] = [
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
 * "1 1/2" and "1½". Null when there is none ("a pinch", "to taste", ""), or for a range ("2-3"),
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
  } else if ((m = s.match(/^(\d+)\s?([½¼¾⅓⅔])/))) {
    value = Number(m[1]) + GLYPHS[m[2]];
  } else if ((m = s.match(/^([½¼¾⅓⅔])/))) {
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
 * An amount printed for reading: halves, thirds and quarters as a glyph ("1½") when `fraction`,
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

/**
 * A written quantity at `factor`: its leading amount scaled and the rest kept as written
 * ("1/2 cup" × 2 → "1 cup"; "7 oz" × 2 → "14 oz"). One that can't be scaled shows unchanged with
 * the multiplier after it ("a pinch × 2"). At 1 it is returned as written.
 */
export function scaleQty(qty: string, factor: number): string {
  if (Math.abs(factor - 1) < EPS) return qty;
  const p = parseQty(qty);
  if (!p) return qty.trim() ? `${qty.trim()} ${factorText(factor)}` : factorText(factor);
  return `${formatQty(p.value * factor, p.fraction)}${p.rest}`;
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
