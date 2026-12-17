/**
 * Food on the web: pure helpers over the server's own rows (meal entries, saved meals, my foods).
 * Behaviour and words follow the app (app/src/features/today/logic.ts, meal/logic.ts, usuals,
 * leftovers, foods); the rules are the contracts' (meal-finetune.md, my-foods.md,
 * portion-questions.md). Nothing here touches the network.
 */
import { defaultSlot, localDateOf } from '@nokaru/shared/dates';
import { scaleNutrients } from '@nokaru/shared/label';
import { NUTRIENT_KEYS, NUTRIENT_MAX, type MealItem, type Nutrients } from '@nokaru/shared/schemas';
import type { Row } from '../../data/api';

export type Slot = 'breakfast' | 'lunch' | 'dinner' | 'snack';
export const SLOTS: readonly Slot[] = ['breakfast', 'lunch', 'dinner', 'snack'];
export const SLOT_LABEL: Record<Slot, string> = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snacks' };
/** For "Add to …" and the slot picker: one snack, not "Snacks". */
export const SLOT_ONE: Record<Slot, string> = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snack' };

export type MealSource = 'ai' | 'recipe' | 'saved' | 'manual' | 'photo' | 'label';

export interface LabelValues {
  servingSize: string;
  kcalPerServing: number;
  proteinPerServing: number;
  servingsEaten: number;
  nutrients?: Nutrients;
}

/** A meal entry as the server sends it (MealEntry), cut to what the web reads. */
export type MealRow = Row & {
  localDate: string;
  eatenAt: string;
  slot: Slot;
  description: string;
  items?: MealItem[] | null;
  calories: number | null;
  proteinG: number | null;
  source: MealSource;
  savedMeal?: string | null;
  recipe?: string | null;
  servings?: number | null;
  restaurantPortion?: boolean | null;
  label?: LabelValues | null;
  estimateStatus?: 'pending' | 'done' | 'low' | 'failed';
  estimateError?: string | null;
  estimateExact?: boolean | null;
  correction?: string | null;
  hasPhoto?: boolean | null;
};

/** A saved meal: a usual or a leftover (meal-finetune.md §D, §G). */
export type SavedRow = Row & {
  name: string;
  description: string;
  items: MealItem[];
  calories: number;
  proteinG: number;
  kind?: 'usual' | 'leftover' | null;
  expiresAt?: string | null;
  lastUsedAt?: string | null;
  useCount?: number | null;
};

/** A food of the user's own, per serving (my-foods.md §2). */
export type FoodRow = Row & {
  name: string;
  brand?: string | null;
  servingSize: string;
  kcalPerServing: number;
  proteinPerServing: number;
  nutrients?: Nutrients | null;
  source: 'label' | 'manual';
  barcode?: string | null;
  lastUsedAt?: string | null;
  useCount?: number | null;
};

export const MAX_ITEMS = 50;
export const MAX_NAME = 120;
export const MAX_DESCRIPTION = 500;
export const MAX_CORRECTION = 200;
/** Sanity caps against typos (app meal/logic.ts). */
export const MAX_KCAL = 10000;
export const MAX_PROTEIN_G = 1000;

// ---------------------------------------------------------------------------
// Numbers

export const round1 = (n: number) => Math.round((n + Number.EPSILON) * 10) / 10;
export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const roundKcal = (n: number) => Math.round(n + Number.EPSILON);
export const groupInt = (n: number) => Math.round(n).toLocaleString('en-US');
export const gramsText = (n: number) => String(round1(n));

export const totalsOf = (items: readonly Pick<MealItem, 'calories' | 'proteinG'>[]) => ({
  calories: items.reduce((a, it) => a + it.calories, 0),
  proteinG: round1(items.reduce((a, it) => a + it.proteinG, 0)),
});

export const dayTotals = (meals: readonly Pick<MealRow, 'calories' | 'proteinG'>[]) =>
  meals.reduce<{ calories: number; proteinG: number }>((acc, m) => ({ calories: acc.calories + (m.calories ?? 0), proteinG: acc.proteinG + (m.proteinG ?? 0) }), { calories: 0, proteinG: 0 });

