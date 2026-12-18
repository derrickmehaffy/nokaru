/**
 * Meal detail / edit (task D2): the editable draft, its local totals, and the writes.
 * Every write is a local row plus an outbox op (never awaits the network).
 *
 * Contract (docs/contracts/sync.md):
 *  - a PUT may send `calories`, `proteinG` and `items` as the user's hand edit;
 *  - `restaurantPortion: true` on an update makes the server re-estimate;
 *  - `notes` is server-owned (the assumptions note): shown, never sent;
 *  - `clientId` and `owner` are never in a PUT (outbox strips them too);
 *  - `label` on a PUT makes the meal label-exact (docs/contracts/meal-finetune.md §A): the
 *    server sets one exact item, `source: 'label'` and `estimateExact`, and never estimates it.
 */
import { eq } from 'drizzle-orm';
import Storage from 'expo-sqlite/kv-store';
import { answerAmount, foodKey, convertQuantity, LabelValues, labelTotals, parsePortion, scalePortion, scaleNutrients, type AmountSize } from '@nokaru/shared';

import type { Db } from '@/data/db';
import { newClientId } from '@/data/ids';
import { MAX_ITEMS } from '@/data/inputValidators';
import { enqueue } from '@/data/outbox';
import type { MealRow } from '@/data/queries';
import { mealEntries, type FoodUnit, type MealItem, type MealLabel, type Slot } from '@/data/schema';
import { mealStatus } from '@/features/today/logic';
import { errorKind } from '@/features/meal/logSafe';

/** Item numbers are typed as text; parsed on save. The amount and `fixed` ride along as they are. */
export interface ItemDraft {
  name: string;
  portion: string;
  calories: string;
  proteinG: string;
  quantity?: number | null;
  unit?: FoodUnit | null;
  /** Set to `hand` when the user changes this row's numbers (meal-finetune.md §B). */
  fixed?: 'hand' | 'label' | null;
  /** My foods (my-foods.md §3): carried through an edit; only a `label` row keeps nutrients. */
  food?: string | null;
  nutrients?: MealItem['nutrients'];
  perServing?: MealItem['perServing'];
  /**
   * "About how much?" (portion-questions.md): `true` while the row is a guess the user hasn't
   * touched (sent back as is, so an edit elsewhere keeps the question); `null` once answered (sent,
   * so the server clears it).
   */
  amountGuess?: true | null;
  /**
   * Food memory (food-memory.md §4): the stored note, echoed as is while the row keeps the
   * remembered numbers; a hand edit (`fixed` set) drops it on save.
   */
  memory?: MealItem['memory'];
  /** "Use estimate" was chosen for this row: sent as `true` so no re-estimate brings the memory back. */
  memoryDeclined?: true | null;
}

export interface MealDraft {
  slot: Slot;
  items: ItemDraft[];
  /** Totals typed by hand: used only when there are no items. */
  calories: string;
  proteinG: string;
  /** The user removed every item row: Save sends `items: []` with the typed totals. */
  itemsCleared?: boolean;
}

export { MAX_ITEMS };

/** Sanity caps against typos (the shared schema has no upper bound per item). */
export const MAX_KCAL = 10000;
export const MAX_PROTEIN_G = 1000;

const proteinText = (g: number | null | undefined) => (g == null ? '' : String(Math.round(g * 10) / 10));

export function draftFrom(m: Pick<MealRow, 'slot' | 'items' | 'calories' | 'proteinG'>): MealDraft {
  return {
    slot: m.slot,
    items: (m.items ?? []).map((it) => ({
      name: it.name,
      portion: it.portion,
      calories: String(it.calories),
      proteinG: proteinText(it.proteinG),
      quantity: it.quantity ?? null,
      unit: it.unit ?? null,
      fixed: it.fixed ?? null,
      food: it.food ?? null,
      nutrients: it.nutrients ?? null,
      perServing: it.perServing ?? null,
      // A fixed row never carries the mark (§1)
      ...(it.amountGuess === true && !it.fixed ? { amountGuess: true as const } : {}),
      // A fixed row never keeps the memory note (§4)
      ...(it.memory && !it.fixed ? { memory: it.memory } : {}),
      ...(it.memoryDeclined === true ? { memoryDeclined: true as const } : {}),
    })),
    calories: m.calories == null ? '' : String(m.calories),
    proteinG: proteinText(m.proteinG),
  };
}

/** Keeps digits only (kcal are whole numbers). */
export const kcalInput = (s: string) => s.replace(/[^0-9]/g, '').slice(0, 5);
/** Keeps digits and one decimal point, one decimal place. */
export function gramsInput(s: string): string {
  const clean = s.replace(',', '.').replace(/[^0-9.]/g, '');
  const [whole, ...rest] = clean.split('.');
  if (rest.length === 0) return whole.slice(0, 4);
  return `${whole.slice(0, 4)}.${rest.join('').slice(0, 1)}`;
}

