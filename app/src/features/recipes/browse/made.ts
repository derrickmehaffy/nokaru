/**
 * "Made before" (option B, part A): how many times each recipe was logged, from meals already on
 * the phone. Deleted meals don't count. Nothing new is stored or sent.
 */
import { and, isNotNull, isNull, sql } from 'drizzle-orm';

import type { Db } from '@/data/db';
import { useDb } from '@/data/DbProvider';
import { useLive } from '@/data/live';
import { mealEntries } from '@/data/schema';

export interface Made {
  count: number;
  /** The latest day it was logged, YYYY-MM-DD. */
  last: string;
}

/** Recipe id → times made and the last day, for every recipe logged at least once. */
export function madeCounts(db: Db): Map<string, Made> {
  const rows = db
    .select({ recipe: mealEntries.recipe, count: sql<number>`count(*)`, last: sql<string>`max(${mealEntries.localDate})` })
    .from(mealEntries)
    .where(and(isNotNull(mealEntries.recipe), isNull(mealEntries.deletedAt)))
    .groupBy(mealEntries.recipe)
    .all();
  return new Map(rows.filter((x): x is typeof x & { recipe: string } => !!x.recipe).map((x) => [x.recipe, { count: Number(x.count), last: x.last }]));
}

/** {@link madeCounts}, live: a recipe made just now shows "Made 1×" on return. */
export function useMadeCounts(): Map<string, Made> {
  const db = useDb();
  return useLive(() => madeCounts(db), [db], ['meal_entries']);
}