// ---------------------------------------------------------------------------
// Time, in the user's own zone

const partsIn = (d: Date, tz: string) => {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  const get = (t: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return { y: get('year'), m: get('month'), d: get('day'), h: get('hour') % 24, mi: get('minute'), s: get('second') };
};

/** "HH:MM" of an instant in `tz` (for an <input type="time">). */
export function wallTime(iso: string, tz: string): string {
  const p = partsIn(new Date(iso), tz);
  return `${String(p.h).padStart(2, '0')}:${String(p.mi).padStart(2, '0')}`;
}

/** The instant (ISO, UTC) that is `date` at `hhmm` on the wall clock in `tz`. */
export function zonedIso(date: string, hhmm: string, tz: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const [h, mi] = hhmm.split(':').map(Number);
  const want = Date.UTC(y, m - 1, d, h || 0, mi || 0);
  let t = want;
  for (let i = 0; i < 2; i++) {
    const p = partsIn(new Date(t), tz);
    const seen = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s);
    t += want - seen;
  }
  return new Date(t).toISOString();
}

export const nowWall = (tz: string) => wallTime(new Date().toISOString(), tz);
export const slotNow = (tz: string): Slot => defaultSlot(new Date(), tz);
export const slotAt = (iso: string, tz: string): Slot => defaultSlot(new Date(iso), tz);
export { localDateOf };

/** "7:30 pm" in the user's zone. */
export function timeText(iso: string, tz: string): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(new Date(iso)).toLowerCase().replace(/\s/g, ' ');
}

// ---------------------------------------------------------------------------
// A meal's status (app today/logic.ts mealStatus, statusLine)

export type MealStatus = 'estimating' | 'estimated' | 'low' | 'failed' | 'limit' | 'exact';

export function mealStatus(m: Pick<MealRow, 'calories' | 'estimateStatus' | 'estimateError' | 'source'>): MealStatus {
  if (m.estimateStatus === 'failed' && m.calories == null) return m.estimateError === 'daily_limit' ? 'limit' : 'failed';
  if (m.calories == null) return 'estimating';
  if (m.estimateStatus === 'failed') return 'exact';
  if (m.estimateStatus === 'low') return 'low';
  if (m.source === 'ai' || m.source === 'photo') return 'estimated';
  return 'exact';
}

export function statusLine(status: MealStatus, m: Pick<MealRow, 'calories' | 'proteinG'>): string {
  const kcal = groupInt(m.calories ?? 0);
  const p = Math.round(m.proteinG ?? 0);
  switch (status) {
    case 'estimating':
      return 'Estimating…';
    case 'failed':
      return 'Couldn’t estimate · add numbers';
    case 'limit':
      return 'Daily estimates used up · add numbers';
    case 'low':
      return `~${kcal} kcal · check items`;
    case 'estimated':
      return `~${kcal} kcal · ${p} g protein`;
    case 'exact':
      return `${kcal} kcal · ${p} g protein`;
  }
}

export const SOURCE_LABEL: Record<MealSource, string> = {
  ai: 'Estimated',
  photo: 'From a photo',
  label: 'From a label',
  recipe: 'Recipe',
  saved: 'My usual',
  manual: 'Your numbers',
};

/** "½ eaten", "2×" or null at exactly the meal (app today/logic.ts eatenText). */
export function eatenText(servings: number | null | undefined): string | null {
  if (servings == null) return null;
  const s = round2(servings);
  if (s === 1) return null;
  const named: Record<string, string> = { '0.75': '¾', '0.5': '½', '0.25': '¼', '1.5': '1½' };
  if (s < 1) return `${named[String(s)] ?? `${Math.round(s * 100)}%`} eaten`;
  return `${named[String(s)] ?? String(s)}×`;
}

