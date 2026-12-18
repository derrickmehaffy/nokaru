import type { Core } from '@strapi/strapi';

import { ToolError } from '../plugins/end-users-mcp/server/services/registry';
import type { AccessGrant } from '../plugins/end-users-mcp/server/services/tokens';
import { defaultSlot, localDateOf } from '../shared/dates';
import { scaleByServings, scalePortion } from '../shared/portion';
import { MAX_MY_FOODS, MAX_SAVED_MEALS, MealEntryInput, MealItems, MyFoodInput, SavedMealInput, type MealItem } from '../shared/schemas';
import { allows, type Area, type Areas } from './mcp-areas';
import { askConfirm, assertUnchanged, claimAsked, claimConfirm, issueConfirm, type Claim } from './mcp-confirm';
import { createMarked, existing, inChange, pick, timezoneOf, writeDate, zonedNoon, type Entry } from './mcp-write';
import type { MealAnswer } from './owned';

/**
 * Claude's writes to the user's usuals and My foods, and logging from them (mcp-food-tools.md §2–§5).
 * Like the other writers: the area first, the app's own schema, idempotent by `clientId`, the marker
 * and a change row in one transaction under the owner's lock. Deletes take the confirm token;
 * unlikely numbers ask first (§4) and record only the ask. Claude never makes a leftover or a label
 * food, and never edits either's numbers.
 */

const SAVED = 'api::saved-meal.saved-meal' as const;
const FOOD = 'api::my-food.my-food' as const;
const MEAL = 'api::meal-entry.meal-entry' as const;

/** What an undo restores (lib/mcp-changes.ts RESTORED has the same lists). */
export const SAVED_SNAPSHOT = ['name', 'description', 'items', 'calories', 'proteinG', 'deletedAt', 'lastEditedBy', 'byClient'] as const;
export const FOOD_SNAPSHOT = ['name', 'brand', 'servingSize', 'kcalPerServing', 'proteinPerServing', 'deletedAt', 'lastEditedBy', 'byClient'] as const;

/** §4's bounds, inclusive. */
export const UNLIKELY = { itemKcal: 3000, itemProtein: 300, usualKcal: 5000, foodKcal: 2000, foodProtein: 200, proteinOver: 1.2 } as const;

const NO_SUCH_USUAL = 'No such usual. Use list_usuals to look it up.';
const NO_SUCH_FOOD = 'No such food. Use list_foods to look it up.';
const NO_SUCH_MEAL = 'No such meal.';
const LEFTOVER_EDIT = 'That’s a leftover; it can’t be edited here.';
const LEFTOVER_EXPIRED = 'That leftover has expired.';
const LABEL_FOOD = 'That food’s numbers come from its label; change them in the app.';
const PREVIEW_TEXT = 200;

export type FoodStatus = 'created' | 'existing' | 'updated' | 'deleted';
export interface UsualAnswer {
  id: string;
  clientId: string;
  status: FoodStatus;
  calories?: number;
  proteinG?: number;
}
export interface FoodAnswer {
  id: string;
  clientId: string;
  status: FoodStatus;
  kcalPerServing?: number;
  proteinPerServing?: number;
}
export interface AskAnswer {
  status: 'needs_confirmation';
  /** What looks unlikely, in plain words with the numbers; never the user's text. */
  unlikely: string[];
  say: string;
}
export interface DeletePreview {
  preview: { userTitle: string; action: 'delete' };
  confirmToken: string;
  expiresAt: string;
}

export interface FoodWriters {
  saveUsual(input: Record<string, unknown>): Promise<UsualAnswer | AskAnswer>;
  updateUsual(input: Record<string, unknown>): Promise<UsualAnswer | AskAnswer>;
  deleteUsual(input: Record<string, unknown>): Promise<UsualAnswer | DeletePreview>;
  logUsual(input: Record<string, unknown>): Promise<MealAnswer>;
  createFood(input: Record<string, unknown>): Promise<FoodAnswer | AskAnswer>;
  updateFood(input: Record<string, unknown>): Promise<FoodAnswer | AskAnswer>;
  deleteFood(input: Record<string, unknown>): Promise<FoodAnswer | DeletePreview>;
  logFood(input: Record<string, unknown>): Promise<MealAnswer>;
}

