import type { Core } from '@strapi/strapi';

import { ToolError } from '../plugins/end-users-mcp/server/services/registry';
import type { AccessGrant } from '../plugins/end-users-mcp/server/services/tokens';
import { allows, type Areas } from './mcp-areas';
import { getOwned, getOwnProfile, readLibrary } from './owned';
import { acquireLocalLock, sharedLockInTransaction } from './owner-lock';

/**
 * Favourite and "Not for me" recipes on the connector (#960, MCP parity): the profile's
 * `favoriteRecipes` and `hiddenRecipes` lists, one recipe at a time. Each change is a change row
 * (type `recipe_list`) whose snapshot is `{ list, recipeId, before, written }` (membership, ids
 * only), undone from the app while it's the newest for that recipe and list and still as written.
 */

const USER_RECIPE = 'api::user-recipe.user-recipe';
const CHANGE = 'api::mcp-change.mcp-change';
export const RECIPE_LIST_CHANGE = 'recipe_list' as const;
export const RECIPE_LISTS = { favorite: 'favoriteRecipes', hidden: 'hiddenRecipes' } as const;
export type RecipeList = keyof typeof RECIPE_LISTS;
/** The lists' cap (ProfileInput: 500 ids each). */
export const RECIPE_LIST_MAX = 500;

/**
 * The lock every write of the two lists takes (the app's profile PATCH and PUT, Claude's writes and
 * their undo), so a read-modify-write of one recipe never loses an app change made in between.
 */
export const recipeListLock = (userDocumentId: string) => `profile-recipe-lists:${userDocumentId}`;

export async function withRecipeListLock<T>(strapi: Core.Strapi, userDocumentId: string, work: () => Promise<T>): Promise<T> {
  const key = recipeListLock(userDocumentId);
  const release = await acquireLocalLock(key);
  try {
    return await strapi.db.transaction(async ({ trx, onCommit, onRollback }: { trx: never; onCommit(cb: () => void): void; onRollback(cb: () => void): void }) => {
      await sharedLockInTransaction(strapi, trx, key);
      onCommit(release);
      onRollback(release);
      return work();
    });
  } catch (error) {
    release();
    throw error;
  }
}

const listOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []);

export interface RecipeListAnswer {
  recipeId: string;
  list: RecipeList;
  on: boolean;
  status: 'updated' | 'unchanged';
}

const NO_SUCH_RECIPE = 'No recipe with that id. Use find_recipes to look it up.';

/** Sets one recipe in or out of one list, with a change row; the same state again writes nothing. */
export async function setRecipeListed(strapi: Core.Strapi, grant: AccessGrant, areas: Areas, list: RecipeList, recipeId: unknown, on: unknown): Promise<RecipeListAnswer> {
  if (!allows(areas, 'recipes', 'write')) throw new ToolError('Not allowed: this connection can’t change recipes. The user can allow it in the app, under Settings › Claude access.', 'not_allowed');
  if (typeof recipeId !== 'string' || !/^[a-z0-9]{1,64}$/.test(recipeId)) throw new ToolError(NO_SUCH_RECIPE, 'not_found');
  if (typeof on !== 'boolean') throw new ToolError('Say true or false. Nothing was saved.');
  // A recipe the grant can read: a library one, or the user's own live one
  const reader = { userId: grant.userId, areas };
  const own = await getOwned(strapi, USER_RECIPE, reader, recipeId, ['documentId']);
  const library = own ? [] : await readLibrary(strapi, reader, ['documentId'], recipeId);
  if (!own && library.length === 0) throw new ToolError(NO_SUCH_RECIPE, 'not_found');
  const field = RECIPE_LISTS[list];
  const profiles = () => strapi.plugin('end-users').service('profile');
  return withRecipeListLock(strapi, grant.userDocumentId, async () => {
    const row = await getOwnProfile(strapi, grant.userDocumentId, ['documentId', field]);
    if (!row?.documentId) throw new ToolError('This account has not finished setting up Nokaru yet. Finish setup in the app first.');
    const ids = listOf(row[field]);
    const before = ids.includes(recipeId);
    if (before === on) return { recipeId, list, on, status: 'unchanged' as const };
    const next = on ? [...ids, recipeId] : ids.filter((id) => id !== recipeId);
    if (next.length > RECIPE_LIST_MAX) throw new ToolError(`That list already has ${RECIPE_LIST_MAX} recipes. Remove one in the app first. Nothing was saved.`);
    const saved = (await profiles().updateForUser(grant.userDocumentId, { data: { [field]: next }, fields: ['documentId', 'updatedAt'] })) as { documentId: string; updatedAt: string | Date };
    await strapi.db.query(CHANGE).create({
      data: {
        owner: grant.userId,
        grantId: grant.grantId,
        tool: list === 'favorite' ? 'set_recipe_favorite' : 'set_recipe_hidden',
        type: RECIPE_LIST_CHANGE,
        entryDocumentId: saved.documentId,
        entryClientId: null,
        byClient: grant.clientHost || null,
        snapshot: { list, recipeId, before, written: on },
        entryUpdatedAt: saved.updatedAt,
      },
    });
    return { recipeId, list, on, status: 'updated' as const };
  });
}