export const isLabelExact = (m: Pick<MealRow, 'estimateExact'>) => m.estimateExact === true;
export const guessCount = (items: readonly MealItem[] | null | undefined) => (items ?? []).filter((it) => it.amountGuess === true && !it.fixed).length;
export const toCheckText = (n: number) => (n === 1 ? '1 item to check' : `${n} items to check`);

/** Drops the "About how much?" mark: it belongs to the meal it was estimated for. */
export const noGuess = (items: readonly MealItem[]): MealItem[] => items.map(({ amountGuess: _g, ...rest }) => rest as MealItem);

// ---------------------------------------------------------------------------
// Item drafts (typed as text, parsed on save)

export interface ItemDraft {
  key: string;
  name: string;
  portion: string;
  kcal: string;
  protein: string;
  /** The stored row this draft started from, to keep its other fields and tell a hand edit. */
  base: MealItem | null;
}

let seq = 0;
export const draftKey = () => `d${++seq}`;

export const draftOf = (it: MealItem): ItemDraft => ({ key: draftKey(), name: it.name, portion: it.portion, kcal: String(it.calories), protein: gramsText(it.proteinG), base: it });
export const blankDraft = (): ItemDraft => ({ key: draftKey(), name: '', portion: '', kcal: '', protein: '', base: null });

export const kcalInput = (s: string) => s.replace(/[^0-9]/g, '').slice(0, 5);
export function gramsInput(s: string): string {
  const t = s.replace(',', '.').replace(/[^0-9.]/g, '');
  const [a, ...rest] = t.split('.');
  return rest.length ? `${a.slice(0, 4)}.${rest.join('').slice(0, 1)}` : a.slice(0, 4);
}

const isBlank = (d: ItemDraft) => !d.name.trim() && !d.portion.trim() && !d.kcal.trim() && !d.protein.trim();

export type ParsedItems = { ok: true; items: MealItem[] } | { ok: false; message: string; index: number };

/**
 * The drafts as items, or the first problem. Blank rows are dropped. A row whose numbers changed
 * becomes a hand edit (`fixed: "hand"`, no label nutrients, meal-finetune.md §E, my-foods.md §1);
 * one whose portion text changed loses its old amount (§E: a changed portion makes it a wrong base).
 */
export function parseItems(drafts: readonly ItemDraft[]): ParsedItems {
  const items: MealItem[] = [];
  for (const [i, d] of drafts.entries()) {
    if (isBlank(d)) continue;
    const name = d.name.trim();
    if (!name) return { ok: false, message: `Item ${i + 1}: add a name.`, index: i };
    if (name.length > 200) return { ok: false, message: `Item ${i + 1}: a name is at most 200 characters.`, index: i };
    const kcal = d.kcal.trim() === '' ? NaN : Number(d.kcal);
    if (!Number.isInteger(kcal) || kcal < 0 || kcal > MAX_KCAL) return { ok: false, message: `Item ${i + 1}: add the calories (0 to ${groupInt(MAX_KCAL)}).`, index: i };
    const protein = d.protein.trim() === '' ? 0 : Number(d.protein);
    if (!Number.isFinite(protein) || protein < 0 || protein > MAX_PROTEIN_G) return { ok: false, message: `Item ${i + 1}: check the protein.`, index: i };
    const portion = d.portion.trim().slice(0, 200);
    const proteinG = round1(protein);
    const b = d.base;
    if (!b) {
      items.push({ name, portion, calories: kcal, proteinG, fixed: 'hand' });
      continue;
    }
    const numbersChanged = b.calories !== kcal || round1(b.proteinG) !== proteinG;
    const portionChanged = b.portion.trim() !== portion;
    const next: MealItem = { ...b, name, portion, calories: kcal, proteinG };
    if (numbersChanged) {
      next.fixed = 'hand';
      delete next.nutrients;
      if (next.amountGuess) next.amountGuess = null;
    }
    if (portionChanged && next.quantity != null) {
      next.quantity = null;
      next.unit = null;
    }
    items.push(next);
  }
  if (items.length > MAX_ITEMS) return { ok: false, message: `That’s the most one meal can hold (${MAX_ITEMS} items).`, index: MAX_ITEMS };
  return { ok: true, items };
}

