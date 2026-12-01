import { scaleNutrients } from '../shared/label';
import { NUTRIENT_KEYS, type FoodUnit, type ItemFixed, type Nutrients } from '../shared/schemas';

/** An item as sent (parsed) or stored. The new fields may be absent, null or set. */
export type Item = {
  name: string;
  portion: string;
  calories: number;
  proteinG: number;
  quantity?: number | null;
  unit?: FoodUnit | null;
  fixed?: ItemFixed | null;
  /** The user's own food the row came from (my-foods.md §3). */
  food?: string | null;
  /** Label nutrients for the whole row, only on a label row (my-foods.md §1). */
  nutrients?: Nutrients | null;
  /**
   * A label row's per-serving values, kept by the server (my-foods.md §3): a client never sets it.
   * What a PUT is checked against to tell a rescale from a hand edit.
   */
  perServing?: PerServing;
};

export type PerServing = { kcal: number; proteinG: number; nutrients?: Nutrients };

const hasNutrients = (n: Nutrients | null | undefined): n is Nutrients => !!n && Object.keys(n).length > 0;

const same = (a: string, b: string) => a.trim() === b.trim();

/**
 * Merges items sent on a `PUT` with the stored ones (docs/contracts/meal-finetune.md §E), so a
 * client that leaves out `quantity`, `unit` or `fixed` (a 1.2.x device) keeps what it can.
 *
 * - **Matching:** a sent item matches the first stored item, not already matched, with the same
 *   `name` and `portion` (trimmed, exact).
 * - **`quantity` and `unit`:** left out → kept from the match, or cleared with no match (a changed
 *   portion makes the old quantity a wrong base); sent (a value or `null`) → what was sent.
 * - **`fixed`:** left out → the match's when `calories` and `proteinG` are unchanged, else `hand`;
 *   unset with no match; sent (a value or `null`) → what was sent.
 * - **`nutrients`** (my-foods.md §3): left out → the match's while the row is still a label row,
 *   else none (a hand edit of a label row's numbers drops them); sent → what was sent.
 * - **`food`:** left out → the match's; sent → what was sent.
 *
 * A null or cleared field is left out of the result, so stored rows only carry what is set.
 */
export function mergeItems(sent: Item[], stored: Item[] | null | undefined): Item[] {
  const pool = Array.isArray(stored) ? stored.map((item) => ({ item, used: false })) : [];
  return sent.map((s) => {
    const slot = pool.find((p) => !p.used && same(p.item.name, s.name) && same(p.item.portion, s.portion));
    if (slot) slot.used = true;
    const match = slot?.item;

    const out: Item = { name: s.name, portion: s.portion, calories: s.calories, proteinG: s.proteinG };

    const amountSent = s.quantity !== undefined || s.unit !== undefined;
    const quantity = amountSent ? s.quantity : match?.quantity;
    const unit = amountSent ? s.unit : match?.unit;
    if (quantity != null && unit != null) Object.assign(out, { quantity, unit });

    let fixed: ItemFixed | null | undefined;
    if (s.fixed !== undefined) fixed = s.fixed;
    else if (match) fixed = match.calories === s.calories && match.proteinG === s.proteinG ? match.fixed : 'hand';
    if (fixed != null) out.fixed = fixed;

    const nutrients = s.nutrients !== undefined ? s.nutrients : fixed === 'label' ? match?.nutrients : undefined;
    if (hasNutrients(nutrients)) out.nutrients = nutrients;
    const food = s.food !== undefined ? s.food : match?.food;
    if (food) out.food = food;

    return out;
  });
}

/** Drops null and absent new fields, so a stored row only carries what is set (create, model output). */
export const tidyItem = (item: Item): Item => {
  const out: Item = { name: item.name, portion: item.portion, calories: item.calories, proteinG: item.proteinG };
  if (item.quantity != null && item.unit != null) Object.assign(out, { quantity: item.quantity, unit: item.unit });
  if (item.fixed != null) out.fixed = item.fixed;
  if (item.food) out.food = item.food;
  if (hasNutrients(item.nutrients)) out.nutrients = item.nutrients;
  if (item.perServing) out.perServing = item.perServing;
  return out;
};

/** Every row with nutrients must be a label row (my-foods.md §1); answers the first that isn't. */
export const nutrientsOffLabel = (items: Item[]): number => items.findIndex((i) => hasNutrients(i.nutrients) && i.fixed !== 'label');

/** A row's servings (my-foods.md §3): its quantity when its unit is `serving` (else 1), × the entry's servings. */
export const rowServings = (item: Item, entryServings: number): number => {
  const own = item.unit === 'serving' && typeof item.quantity === 'number' && item.quantity > 0 ? item.quantity : 1;
  const m = Number.isFinite(entryServings) && entryServings > 0 ? entryServings : 1;
  return own * m;
};

