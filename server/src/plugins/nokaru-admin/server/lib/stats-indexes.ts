import type { Core } from '@strapi/strapi';

/**
 * The indexes the Stats page reads by, on the end-users plugin's tables (whose schemas aren't the
 * app's to change): sign-ups by `created_at`, weekly actives by session `updated_at`.
 *
 * Created at **bootstrap**, after the schema sync, so a fresh database gets them on its first start.
 * The migration (database/migrations/2026.11.30T12.00.00.admin-stats-indexes.js) runs before the sync
 * and is then marked as done, so on a fresh database it found no tables and never ran again.
 * `IF NOT EXISTS`, fixed names, identifier bindings: safe on every start.
 */
export const STATS_INDEXES = [
  { uid: 'plugin::end-users.user', column: 'created_at', name: 'eu_users_created_at_idx' },
  { uid: 'plugin::end-users.session', column: 'updated_at', name: 'eu_sessions_updated_at_idx' },
] as const;

export async function ensureStatsIndexes(strapi: Core.Strapi): Promise<void> {
  const knex = strapi.db.connection;
  for (const { uid, column, name } of STATS_INDEXES) {
    const table = strapi.db.metadata.get(uid).tableName;
    if (!(await knex.schema.hasTable(table)) || !(await knex.schema.hasColumn(table, column))) continue;
    await knex.raw('CREATE INDEX IF NOT EXISTS ?? ON ?? (??)', [name, table, column]);
  }
}