type Row = Record<string, unknown> & Entry;
type ClaudeItem = { name: string; portion: string; calories: number; proteinG: number };

const notAllowed = (area: Area) =>
  new ToolError(`Not allowed: this connection can’t change ${area === 'foods' ? 'My foods' : 'meals'}. The user can allow it in the app, under Settings › Claude access.`, 'not_allowed');
const invalid = (what: string) => new ToolError(`That ${what} isn’t valid. Nothing was saved.`);

const kcalOf = (v: unknown) => Number(v ?? 0);
const sum = (items: Array<{ calories: number; proteinG: number }>) => ({
  calories: items.reduce((t, i) => t + Number(i.calories), 0),
  proteinG: Math.round(items.reduce((t, i) => t + Number(i.proteinG), 0) * 10) / 10,
});
/** Protein's calories (4 a gram) more than 20% above the calories: an unlikely pair (§4). */
const proteinOver = (kcal: number, protein: number) => protein * 4 > kcal * UNLIKELY.proteinOver;

/** §4 for a usual's items and total. */
export function unlikelyUsual(items: Array<{ calories: number; proteinG: number }>): string[] {
  const out: string[] = [];
  items.forEach((i, n) => {
    if (i.calories > UNLIKELY.itemKcal) out.push(`item ${n + 1}: ${i.calories} kcal`);
    if (i.proteinG > UNLIKELY.itemProtein) out.push(`item ${n + 1}: ${i.proteinG} g protein`);
    if (proteinOver(i.calories, i.proteinG)) out.push(`item ${n + 1}: ${i.proteinG} g protein is more than ${i.calories} kcal allows`);
  });
  const total = sum(items);
  if (total.calories > UNLIKELY.usualKcal) out.push(`total: ${total.calories} kcal`);
  return out;
}

/** §4 for a food, per serving. */
export function unlikelyFood(kcal: number, protein: number): string[] {
  const out: string[] = [];
  if (kcal > UNLIKELY.foodKcal) out.push(`${kcal} kcal a serving`);
  if (protein > UNLIKELY.foodProtein) out.push(`${protein} g protein a serving`);
  if (proteinOver(kcal, protein)) out.push(`${protein} g protein is more than ${kcal} kcal allows`);
  return out;
}

/** The fields a usual's item copies from a meal (§2, PM): its own, the user's fixes, never food memory's. */
const fromMealItem = (item: Record<string, unknown>): Record<string, unknown> => {
  const { memory: _m, memoryDeclined: _d, corrected: _c, perServing: _p, ...rest } = item;
  return rest;
};

/** Claude's items: only name, portion and the numbers, never `fixed` (§2, PM). */
const claudeItems = (items: unknown): ClaudeItem[] => {
  if (!Array.isArray(items) || items.length < 1 || items.length > 50) throw invalid('usual');
  return items.map((i) => {
    const r = i as Record<string, unknown>;
    return { name: String(r.name ?? ''), portion: String(r.portion ?? ''), calories: Number(r.calories), proteinG: Number(r.proteinG) };
  });
};

/** A number as the portion text writes it: no trailing zeros ("1.5 × 100 g"). */
const servingsText = (n: number) => String(Number(n.toFixed(2)));

/** A usual's or a meal's row scaled by servings: `scalePortion` where it has an amount, else the numbers only. */
const scaleItem = (item: MealItem, servings: number): MealItem => {
  if (servings === 1) return item;
  const measured = item.quantity != null && item.unit != null ? scalePortion(item as never, Number(item.quantity) * servings, item.unit as never) : null;
  return (measured as MealItem | null) ?? { ...item, ...scaleByServings(item.calories, item.proteinG, servings) };
};