const kcalOf = (s: string): number | null => {
  if (s.trim() === '') return null;
  const n = Number.parseInt(s, 10);
  return Number.isFinite(n) && n >= 0 && n <= MAX_KCAL ? n : null;
};
const gramsOf = (s: string): number | null => {
  if (s.trim() === '' || s === '.') return null;
  const n = Number.parseFloat(s);
  return Number.isFinite(n) && n >= 0 && n <= MAX_PROTEIN_G ? Math.round(n * 10) / 10 : null;
};

/** An item row the user left completely empty (dropped on save). */
export const blankItem = (it: ItemDraft) =>
  it.name.trim() === '' && it.portion.trim() === '' && it.calories.trim() === '' && it.proteinG.trim() === '';

/**
 * The row's My foods fields on save (my-foods.md §3): the food reference stays; nutrients and the
 * per-serving values stay only on a row that is still a label row. A hand edit (the row became
 * `hand`) drops them, as the server does (§E).
 */
function myFoodsFields(it: ItemDraft): Pick<MealItem, 'food' | 'nutrients' | 'perServing'> {
  const label = it.fixed === 'label';
  return {
    ...(it.food ? { food: it.food } : {}),
    ...(label && it.nutrients ? { nutrients: it.nutrients } : {}),
    ...(label && it.perServing ? { perServing: it.perServing } : {}),
  };
}

/** A row's servings (my-foods.md §3): its quantity when its unit is `serving` (else 1) × the meal's servings. */
export function rowServings(item: Pick<MealItem, 'quantity' | 'unit'>, mealServings: number): number {
  const own = item.unit === 'serving' && typeof item.quantity === 'number' && item.quantity > 0 ? item.quantity : 1;
  const m = Number.isFinite(mealServings) && mealServings > 0 ? mealServings : 1;
  return own * m;
}

/**
 * Label rows after a change, as the server judges them (my-foods.md §3; server lib/item-merge.ts
 * labelRows): a `fixed: 'label'` row with per-serving values whose calories and protein still match
 * them at its servings (±1 kcal, ±0.1 g) is a rescale: it stays a label row and its nutrients are the
 * per-serving ones scaled (shared scaleNutrients). Otherwise it's a hand edit: `fixed: 'hand'`, no
 * nutrients, no per-serving values. So the app shows offline what the server will store.
 */
export function relabelRows(items: MealItem[], mealServings: number): MealItem[] {
  return items.map((row) => {
    const ps = row.perServing;
    if (row.fixed !== 'label' || !ps) return row;
    const n = rowServings(row, mealServings);
    const kcal = Math.round(ps.kcal * n + Number.EPSILON);
    const protein = Math.round((ps.proteinG * n + Number.EPSILON) * 10) / 10;
    const { nutrients: _n, perServing: _p, ...rest } = row;
    if (Math.abs(row.calories - kcal) <= 1 && Math.abs(row.proteinG - protein) <= 0.1 + 1e-9) {
      const scaled = scaleNutrients(ps.nutrients ?? undefined, n);
      return { ...rest, fixed: 'label', perServing: ps, ...(scaled ? { nutrients: scaled } : {}) };
    }
    return { ...rest, fixed: 'hand' };
  });
}

export type ParsedDraft =
  | { ok: true; items: MealItem[] | null; calories: number | null; proteinG: number | null }
  | { ok: false; message: string };

/**
 * The draft as numbers. With items, the totals are the sum of the items (recomputed
 * locally, the same rule the server applies); without, the typed totals. An empty
 * number cell counts as 0 inside an item; an item with no name is called "Item".
 */
