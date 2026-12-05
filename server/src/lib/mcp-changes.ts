import type { Core } from '@strapi/strapi';

import { MARKED_UIDS, type MarkedUid } from './mcp-marker';
import { acquireLocalLock, sharedLockInTransaction } from './owner-lock';

/**
 * Claude's changes, for the app (M7b, docs/contracts/mcp-write.md §6, requirements 19, 20 and 22):
 * the history list, undo, and the 30-day purge. The change log (`mcp-change`) is written only by
 * the MCP writers (lib/mcp-write.ts); here it is read and undone, owner-scoped, from an app session.
 */

const CHANGE = 'api::mcp-change.mcp-change';
/** Changes are kept, listed and undoable this long. */
export const CHANGE_RETENTION_DAYS = 30;
/** At most this many changes per page. */
export const MAX_PAGE = 50;
const DAY = 24 * 60 * 60 * 1000;

const UID_OF: Record<string, MarkedUid> = {
  meal: 'api::meal-entry.meal-entry',
  weight: 'api::weight-entry.weight-entry',
  day_off: 'api::day-off.day-off',
  water: 'api::water-entry.water-entry',
  recipe: 'api::user-recipe.user-recipe',
};
/**
 * The types every app gets (older apps parse only these: mcp-live-gym.md §8a). Gym items only with
 * `include=gym`, water items only with `include=water` (mcp-write.md req. 22), recipe changes only
 * with `include=recipes` (mcp-recipes.md §4).
 */
const ENTRY_TYPES = ['meal', 'weight', 'day_off'];
type ChangeType = 'meal' | 'weight' | 'day_off' | 'water' | 'recipe';

/** A row of the change log, as stored. */
type ChangeRow = {
  id: number;
  createdAt: string | Date;
  tool: string;
  type: ChangeType | 'gym';
  entryDocumentId: string;
  entryClientId: string | null;
  byClient: string | null;
  snapshot: Record<string, unknown> | null;
  entryUpdatedAt: string | Date;
  undoneAt: string | Date | null;
  grantId: number | null;
  /** Gym rows only (§8a): the command's last status (null once purged unsettled), and its session. */
  liveStatus?: 'pending' | 'applied' | 'refused' | null;
  liveSessionClientId?: string | null;
};

/** One item of the list (req. 22): ids, times and the host. Never the entry's text or numbers. */
export interface ChangeItem {
  id: number;
  at: string;
  tool: string;
  type: ChangeType;
  documentId: string;
  clientId: string | null;
  byClient: string | null;
  undoable: boolean;
  undoneAt: string | null;
}

/**
 * A live gym command's item (mcp-live-gym.md §8a), only with `?include=gym`: the usual shape with
 * `documentId: null`, the command's `clientId`, never undoable here, and `live`. Ids and an enum
 * only: no numbers, no exercise, no text.
 */
export interface GymChangeItem {
  id: number;
  at: string;
  tool: string;
  type: 'gym';
  documentId: null;
  clientId: string;
  byClient: string | null;
  undoable: false;
  undoneAt: null;
  live: { sessionClientId: string | null; status: 'pending' | 'applied' | 'refused' | null };
}

const iso = (v: string | Date | null) => (v === null ? null : new Date(v).toISOString());
const sameTime = (a: string | Date | null | undefined, b: string | Date | null | undefined) => !!a && !!b && new Date(a).getTime() === new Date(b).getTime();
const SELECT = ['id', 'createdAt', 'tool', 'type', 'entryDocumentId', 'entryClientId', 'byClient', 'entryUpdatedAt', 'undoneAt', 'grantId', 'liveStatus', 'liveSessionClientId'];

/** The entries behind `rows`, by type: their `updatedAt` (the owner's rows only). */
async function entriesOf(strapi: Core.Strapi, userId: number, rows: ChangeRow[]): Promise<Map<string, string | Date>> {
  const found = new Map<string, string | Date>();
  for (const [type, uid] of Object.entries(UID_OF)) {
    const ids = rows.filter((r) => r.type === type).map((r) => r.entryDocumentId);
    if (ids.length === 0) continue;
    const entries = (await strapi.db.query(uid).findMany({ where: { documentId: { $in: ids }, owner: { id: userId } }, select: ['documentId', 'updatedAt'] })) as Array<{ documentId: string; updatedAt: string | Date }>;
    for (const e of entries) found.set(`${type}:${e.documentId}`, e.updatedAt);
  }
  return found;
}

