/**
 * Food memory (docs/contracts/food-memory.md): a repeat food uses the user's own numbers. Pure and
 * shared, so the app, the server and the connector agree on what "the same food" is.
 *
 * - `foodKey`: a food name as a sorted set of tokens, amounts and fillers left out (§3);
 * - `buildFoodMemory`: the strongest, then newest, numbers per key from the sources (§2);
 * - `applyFoodMemory`: model-made items take the remembered numbers, scaled per unit (§1, §3).
 */
import { localDateOf } from './dates';
import { convertQuantity, parsePortion } from './portion';
import type { FoodUnitName } from './portion';

export const FOOD_MEMORY_DAYS = 180;
/** At most this many rows read for one estimate (Security on #857). */
export const FOOD_MEMORY_MAX_ROWS = 2000;
/** A scale factor outside this range is no match (§3). */
export const FOOD_MEMORY_MIN_RATIO = 0.1;
export const FOOD_MEMORY_MAX_RATIO = 10;

export type MemoryFrom = 'food' | 'edit' | 'label' | 'usual' | 'fix';
/** §2: the order of the sources, strongest first. */
export const MEMORY_LEVEL: Record<MemoryFrom, number> = { food: 1, edit: 2, label: 3, usual: 4, fix: 5 };

const FILLERS = new Set(['a', 'an', 'of', 'the', 'some', 'about', 'approx', 'approximately', 'around', 'x']);
/** §3: these words don't make a different food. */
const DESCRIPTORS = new Set(['plain', 'regular', 'original']);
/** Amount words: the amount is parsed apart, so they're never part of the name. */
const UNIT_WORDS = new Set([
  'g', 'gr', 'gram', 'grams', 'kg', 'kgs', 'kilo', 'kilos', 'kilogram', 'kilograms', 'mg',
  'oz', 'ounce', 'ounces', 'lb', 'lbs', 'pound', 'pounds',
  'ml', 'millilitre', 'milliliter', 'millilitres', 'milliliters', 'l', 'litre', 'liter', 'litres', 'liters', 'dl', 'cl',
  'cup', 'cups', 'tbsp', 'tbs', 'tablespoon', 'tablespoons', 'tsp', 'teaspoon', 'teaspoons', 'floz', 'fl',
  'serving', 'servings', 'piece', 'pieces', 'pc', 'pcs', 'scoop', 'scoops', 'slice', 'slices', 'half', 'quarter',
]);

/** Plurals the rules below can't pair with their singular. */
const IRREGULAR: Record<string, string> = { loaves: 'loaf', leaves: 'leaf' };
/** Words left exactly as they are (PM on #867). */
const NO_TOUCH = new Set(['hummus', 'couscous', 'asparagus', 'swiss']);

/**
 * One key for the singular and the plural; the key needn't be good English (QA 3 on #867):
 * "eggs" → "egg", "berries" → "berry", "tomatoes" → "tomato", "cookie" and "cookies" → "cooky",
 * "quiche" and "quiches" → "quich", "peach" and "peaches" → "peach", "loaves" → "loaf".
 */
const singular = (w: string): string => {
  if (NO_TOUCH.has(w)) return w;
  if (IRREGULAR[w]) return IRREGULAR[w];
  if (w.length > 4 && w.endsWith('ies')) return `${w.slice(0, -3)}y`;
  if (w.length > 4 && /(oes|ches|shes|sses|xes)$/.test(w)) return w.slice(0, -2);
  // Not "-is" (QA 3 on #867): it split kiwi(s), salami(s), panini(s) and the other "-i" foods
  if (w.length > 3 && w.endsWith('s') && !/(ss|us)$/.test(w)) return w.slice(0, -1);
  // The singular side of the same pairs: "cookie" as "cookies" gives, "quiche" as "quiches" gives
  if (w.length > 3 && w.endsWith('ie')) return `${w.slice(0, -2)}y`;
  if (w.length > 4 && /(che|she)$/.test(w)) return w.slice(0, -1);
  return w;
};

/**
 * §3: a food's name as its sorted, unique tokens, joined by a space; `null` when nothing is left.
 * Lowercase, accents and punctuation folded, amount words, fillers and descriptors dropped, each word
 * singular; numbers kept.
 */