export function parseDraft(d: MealDraft): ParsedDraft {
  const rows = d.items.filter((it) => !blankItem(it));
  if (rows.length > MAX_ITEMS) return { ok: false, message: `One meal holds up to ${MAX_ITEMS} items.` };
  if (rows.length > 0) {
    const items: MealItem[] = [];
    for (const it of rows) {
      const calories = it.calories.trim() === '' ? 0 : kcalOf(it.calories);
      const proteinG = it.proteinG.trim() === '' ? 0 : gramsOf(it.proteinG);
      if (calories == null || proteinG == null) {
        return { ok: false, message: "Couldn't read that · check the numbers" };
      }
      items.push({
        name: it.name.trim().slice(0, 200) || 'Item',
        portion: it.portion.trim().slice(0, 200),
        calories,
        proteinG,
        // Only what is set: a row without an amount leaves it to the server's merge (§E).
        ...(it.quantity != null && it.unit != null ? { quantity: it.quantity, unit: it.unit } : {}),
        ...(it.fixed ? { fixed: it.fixed } : {}),
        ...myFoodsFields(it),
        ...(it.amountGuess !== undefined ? { amountGuess: it.amountGuess } : {}),
        // The stored note rides along unchanged; a hand edit drops it (food-memory.md §4)
        ...(it.memory && !it.fixed ? { memory: it.memory } : {}),
        ...(it.memoryDeclined === true ? { memoryDeclined: true as const } : {}),
      });
    }
    const calories = items.reduce((a, it) => a + it.calories, 0);
    const proteinG = Math.round(items.reduce((a, it) => a + it.proteinG, 0) * 10) / 10;
    return { ok: true, items, calories, proteinG };
  }
  // Every item row cleared on a meal that had items: save items [] and keep the totals
  // as hand totals (zero when those are empty too), never a silent no-op.
  const clearedItems = d.items.length > 0 || d.itemsCleared === true;
  if (d.calories.trim() === '' && d.proteinG.trim() === '') {
    return clearedItems
      ? { ok: true, items: [], calories: 0, proteinG: 0 }
      : { ok: true, items: null, calories: null, proteinG: null };
  }
  const calories = d.calories.trim() === '' ? 0 : kcalOf(d.calories);
  const proteinG = d.proteinG.trim() === '' ? 0 : gramsOf(d.proteinG);
  if (calories == null || proteinG == null) return { ok: false, message: 'Add calories and protein as numbers.' };
  return { ok: true, items: clearedItems ? [] : null, calories, proteinG };
}

/** Live totals while typing (bad cells count as 0). */
export function draftTotals(d: MealDraft): { calories: number | null; proteinG: number | null } {
  const rows = d.items.filter((it) => !blankItem(it));
  if (rows.length > 0) {
    const calories = rows.reduce((a, it) => a + (kcalOf(it.calories) ?? 0), 0);
    const proteinG = rows.reduce((a, it) => a + (gramsOf(it.proteinG) ?? 0), 0);
    return { calories, proteinG: Math.round(proteinG * 10) / 10 };
  }
  return { calories: kcalOf(d.calories), proteinG: gramsOf(d.proteinG) };
}

const sameItems = (a: MealItem[] | null | undefined, b: MealItem[] | null | undefined) =>
  JSON.stringify(a ?? []) === JSON.stringify(b ?? []);

/**
 * The one update a Save enqueues: only what changed. Never clientId, owner or notes.
 * Returns {} when nothing changed.
 */
export function buildUpdate(
  m: Pick<MealRow, 'slot' | 'items' | 'calories' | 'proteinG'> & { servings?: number },
  d: MealDraft,
  parsedIn: Extract<ParsedDraft, { ok: true }>,
): Record<string, unknown> {
  // Label rows as the server will judge them (a rescale keeps the label and scales its nutrients)
  const parsed = parsedIn.items ? { ...parsedIn, items: memoryRows(relabelRows(parsedIn.items, m.servings ?? 1), m.items) } : parsedIn;
  const out: Record<string, unknown> = {};
  if (d.slot !== m.slot) out.slot = d.slot;
  if (parsed.items && parsed.items.length === 0) {
    // Items cleared: send [] with the hand totals (the server keeps them as the user's edit).
    if ((m.items ?? []).length > 0 || parsed.calories !== m.calories || parsed.proteinG !== m.proteinG) {
      out.items = [];
      out.calories = parsed.calories;
      out.proteinG = parsed.proteinG;
    }
  } else if (parsed.items) {
    if (!sameItems(parsed.items, m.items) || parsed.calories !== m.calories || parsed.proteinG !== m.proteinG) {
      out.items = parsed.items;
      out.calories = parsed.calories;
      out.proteinG = parsed.proteinG;
    }
  } else if (parsed.calories != null && (parsed.calories !== m.calories || parsed.proteinG !== m.proteinG)) {
    out.calories = parsed.calories;
    out.proteinG = parsed.proteinG;
  }
  return out;
}

/** The server's row identity (item-merge.ts `mergeItems`): the same index and the same shared food key. */
const sameFood = (a: string, b: string) => {
  const k = foodKey(a);
  return k !== null && k === foodKey(b);
};

/**
 * The memory fields as the server will keep them (food-memory.md §4): a sent row is the stored row
 * at the same index with the same food key (shared `foodKey`, as the server matches). A moved, added
 * or renamed row loses its note, and `memoryDeclined` goes only on a row that had a note (or already
 * says it).
 */
export function memoryRows(items: MealItem[], stored: MealItem[] | null | undefined): MealItem[] {
  return items.map((row, i) => {
    if (row.memory == null && row.memoryDeclined == null) return row;
    const was = stored?.[i];
    const same = was != null && sameFood(was.name, row.name);
    const keepNote = same && row.memory != null && JSON.stringify(was.memory) === JSON.stringify(row.memory);
    const keepDeclined = same && row.memoryDeclined === true && (was.memory != null || was.memoryDeclined === true);
    const { memory, memoryDeclined: _d, ...rest } = row;
    return { ...rest, ...(keepNote ? { memory } : {}), ...(keepDeclined ? { memoryDeclined: true as const } : {}) };
  });
}