const gymItemOf = (row: ChangeRow): GymChangeItem => ({
  id: row.id,
  at: iso(row.createdAt) as string,
  tool: row.tool,
  type: 'gym',
  documentId: null,
  clientId: row.entryDocumentId,
  byClient: row.byClient,
  undoable: false,
  undoneAt: null,
  // From the row, so it survives the command's 7-day purge (null: purged unsettled)
  live: { sessionClientId: row.liveSessionClientId ?? null, status: row.liveStatus ?? null },
});

const itemOf = (row: ChangeRow, entryUpdatedAt: string | Date | undefined): ChangeItem => ({
  id: row.id,
  at: iso(row.createdAt) as string,
  tool: row.tool,
  type: row.type as ChangeItem['type'],
  documentId: row.entryDocumentId,
  clientId: row.entryClientId,
  byClient: row.byClient,
  // Not after an undo, not once the entry changed since (or is gone)
  undoable: !row.undoneAt && sameTime(entryUpdatedAt, row.entryUpdatedAt),
  undoneAt: iso(row.undoneAt),
});

/**
 * The caller's own changes, newest first, within the 30 days (req. 22). Keyset paging by id: `before`
 * is compared inside the owner-scoped query (`id < before`) and never looked up, so any value (the
 * caller's, another user's, unknown) gives an ordinary page of the caller's own rows. A value that
 * isn't a positive whole number is ignored (the first page).
 *
 * Gym items (mcp-live-gym.md §8a) only with `gym: true` (the controller's `?include=gym`), and water
 * items only with `water: true` (`?include=water`); without them they're left out in the query
 * itself, before the page is cut, so an older app never gets a short or empty page.
 */
export async function listChanges(
  strapi: Core.Strapi,
  userId: number,
  opts: { before?: unknown; limit?: unknown; gym?: boolean; water?: boolean; recipes?: boolean },
  now = new Date()
): Promise<{ changes: Array<ChangeItem | GymChangeItem>; nextBefore: number | null }> {
  const before = typeof opts.before === 'string' && /^[1-9]\d{0,15}$/.test(opts.before) ? Number(opts.before) : null;
  const asked = typeof opts.limit === 'string' && /^\d{1,6}$/.test(opts.limit) ? Number(opts.limit) : MAX_PAGE;
  const limit = Math.min(MAX_PAGE, Math.max(1, asked));
  const rows = (await strapi.db.query(CHANGE).findMany({
    where: {
      owner: { id: userId },
      createdAt: { $gte: new Date(now.getTime() - CHANGE_RETENTION_DAYS * DAY) },
      ...(before !== null ? { id: { $lt: before } } : {}),
      type: { $in: [...ENTRY_TYPES, ...(opts.water === true ? ['water'] : []), ...(opts.gym === true ? ['gym'] : []), ...(opts.recipes === true ? ['recipe'] : [])] },
    },
    select: SELECT,
    orderBy: [{ id: 'desc' }],
    limit: limit + 1,
  })) as ChangeRow[];
  const page = rows.slice(0, limit);
  const entries = await entriesOf(strapi, userId, page);
  return {
    changes: page.map((r) => (r.type === 'gym' ? gymItemOf(r) : itemOf(r, entries.get(`${r.type}:${r.entryDocumentId}`)))),
    nextBefore: rows.length > limit ? page[page.length - 1].id : null,
  };
}

/** Why an undo was refused (req. 20): the app maps each. */
export class UndoRefused extends Error {
  constructor(readonly code: 'not_found' | 'changed_since' | 'already_undone') {
    super(code);
    this.name = 'UndoRefused';
  }
}

/** The fields an undo of an edit or a delete restores: the snapshot's, exactly. */
const RESTORED: Record<MarkedUid, readonly string[]> = {
  'api::meal-entry.meal-entry': ['calories', 'proteinG', 'description', 'slot', 'eatenAt', 'localDate', 'estimateExact', 'deletedAt', 'lastEditedBy', 'byClient'],
  'api::weight-entry.weight-entry': ['deletedAt', 'lastEditedBy', 'byClient'],
  'api::day-off.day-off': ['deletedAt', 'lastEditedBy', 'byClient'],
  'api::water-entry.water-entry': ['deletedAt', 'lastEditedBy', 'byClient'],
  'api::user-recipe.user-recipe': [
    'title',
    'summary',
    'source',
    'ingredients',
    'steps',
    'servings',
    'prepMinutes',
    'tags',
    'caloriesPerServing',
    'proteinPerServing',
    'estimate',
    'estimateKey',
    'deletedAt',
    'lastEditedBy',
    'byClient',
  ],
};