/** Live totals while typing (bad cells count as 0). */
export function draftTotals(drafts: readonly ItemDraft[]): { calories: number; proteinG: number } {
  let calories = 0;
  let proteinG = 0;
  for (const d of drafts) {
    const k = Number(d.kcal);
    const p = Number(d.protein);
    if (Number.isFinite(k)) calories += k;
    if (Number.isFinite(p)) proteinG += p;
  }
  return { calories, proteinG: round1(proteinG) };
}

/** Whether the drafts differ from the stored items. */
export function itemsChanged(drafts: readonly ItemDraft[], items: readonly MealItem[]): boolean {
  const live = drafts.filter((d) => !isBlank(d));
  if (live.length !== items.length) return true;
  return live.some((d, i) => {
    const it = items[i];
    return d.name.trim() !== it.name || d.portion.trim() !== it.portion.trim() || Number(d.kcal) !== it.calories || round1(Number(d.protein)) !== round1(it.proteinG);
  });
}

// ---------------------------------------------------------------------------
// Amount eaten (meal-finetune.md §H)

export const EATEN_CHOICES: readonly { value: number; label: string; spoken: string }[] = [
  { value: 0.25, label: '¼', spoken: 'A quarter' },
  { value: 0.5, label: '½', spoken: 'Half' },
  { value: 0.75, label: '¾', spoken: 'Three quarters' },
  { value: 1, label: 'All', spoken: 'All of it' },
  { value: 1.5, label: '1½×', spoken: 'One and a half times' },
  { value: 2, label: '2×', spoken: 'Twice the meal' },
];
export const MIN_EATEN = 0.1;
export const MAX_EATEN = 10;
export const MAX_LABEL_SERVINGS = 20;

export const scaleItems = (items: readonly MealItem[], f: number): MealItem[] =>
  items.map((it) => {
    const next: MealItem = { ...it, calories: roundKcal(it.calories * f), proteinG: round1(it.proteinG * f) };
    if (it.fixed === 'label' && it.nutrients) {
      const n = scaleNutrients(it.nutrients, f);
      if (n && withinRow(n)) next.nutrients = n;
      else delete next.nutrients;
    }
    return next;
  });

const withinRow = (n: Nutrients) => NUTRIENT_KEYS.every((k) => n[k] == null || (n[k] as number) <= NUTRIENT_MAX[k] * 20);

export class EatenTooMuch extends Error {
  constructor() {
    super('A label meal holds up to 20 servings. Pick a smaller amount.');
  }
}

/**
 * The update that sets the part eaten, always scaled from the whole meal (never compounding): the
 * meal ÷ its current servings × the new amount. A meal still being estimated sends `servings` only.
 */
export function eatenPatch(m: MealRow, next: number): Record<string, unknown> {
  const f = Math.min(MAX_EATEN, Math.max(MIN_EATEN, round2(next)));
  const cur = m.servings && m.servings > 0 ? m.servings : 1;
  const ratio = f / cur;
  const patch: Record<string, unknown> = { servings: f };
  if (isLabelExact(m) && m.label) {
    const servingsEaten = round2(m.label.servingsEaten * ratio);
    if (servingsEaten > MAX_LABEL_SERVINGS) throw new EatenTooMuch();
    patch.label = { ...m.label, servingsEaten: Math.max(0.01, servingsEaten) };
  } else if (m.items && m.items.length > 0) {
    const items = scaleItems(m.items, ratio);
    Object.assign(patch, { items, ...totalsOf(items) });
  } else if (m.calories != null) {
    Object.assign(patch, { calories: roundKcal(m.calories * ratio), proteinG: round1((m.proteinG ?? 0) * ratio) });
  }
  return patch;
}

// ---------------------------------------------------------------------------
// Leftovers (app leftovers/logic.ts)

export const LEFTOVER_HOURS = 72;

export function restText(rest: number): string {
  const named: Record<string, string> = { '0.25': '¼', '0.5': '½', '0.75': '¾' };
  return named[String(round2(rest))] ?? `${Math.round(rest * 100)}%`;
}

