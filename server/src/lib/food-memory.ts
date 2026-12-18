import { createHmac, timingSafeEqual } from 'node:crypto';

import type { Core } from '@strapi/strapi';

import {
  FOOD_MEMORY_DAYS,
  FOOD_MEMORY_MAX_ROWS,
  applyFoodMemory,
  buildFoodMemory,
  foodKey,
  type FoodMemory,
  type MemoryItem,
  type MemorySource,
} from '../shared/food-memory';

/**
 * Food memory on the server (docs/contracts/food-memory.md): the caller's own sources, read
 * owner-first, then the shared pass. Nothing is stored apart from the item fields; no food name or
 * description is ever logged, only counts.
 */

const MEAL = 'api::meal-entry.meal-entry';
const SAVED = 'api::saved-meal.saved-meal';
const FOOD = 'api::my-food.my-food';
const DAY = 24 * 60 * 60 * 1000;
/** The usuals and foods read count toward the cap too: at most these many each. */
const MAX_USUALS = 200;
const MAX_FOODS = 300;

/** Which sources the caller may read (§6): the app reads all; the connector by its grant's areas. */
export interface MemoryAccess {
  foods: boolean;
  usuals: boolean;
}
export const APP_ACCESS: MemoryAccess = { foods: true, usuals: true };

type Row = { id: number; items?: unknown; updatedAt: string | Date };
type FoodRow = { id: number; name: string; servingSize: string; kcalPerServing: number; proteinPerServing: number; updatedAt: string | Date };

const itemsOf = (v: unknown): MemoryItem[] => (Array.isArray(v) ? (v.filter((i) => i && typeof i === 'object') as MemoryItem[]) : []);

/** The owner's profile time zone, else UTC. */
async function ownerZone(strapi: Core.Strapi, ownerId: number): Promise<string> {
  const user = (await strapi.db.query('plugin::end-users.user').findOne({ where: { id: ownerId }, select: ['documentId'] })) as { documentId?: string } | null;
  if (!user?.documentId) return 'UTC';
  const profile = (await strapi.plugin('end-users').service('profile').findForUser(user.documentId, { fields: ['timezone'] })) as { timezone?: unknown } | null;
  const zone = typeof profile?.timezone === 'string' ? profile.timezone : '';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return zone === '' ? 'UTC' : zone;
  } catch {
    return 'UTC';
  }
}

/**
 * §2: the sources, owner-first:
 * - My foods (live) when `access.foods`, read apart: at most their own cap (300), never counted
 *   toward the rows cap, so a heavy logger never loses the strongest source (PM on #857);
 * And at most `FOOD_MEMORY_MAX_ROWS` meal entries and usuals in all (rows, the newest first):
 * - meal items fixed by hand or from a label, and "Fix this" rows, from the last 180 days; a row
 *   whose numbers came from the memory isn't a source unless the user fixed it since;
 * - usuals' fixed items (live, kind usual) when `access.usuals`, from the last 180 days.
 */
export async function loadFoodMemory(strapi: Core.Strapi, ownerId: number, access: MemoryAccess, now = new Date()): Promise<FoodMemory> {
  const since = new Date(now.getTime() - FOOD_MEMORY_DAYS * DAY);
  const sources: MemorySource[] = [];
  let budget = FOOD_MEMORY_MAX_ROWS;

  if (access.foods) {
    const foods = (await strapi.db.query(FOOD).findMany({
      where: { owner: { id: ownerId }, deletedAt: null },
      select: ['id', 'name', 'servingSize', 'kcalPerServing', 'proteinPerServing', 'updatedAt'],
      orderBy: { updatedAt: 'desc' },
      limit: MAX_FOODS,
    })) as FoodRow[];
    for (const f of foods) {
      sources.push({ from: 'food', updatedAt: f.updatedAt, rowId: f.id, index: 0, item: { name: f.name, portion: f.servingSize, calories: f.kcalPerServing, proteinG: f.proteinPerServing } });
    }
  }

  if (access.usuals && budget > 0) {
    const usuals = (await strapi.db.query(SAVED).findMany({
      where: { owner: { id: ownerId }, deletedAt: null, updatedAt: { $gte: since }, $or: [{ kind: 'usual' }, { kind: null }] },
      select: ['id', 'items', 'updatedAt'],
      orderBy: { updatedAt: 'desc' },
      limit: Math.min(MAX_USUALS, budget),
    })) as Row[];
    budget -= usuals.length;
    for (const u of usuals) {
      itemsOf(u.items).forEach((i, index) => {
        if (i.fixed === 'hand' || i.fixed === 'label') sources.push({ from: 'usual', updatedAt: u.updatedAt, rowId: u.id, index, item: i });
      });
    }
  }

  if (budget > 0) {
    const meals = (await strapi.db.query(MEAL).findMany({
      where: { owner: { id: ownerId }, deletedAt: null, updatedAt: { $gte: since } },
      select: ['id', 'items', 'updatedAt'],
      orderBy: { updatedAt: 'desc' },
      limit: budget,
    })) as Row[];
    for (const m of meals) {
      itemsOf(m.items).forEach((i, index) => {
        const at = { updatedAt: m.updatedAt, rowId: m.id, index };
        if (i.fixed === 'hand') sources.push({ from: 'edit', ...at, item: i });
        else if (i.fixed === 'label') sources.push({ from: 'label', ...at, item: i });
        else if (i.corrected === true && !i.memory) sources.push({ from: 'fix', ...at, item: i });
      });
    }
  }
  // The note's date is the source's day in the owner's own zone (food-memory.md §4)
  return buildFoodMemory(sources, await ownerZone(strapi, ownerId));
}