export function foodKey(name: string | null | undefined): string | null {
  if (typeof name !== 'string') return null;
  const folded = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ');
  const tokens = new Set<string>();
  for (const raw of folded.split(' ')) {
    // Numbers stay tokens (PM on #857): "7 grain bread" isn't "grain bread". The amount comes from
    // the portion and quantity, never from the name
    if (raw === '' || FILLERS.has(raw) || UNIT_WORDS.has(raw)) continue;
    const w = singular(raw);
    if (DESCRIPTORS.has(w)) continue;
    tokens.add(w);
  }
  return tokens.size > 0 ? [...tokens].sort().join(' ') : null;
}

/** An item as food memory reads it. */
export interface MemoryItem {
  name: string;
  portion: string;
  calories: number;
  proteinG: number;
  quantity?: number | null;
  unit?: FoodUnitName | null;
  fixed?: 'hand' | 'label' | null;
  memory?: unknown;
  memoryDeclined?: true | null;
  corrected?: true | null;
}

/** One source row for the memory (§2). */
export interface MemorySource {
  from: MemoryFrom;
  /** The source row's `updatedAt`, for "newest wins" and the note's date. */
  updatedAt: Date | string;
  /** The row's id and the item's index in it: the tie-break after `updatedAt` (PM on #857). */
  rowId?: number;
  index?: number;
  item: Pick<MemoryItem, 'name' | 'portion' | 'calories' | 'proteinG' | 'quantity' | 'unit'>;
}

/** The numbers remembered for one food key. */
export interface MemoryEntry {
  from: MemoryFrom;
  date: string;
  updatedAt: number;
  index: number;
  rowId: number;
  calories: number;
  proteinG: number;
  quantity: number | null;
  unit: FoodUnitName | null;
}

export type FoodMemory = Map<string, MemoryEntry>;

const amountOf = (item: Pick<MemoryItem, 'portion' | 'quantity' | 'unit'>): { quantity: number; unit: FoodUnitName } | null => {
  if (item.quantity != null && item.unit != null) return { quantity: item.quantity, unit: item.unit };
  const parsed = parsePortion(item.portion);
  return parsed ? { quantity: parsed.quantity, unit: parsed.unit as FoodUnitName } : null;
};

/** Within one level: the later `updatedAt`, then the later index, then the higher row id. */
const newer = (a: { updatedAt: number; index: number; rowId: number }, b: { updatedAt: number; index: number; rowId: number }) =>
  a.updatedAt !== b.updatedAt ? a.updatedAt > b.updatedAt : a.index !== b.index ? a.index > b.index : a.rowId > b.rowId;

/**
 * §2: for each food key, the strongest source's numbers (the lower level), and within a level the
 * newest by `newer`, so the order the rows come in never matters. Sources the caller may not read
 * are never passed in.
 */
export function buildFoodMemory(sources: Iterable<MemorySource>, timezone = 'UTC'): FoodMemory {
  const memory: FoodMemory = new Map();
  for (const s of sources) {
    const key = foodKey(s.item.name);
    if (!key || !(s.item.calories >= 0) || !(s.item.proteinG >= 0)) continue;
    const at = new Date(s.updatedAt).getTime();
    if (!Number.isFinite(at)) continue;
    const was = memory.get(key);
    const here = { updatedAt: at, index: s.index ?? 0, rowId: s.rowId ?? 0 };
    if (was && (MEMORY_LEVEL[was.from] < MEMORY_LEVEL[s.from] || (MEMORY_LEVEL[was.from] === MEMORY_LEVEL[s.from] && !newer(here, was)))) continue;
    const amount = amountOf(s.item);
    memory.set(key, {
      from: s.from,
      // The day the user fixed it, in their own zone (QA 2 via QA 3 on #877): not the UTC day
      date: localDateOf(new Date(at), timezone),
      updatedAt: at,
      index: here.index,
      rowId: here.rowId,
      calories: s.item.calories,
      proteinG: s.item.proteinG,
      quantity: amount?.quantity ?? null,
      unit: amount?.unit ?? null,
    });
  }
  return memory;
}

/** One serving or one piece: what a row with no amount of its own may stand for (§3). */
const isOne = (e: MemoryEntry) => e.quantity == null || (e.quantity === 1 && (e.unit === 'serving' || e.unit === 'piece'));