export async function saveMealEdit(db: Db, clientId: string, update: Record<string, unknown>): Promise<void> {
  await enqueue(db, { entity: 'meal_entries', clientId, op: 'update', payload: update });
  // A hand edit of the numbers is no longer label-exact (the server does the same; the label stays).
  if (['calories', 'proteinG', 'items'].some((k) => k in update)) {
    db.update(mealEntries).set({ estimateExact: false }).where(eq(mealEntries.clientId, clientId)).run();
  }
}

/** The toggle: the server re-estimates when it's turned on. Sends only this field. */
export function setRestaurantPortion(db: Db, clientId: string, on: boolean): Promise<void> {
  return enqueue(db, { entity: 'meal_entries', clientId, op: 'update', payload: { restaurantPortion: on } });
}

// ---------------------------------------------------------------------------
// Numbers kept across a re-estimate (Restaurant portion). A failed re-estimate comes back
// with no numbers; the stash lets one Save put the user's earlier numbers back.

export interface StashedNumbers {
  items: MealItem[] | null;
  calories: number;
  proteinG: number | null;
}
const stashKey = (clientId: string) => `meal.numbersBeforeReestimate.${clientId}`;

export function stashNumbers(clientId: string, n: StashedNumbers): void {
  try {
    Storage.setItemSync(stashKey(clientId), JSON.stringify(n));
  } catch (e) {
    console.warn('meal: could not keep the earlier numbers', errorKind(e));
  }
}

export function readStash(clientId: string): StashedNumbers | null {
  try {
    const raw = Storage.getItemSync(stashKey(clientId));
    if (!raw) return null;
    const v = JSON.parse(raw) as StashedNumbers;
    return typeof v?.calories === 'number' ? v : null;
  } catch {
    return null;
  }
}

export function clearStash(clientId: string): void {
  try {
    Storage.removeItemSync(stashKey(clientId));
  } catch {
    // nothing kept
  }
}

/** "Save as quick-log": a new saved meal (shows as a chip on Today). Returns its clientId. */
export async function saveAsQuickLog(
  db: Db,
  meal: { description: string; items: MealItem[] | null; calories: number; proteinG: number },
): Promise<string> {
  const clientId = newClientId();
  const description = meal.description.trim().slice(0, 500);
  await enqueue(db, {
    entity: 'saved_meals',
    clientId,
    op: 'create',
    payload: {
      name: (description || 'Saved meal').slice(0, 120),
      description,
      items: noGuess(meal.items ?? []),
      calories: meal.calories,
      proteinG: meal.proteinG,
    },
  });
  return clientId;
}

/** The detail screen's status label (words, never colour alone). Null: nothing to flag. */
export function detailStatus(
  m: Pick<MealRow, 'calories' | 'estimateStatus' | 'estimateError' | 'source'>,
  p: { offline: boolean; reestimating: boolean },
): string | null {
  if (p.reestimating) return p.offline ? 'Re-estimating when online' : 'Re-estimating…';
  switch (mealStatus(m, p.offline)) {
    case 'estimating':
      return 'Estimating…';
    case 'queued':
      return 'Saved · will estimate when online';
    case 'failed':
      return "Couldn't estimate · add numbers";
    case 'limit':
      return 'Daily estimate limit reached';
    case 'low':
      return 'Check this one';
    case 'estimated':
      return 'Estimate';
    case 'exact':
      return null;
  }
}

// ---------------------------------------------------------------------------
// "Use the label numbers" (docs/contracts/meal-finetune.md §A). No model call: the server and
// the app compute the totals the same way (`labelTotals`), so the device shows them at once.

/** The serving the label sheet sends: its numbers are per serving, or the totals at 1 serving. */
export const LABEL_SERVING = 'serving';
/** LabelValues caps (shared schema). */
export const MAX_LABEL_KCAL = 5000;
export const MAX_LABEL_PROTEIN_G = 500;
export const MAX_SERVINGS = 20;

export interface LabelDraft {
  kcal: string;
  protein: string;
  servings: string;
  /** The serving the numbers are for, as read from a label photo ("1 bar (40 g)"). */
  servingSize?: string;
}

export function labelDraftFrom(label: MealLabel | null | undefined): LabelDraft {
  if (!label) return { kcal: '', protein: '', servings: '1' };
  return {
    kcal: String(label.kcalPerServing),
    protein: proteinText(label.proteinPerServing),
    servings: servingsText(label.servingsEaten),
    servingSize: label.servingSize,
  };
}