export function foodWriters(strapi: Core.Strapi, grant: AccessGrant, areas: Areas, now: () => Date): FoodWriters {
  const must = (area: Area, level: 'read' | 'write') => {
    if (!allows(areas, area, level)) throw notAllowed(area);
  };
  const marker = () => ({ lastEditedBy: 'mcp', byClient: grant.clientHost || null });
  const scopeOf = (tool: string) => ({ userId: grant.userId, grantId: grant.grantId, tool });
  const docId = (v: unknown, text: string): string => {
    if (typeof v !== 'string' || !/^[A-Za-z0-9]{1,64}$/.test(v)) throw new ToolError(text, 'not_found');
    return v;
  };
  const own = async (uid: string, documentId: string, fields: readonly string[]): Promise<Row | null> =>
    (await strapi.db.query(uid).findOne({
      where: { documentId, owner: { id: grant.userId }, deletedAt: null },
      select: ['id', 'documentId', 'clientId', 'updatedAt', ...fields],
    })) as Row | null;
  const liveUsuals = () => strapi.db.query(SAVED).count({ where: { owner: { id: grant.userId }, deletedAt: null, $or: [{ kind: null }, { kind: 'usual' }] } }) as Promise<number>;
  const liveFoods = () => strapi.db.query(FOOD).count({ where: { owner: { id: grant.userId }, deletedAt: null } }) as Promise<number>;

  /**
   * §4: unlikely numbers ask first. A `confirm: true` call writes only when this grant asked about
   * exactly these values (the ask is burned); anything else asks (again), writing nothing about the
   * entry, so its `clientId` stays free.
   */
  const askedFirst = async (tool: string, input: Record<string, unknown>, unlikely: string[]): Promise<AskAnswer | null> => {
    if (unlikely.length === 0) return null;
    const { clientId: _c, confirm, ...asked } = input;
    if (confirm === true && (await claimAsked(strapi, scopeOf(tool), asked, now()))) return null;
    await askConfirm(strapi, scopeOf(tool), asked, now());
    return {
      status: 'needs_confirmation',
      unlikely,
      say: `Nothing was saved yet: ${unlikely.join('; ')} looks unlikely. Check the numbers with the user, then call again with confirm: true and the same values.`,
    };
  };

  const usualAnswer = (row: Row | null, status: FoodStatus): UsualAnswer => {
    if (!row) throw new ToolError(NO_SUCH_USUAL, 'not_found');
    return { id: row.documentId, clientId: row.clientId, status, calories: kcalOf(row.calories), proteinG: Number(row.proteinG ?? 0) };
  };
  const foodAnswer = (row: Row | null, status: FoodStatus): FoodAnswer => {
    if (!row) throw new ToolError(NO_SUCH_FOOD, 'not_found');
    return { id: row.documentId, clientId: row.clientId, status, kcalPerServing: Number(row.kcalPerServing), proteinPerServing: Number(row.proteinPerServing) };
  };

  /** The meal a log creates (§2, §3), dated and slotted as `log_meal` does; the use counter runs on create. */
  const logInto = async (tool: 'log_usual' | 'log_food', input: Record<string, unknown>, meal: { description: string; items: MealItem[]; source: 'saved' | 'manual'; savedMeal: string | null; servings: number }) => {
    const timezone = await timezoneOf(strapi, grant);
    const at = now();
    const localDate = writeDate(input.localDate, timezone, at);
    const eatenAt = localDate === localDateOf(at, timezone) ? at : zonedNoon(localDate, timezone);
    const totals = sum(meal.items);
    const parsed = MealEntryInput.safeParse({
      clientId: input.clientId,
      eatenAt: eatenAt.toISOString(),
      localDate,
      slot: input.slot ?? defaultSlot(eatenAt, timezone),
      description: meal.description.slice(0, 500),
      calories: totals.calories,
      proteinG: totals.proteinG,
      items: meal.items,
      source: meal.source,
      recipe: null,
      savedMeal: meal.savedMeal,
      servings: meal.servings,
      label: null,
    });
    if (!parsed.success) throw invalid('meal');
    const created = await createMarked(strapi, grant, tool, MEAL, parsed.data as Record<string, unknown>, async () => undefined);
    const row = (await strapi.db.query(MEAL).findOne({ where: { documentId: created.documentId }, select: ['documentId', 'clientId', 'localDate', 'calories', 'proteinG'] })) as Record<string, unknown>;
    return { documentId: created.documentId, clientId: created.clientId, localDate: String(row.localDate), status: 'created' as const, calories: kcalOf(row.calories), proteinG: Number(row.proteinG ?? 0) };
  };

  const deletePreviewOr = async <A>(tool: string, uid: string, input: Record<string, unknown>, notFound: string, act: (documentId: string, claim: Claim) => Promise<A>): Promise<A | DeletePreview> => {
    const documentId = docId(input.id, notFound);
    const args = { ...input };
    if (input.confirmToken === undefined) {
      const row = await own(uid, documentId, ['name']);
      if (!row) throw new ToolError(notFound, 'not_found');
      const token = await issueConfirm(strapi, scopeOf(tool), args, row);
      return { preview: { userTitle: String(row.name ?? '').slice(0, PREVIEW_TEXT), action: 'delete' }, ...token };
    }
    const claim = await claimConfirm(strapi, scopeOf(tool), input.confirmToken, args);
    return act(documentId, claim);
  };

  return {
    async saveUsual(input) {
      must('meals', 'write');
      const hasMeal = input.fromMealId !== undefined;
      const hasItems = input.items !== undefined;
      if (hasMeal === hasItems) throw new ToolError('Send exactly one of fromMealId or items. Nothing was saved.');
      const found = typeof input.clientId === 'string' ? await existing(strapi, SAVED, input.clientId, grant.userId) : null;
      if (found) return usualAnswer(await own(SAVED, found.documentId, ['calories', 'proteinG']), 'existing');
      let items: Array<Record<string, unknown>>;
      if (hasMeal) {
        const mealId = docId(input.fromMealId, NO_SUCH_MEAL);
        const meal = (await strapi.db.query(MEAL).findOne({ where: { documentId: mealId, owner: { id: grant.userId }, deletedAt: null }, select: ['items'] })) as { items?: unknown } | null;
        if (!meal || !Array.isArray(meal.items) || meal.items.length === 0) throw new ToolError(NO_SUCH_MEAL, 'not_found');
        items = (meal.items as Array<Record<string, unknown>>).map(fromMealItem);
      } else {
        items = claudeItems(input.items);
        const ask = await askedFirst('save_usual', input, unlikelyUsual(items as ClaudeItem[]));
        if (ask) return ask;
      }
      const totals = sum(items as ClaudeItem[]);
      const parsed = SavedMealInput.safeParse({ clientId: input.clientId, name: input.name, description: input.description ?? '', items, ...totals, kind: 'usual', expiresAt: null });
      if (!parsed.success) throw invalid('usual');
      const created = await createMarked(strapi, grant, 'save_usual', SAVED, parsed.data as Record<string, unknown>, async () => {
        if ((await liveUsuals()) >= MAX_SAVED_MEALS) throw new ToolError(`At most ${MAX_SAVED_MEALS} usuals (too_many_saved_meals). Nothing was saved.`, 'conflict');
      });
      return usualAnswer(await own(SAVED, created.documentId, ['calories', 'proteinG']), 'created');
    },

    async updateUsual(input) {
      must('meals', 'write');
      const documentId = docId(input.id, NO_SUCH_USUAL);
      const before = await own(SAVED, documentId, ['kind', ...SAVED_SNAPSHOT]);
      if (!before) throw new ToolError(NO_SUCH_USUAL, 'not_found');
      if (before.kind === 'leftover') throw new ToolError(LEFTOVER_EDIT, 'conflict');
      const change: Record<string, unknown> = {};
      if (input.name !== undefined) change.name = input.name;
      if (input.description !== undefined) change.description = input.description;
      if (input.items !== undefined) {
        const items = claudeItems(input.items);
        const ask = await askedFirst('update_usual', input, unlikelyUsual(items));
        if (ask) return ask;
        Object.assign(change, { items }, sum(items));
      }
      if (Object.keys(change).length === 0) throw new ToolError('Send at least one of name, description or items. Nothing was changed.');
      const merged = SavedMealInput.safeParse({ ...pick(before, ['name', 'description', 'items', 'calories', 'proteinG']), description: before.description ?? '', ...change, clientId: before.clientId, kind: 'usual', expiresAt: null });
      if (!merged.success) throw invalid('usual');
      await inChange(strapi, grant, 'update_usual', SAVED, async () => {
        const row = await own(SAVED, documentId, SAVED_SNAPSHOT);
        if (!row) throw new ToolError(NO_SUCH_USUAL, 'not_found');
        const data = Object.fromEntries(Object.keys(change).map((k) => [k, (merged.data as Record<string, unknown>)[k]]));
        const entry = (await strapi.documents(SAVED as never).update({ documentId, data: { ...data, ...marker() } as never })) as unknown as Entry;
        return { entry, snapshot: pick(row, SAVED_SNAPSHOT) };
      });
      return usualAnswer(await own(SAVED, documentId, ['calories', 'proteinG']), 'updated');
    },

    async deleteUsual(input) {
      must('meals', 'write');
      return deletePreviewOr('delete_usual', SAVED, input, NO_SUCH_USUAL, async (documentId, claim) => {
        const answer = await inChange(strapi, grant, 'delete_usual', SAVED, async () => {
          const before = await own(SAVED, documentId, SAVED_SNAPSHOT);
          if (!before) throw new ToolError(NO_SUCH_USUAL, 'not_found');
          assertUnchanged(claim, before);
          const entry = (await strapi.documents(SAVED as never).update({ documentId, data: { deletedAt: now().toISOString(), ...marker() } as never })) as unknown as Entry;
          return { entry, snapshot: pick(before, SAVED_SNAPSHOT) };
        });
        return { id: answer.documentId, clientId: answer.clientId, status: 'deleted' as const };
      });
    },

    async logUsual(input) {
      must('meals', 'write');
      const found = typeof input.clientId === 'string' ? await existing(strapi, MEAL, input.clientId, grant.userId) : null;
      if (found) {
        const row = (await strapi.db.query(MEAL).findOne({ where: { documentId: found.documentId }, select: ['localDate', 'calories', 'proteinG'] })) as Record<string, unknown>;
        return { documentId: found.documentId, clientId: found.clientId, localDate: String(row.localDate), status: 'existing', calories: kcalOf(row.calories), proteinG: Number(row.proteinG ?? 0) };
      }
      const documentId = docId(input.id, NO_SUCH_USUAL);
      const usual = await own(SAVED, documentId, ['name', 'description', 'items', 'kind', 'expiresAt']);
      if (!usual) throw new ToolError(NO_SUCH_USUAL, 'not_found');
      if (usual.kind === 'leftover' && usual.expiresAt && new Date(String(usual.expiresAt)).getTime() <= now().getTime()) throw new ToolError(LEFTOVER_EXPIRED, 'conflict');
      const servings = input.servings === undefined ? 1 : Number(input.servings);
      const stored = MealItems.safeParse(usual.items);
      if (!stored.success || stored.data.length === 0) throw invalid('usual');
      const items = stored.data.map((i) => scaleItem(i, servings));
      const description = String((usual.description as string | null) || usual.name || '');
      return logInto('log_usual', input, { description, items, source: 'saved', savedMeal: documentId, servings });
    },

    async createFood(input) {
      must('foods', 'write');
      const found = typeof input.clientId === 'string' ? await existing(strapi, FOOD, input.clientId, grant.userId) : null;
      if (found) return foodAnswer(await own(FOOD, found.documentId, ['kcalPerServing', 'proteinPerServing']), 'existing');
      const parsed = MyFoodInput.safeParse({
        clientId: input.clientId,
        name: input.name,
        brand: input.brand ?? null,
        servingSize: input.servingSize,
        kcalPerServing: input.kcalPerServing,
        proteinPerServing: input.proteinPerServing,
        nutrients: null,
        // Claude never makes a label food (§3)
        source: 'manual',
        barcode: null,
        dataSource: null,
      });
      if (!parsed.success) throw invalid('food');
      const ask = await askedFirst('create_food', input, unlikelyFood(parsed.data.kcalPerServing, parsed.data.proteinPerServing));
      if (ask) return ask;
      const created = await createMarked(strapi, grant, 'create_food', FOOD, parsed.data as Record<string, unknown>, async () => {
        if ((await liveFoods()) >= MAX_MY_FOODS) throw new ToolError(`At most ${MAX_MY_FOODS} foods (too_many_foods). Nothing was saved.`, 'conflict');
      });
      return foodAnswer(await own(FOOD, created.documentId, ['kcalPerServing', 'proteinPerServing']), 'created');
    },

    async updateFood(input) {
      must('foods', 'write');
      const documentId = docId(input.id, NO_SUCH_FOOD);
      const before = await own(FOOD, documentId, ['source', 'nutrients', 'barcode', 'dataSource', ...FOOD_SNAPSHOT]);
      if (!before) throw new ToolError(NO_SUCH_FOOD, 'not_found');
      const sent = (['name', 'brand', 'servingSize', 'kcalPerServing', 'proteinPerServing'] as const).filter((k) => input[k] !== undefined);
      if (sent.length === 0) throw new ToolError('Send at least one field to change. Nothing was changed.');
      // A label food can only be renamed: its numbers, brand and serving size came from the package (§3)
      if (before.source === 'label' && sent.some((k) => k !== 'name')) throw new ToolError(LABEL_FOOD, 'conflict');
      const change = Object.fromEntries(sent.map((k) => [k, input[k]]));
      const merged = MyFoodInput.safeParse({ ...pick(before, ['name', 'brand', 'servingSize', 'kcalPerServing', 'proteinPerServing', 'nutrients', 'source', 'barcode', 'dataSource']), ...change, clientId: before.clientId });
      if (!merged.success) throw invalid('food');
      if (sent.includes('kcalPerServing') || sent.includes('proteinPerServing')) {
        const ask = await askedFirst('update_food', input, unlikelyFood(merged.data.kcalPerServing, merged.data.proteinPerServing));
        if (ask) return ask;
      }
      await inChange(strapi, grant, 'update_food', FOOD, async () => {
        const row = await own(FOOD, documentId, FOOD_SNAPSHOT);
        if (!row) throw new ToolError(NO_SUCH_FOOD, 'not_found');
        const data = Object.fromEntries(sent.map((k) => [k, (merged.data as Record<string, unknown>)[k]]));
        const entry = (await strapi.documents(FOOD as never).update({ documentId, data: { ...data, ...marker() } as never })) as unknown as Entry;
        return { entry, snapshot: pick(row, FOOD_SNAPSHOT) };
      });
      return foodAnswer(await own(FOOD, documentId, ['kcalPerServing', 'proteinPerServing']), 'updated');
    },

    async deleteFood(input) {
      must('foods', 'write');
      return deletePreviewOr('delete_food', FOOD, input, NO_SUCH_FOOD, async (documentId, claim) => {
        const answer = await inChange(strapi, grant, 'delete_food', FOOD, async () => {
          const before = await own(FOOD, documentId, FOOD_SNAPSHOT);
          if (!before) throw new ToolError(NO_SUCH_FOOD, 'not_found');
          assertUnchanged(claim, before);
          // The app's delete: a tombstone. Meals that used it keep their items
          const entry = (await strapi.documents(FOOD as never).update({ documentId, data: { deletedAt: now().toISOString(), ...marker() } as never })) as unknown as Entry;
          return { entry, snapshot: pick(before, FOOD_SNAPSHOT) };
        });
        return { id: answer.documentId, clientId: answer.clientId, status: 'deleted' as const };
      });
    },

    async logFood(input) {
      must('meals', 'write');
      must('foods', 'read');
      const found = typeof input.clientId === 'string' ? await existing(strapi, MEAL, input.clientId, grant.userId) : null;
      if (found) {
        const row = (await strapi.db.query(MEAL).findOne({ where: { documentId: found.documentId }, select: ['localDate', 'calories', 'proteinG'] })) as Record<string, unknown>;
        return { documentId: found.documentId, clientId: found.clientId, localDate: String(row.localDate), status: 'existing', calories: kcalOf(row.calories), proteinG: Number(row.proteinG ?? 0) };
      }
      const documentId = docId(input.id, NO_SUCH_FOOD);
      const food = await own(FOOD, documentId, ['name', 'servingSize', 'kcalPerServing', 'proteinPerServing', 'source']);
      if (!food) throw new ToolError(NO_SUCH_FOOD, 'not_found');
      const servings = Number(input.servings);
      // The item as the app builds it (my-foods.md §3); no nutrients, so it never shows more than an app label meal (Security)
      const item: MealItem = {
        name: String(food.name),
        portion: `${servingsText(servings)} × ${String(food.servingSize)}`.slice(0, 200),
        ...scaleByServings(Number(food.kcalPerServing), Number(food.proteinPerServing), servings),
        quantity: servings,
        unit: 'serving',
        fixed: food.source === 'label' ? 'label' : 'hand',
        food: documentId,
      } as MealItem;
      return logInto('log_food', input, { description: String(food.name), items: [item], source: 'manual', savedMeal: null, servings: 1 });
    },
  };
}