/**
 * Undoes one of the caller's changes, from the app only (req. 20). Under the same lock as the MCP
 * writes of that type, in one transaction:
 * - another user's change, an unknown one, one past the 30 days or whose entry is gone: not_found;
 * - undone before: already_undone (an undo happens once);
 * - the entry's `updatedAt` differs from the one stored right after the change (the user edited it
 *   since): changed_since. Compared server-side, never against a client time (security D);
 * - otherwise the snapshot is restored exactly through the Document Service (so the owner and live
 *   checks, and the type's document rules, run again): a create's undo tombstones the entry, an
 *   edit's restores the fields, a delete's brings the entry back (without its photo, which the delete
 *   removed: `hasPhoto` stays false, security B). Never a model call.
 * Answers the change as listed after it (`undoable: false`, `undoneAt` set).
 */
export async function undoChange(strapi: Core.Strapi, userId: number, id: unknown, now = new Date()): Promise<ChangeItem> {
  if (typeof id !== 'string' || !/^[1-9]\d{0,15}$/.test(id)) throw new UndoRefused('not_found');
  const where = { id: Number(id), owner: { id: userId }, createdAt: { $gte: new Date(now.getTime() - CHANGE_RETENTION_DAYS * DAY) } };
  const first = (await strapi.db.query(CHANGE).findOne({ where, select: ['type'] })) as { type: string } | null;
  const uid = first ? UID_OF[first.type] : undefined;
  if (!uid || !(MARKED_UIDS as readonly string[]).includes(uid)) throw new UndoRefused('not_found');

  const release = await acquireLocalLock(`mcp-write:${uid}:${userId}`);
  try {
    return await strapi.db.transaction(async ({ trx, onCommit, onRollback }: { trx: never; onCommit(cb: () => void): void; onRollback(cb: () => void): void }) => {
      // SEC-064: the same key across instances (Postgres), held until this transaction ends
      await sharedLockInTransaction(strapi, trx, `mcp-write:${uid}:${userId}`);
      onCommit(release);
      onRollback(release);
      // Read again inside the lock: a concurrent undo of the same change has finished by now
      const row = (await strapi.db.query(CHANGE).findOne({ where, select: [...SELECT, 'snapshot'] })) as ChangeRow | null;
      if (!row) throw new UndoRefused('not_found');
      if (row.undoneAt) throw new UndoRefused('already_undone');
      const entry = (await strapi.db.query(uid).findOne({ where: { documentId: row.entryDocumentId, owner: { id: userId } }, select: ['documentId', 'updatedAt'] })) as {
        documentId: string;
        updatedAt: string | Date;
      } | null;
      if (!entry) throw new UndoRefused('not_found');
      if (!sameTime(entry.updatedAt, row.entryUpdatedAt)) throw new UndoRefused('changed_since');

      const data: Record<string, unknown> =
        row.snapshot === null
          ? // A create: the entry goes, as the app's delete (a tombstone; a meal's photo with it)
            { deletedAt: now.toISOString(), lastEditedBy: null }
          : Object.fromEntries(RESTORED[uid].filter((k) => k in (row.snapshot as object)).map((k) => [k, (row.snapshot as Record<string, unknown>)[k]]));
      const updated = await strapi.documents(uid as never).update({ documentId: entry.documentId, data: data as never });
      if (!updated) throw new UndoRefused('not_found');
      await strapi.db.query(CHANGE).update({ where: { id: row.id }, data: { undoneAt: now } });
      await strapi
        .plugin('end-users-mcp')
        .service('audit')
        .record({ userId, grantId: row.grantId, tool: 'undo', status: 'ok', entryDocumentId: row.entryDocumentId });
      return itemOf({ ...row, undoneAt: now }, undefined);
    });
  } catch (error) {
    release();
    throw error;
  }
}

/** Deletes changes older than the 30 days (the daily cron, config/cron-tasks.ts). Answers the count. */
export async function purgeChanges(strapi: Core.Strapi, now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - CHANGE_RETENTION_DAYS * DAY);
  return ((await strapi.db.query(CHANGE).deleteMany({ where: { createdAt: { $lt: cutoff } } })) as { count: number }).count;
}

/** Deletes the changes of an entry that is itself deleted for good (req. 19: "deleted with the entry"). */
export async function deleteChangesOf(strapi: Core.Strapi, type: ChangeType, documentId: string): Promise<void> {
  await strapi.db.query(CHANGE).deleteMany({ where: { type, entryDocumentId: documentId } });
}
