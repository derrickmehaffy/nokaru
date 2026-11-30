import type { Core } from '@strapi/strapi';

import { ADMIN_ACTIONS } from './actions';
import auditEntry from './content-types/audit-entry/schema.json';
import signupsController from './controllers/signups';
import routes from './routes';
import audit from './services/audit';
import signups from './services/signups';

/**
 * `nokaru-admin`: the "Nokaru" admin area for running the service (plan:
 * docs/superpowers/plans/2026-11-30-nokaru-admin-plugin.md). N1, the server foundation: the
 * permission actions, the audit log and sign-up approval. The admin UI comes in N2.
 */
export default {
  contentTypes: { 'audit-entry': { schema: auditEntry } },
  controllers: { signups: signupsController },
  services: { audit, signups },
  routes,
  async bootstrap({ strapi }: { strapi: Core.Strapi }) {
    await strapi.service('admin::permission').actionProvider.registerMany(ADMIN_ACTIONS);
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