/** The sheet after a label photo is read: its per-serving numbers, the servings eaten kept. */
export function labelDraftFromRead(
  d: LabelDraft,
  read: { servingSize: string; kcalPerServing: number; proteinPerServing: number },
): LabelDraft {
  return { ...d, kcal: String(read.kcalPerServing), protein: proteinText(read.proteinPerServing), servingSize: read.servingSize };
}

/** Servings as typed: digits and one decimal point, two decimal places ("1.5", "0.25"). */
export function servingsInput(s: string): string {
  const clean = s.replace(',', '.').replace(/[^0-9.]/g, '');
  const [whole, ...rest] = clean.split('.');
  if (rest.length === 0) return whole.slice(0, 2);
  return `${whole.slice(0, 2)}.${rest.join('').slice(0, 2)}`;
}
const servingsText = (n: number) => String(Math.round(n * 100) / 100);

export type ParsedLabel = { ok: true; label: LabelValues } | { ok: false; message: string };

/** The sheet as a label: calories and protein per serving (or the totals), and servings eaten. */
export function parseLabelDraft(d: LabelDraft, servingSize: string = d.servingSize ?? LABEL_SERVING): ParsedLabel {
  const kcal = d.kcal.trim() === '' ? null : Number.parseInt(d.kcal, 10);
  const protein = d.protein.trim() === '' || d.protein === '.' ? null : Number.parseFloat(d.protein);
  const servings = d.servings.trim() === '' || d.servings === '.' ? null : Number.parseFloat(d.servings);
  if (kcal == null || !Number.isFinite(kcal)) return { ok: false, message: 'Add the calories from the label.' };
  if (protein == null || !Number.isFinite(protein)) return { ok: false, message: 'Add the protein from the label (0 if none).' };
  if (kcal > MAX_LABEL_KCAL || protein > MAX_LABEL_PROTEIN_G) {
    return { ok: false, message: `A label serving holds up to ${groupK(MAX_LABEL_KCAL)} kcal and ${MAX_LABEL_PROTEIN_G} g protein.` };
  }
  if (servings == null || !Number.isFinite(servings) || servings <= 0 || servings > MAX_SERVINGS) {
    return { ok: false, message: `Servings eaten: more than 0, up to ${MAX_SERVINGS}.` };
  }
  const parsed = LabelValues.safeParse({
    servingSize,
    kcalPerServing: kcal,
    proteinPerServing: Math.round(protein * 10) / 10,
    servingsEaten: Math.round(servings * 100) / 100,
  });
  return parsed.success ? { ok: true, label: parsed.data } : { ok: false, message: "Couldn't read that · check the numbers" };
}
const groupK = (n: number) => n.toLocaleString('en-US');

/** What the meal shows with this label: the server's numbers, computed on the device. */
export const labelPreview = (label: LabelValues, description: string) => labelTotals(label, description);

/**
 * Sends the label (one update, `{ label }` only) and shows its exact numbers locally at once.
 * The local numbers are what the server computes too; its answer replaces them on sync.
 */
export async function applyLabel(db: Db, meal: { clientId: string; description: string }, label: LabelValues): Promise<void> {
  await enqueue(db, { entity: 'meal_entries', clientId: meal.clientId, op: 'update', payload: { label } });
  const t = labelTotals(label, meal.description);
  db.update(mealEntries)
    // A label makes it a label meal: a receipt photo's mark goes with the photo source (photo.md)
    .set({ items: t.items, calories: t.calories, proteinG: t.proteinG, source: 'label', photoKind: null, estimateExact: true, estimateStatus: 'done', estimateError: null })
    .where(eq(mealEntries.clientId, meal.clientId))
    .run();
  clearStash(meal.clientId);
}

/** "Clear label": `label: null`. The numbers stay; the meal is no longer exact. */
export async function clearLabel(db: Db, clientId: string): Promise<void> {
  await enqueue(db, { entity: 'meal_entries', clientId, op: 'update', payload: { label: null } });
  db.update(mealEntries).set({ estimateExact: false }).where(eq(mealEntries.clientId, clientId)).run();
}

/** A label-exact meal: its numbers came from the label and no re-estimate replaces them. */
export const isLabelExact = (m: Pick<MealRow, 'label' | 'estimateExact'>) => m.label != null && m.estimateExact;

// ---------------------------------------------------------------------------
// Change an item's amount (docs/contracts/meal-finetune.md §B): no network. When the old and the
// new portion both read as amounts of the same kind (mass, volume, or the same label or count
// unit), the row's numbers scale by the ratio. Anything else leaves the numbers alone.

/** Outside this ratio a rescale asks first (PM ruling U4). */
export const RESCALE_CONFIRM_ABOVE = 10;
export const RESCALE_CONFIRM_BELOW = 0.1;

export type Rescale =
  | { kind: 'scaled'; calories: string; proteinG: string; ratio: number; from: string; quantity: number; unit: FoodUnit }
  | { kind: 'mismatch' }
  | null;

