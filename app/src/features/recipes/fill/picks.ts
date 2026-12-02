/**
 * What can be picked to fill what's left today, and how each becomes a meal item at some servings.
 * Only things with exact numbers: My foods, usuals (not leftovers: their portion is fixed and
 * finite) and recipes with both numbers (the library, and your own once they have numbers).
 */
import type { Recipe } from '@nokaru/shared';

import type { MealItem } from '@/data/schema';
import type { UsualRow } from '@/data/queries';
import type { MyFoodRow } from '@/features/foods/schema';
import { foodItem, servingsText } from '@/features/foods/use';

import { recipeAt } from '../logic';
import type { FillPick } from './sizing';

export type PickKind = 'food' | 'usual' | 'recipe';

export interface Candidate extends FillPick {
  kind: PickKind;
  name: string;
  /** What one "serving" is, for the row ("1 bar (40 g)", "the usual", "a serving"). */
  unit: string;
  /** The meal item at `servings`. */
  itemAt(servings: number): MealItem;
}

const round1 = (n: number) => Math.round((n + Number.EPSILON) * 10) / 10;

export function foodCandidate(f: MyFoodRow): Candidate {
  return {
    key: `food:${f.clientId}`,
    kind: 'food',
    name: f.name,
    unit: f.servingSize,
    kcal: f.kcalPerServing,
    proteinG: f.proteinPerServing,
    itemAt: (s) => foodItem(f, s),
  };
}

/** A usual's items, scaled. No saved-meal link: the copy rule (a usual's own count isn't bumped). */
export function usualCandidate(u: UsualRow): Candidate {
  return {
    key: `usual:${u.clientId}`,
    kind: 'usual',
    name: u.name,
    unit: 'the usual',
    kcal: u.calories,
    proteinG: u.proteinG,
    itemAt: (s) => ({
      name: u.name.slice(0, 200),
      portion: `${servingsText(s)} × the usual`.slice(0, 200),
      calories: Math.round(u.calories * s + Number.EPSILON),
      proteinG: round1(u.proteinG * s),
    }),
  };
}

export function recipeCandidate(r: Recipe): Candidate {
  return {
    key: `recipe:${r.documentId}`,
    kind: 'recipe',
    name: r.title,
    unit: 'a serving',
    kcal: r.caloriesPerServing,
    proteinG: r.proteinPerServing,
    itemAt: (s) => {
      const at = recipeAt(r, s);
      return { name: r.title.slice(0, 200), portion: `${servingsText(s)} × serving`, calories: at.calories, proteinG: at.proteinG };
    },
  };
}

/** Whether a candidate has numbers to size (a recipe of your own may have none yet). */
export const hasNumbers = (c: Pick<Candidate, 'kcal' | 'proteinG'>) => Number.isFinite(c.kcal) && Number.isFinite(c.proteinG) && c.kcal >= 0 && c.proteinG >= 0;