type ChangeRow = { id: number; snapshot: Record<string, unknown> | null; undoneAt: unknown };
const snapOf = (row: ChangeRow) => {
  const s = row.snapshot ?? {};
  const list = s.list === 'favorite' || s.list === 'hidden' ? (s.list as RecipeList) : null;
  const recipeId = typeof s.recipeId === 'string' && /^[a-z0-9]{1,64}$/.test(s.recipeId) ? s.recipeId : null;
  return list && recipeId && typeof s.before === 'boolean' && typeof s.written === 'boolean' ? { list, recipeId, before: s.before, written: s.written } : null;
};

/** The list and recipe a row names (ids only), for the change list; null when the snapshot is odd. */
export const recipeListItem = (row: ChangeRow) => {
  const s = snapOf(row);
  return s ? { list: s.list, recipeId: s.recipeId, on: s.written } : null;
};

/** The lists now and the newest change id per (list, recipe), for a page's rows. */
export async function recipeListState(strapi: Core.Strapi, userId: number, userDocumentId: string | null) {
  const profile = userDocumentId ? await getOwnProfile(strapi, userDocumentId, ['favoriteRecipes', 'hiddenRecipes']) : null;
  const all = (await strapi.db.query(CHANGE).findMany({ where: { owner: { id: userId }, type: RECIPE_LIST_CHANGE }, select: ['id', 'snapshot', 'undoneAt'], orderBy: [{ id: 'desc' }] })) as ChangeRow[];
  const newest = new Map<string, number>();
  for (const r of all) {
    const s = snapOf(r);
    if (s && !newest.has(`${s.list}:${s.recipeId}`)) newest.set(`${s.list}:${s.recipeId}`, r.id);
  }
  return { lists: profile ? { favorite: listOf(profile.favoriteRecipes), hidden: listOf(profile.hiddenRecipes) } : null, newest };
}

/** Whether a `recipe_list` change can still be undone: the newest for its recipe and list, and the list still as Claude left it. */
export function recipeListUndoable(row: ChangeRow, state: Awaited<ReturnType<typeof recipeListState>>): boolean {
  const s = snapOf(row);
  if (row.undoneAt || !s || !state.lists) return false;
  return state.newest.get(`${s.list}:${s.recipeId}`) === row.id && state.lists[s.list].includes(s.recipeId) === s.written;
}

/** Restores the membership before (inside the caller's recipe-list lock). False when it can't be undone now. */
export async function undoRecipeListed(strapi: Core.Strapi, userId: number, userDocumentId: string, row: ChangeRow): Promise<boolean> {
  const s = snapOf(row);
  const state = await recipeListState(strapi, userId, userDocumentId);
  if (!s || !recipeListUndoable(row, state) || !state.lists) return false;
  const ids = state.lists[s.list];
  const next = s.before ? [...ids.filter((id) => id !== s.recipeId), s.recipeId] : ids.filter((id) => id !== s.recipeId);
  await strapi.plugin('end-users').service('profile').updateForUser(userDocumentId, { data: { [RECIPE_LISTS[s.list]]: next } });
  return true;
}
