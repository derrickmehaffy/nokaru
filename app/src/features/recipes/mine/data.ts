/**
 * My recipes (docs/contracts/user-recipes.md): the user's own private recipes, written through the
 * outbox (offline-first) and shown beside the library in the shape the library uses, so Fits today,
 * I made this and favorites work on both.
 *
 * - A recipe without numbers yet (offline, or the estimate failed: §4) is a {@link MyRecipe} with
 *   `numbers: false`: it's left out of Fits today, can't be logged, and isn't a Today chip.
 * - Before its create is acked it has no `documentId`: its id here is `local:<clientId>`, and
 *   favoriting or logging wait until it syncs (§5).
 */
import { MAX_USER_RECIPES, type Recipe, USER_RECIPE_LIMITS, UserRecipeInput } from '@nokaru/shared';
import { and, asc, desc, eq, isNull } from 'drizzle-orm';

import { outbox } from '@/data/schema';

import type { Db } from '@/data/db';
import { newClientId } from '@/data/ids';
import { enqueue } from '@/data/outbox';
import { dropFavorite } from '../prefs';
import { userRecipes, type UserRecipeRow } from './schema';

export const LOCAL_PREFIX = 'local:';

/** A user recipe as the library shows it, plus what only your own recipes have. */
export type MyRecipe = Recipe & {
  mine: {
    clientId: string;
    /** It has a server documentId: favorites and I made this can use it. */
    synced: boolean;
    /** It has both per-serving numbers (§4). */
    numbers: boolean;
    estimate: UserRecipeRow['estimate'];
    /** Where it came from ("Imported from a photo"), or null. */
    source: string | null;
    /** Claude added it through the connector (`addedBy: 'mcp'`); false when the server doesn't say. */
    byClaude: boolean;
  };
};

export const isMine = (r: Recipe): r is MyRecipe => 'mine' in r;

export function toRecipe(row: UserRecipeRow): MyRecipe {
  const numbers = row.caloriesPerServing != null && row.proteinPerServing != null;
  return {
    documentId: row.documentId ?? `${LOCAL_PREFIX}${row.clientId}`,
    title: row.title,
    summary: row.summary ?? '',
    ingredients: row.ingredients,
    steps: row.steps,
    prepMinutes: row.prepMinutes,
    servings: row.servings,
    caloriesPerServing: row.caloriesPerServing ?? 0,
    proteinPerServing: row.proteinPerServing ?? 0,
    tags: row.tags,
    mine: { clientId: row.clientId, synced: row.documentId != null, numbers, estimate: row.estimate, source: row.source ?? null, byClaude: row.addedBy === 'mcp' },
  };
}

/** Your live recipes, by title. */
export function myRecipes(db: Db): MyRecipe[] {
  return db.select().from(userRecipes).where(isNull(userRecipes.deletedAt)).orderBy(asc(userRecipes.title)).all().map(toRecipe);
}

/** One of yours by its id here (a documentId, or `local:<clientId>`); null when not yours or deleted. */
export function myRecipeById(db: Db, id: string): MyRecipe | null {
  const where = id.startsWith(LOCAL_PREFIX) ? eq(userRecipes.clientId, id.slice(LOCAL_PREFIX.length)) : eq(userRecipes.documentId, id);
  const row = db.select().from(userRecipes).where(and(where, isNull(userRecipes.deletedAt))).get();
  return row ? toRecipe(row) : null;
}

/** The fields the form edits. */
export type MyRecipeDraft = Omit<UserRecipeInput, 'clientId'>;

/** The 201st live recipe (the server keeps 200: §2). */
export class TooManyRecipesError extends Error {
  constructor() {
    super('too_many_user_recipes');
  }
}

/** Saves a new recipe; numbers left null are estimated by the server when it lands (§3). Returns its clientId. */
export async function createMyRecipe(db: Db, draft: MyRecipeDraft): Promise<string> {
  const live = db.select({ clientId: userRecipes.clientId }).from(userRecipes).where(isNull(userRecipes.deletedAt)).all().length;
  if (live >= MAX_USER_RECIPES) throw new TooManyRecipesError();
  const clientId = newClientId();
  await enqueue(db, { entity: 'user_recipes', clientId, op: 'create', payload: { ...draft } });
  return clientId;
}

