import type { Core } from '@strapi/strapi';

import { ToolError } from '../plugins/end-users-mcp/server/services/registry';
import type { AccessGrant } from '../plugins/end-users-mcp/server/services/tokens';
import type { Estimator } from '../services/estimator';
import { DEFAULT_TEXT_MODEL } from '../services/estimator/anthropic';
import { isRefusal, reserve, settle } from '../services/ledger';
import { plainText } from '../services/off';
import { estimateKeyOf, perServing, recipeText, roundPerServing } from '../middlewares/recipe-estimate';
import { MAX_USER_RECIPES, USER_RECIPE_LIMITS, UserRecipeInput } from '../shared/schemas';
import { allows, type Areas } from './mcp-areas';
import { assertUnchanged, claimConfirm, issueConfirm } from './mcp-confirm';
import { TAKEN, createMarked, existing, inChange, mcpEstimateLimits, pick, type Entry } from './mcp-write';
import { getOwned, listOwned } from './owned';

/**
 * Claude's writes to the user's own recipes (docs/contracts/mcp-recipes.md §4): create, and the
 * confirmed update and delete (mcp-write.md §6a). The library is never written. Like the other
 * writers: the area at `write` first, the app's schema, idempotent by `clientId`, the marker and a
 * change row in one transaction under the owner's lock.
 */

const RECIPE = 'api::user-recipe.user-recipe' as const;

/** What `update_recipe` may change: the fields the app's edit sends, nothing else. */
export const RECIPE_EDITABLE = ['title', 'summary', 'source', 'ingredients', 'steps', 'servings', 'prepMinutes', 'tags', 'caloriesPerServing', 'proteinPerServing', 'equipment', 'keepsDays', 'freezes'] as const;
/** A recipe as it was before an MCP edit or delete: what undo restores. */
const RECIPE_SNAPSHOT = [...RECIPE_EDITABLE, 'estimate', 'estimateKey', 'deletedAt', 'lastEditedBy', 'byClient'] as const;
const NO_SUCH_RECIPE = 'No recipe with that id. Use find_recipes to look it up.';
/** A preview's values: each cut to this many characters, a list to its first lines. */
const PREVIEW_TEXT = 200;
const PREVIEW_LINES = 5;

export interface RecipeAnswer {
  documentId: string;
  clientId: string;
  status: 'created' | 'existing' | 'updated' | 'deleted';
  caloriesPerServing?: number | null;
  proteinPerServing?: number | null;
  estimateStatus?: string | null;
}

export interface RecipePreview {
  preview: { userTitle: string; action?: 'delete'; changes?: Array<{ field: string; before: unknown; after: unknown }> };
  confirmToken: string;
  expiresAt: string;
}

export interface RecipeWriters {
  createRecipe(input: Record<string, unknown>): Promise<RecipeAnswer>;
  updateRecipe(input: Record<string, unknown>): Promise<RecipeAnswer | RecipePreview>;
  deleteRecipe(input: Record<string, unknown>): Promise<RecipeAnswer | RecipePreview>;
}

type Row = Record<string, unknown> & Entry;

const notAllowed = () => new ToolError('Not allowed: this connection can’t change recipes. The user can allow it in the app, under Settings › Claude access.', 'not_allowed');
const invalid = () => new ToolError('That recipe isn’t valid. Nothing was saved.');
const notFound = () => new ToolError(NO_SUCH_RECIPE, 'not_found');

/** The user's text as the app's create cleans it: `source` is plain text (recipe-import.md §1). */
const cleaned = (fields: Record<string, unknown>) => (typeof fields.source === 'string' ? { ...fields, source: plainText(fields.source, USER_RECIPE_LIMITS.source) } : fields);

/** A value as a preview shows it: text cut, a list to its first lines and its length. */
function shown(value: unknown): unknown {
  if (typeof value === 'string') return value.slice(0, PREVIEW_TEXT);
  if (Array.isArray(value)) {
    const lines = value.slice(0, PREVIEW_LINES).map((v) => (typeof v === 'string' ? v.slice(0, PREVIEW_TEXT) : v && typeof v === 'object' ? JSON.stringify(v).slice(0, PREVIEW_TEXT) : v));
    return value.length > PREVIEW_LINES ? { first: lines, count: value.length } : lines;
  }
  return value ?? null;
}

const estimateStatusOf = (estimate: unknown): string | null => (estimate && typeof estimate === 'object' && typeof (estimate as { status?: unknown }).status === 'string' ? (estimate as { status: string }).status : null);

