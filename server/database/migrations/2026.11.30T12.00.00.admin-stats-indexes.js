'use strict';

/**
 * The indexes the Nokaru Stats page (admin plugin N3) reads by: the end-users plugin's tables, whose
 * schemas aren't the app's to change. Each query there is one window on a date column:
 * - eu_users(created_at): sign-ups per week;
 * - eu_sessions(updated_at): weekly active users.
 * The app's own types declare theirs (meal_entries and weight_entries on local_date, ai_usages on
 * local_date and month).
 *
 * Strapi runs user migrations before the schema sync, so on a fresh database the tables don't exist
 * yet: nothing is done, and the next start adds the indexes. Safe to run again (IF NOT EXISTS).
 */
const INDEXES = [
  { uid: 'plugin::end-users.user', table: 'eu_users', column: 'created_at', name: 'eu_users_created_at_idx' },
  { uid: 'plugin::end-users.session', table: 'eu_sessions', column: 'updated_at', name: 'eu_sessions_updated_at_idx' },
];

module.exports = {
  async up(knex, db) {
    for (const { uid, table: fallback, column, name } of INDEXES) {
      let table = fallback;
      try {
        table = db.metadata.get(uid).tableName || table;
      } catch {
        // Metadata not loaded: the table name the plugin generates
      }
      if (!(await knex.schema.hasTable(table)) || !(await knex.schema.hasColumn(table, column))) continue;
      await knex.raw('CREATE INDEX IF NOT EXISTS ?? ON ?? (??)', [name, table, column]);
    }
  },
  async down() {
    // Kept: an index only speeds reads up
  },
};
