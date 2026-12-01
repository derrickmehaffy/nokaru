/**
 * my_foods: the user's own foods, per serving (docs/contracts/my-foods.md §2, server `my-foods`).
 * A per-user synced type with the common sync columns (src/data/schema.ts). Column names equal the
 * server attributes: ENTITY_FIELDS derives `fields[]` from them.
 */
import type { Nutrients } from '@nokaru/shared';
import { index, integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const myFoods = sqliteTable(
  'my_foods',
  {
    clientId: text('clientId').primaryKey(),
    documentId: text('documentId').unique(),
    updatedAt: text('updatedAt').notNull(),
    deletedAt: text('deletedAt'),
    name: text('name').notNull(),
    brand: text('brand'),
    /** The label's serving, as printed ("1 bar (40 g)"). */
    servingSize: text('servingSize').notNull(),
    kcalPerServing: integer('kcalPerServing').notNull(),
    proteinPerServing: real('proteinPerServing').notNull(),
    /** Per serving, only on a label food, only the values the label prints (§1). */
    nutrients: text('nutrients', { mode: 'json' }).$type<Nutrients>(),
    source: text('source').$type<'label' | 'manual'>().notNull(),
    /** Server-owned: when a meal last used it, and how often. Never sent; sorts the list. */
    lastUsedAt: text('lastUsedAt'),
    useCount: integer('useCount').notNull().default(0),
  },
  (t) => [index('my_foods_name_idx').on(t.name)],
);

export type MyFoodRow = typeof myFoods.$inferSelect;