/** A label row's values per one serving, from the row at `n` servings. */
const perServingOf = (item: Item, n: number): PerServing => {
  const out: PerServing = { kcal: item.calories / n, proteinG: item.proteinG / n };
  if (hasNutrients(item.nutrients)) {
    const per: Nutrients = {};
    for (const key of NUTRIENT_KEYS) {
      const v = item.nutrients[key];
      // Rounded as scaleNutrients rounds (grams to 0.1, sodium to the mg), so a stored per-serving
      // value is one a label could print: 143 mg over 1.5 servings is 95, not 95.333 (QA 2 on #327)
      if (typeof v === 'number') per[key] = key === 'sodiumMg' ? Math.round(v / n + Number.EPSILON) : round1(v / n);
    }
    out.nutrients = per;
  }
  return out;
};

const round1 = (n: number) => Math.round((n + Number.EPSILON) * 10) / 10;
const nameKey = (n: string) => n.trim().toLowerCase();

/**
 * Label rows, rescaled or hand-edited (my-foods.md §3, the PM's rule on #273). After the §E merge
 * (or on a create, after tidying), on the items the server will store:
 * - a row that matches a stored label row (the §E name and portion, else the first unused stored
 *   label row of the same name: a rescale may rewrite the portion) is checked against that row's
 *   per-serving values (kept, or derived from the stored row and its servings). At this row's
 *   servings, within ±1 kcal and ±0.1 g protein, it's a **rescale**: `fixed: "label"`, the
 *   per-serving values kept, the nutrients the server's scaling of them. Otherwise it's a **hand
 *   edit**: `fixed: "hand"`, no nutrients, no per-serving values;
 * - any other `fixed: "label"` row (a new one) gets its per-serving values from its food (the
 *   caller's own live label food, in `opts.foods`), else from itself, rounded as scaleNutrients;
 * - a client's `perServing` never survives: it's always the server's or nothing.
 */
export function labelRows(items: Item[], opts: { servings: number; stored?: Item[] | null; storedServings?: number; foods?: ReadonlyMap<string, PerServing> }): Item[] {
  const pool = (Array.isArray(opts.stored) ? opts.stored : []).filter((r) => r.fixed === 'label').map((item) => ({ item, used: false }));
  return items.map((row) => {
    const out: Item = { ...row };
    delete out.perServing;
    const slot =
      pool.find((p) => !p.used && same(p.item.name, row.name) && same(p.item.portion, row.portion)) ??
      pool.find((p) => !p.used && nameKey(p.item.name) === nameKey(row.name));
    const n = rowServings(row, opts.servings);
    if (slot) {
      slot.used = true;
      const ps = slot.item.perServing ?? perServingOf(slot.item, rowServings(slot.item, opts.storedServings ?? 1));
      const kcal = Math.round(ps.kcal * n + Number.EPSILON);
      const protein = round1(ps.proteinG * n);
      if (Math.abs(row.calories - kcal) <= 1 && Math.abs(row.proteinG - protein) <= 0.1 + 1e-9) {
        out.fixed = 'label';
        out.perServing = ps;
        const scaled = scaleNutrients(ps.nutrients, n);
        if (scaled) out.nutrients = scaled;
        else delete out.nutrients;
        if (!out.food && slot.item.food) out.food = slot.item.food;
      } else {
        out.fixed = 'hand';
        delete out.nutrients;
      }
      return out;
    }
    // A new label row from one of the user's own foods takes the food's own per-serving values,
    // exactly as printed; any other new label row derives them from itself
    if (out.fixed === 'label') out.perServing = (out.food && opts.foods?.get(out.food)) || perServingOf(out, n);
    return out;
  });
}

/** At most this many removed names are kept on a meal, each at most this long. */
export const MAX_REMOVED = 50;
const MAX_REMOVED_NAME = 200;

/**
 * The foods the user removed from a meal (meal-finetune.md §C addendum), after a `PUT` that sends
 * `items`: the names stored before and absent now join the list; a name sent again leaves it.
 * Names are compared trimmed and case-insensitively; the newest are kept, up to MAX_REMOVED.
 */
export function removedAfter(stored: Item[] | null | undefined, sent: Item[], previous: unknown): string[] {
  const now = new Set(sent.map((i) => nameKey(i.name)));
  const kept = (Array.isArray(previous) ? previous : []).filter((n): n is string => typeof n === 'string');
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (name: string) => {
    const clean = name.trim().slice(0, MAX_REMOVED_NAME);
    const key = nameKey(clean);
    if (!clean || seen.has(key) || now.has(key)) return;
    seen.add(key);
    out.push(clean);
  };
  for (const name of kept) add(name);
  for (const item of Array.isArray(stored) ? stored : []) add(item.name);
  return out.slice(-MAX_REMOVED);
}

/** Whether `name` is one the user removed (trimmed, case-insensitive). */
export const isRemoved = (name: string, removed: readonly string[] | undefined): boolean => !!removed && removed.some((r) => nameKey(r) === nameKey(name));