/**
 * The row's numbers at the new portion, from the portion and numbers it had before the edit.
 * `null`: nothing to do (the portion didn't change, either one isn't an amount, or the row has
 * no numbers yet). `mismatch`: both are amounts, of different kinds (e.g. a scoop and grams).
 */
export function rescaleItem(before: { portion: string; calories: string; proteinG: string }, portion: string): Rescale {
  if (portion.trim() === before.portion.trim()) return null;
  const was = parsePortion(before.portion);
  const now = parsePortion(portion);
  if (!was || !now) return null;
  const calories = kcalOf(before.calories);
  const proteinG = before.proteinG.trim() === '' ? 0 : gramsOf(before.proteinG);
  if (calories == null || proteinG == null) return null;
  const scaled = scalePortion({ name: '', portion: before.portion, calories, proteinG, ...was }, now.quantity, now.unit);
  if (!scaled) return { kind: 'mismatch' };
  const inOld = convertQuantity(now.quantity, now.unit, was.unit) ?? now.quantity;
  return {
    kind: 'scaled',
    calories: String(scaled.calories),
    proteinG: proteinText(scaled.proteinG),
    ratio: inOld / was.quantity,
    from: before.portion.trim(),
    quantity: now.quantity,
    unit: now.unit,
  };
}

/** The amount a portion reads as, for the row's `quantity` and `unit` (both null when it doesn't). */
export function amountOf(portion: string): { quantity: number | null; unit: FoodUnit | null } {
  const a = parsePortion(portion);
  return a ? { quantity: a.quantity, unit: a.unit } : { quantity: null, unit: null };
}

export const needsRescaleConfirm = (ratio: number) => ratio > RESCALE_CONFIRM_ABOVE || ratio < RESCALE_CONFIRM_BELOW;

/** "12×" or "0.05×", for the confirm message. */
export const ratioText = (ratio: number) => `${ratio >= 1 ? Math.round(ratio * 10) / 10 : Math.round(ratio * 100) / 100}×`;

// ---------------------------------------------------------------------------
// "Fix this" (docs/contracts/meal-finetune.md §C): a correction in a few words re-estimates the
// meal on the server, under the same limits. The text is the user's food and health words: it is
// stored on the meal and sent, never logged (no console, no error message), not even its length.

export const MAX_CORRECTION = 200;

/** Sends `{ correction }` alone. The numbers it may replace are kept, so a failure can be undone. */
export async function sendCorrection(
  db: Db,
  meal: Pick<MealRow, 'clientId' | 'items' | 'calories' | 'proteinG'>,
  text: string,
): Promise<void> {
  const correction = text.trim().slice(0, MAX_CORRECTION);
  if (!correction) throw new Error('empty correction');
  if (meal.calories != null) {
    stashNumbers(meal.clientId, { items: meal.items ?? null, calories: meal.calories, proteinG: meal.proteinG });
  }
  await enqueue(db, { entity: 'meal_entries', clientId: meal.clientId, op: 'update', payload: { correction } });
}

/** Removes the "Fixed: …" note without estimating (`correction: null`). */
export function clearCorrection(db: Db, clientId: string): Promise<void> {
  return enqueue(db, { entity: 'meal_entries', clientId, op: 'update', payload: { correction: null } });
}

/** An outbox payload that makes the server re-estimate: a restaurant portion or a correction. */
export const reestimates = (payload: Record<string, unknown> | null | undefined) =>
  payload?.restaurantPortion === true || typeof payload?.correction === 'string';

// ---------------------------------------------------------------------------
// "How much did you eat?" (docs/contracts/meal-finetune.md §H): the meal's `servings` is the part
// eaten (All = 1, ½ = 0.5). Every item and the totals scale on the device, with no model call; a
// label-exact meal scales its label's servings eaten and stays exact. The server already multiplies
// any re-estimate by `servings`, so a later fix or restaurant portion keeps the part eaten.
// A new choice scales from the full amounts, never from the last choice.

/** "Amount eaten": less than the meal, all of it, or more (a second helping). */
export const EATEN_CHOICES = [0.25, 0.5, 0.75, 1, 1.5, 2] as const;
/** "Other": a multiplier in this range (the same range as an item rescale's confirm, U4). */
export const MIN_EATEN = 0.1;
export const MAX_EATEN = 10;
/** LabelValues caps servings eaten at 20. */
const MAX_LABEL_SERVINGS = 20;

const round1 = (n: number) => Math.round((n + Number.EPSILON) * 10) / 10;
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const roundKcal = (n: number) => Math.round(n + Number.EPSILON);

/** The meal at all of it: what `fraction` scales. Kept on the device so ½ → All is exact. */
interface FullAmounts {
  items: MealItem[] | null;
  calories: number | null;
  proteinG: number | null;
  servingsEaten: number | null;
  /** What was set from it last, to tell whether the meal has changed since (then it's stale). */
  applied: { servings: number; calories: number | null; proteinG: number | null };
}
const fullKey = (clientId: string) => `meal.fullAmounts.${clientId}`;