/**
 * §1: the model's items with the user's own numbers where a food matches. Answers the items and
 * which rows matched (index, from, date). A failure to read the memory never fails the estimate: the
 * model's items stand.
 */
export async function withFoodMemory<T extends MemoryItem>(
  strapi: Core.Strapi,
  ownerId: number,
  items: T[],
  access: MemoryAccess
): Promise<{ items: T[]; matched: Array<{ index: number; from: string; date: string }> }> {
  if (items.length === 0) return { items, matched: [] };
  try {
    const memory = await loadFoodMemory(strapi, ownerId, access);
    if (memory.size === 0) return { items, matched: [] };
    const result = applyFoodMemory(items, memory);
    // Counts only, never a food (§3)
    if (result.matched.length > 0 || result.nearMisses > 0) {
      strapi.log.info(`[food-memory] matched=${result.matched.length} nearMisses=${result.nearMisses} items=${items.length}`);
    }
    return { items: result.items, matched: result.matched };
  } catch (error) {
    strapi.log.warn(`[food-memory] skipped: ${error instanceof Error ? error.name : 'error'}`);
    return { items, matched: [] };
  }
}

/**
 * food-memory.md §4: a note the server issued on a preview (the photo review) carries `proof`, an
 * HMAC over the user, the row's food and numbers and the note. Bound to the user and the row, so it
 * can't be moved to another row, another user, or other numbers.
 */
const proofOf = (key: Buffer, ownerId: number, item: MemoryItem, note: { from: string; date: string; estimate: { calories: number; proteinG: number } }): string =>
  createHmac('sha256', key)
    // A canonical, versioned encoding (Security on #857): a fixed-order JSON array, never a joined string
    .update(JSON.stringify(['food-memory', 1, ownerId, foodKey(item.name) ?? '', item.calories, item.proteinG, note.from, note.date, note.estimate.calories, note.estimate.proteinG]))
    .digest('base64url');

/**
 * A key of its own, derived from the end-users secret (Security on #857): the auth secret itself never
 * signs anything here. Empty when there's no secret, and then no proof is ever accepted. The proof
 * is never logged.
 */
const keyOf = (strapi: Core.Strapi): Buffer | null => {
  const secret = String(strapi.plugin('end-users').config('secret') ?? '');
  return secret ? createHmac('sha256', secret).update('nokaru/food-memory-proof/v1').digest() : null;
};

/** A preview's rows with each server-made note signed (the photo review's answer). */
export function withProofs<T extends MemoryItem>(strapi: Core.Strapi, ownerId: number, items: T[]): T[] {
  const key = keyOf(strapi);
  if (!key) return items;
  return items.map((item) => {
    const note = item.memory as { from: string; date: string; estimate: { calories: number; proteinG: number } } | undefined;
    return note ? ({ ...item, memory: { ...note, proof: proofOf(key, ownerId, item, note) } } as T) : item;
  });
}

/**
 * food-memory.md §4: a create's `memory` notes (the photo save echoing its review, any create) are
 * never trusted as sent (PM on #857). A note is kept only with a valid `proof` from the server's own
 * preview for this user and these numbers; anything else is dropped and the row stays as sent. The
 * proof is never stored.
 */
export async function verifiedNotes<T extends MemoryItem>(strapi: Core.Strapi, ownerId: number, items: T[]): Promise<T[]> {
  if (!items.some((i) => i.memory)) return items;
  const key = keyOf(strapi);
  return items.map((item) => {
    const note = item.memory as { from: string; date: string; estimate: { calories: number; proteinG: number }; proof?: string } | null | undefined;
    if (!note) return item;
    const { memory: _m, ...rest } = item;
    if (!note.proof || item.fixed || !key) return rest as T;
    const want = proofOf(key, ownerId, item, note);
    const ok = want.length === note.proof.length && timingSafeEqual(Buffer.from(want), Buffer.from(note.proof));
    if (!ok) return rest as T;
    const { proof: _p, ...kept } = note;
    return { ...rest, memory: kept } as T;
  });
}
