/**
 * Using a food in a meal (docs/contracts/my-foods.md §3): the app builds the item from the food and
 * the servings eaten; the server only checks it and counts the use. A label food's row is a label
 * row (`fixed: "label"`) with its nutrients scaled; a manual food's is a `hand` row with none.
 * Changing the food later never changes this row: its numbers are copied now.
 */
import { scaleNutrients } from '@nokaru/shared';

import type { MealItem } from '@/data/schema';
import type { ItemDraft } from '@/features/meal/logic';

import type { MyFoodRow } from './schema';

/** The servings stepper: half servings, from ½ to 20 (as a label's servings eaten). */
export const FOOD_SERVING_STEP = 0.5;
export const MAX_FOOD_SERVINGS = 20;

const round = (n: number, dp: number) => {
  const f = 10 ** dp;
  return Math.round((n + Number.EPSILON) * f) / f;
};
/** "1", "1.5", "0.25": no trailing zeros. */
export const servingsText = (n: number) => String(round(n, 2));

export function foodItem(food: Pick<MyFoodRow, 'documentId' | 'name' | 'servingSize' | 'kcalPerServing' | 'proteinPerServing' | 'nutrients' | 'source'>, servings: number): MealItem {
  const s = round(Math.min(Math.max(servings, 0.01), MAX_FOOD_SERVINGS), 2);
  const label = food.source === 'label';
  const nutrients = label ? scaleNutrients(food.nutrients, s) : undefined;
  return {
    name: food.name.slice(0, 200),
    portion: `${servingsText(s)} × ${food.servingSize}`.slice(0, 200),
    calories: Math.round(food.kcalPerServing * s + Number.EPSILON),
    proteinG: round(food.proteinPerServing * s, 1),
    quantity: s,
    unit: 'serving',
    fixed: label ? 'label' : 'hand',
    // The reference only once the food is on the server; a food still queued adds a plain row
    food: food.documentId ?? null,
    ...(nutrients ? { nutrients } : {}),
    // Kept on the device so a later servings change rescales as the server does; never sent
    perServing: {
      kcal: food.kcalPerServing,
      proteinG: food.proteinPerServing,
      ...(label && food.nutrients ? { nutrients: food.nutrients } : {}),
    },
  };
}

/** The item as a row of the meal editor (meal/logic.ts ItemDraft). */
export function itemDraftOf(item: MealItem): ItemDraft {
  return {
    name: item.name,
    portion: item.portion,
    calories: String(item.calories),
    proteinG: String(item.proteinG),
    quantity: item.quantity ?? null,
    unit: item.unit ?? null,
    fixed: item.fixed ?? null,
    food: item.food ?? null,
    nutrients: item.nutrients ?? null,
    perServing: item.perServing ?? null,
  };
}