function readFull(m: Pick<MealRow, 'clientId' | 'servings' | 'calories' | 'proteinG'>): FullAmounts | null {
  try {
    const raw = Storage.getItemSync(fullKey(m.clientId));
    if (!raw) return null;
    const v = JSON.parse(raw) as FullAmounts;
    const a = v?.applied;
    return a && a.servings === m.servings && a.calories === m.calories && a.proteinG === m.proteinG ? v : null;
  } catch {
    return null;
  }
}

/** Items scaled by `f`: kcal half-up to whole numbers, protein to 0.1 g. */
export const scaleItems = (items: MealItem[], f: number): MealItem[] =>
  items.map((it) => ({ ...it, calories: roundKcal(it.calories * f), proteinG: round1(it.proteinG * f) }));
const totalsOf = (items: MealItem[]) => ({
  calories: items.reduce((a, it) => a + it.calories, 0),
  proteinG: round1(items.reduce((a, it) => a + it.proteinG, 0)),
});

/** The full amounts: kept ones when the meal hasn't changed since, else the meal ÷ its servings. */
export function fullAmountsOf(m: Pick<MealRow, 'clientId' | 'servings' | 'items' | 'calories' | 'proteinG' | 'label'>): Omit<FullAmounts, 'applied'> {
  const kept = readFull(m);
  if (kept) return kept;
  const back = 1 / (m.servings > 0 ? m.servings : 1);
  return {
    items: m.items && m.items.length > 0 ? scaleItems(m.items, back) : m.items,
    calories: m.calories == null ? null : roundKcal(m.calories * back),
    proteinG: m.proteinG == null ? null : round1(m.proteinG * back),
    servingsEaten: m.label ? round2(m.label.servingsEaten * back) : null,
  };
}

/**
 * Sets the part eaten: one update with `servings` and the scaled numbers (or, on a label-exact meal,
 * the label with its servings eaten scaled). A meal still being estimated sends `servings` only: the
 * server scales the estimate itself.
 */
export async function setEaten(db: Db, meal: MealRow, fraction: number): Promise<void> {
  const f = Math.min(MAX_EATEN, Math.max(MIN_EATEN, round2(fraction)));
  const full = fullAmountsOf(meal);
  const payload: Record<string, unknown> = { servings: f };
  let local: Partial<typeof mealEntries.$inferInsert> = {};
  if (isLabelExact(meal) && meal.label && full.servingsEaten) {
    const servingsEaten = round2(full.servingsEaten * f);
    if (servingsEaten > MAX_LABEL_SERVINGS) throw new EatenTooMuch();
    const label = { ...meal.label, servingsEaten: Math.max(0.01, servingsEaten) };
    payload.label = label;
    const t = labelTotals(label, meal.description);
    local = { items: t.items, calories: t.calories, proteinG: t.proteinG };
  } else if (full.items && full.items.length > 0) {
    // Label rows' nutrients follow the amount eaten, as the server's rescale does (my-foods.md §3)
    const items = relabelRows(scaleItems(full.items, f), f);
    Object.assign(payload, { items, ...totalsOf(items) });
  } else if (full.calories != null) {
    Object.assign(payload, { calories: roundKcal(full.calories * f), proteinG: round1((full.proteinG ?? 0) * f) });
  }
  await enqueue(db, { entity: 'meal_entries', clientId: meal.clientId, op: 'update', payload });
  if (Object.keys(local).length) db.update(mealEntries).set(local).where(eq(mealEntries.clientId, meal.clientId)).run();
  const now = db.select().from(mealEntries).where(eq(mealEntries.clientId, meal.clientId)).get();
  if (!now) return;
  try {
    const kept: FullAmounts = { ...full, applied: { servings: now.servings, calories: now.calories, proteinG: now.proteinG } };
    Storage.setItemSync(fullKey(meal.clientId), JSON.stringify(kept));
  } catch {
    // Without it, the next change scales from the meal ÷ its servings (at most a calorie off).
  }
}

/** A label meal can't go past 20 servings eaten (the label's cap). */
export class EatenTooMuch extends Error {
  constructor() {
    super('A label meal holds up to 20 servings');
  }
}

/** "Other": a multiplier, 0.1–10 ("1.25", "0.3"); null when it isn't one. */
export function parseEatenMultiplier(text: string): number | null {
  const t = text.replace(',', '.').trim();
  if (!/^\d*\.?\d+$|^\d+\.$/.test(t)) return null;
  const n = Number.parseFloat(t);
  return Number.isFinite(n) && n >= MIN_EATEN && n <= MAX_EATEN ? round2(n) : null;
}

