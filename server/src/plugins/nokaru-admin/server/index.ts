import type { Core } from '@strapi/strapi';

import { ADMIN_ACTIONS } from './actions';
import auditEntry from './content-types/audit-entry/schema.json';
import accountsController from './controllers/accounts';
import noticesController from './controllers/notices';
import signupsController from './controllers/signups';
import statsController from './controllers/stats';
import { errorCounter } from './lib/error-counter';
import { ensureStatsIndexes } from './lib/stats-indexes';
import routes from './routes';
import accounts from './services/accounts';
import audit from './services/audit';
import notices from './services/notices';
import signups from './services/signups';
import stats from './services/stats';

/**
 * `nokaru-admin`: the "Nokaru" admin area for running the service (plan:
 * docs/superpowers/plans/2026-11-30-nokaru-admin-plugin.md). N1, the server foundation: the
 * permission actions, the audit log and sign-up approval. The admin UI comes in N2.
 */
export default {
  contentTypes: { 'audit-entry': { schema: auditEntry } },
  controllers: { accounts: accountsController, notices: noticesController, signups: signupsController, stats: statsController },
  services: { accounts, audit, notices, signups, stats },
  routes,
  register({ strapi }: { strapi: Core.Strapi }) {
    // Server errors since boot, by status and route pattern, for the Stats page (N3)
    strapi.server.use(errorCounter() as never);
  },
  async bootstrap({ strapi }: { strapi: Core.Strapi }) {
    await strapi.service('admin::permission').actionProvider.registerMany(ADMIN_ACTIONS);
    // The Stats page's indexes on end-users' tables, after the schema sync (a fresh database too)
    await ensureStatsIndexes(strapi);
    // Audit rows older than a year go, daily
    strapi.cron.add({
      nokaruAdminAuditPurge: {
        task: async () => {
          const n = await strapi.plugin('nokaru-admin').service('audit').purge();
          if (n > 0) strapi.log.info(`[nokaru-admin] purged ${n} audit rows older than a year`);
        },
        options: { rule: '30 3 * * *' },
      },
    });
  },
};
