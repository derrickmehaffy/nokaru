import type { FoodUnit, ItemFixed, Nutrients } from '../shared/schemas';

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
};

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
  return out;
};

/** Every row with nutrients must be a label row (my-foods.md §1); answers the first that isn't. */
export const nutrientsOffLabel = (items: Item[]): number => items.findIndex((i) => hasNutrients(i.nutrients) && i.fixed !== 'label');
