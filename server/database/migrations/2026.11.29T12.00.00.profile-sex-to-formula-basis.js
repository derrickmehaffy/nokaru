'use strict';

/**
 * Renames the profile's `sex` column to `formula_basis` (attribute `formulaBasis`), keeping every
 * value: the values (male, female) are the same, and `average` is new.
 *
 * Strapi runs user migrations before the schema sync, so the column is renamed in place and the
 * sync then finds it already matching: the old column is never dropped with its data. Safe to run
 * twice and on a fresh database: `renameColumn` does nothing (and logs it) when `sex` is missing
 * or `formula_basis` already exists. The content manager's stored field layout is renamed too.
 */
const PROFILE = 'plugin::end-users.profile';

module.exports = {
  async up(knex, db) {
    let table = 'eu_profiles';
    try {
      table = db.metadata.get(PROFILE).tableName || table;
    } catch {
      // Metadata not loaded (never at boot): the table name from the content type
    }
    await db.schema.renameColumn(knex, { table, from: 'sex', to: 'formula_basis' });
    await db.schema.applyAttributeRenames(knex, { renames: { [PROFILE]: { sex: 'formulaBasis' } } });
  },
  async down() {
    // Not reversible by design: `average` has no `sex` value
  },
};