const answerOf = (row: Record<string, unknown> | null, status: RecipeAnswer['status']): RecipeAnswer => {
  if (!row) throw notFound();
  return {
    documentId: row.documentId as string,
    clientId: row.clientId as string,
    status,
    caloriesPerServing: row.caloriesPerServing === null || row.caloriesPerServing === undefined ? null : Number(row.caloriesPerServing),
    proteinPerServing: row.proteinPerServing === null || row.proteinPerServing === undefined ? null : Number(row.proteinPerServing),
    estimateStatus: estimateStatusOf(row.estimate),
  };
};

export function recipeWriters(strapi: Core.Strapi, grant: AccessGrant, areas: Areas, now: () => Date): RecipeWriters {
  const must = () => {
    if (!allows(areas, 'recipes', 'write')) throw notAllowed();
  };
  const own = (documentId: string, fields: readonly string[]) => getOwned(strapi, RECIPE, { userId: grant.userId, areas }, documentId, ['documentId', 'clientId', 'updatedAt', ...fields]) as Promise<Row | null>;
  const docId = (v: unknown): string => {
    if (typeof v !== 'string' || v.length < 1 || v.length > 64) throw notFound();
    return v;
  };
  const scopeOf = (tool: string) => ({ userId: grant.userId, grantId: grant.grantId, tool });
  const marker = () => ({ lastEditedBy: 'mcp', byClient: grant.clientHost || null });

  /**
   * The change an update makes, from the recipe as stored: the sent fields, and a new `servings`
   * rescaling the numbers not sent so the recipe's total stays (the app's edit, recipe-estimate).
   * The merged recipe must pass the app's schema.
   */
  const changeOf = (row: Row, fields: Record<string, unknown>): Record<string, unknown> => {
    const change: Record<string, unknown> = { ...fields };
    const sentKcal = 'caloriesPerServing' in fields;
    const sentProtein = 'proteinPerServing' in fields;
    const before = Number(row.servings);
    const after = Number(fields.servings);
    if ('servings' in fields && !(sentKcal && sentProtein) && before > 0 && after > 0 && before !== after) {
      const total = (v: unknown) => (v === null || v === undefined ? null : Number(v) * before);
      const scaled = roundPerServing(total(row.caloriesPerServing), total(row.proteinPerServing), after);
      if (!sentKcal) change.caloriesPerServing = scaled.caloriesPerServing;
      if (!sentProtein) change.proteinPerServing = scaled.proteinPerServing;
    }
    const merged = { ...pick(row, RECIPE_EDITABLE), ...change, clientId: row.clientId };
    const parsed = UserRecipeInput.safeParse(merged);
    if (!parsed.success) throw invalid();
    // The parsed values of the changed fields (trimmed, defaulted, `source` empty → null)
    return Object.fromEntries(Object.keys(change).map((k) => [k, (parsed.data as Record<string, unknown>)[k] ?? null]));
  };

  return {
    async createRecipe(input) {
      must();
      const { caloriesPerServing, proteinPerServing, ...rest } = input;
      const parsed = UserRecipeInput.safeParse(cleaned({ ...rest, caloriesPerServing: caloriesPerServing ?? null, proteinPerServing: caloriesPerServing == null ? null : (proteinPerServing ?? null) }));
      if (!parsed.success) throw invalid();
      const found = await existing(strapi, RECIPE, parsed.data.clientId, grant.userId);
      if (found) return answerOf(await own(found.documentId, ['caloriesPerServing', 'proteinPerServing', 'estimate']), 'existing');
      const data: Record<string, unknown> = { ...parsed.data, estimate: null };
      const atCap = async () => (await listOwned(strapi, RECIPE, { userId: grant.userId, areas }, { fields: ['documentId'], limit: MAX_USER_RECIPES })).rows.length >= MAX_USER_RECIPES;
      if (data.caloriesPerServing === null) {
        // No numbers from Claude: estimated as the app's create (mcp-recipes.md §4), the ledger first
        // with the connector's limits, outside any transaction. Never at the cap (the create is refused)
        if (await atCap()) throw new ToolError(`At most ${MAX_USER_RECIPES} recipes. Nothing was saved.`, 'conflict');
        const servings = Number(data.servings) || 1;
        const at = now().toISOString();
        const estimator = (strapi.service('api::estimator.estimator') as unknown as { get(): Estimator }).get();
        const model = estimator.model ?? (process.env.AI_MODEL_TEXT || DEFAULT_TEXT_MODEL);
        const reservation = await reserve(strapi, { ownerId: grant.userId, clientId: parsed.data.clientId, model, mcp: mcpEstimateLimits() });
        if (reservation === 'saved') throw new ToolError(TAKEN, 'conflict');
        if (reservation === 'in_flight') throw new ToolError('That recipe is still being estimated. Try again in a minute with the same clientId.', 'conflict');
        if (isRefusal(reservation)) data.estimate = { status: 'failed', at };
        else {
          const result = await estimator.estimate({ description: recipeText(data.title, data.ingredients, servings), servings: 1, restaurantPortion: false });
          await settle(strapi, reservation, model, result.usage);
          if (result.status === 'failed') data.estimate = { status: 'failed', at };
          else Object.assign(data, perServing(result, servings), { estimate: { status: result.status, at }, estimateKey: estimateKeyOf(data.title, data.ingredients, servings) });
        }
      }
      const created = await createMarked(strapi, grant, 'create_recipe', RECIPE, data, async () => {
        if (await atCap()) throw new ToolError(`At most ${MAX_USER_RECIPES} recipes. Nothing was saved.`, 'conflict');
      });
      return answerOf(await own(created.documentId, ['caloriesPerServing', 'proteinPerServing', 'estimate']), 'created');
    },

    async updateRecipe(input) {
      must();
      const { documentId: rawId, confirmToken, ...rawFields } = input;
      const sent = Object.keys(rawFields).filter((k) => rawFields[k] !== undefined);
      if (sent.some((k) => !(RECIPE_EDITABLE as readonly string[]).includes(k))) throw new ToolError(`Only ${RECIPE_EDITABLE.join(', ')} can be changed. Nothing was changed.`);
      if (sent.length === 0) throw new ToolError('Send at least one field to change. Nothing was changed.');
      const documentId = docId(rawId);
      const fields = cleaned(Object.fromEntries(sent.map((k) => [k, rawFields[k]])));
      const args = { ...input };
      const scope = scopeOf('update_recipe');

      if (confirmToken === undefined) {
        const row = await own(documentId, RECIPE_SNAPSHOT);
        if (!row) throw notFound();
        const change = changeOf(row, fields);
        const token = await issueConfirm(strapi, scope, args, row);
        return {
          preview: {
            userTitle: String(row.title ?? '').slice(0, PREVIEW_TEXT),
            changes: Object.keys(change).map((field) => ({ field, before: shown(row[field]), after: shown(change[field]) })),
          },
          ...token,
        };
      }

      const claim = await claimConfirm(strapi, scope, confirmToken, args);
      const answer = await inChange(strapi, grant, 'update_recipe', RECIPE, async () => {
        const before = await own(documentId, RECIPE_SNAPSHOT);
        if (!before) throw notFound();
        assertUnchanged(claim, before);
        const change = changeOf(before, fields);
        const entry = (await strapi.documents(RECIPE as never).update({ documentId, data: { ...change, ...marker() } as never })) as unknown as Entry;
        return { entry, snapshot: pick(before, RECIPE_SNAPSHOT) };
      });
      return answerOf(await own(answer.documentId, ['caloriesPerServing', 'proteinPerServing', 'estimate']), 'updated');
    },

    async deleteRecipe(input) {
      must();
      const documentId = docId(input.documentId);
      const scope = scopeOf('delete_recipe');
      const args = { ...input };
      if (input.confirmToken === undefined) {
        const row = await own(documentId, ['title']);
        if (!row) throw notFound();
        const token = await issueConfirm(strapi, scope, args, row);
        return { preview: { userTitle: String(row.title ?? '').slice(0, PREVIEW_TEXT), action: 'delete' as const }, ...token };
      }
      const claim = await claimConfirm(strapi, scope, input.confirmToken, args);
      const answer = await inChange(strapi, grant, 'delete_recipe', RECIPE, async () => {
        const before = await own(documentId, RECIPE_SNAPSHOT);
        if (!before) throw notFound();
        assertUnchanged(claim, before);
        // The app's delete: a tombstone. Meals logged from it keep their numbers
        const entry = (await strapi.documents(RECIPE as never).update({ documentId, data: { deletedAt: now().toISOString(), ...marker() } as never })) as unknown as Entry;
        return { entry, snapshot: pick(before, RECIPE_SNAPSHOT) };
      });
      return { documentId: answer.documentId, clientId: answer.clientId, status: 'deleted' };
    },
  };
}
