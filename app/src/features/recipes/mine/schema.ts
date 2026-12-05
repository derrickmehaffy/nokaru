/**
 * user_recipes: the user's own private recipes (docs/contracts/user-recipes.md §2, server
 * `user-recipe`). A per-user synced type with the common sync columns (src/data/schema.ts); column
 * names equal the server attributes (ENTITY_FIELDS derives `fields[]` from them). Never in the
 * public `recipes.cache`; wiped with the account like every user table.
 */
import { real, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

import type { RecipeTag } from '../logic';

export interface RecipeIngredient {
  qty: string;
  name: string;
}

/** The server's last estimate (§3), read-only. */
export interface RecipeEstimate {
  status: 'done' | 'low' | 'failed';
  at: string;
}

export const userRecipes = sqliteTable('user_recipes', {
  clientId: text('clientId').primaryKey(),
  documentId: text('documentId').unique(),
  updatedAt: text('updatedAt').notNull(),
  deletedAt: text('deletedAt'),
  title: text('title').notNull(),
  summary: text('summary'),
  ingredients: text('ingredients', { mode: 'json' }).$type<RecipeIngredient[]>().notNull(),
  steps: text('steps', { mode: 'json' }).$type<string[]>().notNull(),
  servings: real('servings').notNull(),
  prepMinutes: integer('prepMinutes').notNull(),
  tags: text('tags', { mode: 'json' }).$type<RecipeTag[]>().notNull(),
  /** Null until known: typed by the user, or estimated by the server on create (§3, §4). */
  caloriesPerServing: integer('caloriesPerServing'),
  proteinPerServing: real('proteinPerServing'),
  /** Where it came from ("Imported from a photo"), the user's own editable text; sent only with `recipeImportPhoto`. */
  source: text('source'),
  /** Server-owned (SERVER_OWNED): never sent. */
  estimate: text('estimate', { mode: 'json' }).$type<RecipeEstimate>(),
  /** `mcp` when Claude added it through the connector (mcp-recipes.md §4), else null. Server-owned: never sent; pulled only with app-config `mcpRecipes`. */
  addedBy: text('addedBy').$type<'mcp'>(),
});

export type UserRecipeRow = typeof userRecipes.$inferSelect;
