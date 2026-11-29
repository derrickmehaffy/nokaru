import { and, asc, eq, isNull } from 'drizzle-orm';

import type { Db } from './db';
import { mealEntries } from './schema';

/** Non-tombstoned meals for a local day, oldest first. */
export function mealsForDay(db: Db, localDate: string) {
  return db
    .select()
    .from(mealEntries)
    .where(and(eq(mealEntries.localDate, localDate), isNull(mealEntries.deletedAt)))
    .orderBy(asc(mealEntries.eatenAt))
    .all();
}