const TRAILING_FRACTION = /\s*\((¼|½|¾|\d{1,3}%)\)\s*$/;
const FRACTION_TEXT: Record<string, number> = { '¼': 0.25, '½': 0.5, '¾': 0.75 };

export function nameFraction(name: string): number | null {
  const m = TRAILING_FRACTION.exec(name);
  if (!m) return null;
  return FRACTION_TEXT[m[1]] ?? Number.parseInt(m[1], 10) / 100;
}

export function restBase(text: string): string {
  let base = text.trim().replace(/^leftover:\s*/i, '');
  while (TRAILING_FRACTION.test(base)) base = base.replace(TRAILING_FRACTION, '');
  return base.trim();
}

/** The leftover create for the part of a meal not eaten (`servings` below 1), or null. */
export function restOf(m: MealRow, parent: SavedRow | null, now = Date.now()): Record<string, unknown> | null {
  const servings = m.servings && m.servings > 0 ? m.servings : 1;
  const rest = round2(1 - servings);
  if (!(rest > 0)) return null;
  const back = rest / servings;
  const items = m.items && m.items.length > 0 ? noGuess(scaleItems(m.items, back)).map(({ fixed: _f, nutrients: _n, ...it }) => it as MealItem) : [];
  const calories = items.length ? items.reduce((a, it) => a + it.calories, 0) : roundKcal((m.calories ?? 0) * back);
  const proteinG = items.length ? round1(items.reduce((a, it) => a + it.proteinG, 0)) : round1((m.proteinG ?? 0) * back);
  let expires = now + LEFTOVER_HOURS * 3600_000;
  if (parent?.expiresAt) expires = Math.min(expires, Date.parse(parent.expiresAt));
  const base = restBase(m.description) || 'Meal';
  const share = round2(rest * (parent ? (nameFraction(parent.name) ?? 1) : 1));
  return {
    name: `${base.slice(0, MAX_NAME - 8)} (${restText(share)})`,
    description: m.description.trim().slice(0, MAX_DESCRIPTION),
    items,
    calories,
    proteinG,
    kind: 'leftover',
    expiresAt: new Date(expires).toISOString(),
    ...(parent ? { fromLeftover: parent.documentId } : {}),
  };
}

export const isLeftover = (s: Pick<SavedRow, 'kind'>) => s.kind === 'leftover';
export const liveLeftovers = (rows: readonly SavedRow[], now = Date.now()) =>
  rows.filter((s) => isLeftover(s) && (!s.expiresAt || Date.parse(s.expiresAt) > now)).sort((a, b) => Date.parse(a.expiresAt ?? '') - Date.parse(b.expiresAt ?? ''));
export const usualsOf = (rows: readonly SavedRow[]) =>
  rows
    .filter((s) => !isLeftover(s))
    .sort((a, b) => (b.useCount ?? 0) - (a.useCount ?? 0) || Date.parse(b.lastUsedAt ?? '0') - Date.parse(a.lastUsedAt ?? '0') || a.name.localeCompare(b.name));

export const leftoverTitle = (name: string) => (/^\s*leftovers?\b/i.test(name) ? name.trim() : `Leftover: ${name}`);

/** "until Thu 7:30 pm". */
export function expiryText(iso: string, tz: string): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
}

export const usesText = (n: number | null | undefined) => ((n ?? 0) > 0 ? `Logged ${n}×` : 'Not logged yet');
export const foodUsesText = (n: number | null | undefined) => ((n ?? 0) > 0 ? `Used ${n}×` : 'Not used yet');

// ---------------------------------------------------------------------------
// Meals from saved meals and foods

/** A new meal from a usual or a leftover (app usuals/logic.ts logUsual). */
export function mealFromSaved(s: SavedRow): Record<string, unknown> {
  return {
    description: (s.description.trim() || s.name).slice(0, MAX_DESCRIPTION),
    ...(s.items.length ? { items: noGuess(s.items) } : {}),
    calories: s.calories,
    proteinG: s.proteinG,
    source: 'saved',
    savedMeal: s.documentId,
  };
}

