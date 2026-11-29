import type { Core } from '@strapi/strapi';

import { isPerUser, type PerUserUid } from './per-user';

/**
 * Owner-scoped reads for the Claude connector's tools (spec §14, plan D6). Tool code reads data
 * only through these: `owner = user` is always applied, tombstones are always left out, only the
 * listed fields are selected, and pages are in keyset order (`orderBy`, then id). EU-019 asks the
 * end-users plugin for a supported `queryAs(auth)` that applies its "is the owner" condition
 * outside a Content API request; until then, this.
 */

export type Where = Record<string, unknown>;

/** Who is reading: the verified MCP grant (its user, and whether Health Connect rows are shared). */
export interface Reader {
  userId: number;
  includeHealthConnect: boolean;
}

/**
 * Health Connect rows are left out unless the grant shares them (SEC-031), for every type whose
 * `source` can be `health_connect`: applied here, so no tool can forget it.
 */
const healthConnect = (strapi: Core.Strapi, uid: string, reader: Reader): Where => {
  if (reader.includeHealthConnect) return {};
  const source = strapi.contentType(uid as never)?.attributes?.source as { enum?: string[] } | undefined;
  return source?.enum?.includes('health_connect') ? { source: { $ne: 'health_connect' } } : {};
};

export interface ListOptions {
  fields: string[];
  /** Extra conditions (never `owner` or `deletedAt`: those are fixed here). */
  where?: Where;
  /** A sortable field, ascending; ties broken by id. Default: id. */
  orderBy?: string;
  /** At most this many rows (1–500). */
  limit: number;
  /** The keyset position after which to continue (from a previous page's `next`). */
  after?: { value: unknown; id: number } | null;
}

export interface Page<T> {
  rows: T[];
  /** The position to pass as `after` for the next page, or null when this was the last. */
  next: { value: unknown; id: number } | null;
}

const assertUid = (uid: string): PerUserUid => {
  if (!isPerUser(uid)) throw new Error(`owned: ${uid} is not a per-user type`);
  return uid;
};

const assertWhere = (where: Where | undefined) => {
  for (const key of Object.keys(where ?? {})) {
    if (key === 'owner' || key === 'deletedAt' || key === 'source' || key === '$or' || key === '$not') throw new Error(`owned: ${key} cannot be set by a caller`);
  }
};

const fieldsOf = (fields: string[], orderBy: string) => [...new Set(['id', orderBy, ...fields])].filter((f) => f !== 'owner');

export async function listOwned<T extends Record<string, unknown>>(strapi: Core.Strapi, uid: string, reader: Reader, opts: ListOptions): Promise<Page<T>> {
  assertUid(uid);
  assertWhere(opts.where);
  const orderBy = opts.orderBy ?? 'id';
  const limit = Math.min(500, Math.max(1, Math.floor(opts.limit)));
  const after = opts.after
    ? orderBy === 'id'
      ? { id: { $gt: opts.after.id } }
      : { $or: [{ [orderBy]: { $gt: opts.after.value } }, { [orderBy]: opts.after.value, id: { $gt: opts.after.id } }] }
    : {};
  const rows = (await strapi.db.query(uid).findMany({
    select: fieldsOf(opts.fields, orderBy),
    where: { $and: [{ owner: { id: reader.userId } }, { deletedAt: null }, healthConnect(strapi, uid, reader), opts.where ?? {}, after] },
    orderBy: orderBy === 'id' ? [{ id: 'asc' }] : [{ [orderBy]: 'asc' }, { id: 'asc' }],
    limit: limit + 1,
  })) as T[];
  const more = rows.length > limit;
  const page = more ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1] as T | undefined;
  return { rows: page, next: more && last ? { value: last[orderBy], id: last.id as number } : null };
}

export async function getOwned<T extends Record<string, unknown>>(strapi: Core.Strapi, uid: string, reader: Reader, documentId: string, fields: string[]): Promise<T | null> {
  assertUid(uid);
  return (await strapi.db.query(uid).findOne({
    select: fieldsOf(fields, 'id'),
    where: { $and: [{ owner: { id: reader.userId } }, { deletedAt: null }, healthConnect(strapi, uid, reader), { documentId }] },
  })) as T | null;
}