/** The factor from the remembered amount to this item's, or `null` for no match (§3). */
const ratioOf = (item: MemoryItem, entry: MemoryEntry): number | null => {
  const own = amountOf(item);
  if (!own) return isOne(entry) ? 1 : null;
  if (entry.quantity == null || entry.unit == null) return own.quantity === 1 && (own.unit === 'serving' || own.unit === 'piece') ? 1 : null;
  const converted = convertQuantity(own.quantity, own.unit, entry.unit);
  if (converted == null || !(entry.quantity > 0)) return null;
  const ratio = converted / entry.quantity;
  return ratio >= FOOD_MEMORY_MIN_RATIO && ratio <= FOOD_MEMORY_MAX_RATIO ? ratio : null;
};

const kcal = (x: number) => Math.floor(x + 0.5 + 1e-9);
const protein = (x: number) => Math.floor(x * 10 + 0.5 + 1e-9) / 10;

/** The item fields food memory sets (§4). */
export interface MemoryNote {
  from: MemoryFrom;
  date: string;
  estimate: { calories: number; proteinG: number };
}

export interface FoodMemoryResult<T extends MemoryItem> {
  items: T[];
  /** The rows that used the user's numbers: their index, where from and the date. Never a name. */
  matched: Array<{ index: number; from: MemoryFrom; date: string }>;
  /** Rows that came close (one token apart, or an amount that didn't convert): a count only (§3). */
  nearMisses: number;
}

/**
 * §1: each **model-made** item whose food is in the memory takes the remembered numbers, scaled to
 * its amount, and a `memory` note with the model's own numbers. Fixed rows, declined rows and rows
 * already carrying a note are left as they are.
 */
export function applyFoodMemory<T extends MemoryItem>(items: readonly T[], memory: FoodMemory): FoodMemoryResult<T> {
  const out: T[] = [];
  const matched: FoodMemoryResult<T>['matched'] = [];
  let nearMisses = 0;
  const keysByShorter = memory.size > 0 ? oneOffIndex(memory) : new Set<string>();
  items.forEach((item, index) => {
    if (item.fixed || item.memoryDeclined === true || item.memory) {
      out.push(item);
      return;
    }
    const key = foodKey(item.name);
    const entry = key ? memory.get(key) : undefined;
    if (!key || !entry) {
      if (key && isOneOff(key, memory, keysByShorter)) nearMisses += 1;
      out.push(item);
      return;
    }
    const ratio = ratioOf(item, entry);
    if (ratio == null) {
      nearMisses += 1;
      out.push(item);
      return;
    }
    const note: MemoryNote = { from: entry.from, date: entry.date, estimate: { calories: item.calories, proteinG: item.proteinG } };
    out.push({ ...item, calories: kcal(entry.calories * ratio), proteinG: protein(entry.proteinG * ratio), memory: note });
    matched.push({ index, from: entry.from, date: entry.date });
  });
  return { items: out, matched, nearMisses };
}

/** Every memory key with one token taken out, for counting near-misses. */
const oneOffIndex = (memory: FoodMemory): Set<string> => {
  const out = new Set<string>();
  for (const key of memory.keys()) {
    const tokens = key.split(' ');
    if (tokens.length < 2) continue;
    tokens.forEach((_, i) => out.add(tokens.filter((__, j) => j !== i).join(' ')));
  }
  return out;
};
const isOneOff = (key: string, memory: FoodMemory, shorter: Set<string>): boolean => {
  if (shorter.has(key)) return true;
  const tokens = key.split(' ');
  if (tokens.length < 2) return false;
  return tokens.some((_, i) => memory.has(tokens.filter((__, j) => j !== i).join(' ')));
};

/**
 * §4: the rows a correction re-estimate changed: a new row whose food was in the old items, with
 * different calories or protein. Only those may be marked `corrected`.
 */
export function changedRows<T extends MemoryItem>(before: readonly MemoryItem[], after: readonly T[]): Set<number> {
  const old = new Map<string, MemoryItem>();
  for (const item of before) {
    const key = foodKey(item.name);
    if (key && !old.has(key)) old.set(key, item);
  }
  const changed = new Set<number>();
  after.forEach((item, i) => {
    const key = foodKey(item.name);
    const was = key ? old.get(key) : undefined;
    if (!item.fixed && was && (was.calories !== item.calories || was.proteinG !== item.proteinG)) changed.add(i);
  });
  return changed;
}