/** The same numbers as a new meal: nothing is estimated again (app meal/copyToToday.ts). */
export function copiedMeal(m: MealRow): Record<string, unknown> {
  return {
    description: m.description,
    ...(m.items && m.items.length ? { items: noGuess(m.items.map((it) => ({ ...it }))) } : {}),
    calories: m.calories,
    proteinG: m.proteinG,
    source: m.source === 'saved' ? 'manual' : m.source,
    savedMeal: null,
    recipe: m.recipe ?? null,
    servings: m.servings ?? 1,
    ...(m.restaurantPortion ? { restaurantPortion: true } : {}),
    ...(m.label ? { label: m.label } : {}),
  };
}

/** A usual saved from a meal: its name, items and totals (no guess marks). */
export function usualFromMeal(m: MealRow, name: string): Record<string, unknown> {
  const items = noGuess(m.items ?? []);
  const t = items.length ? totalsOf(items) : { calories: m.calories ?? 0, proteinG: m.proteinG ?? 0 };
  return { name: name.trim().slice(0, MAX_NAME), description: m.description.trim().slice(0, MAX_DESCRIPTION), items, ...t, kind: 'usual' };
}

const servingsText = (n: number) => String(round2(n));

/** A meal item from one of My foods at `servings` (my-foods.md §3). */
export function itemFromFood(f: FoodRow, servings: number): MealItem {
  const label = f.source === 'label';
  const nutrients = label ? scaleNutrients(f.nutrients, servings) : undefined;
  return {
    name: f.name.slice(0, 200),
    portion: `${servingsText(servings)} × ${f.servingSize}`.slice(0, 200),
    quantity: Math.round(servings * 1000) / 1000,
    unit: 'serving',
    calories: roundKcal(f.kcalPerServing * servings),
    proteinG: round1(f.proteinPerServing * servings),
    fixed: label ? 'label' : 'hand',
    food: f.documentId,
    ...(nutrients ? { nutrients } : {}),
  };
}

/** Search as typed: every word in the name or brand, any case. */
export function filterFoods<T extends { name: string; brand?: string | null }>(foods: readonly T[], query: string): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...foods];
  return foods.filter((f) => {
    const hay = `${f.name} ${f.brand ?? ''}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

export const foodsRanked = (rows: readonly FoodRow[]) =>
  [...rows].sort((a, b) => (b.useCount ?? 0) - (a.useCount ?? 0) || Date.parse(b.lastUsedAt ?? '0') - Date.parse(a.lastUsedAt ?? '0') || a.name.localeCompare(b.name));

// ---------------------------------------------------------------------------
// Label nutrients (my-foods.md §1): only from labels, never estimated, no goals

export type NutrientKey = (typeof NUTRIENT_KEYS)[number];
export const NUTRIENT_FIELDS: readonly { key: NutrientKey; label: string; unit: 'g' | 'mg' }[] = [
  { key: 'fatG', label: 'Fat', unit: 'g' },
  { key: 'carbsG', label: 'Carbs', unit: 'g' },
  { key: 'sugarG', label: 'Sugar', unit: 'g' },
  { key: 'fibreG', label: 'Fibre', unit: 'g' },
  { key: 'sodiumMg', label: 'Sodium', unit: 'mg' },
];

export function nutrientsText(n: Nutrients | null | undefined): string {
  if (!n) return '';
  return NUTRIENT_FIELDS.filter(({ key }) => n[key] != null)
    .map(({ key, label, unit }) => `${label} ${(n[key] as number).toLocaleString('en-US')} ${unit}`)
    .join(' · ');
}

export const foodNumbers = (f: Pick<FoodRow, 'kcalPerServing' | 'proteinPerServing' | 'servingSize'>) =>
  `${groupInt(f.kcalPerServing)} kcal · ${gramsText(f.proteinPerServing)} g protein per ${f.servingSize}`;