/** Typing a multiplier: digits and one point, two decimals. */
export function multiplierInput(s: string): string {
  const clean = s.replace(',', '.').replace(/[^0-9.]/g, '');
  const [whole, ...rest] = clean.split('.');
  return rest.length === 0 ? whole.slice(0, 2) : `${whole.slice(0, 2)}.${rest.join('').slice(0, 2)}`;
}

// ---------------------------------------------------------------------------
// Remove an item (owner bug: "I can't remove an ingredient"). The row leaves the draft at once
// (the totals follow), Undo puts it back where it was, and Save sends the items without it, a hand
// edit like any other (a label-exact meal becomes inexact; a removed fixed row can't come back, as
// the server restores fixed rows only from the stored items). Removing the last row leaves the totals
// to type, empty, and Save sends `items: []`.

export function withoutItem(d: MealDraft, i: number): MealDraft {
  const items = d.items.filter((_, j) => j !== i);
  return items.length > 0 ? { ...d, items } : { ...d, items, itemsCleared: true, calories: '', proteinG: '' };
}

/** Undo of a removal: the row back at its place (or at the end, if rows changed since). */
export function withItemBack(d: MealDraft, item: ItemDraft, i: number): MealDraft {
  const items = [...d.items];
  items.splice(Math.min(i, items.length), 0, item);
  return { ...d, items, itemsCleared: false };
}

// "About how much?" (docs/contracts/portion-questions.md)

/** The row asks: the server announces it, the estimator guessed the amount, and the user hasn't touched it. */
export const askAmount = (it: ItemDraft, on: boolean): boolean => on && it.amountGuess === true && !it.fixed;

const GUESS_KEYS = ['name', 'portion', 'calories', 'proteinG', 'quantity', 'unit', 'fixed'] as const;

/** A change to one row: a real change to a guessed row drops its mark (the server would too, §3). */
export function editItem(it: ItemDraft, patch: Partial<ItemDraft>): ItemDraft {
  const next = { ...it, ...patch };
  if (it.amountGuess === true && GUESS_KEYS.some((k) => k in patch && patch[k] !== it[k])) delete next.amountGuess;
  return next;
}

/** An answer, on the phone with the shared rule (§2): Small × 0.6, Medium as is, Large × 1.5. */
export function answerItem(it: ItemDraft, size: AmountSize): ItemDraft {
  const out = answerAmount(
    {
      name: it.name,
      portion: it.portion,
      calories: kcalOf(it.calories) ?? 0,
      proteinG: gramsOf(it.proteinG) ?? 0,
      ...(it.quantity != null && it.unit != null ? { quantity: it.quantity, unit: it.unit } : {}),
    },
    size,
  );
  if (size === 'medium') return { ...it, amountGuess: null };
  // New numbers are no longer the remembered ones: the note goes, as on a hand edit (food-memory.md §4).
  // On a memory row the server makes it a hand fix too (Server on #857): the phone shows the same now
  const { memory, ...rest } = it;
  return {
    ...rest,
    portion: out.portion,
    calories: String(out.calories),
    proteinG: proteinText(out.proteinG),
    quantity: out.quantity ?? null,
    unit: out.unit ?? null,
    amountGuess: null,
    ...(memory ? { fixed: 'hand' as const } : {}),
  };
}

/** Items copied into a new meal or a saved meal never carry the mark (§3). */
export function noGuess<T extends { amountGuess?: true | null }>(items: T[]): T[];
export function noGuess<T extends { amountGuess?: true | null }>(items: T[] | null): T[] | null;
export function noGuess<T extends { amountGuess?: true | null }>(items: T[] | null): T[] | null {
  return items ? items.map(({ amountGuess: _g, ...rest }) => rest as T) : items;
}

/** How many of a meal's items are still asking "About how much?" (for the quiet hint on Today). */
export const guessCount = (items: MealItem[] | null | undefined): number => (items ?? []).filter((it) => it.amountGuess === true && !it.fixed).length;
/** Items whose numbers came from the user's own earlier ones (food-memory.md §4). */
export const memoryCount = (items: MealItem[] | null | undefined): number => (items ?? []).filter((it) => it.memory != null && !it.fixed).length;

/**
 * "Use estimate" on a row whose numbers came from the user's own (food-memory.md §4): the model's
 * numbers from the note, `memoryDeclined`, no note and not fixed, so the server neither marks it a
 * hand correction nor brings the memory back. Returns null when the row has no note.
 */
export function takeEstimateRow(d: MealDraft, i: number): MealDraft | null {
  const it = d.items[i];
  const est = it?.memory?.estimate;
  if (!it || !est || it.fixed) return null;
  const { memory: _m, ...rest } = it;
  const items = d.items.slice();
  items[i] = { ...rest, calories: String(est.calories), proteinG: proteinText(est.proteinG), fixed: null, memoryDeclined: true };
  return { ...d, items };
}
