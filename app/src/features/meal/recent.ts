/**
 * Recent meals (the owner's UX fixes, item 1): the last few distinct meals logged before today, so
 * any of them is one tap to log again. Before, only yesterday's dinner had a chip; anything else
 * took about six taps through History.
 *
 * Local only: it reads meals already on the phone; nothing new is stored or sent.
 */
import { and, desc, isNull, lt } from 'drizzle-orm';

import type { Db } from '@/data/db';
import { mealEntries, savedMeals } from '@/data/schema';

/** At most this many recent meals. */
export const RECENT_MEALS = 10;
/** How many of the latest meals are read to find them (about a month of meals). */
const SCAN = 150;

export interface RecentMeal {
  /** The latest copy's row. */
  clientId: string;
  description: string;
  items: (typeof mealEntries.$inferSelect)['items'];
  calories: number | null;
  proteinG: number | null;
  savedMeal: string | null;
  recipe: string | null;
}

/** What Today already offers as a chip, so it isn't shown twice. */
export interface RecentSkip {
  /** Meal rows already a chip (yesterday's dinner). */
  clientIds?: readonly string[];
  /** Saved meals already a chip (their documentId). */
  savedMeals?: readonly string[];
  /** Recipes already a chip (favourites). */
  recipes?: readonly string[];
}

/** Two meals are the same when the words (case and spaces aside) and the numbers match. */
export const recentKey = (m: Pick<RecentMeal, 'description' | 'calories' | 'proteinG'>) =>
  `${m.description.trim().replace(/\s+/g, ' ').toLowerCase()}|${m.calories ?? ''}|${m.proteinG ?? ''}`;

/**
 * The latest {@link RECENT_MEALS} distinct meals eaten before `localDate`, newest first. Deleted
 * meals and logged leftovers are left out, and so is anything in `skip`. A meal from a saved meal
 * that's gone keeps its words and numbers but drops the link.
 */
export function recentMeals(db: Db, localDate: string, skip: RecentSkip = {}, limit = RECENT_MEALS): RecentMeal[] {
  const saved = db.select({ id: savedMeals.documentId, kind: savedMeals.kind, deletedAt: savedMeals.deletedAt }).from(savedMeals).all();
  // Logged leftovers stay out: logging one again would name a leftover already used up
  const leftoverIds = new Set(saved.filter((s) => s.id && s.kind === 'leftover').map((s) => s.id as string));
  // Usual saved meals still there: a copy keeps the link, as their own chip does
  const liveUsuals = new Set(saved.filter((s) => s.id && s.kind !== 'leftover' && !s.deletedAt).map((s) => s.id as string));
  const rows = db
    .select({
      clientId: mealEntries.clientId,
      description: mealEntries.description,
      items: mealEntries.items,
      calories: mealEntries.calories,
      proteinG: mealEntries.proteinG,
      savedMeal: mealEntries.savedMeal,
      recipe: mealEntries.recipe,
    })
    .from(mealEntries)
    .where(and(lt(mealEntries.localDate, localDate), isNull(mealEntries.deletedAt)))
    .orderBy(desc(mealEntries.eatenAt))
    .limit(SCAN)
    .all();
  const skipIds = new Set(skip.clientIds ?? []);
  const skipSaved = new Set(skip.savedMeals ?? []);
  const skipRecipes = new Set(skip.recipes ?? []);
  // A chip's meal is skipped by its words and numbers too, so an older copy of it doesn't show
  const skipKeys = new Set(rows.filter((r) => skipIds.has(r.clientId)).map(recentKey));
  const seen = new Set<string>();
  const out: RecentMeal[] = [];
  for (const r of rows) {
    if (out.length >= limit) break;
    if (!r.description.trim()) continue;
    if (r.savedMeal && leftoverIds.has(r.savedMeal)) continue;
    if (r.savedMeal && skipSaved.has(r.savedMeal)) continue;
    if (r.recipe && skipRecipes.has(r.recipe)) continue;
    const key = recentKey(r);
    if (seen.has(key) || skipKeys.has(key)) continue;
    seen.add(key);
    // A saved meal deleted since (or a leftover no longer on the phone): logged again as plain words and numbers
    out.push(r.savedMeal && !liveUsuals.has(r.savedMeal) ? { ...r, savedMeal: null } : r);
  }
  return out;
}
