import type { Core } from '@strapi/strapi';

import { purgeTombstones } from '../src/lib/account-data';

/**
 * Daily jobs (config/server.ts `cron`). Times are UTC.
 * - purgeTombstones: rows tombstoned more than 90 days ago are deleted for good (SEC-016;
 *   docs/contracts/sync.md, "Tombstones are kept 90 days").
 */
export default {
  purgeTombstones: {
    task: async ({ strapi }: { strapi: Core.Strapi }) => {
      const done = await purgeTombstones(strapi);
      const total = Object.values(done).reduce((a, b) => a + b, 0);
      strapi.log.info(`[cron] purged ${total} tombstones older than 90 days`);
    },
    options: { rule: '17 3 * * *', tz: 'UTC' },
  },
};
