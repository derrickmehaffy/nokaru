'use strict';

/**
 * SEC-046, once: sign-in sessions stored before src/auth/session-privacy.ts kept the client's IP
 * address. This nulls it on every row, and deletes the rows that have already expired (Better Auth
 * only deletes one when it is presented again).
 *
 * Strapi runs user migrations before the schema sync. Safe on a fresh database (no sessions table
 * yet: nothing to do) and safe to run again (no IP left, nothing expired: it changes nothing).
 */
const SESSION = 'plugin::end-users.session';

module.exports = {
  async up(knex, db) {
    let table = 'eu_sessions';
    try {
      table = db.metadata.get(SESSION).tableName || table;
    } catch {
      // Metadata not loaded (never at boot): the table name from the generated content type
    }
    if (!(await knex.schema.hasTable(table))) return;
    if (await knex.schema.hasColumn(table, 'ip_address')) {
      await knex(table).whereNotNull('ip_address').update({ ip_address: null });
    }
    if (await knex.schema.hasColumn(table, 'expires_at')) {
      await knex(table).where('expires_at', '<', new Date()).del();
    }
  },
  async down() {
    // Not reversible by design: the addresses are gone
  },
};
