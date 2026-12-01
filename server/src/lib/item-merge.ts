import type { FoodUnit, ItemFixed } from '../shared/schemas';

/** An item as sent (parsed) or stored. The new fields may be absent, null or set. */
export type Item = {
  name: string;
  portion: string;
  calories: number;
  proteinG: number;
  quantity?: number | null;
  unit?: FoodUnit | null;
  fixed?: ItemFixed | null;
};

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

    return out;
  });
}

/** Drops null and absent new fields, so a stored row only carries what is set (create, model output). */
export const tidyItem = (item: Item): Item => {
  const out: Item = { name: item.name, portion: item.portion, calories: item.calories, proteinG: item.proteinG };
  if (item.quantity != null && item.unit != null) Object.assign(out, { quantity: item.quantity, unit: item.unit });
  if (item.fixed != null) out.fixed = item.fixed;
  return out;
};

/** At most this many removed names are kept on a meal, each at most this long. */
export const MAX_REMOVED = 50;
const MAX_REMOVED_NAME = 200;
const nameKey = (name: string) => name.trim().toLowerCase();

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
