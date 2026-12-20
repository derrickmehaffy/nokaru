import type { Core } from '@strapi/strapi';

import { TOMBSTONE_RETENTION_DAYS } from '../shared/sync';
import { LIVE_UIDS } from './mcp-areas';
import { PER_USER_UIDS } from './per-user';

export { TOMBSTONE_RETENTION_DAYS };

/**
 * What an end user owns, and how it goes when the account is deleted (SEC-016):
 * - every per-user type, the meal thumbnails and Claude's change log (`mcp-change`, M7b):
 *   **hard-deleted**, tombstones included;
 * - the AI usage ledger: **kept, anonymised** (owner link and clientId removed), because the
 *   month's budget is the sum of its costs;
 * - the profile and the sign-in rows are the end-users plugin's (deleted with the user);
 * - the Claude connector's grants, codes and tokens: hard-deleted; its audit rows: kept, anonymised;
 * - the food profile (food-profile.md §8.5): hard-deleted (export is a later, app-side item);
 * - live gym logging's snapshot and commands (mcp-live-gym.md §9): hard-deleted. They're transient,
 *   so they're in no export.
 * - the export's own records (export.md §1, counts only): hard-deleted.
 */
export const OWNED_UIDS = [...PER_USER_UIDS, 'api::meal-photo.meal-photo', 'api::mcp-change.mcp-change', 'api::mcp-confirm.mcp-confirm', 'api::food-profile.food-profile', 'api::data-export.data-export', ...LIVE_UIDS] as const;
const USAGE = 'api::ai-usage.ai-usage';
const FOOD_PROFILE = 'api::food-profile.food-profile';

type Knex = Core.Strapi['db']['connection'];
type OwnerLink = { joinTable: { name: string; joinColumn: { name: string }; inverseJoinColumn: { name: string } } };

/** The table, and the owner join table with its two columns, of a type with an `owner` relation. */
const ownerLink = (strapi: Core.Strapi, uid: string) => {
  const meta = strapi.db.metadata.get(uid);
  const { joinTable } = meta.attributes.owner as unknown as OwnerLink;
  return { table: meta.tableName, link: joinTable.name, row: joinTable.joinColumn.name, owner: joinTable.inverseJoinColumn.name };
};

/** The ids of `uid` rows owned by `userId` (a subquery on the owner join table). */
const ownedIds = (knex: Knex, strapi: Core.Strapi, uid: string, userId: number) => {
  const { link, row, owner } = ownerLink(strapi, uid);
  return knex.select(row).from(link).where(owner, userId);
};

/**
 * Deletes and anonymises everything `userId` owns, inside `trx`. Answers what it did, per type.
 * One DELETE per type (the owner join rows go by their ON DELETE CASCADE foreign key, and are
 * deleted explicitly too, for a database where that is off).
 */
export async function deleteAccountData(strapi: Core.Strapi, userId: number, trx: Knex): Promise<Record<string, number>> {
  const done: Record<string, number> = {};
  for (const uid of OWNED_UIDS) {
    const { table, link, owner } = ownerLink(strapi, uid);
    const ids = (await ownedIds(trx, strapi, uid, userId)) as Array<Record<string, number>>;
    const idList = ids.map((r) => Object.values(r)[0]);
    if (idList.length === 0) {
      done[uid] = 0;
      continue;
    }
    await trx(link).where(owner, userId).delete();
    done[uid] = await trx(table).whereIn('id', idList).delete();
  }

  // The food profile also goes by its ownerId column (Security on #673, required before the feature
  // is on): a row whose owner link is missing is still the user's, and none may survive (§8.5)
  const profile = strapi.db.metadata.get(FOOD_PROFILE);
  const ownerColumn = (profile.attributes.ownerId as unknown as { columnName?: string }).columnName ?? 'owner_id';
  done[FOOD_PROFILE] = (done[FOOD_PROFILE] ?? 0) + (await trx(profile.tableName).where(ownerColumn, userId).delete());

  // The ledger: keep the costs (the budget), drop who made them
  const usage = ownerLink(strapi, USAGE);
  const usageIds = ((await ownedIds(trx, strapi, USAGE, userId)) as Array<Record<string, number>>).map((r) => Object.values(r)[0]);
  if (usageIds.length > 0) {
    await trx(usage.table).whereIn('id', usageIds).update({ client_id: null });
    await trx(usage.link).where(usage.owner, userId).delete();
  }
  done[USAGE] = usageIds.length;

  // The Claude connector: grants, codes, tokens and families deleted; audit rows anonymised
  const mcp = await strapi.plugin('end-users-mcp').service('maintenance').deleteUser(userId, trx);
  for (const [key, value] of Object.entries(mcp as Record<string, number>)) done[`mcp.${key}`] = value;
  return done;
}

/**
 * Hard-deletes every per-user row tombstoned more than {@link TOMBSTONE_RETENTION_DAYS} days
 * before `now` (the daily cron, config/cron-tasks.ts). Answers the count per type.
 */
export async function purgeTombstones(strapi: Core.Strapi, now = new Date()): Promise<Record<string, number>> {
  const cutoff = new Date(now.getTime() - TOMBSTONE_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  const done: Record<string, number> = {};
  await strapi.db.transaction(async ({ trx }: { trx: Knex }) => {
    for (const uid of PER_USER_UIDS) {
      const { table, link, row } = ownerLink(strapi, uid);
      const old = trx(table).select('id').whereNotNull('deleted_at').where('deleted_at', '<', cutoff);
      await trx(link).whereIn(row, old.clone()).delete();
      done[uid] = await trx(table).whereNotNull('deleted_at').where('deleted_at', '<', cutoff).delete();
    }
  });
  return done;
}