/** Saves edits (only the fields given). */
/**
 * Per-serving values for a new number of servings, so the recipe's total stays (§2: 2 → 4 servings
 * halves them), rounded as the server stores them: kcal whole and 1–5,000, protein 0.1 g and ≤ 500.
 */
export function rescaledPerServing(
  v: Pick<UserRecipeRow, 'caloriesPerServing' | 'proteinPerServing'>,
  before: number,
  after: number
): Pick<UserRecipeRow, 'caloriesPerServing' | 'proteinPerServing'> {
  const L = USER_RECIPE_LIMITS;
  const kcal = v.caloriesPerServing;
  const protein = v.proteinPerServing;
  return {
    caloriesPerServing: kcal == null ? null : Math.min(L.caloriesPerServing, Math.max(1, Math.round((kcal * before) / after))),
    proteinPerServing: protein == null ? null : Math.min(L.proteinPerServing, Math.round(((protein * before) / after) * 10) / 10),
  };
}

/**
 * An edit. A new number of servings without new values rescales them (§2), so the recipe's total
 * stays:
 * - when a queued op already carries the values (a create not sent yet, or an edit of them), the
 *   new count folds into it, so the rescaled values go up with it: the old ones would be stored as
 *   sent;
 * - otherwise the server rescales its stored values, which are never sent back (they'd count as
 *   typed: §3), and only the local row is rescaled here, until the pull brings the server's.
 */
export async function updateMyRecipe(db: Db, clientId: string, patch: Partial<MyRecipeDraft>): Promise<void> {
  const row = db.select().from(userRecipes).where(eq(userRecipes.clientId, clientId)).get();
  const after = patch.servings;
  const rescale = row != null && after != null && after !== row.servings && !('caloriesPerServing' in patch) && !('proteinPerServing' in patch);
  if (!rescale) return enqueue(db, { entity: 'user_recipes', clientId, op: 'update', payload: { ...patch } });

  const values = rescaledPerServing(row, row.servings, after);
  const last = db
    .select()
    .from(outbox)
    .where(and(eq(outbox.entity, 'user_recipes'), eq(outbox.clientId, clientId)))
    .orderBy(desc(outbox.id))
    .get();
  const carries = last != null && (last.op === 'create' || (last.op === 'update' && last.payload != null && ('caloriesPerServing' in last.payload || 'proteinPerServing' in last.payload)));
  if (carries) return enqueue(db, { entity: 'user_recipes', clientId, op: 'update', payload: { ...patch, ...values } });
  await enqueue(db, { entity: 'user_recipes', clientId, op: 'update', payload: { ...patch } });
  db.update(userRecipes).set(values).where(eq(userRecipes.clientId, clientId)).run();
}

/** "Estimate again" (§3): the server re-estimates from the stored recipe. */
export async function reestimateMyRecipe(db: Db, clientId: string): Promise<void> {
  await enqueue(db, { entity: 'user_recipes', clientId, op: 'update', payload: { reestimate: true } });
}

/** The favorites change couldn't be stored, so the recipe wasn't deleted either. */
export class FavoriteNotSavedError extends Error {
  constructor() {
    super('favorite_not_saved');
  }
}

/**
 * Deletes it, and takes it out of the favorites in the same action (§5). The favorite goes first:
 * if that can't be stored nothing is deleted (no Today chip left pointing at nothing). The profile
 * patch and the outbox are separate queues, so this order is the guarantee, not one transaction.
 */
export async function deleteMyRecipe(db: Db, r: MyRecipe): Promise<void> {
  if (r.mine.synced && !dropFavorite(r.documentId)) throw new FavoriteNotSavedError();
  await enqueue(db, { entity: 'user_recipes', clientId: r.mine.clientId, op: 'delete' });
}

/**
 * "Estimate again" still queued (§3): `waiting` until it's sent, `retrying` once the server refused
 * it for now (a 429 `daily_limit`/`budget` keeps the op and retries later). None when not asked.
 */
export function reestimateState(db: Db, clientId: string): 'none' | 'waiting' | 'retrying' {
  const op = db
    .select({ payload: outbox.payload, attempts: outbox.attempts, lastError: outbox.lastError })
    .from(outbox)
    .where(and(eq(outbox.entity, 'user_recipes'), eq(outbox.clientId, clientId), eq(outbox.op, 'update')))
    .all()
    .find((o) => o.payload?.reestimate === true);
  if (!op) return 'none';
  return op.attempts > 0 || op.lastError != null ? 'retrying' : 'waiting';
}

