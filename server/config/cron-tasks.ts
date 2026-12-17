import type { Core } from '@strapi/strapi';

import { purgeTombstones } from '../src/lib/account-data';
import { sweepGymCutoff } from '../src/lib/mcp-one-connector';
import { halveTwoDumbbellWeights } from '../src/lib/dumbbell-halving';
import { sweepExpiredLeftovers } from '../src/lib/leftovers';
import { purgeChanges } from '../src/lib/mcp-changes';
import { purgeLive } from '../src/lib/mcp-live';
import { purgeExpiredSessions } from '../src/lib/session-purge';
import { purgeRateLimits } from '../src/lib/rate-limit-purge';
import { purgeAttempts } from '../src/lib/shared-attempts';

/**
 * Daily jobs (config/server.ts `cron`). Times are UTC.
 * - purgeTombstones: rows tombstoned more than 90 days ago are deleted for good (SEC-016;
 *   docs/contracts/sync.md, "Tombstones are kept 90 days").
 * - purgeClaudeChanges: Claude's change log (the before-snapshots) is kept 30 days (M7b,
 *   mcp-write.md requirement 19); live gym commands 7 days, and a snapshot not updated for 7 days
 *   goes too (mcp-live-gym.md §3).
 * - purgeExpiredSessions: expired sign-in sessions are deleted (SEC-046). Better Auth deletes one
 *   only when it is presented again, so an abandoned one would stay for good.
 * - purgeAttempts: counted attempts and step-ups past their window (SEC-064, lib/shared-attempts.ts).
 * - purgeRateLimits: Better Auth's sign-in rate-limit rows (keyed on the client IP) past the longest
 *   window, hourly (SEC-065, lib/rate-limit-purge.ts).
 * - sweepGymCutoff: past the gym connector's cutoff, its grants are ended with a `cutoff` history row
 *   (mcp-one-connector.md §7); a token check ends one on its own too.
 * - halveTwoDumbbellWeights: 1.9.1's one-time halving of two-dumbbell sets logged as a total
 *   (lib/dumbbell-halving.ts), hourly in case the server booted before its cutoff; a no-op once done.
 * - sweepExpiredLeftovers: every owner's expired leftovers are tombstoned (meal-finetune.md §G);
 *   each owner's reads sweep their own as well.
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
  // 1.9.1: the one-time dumbbell halving, if the server booted before its cutoff (a no-op once done)
  halveTwoDumbbellWeights: {
    task: async ({ strapi }: { strapi: Core.Strapi }) => {
      await halveTwoDumbbellWeights(strapi);
    },
    options: { rule: '41 * * * *', tz: 'UTC' },
  },
  sweepGymCutoff: {
    task: async ({ strapi }: { strapi: Core.Strapi }) => {
      const ended = await sweepGymCutoff(strapi);
      if (ended > 0) strapi.log.info(`[cron] ended ${ended} gym-connector grants at the cutoff`);
    },
    options: { rule: '23 3 * * *', tz: 'UTC' },
  },
  purgeClaudeChanges: {
    task: async ({ strapi }: { strapi: Core.Strapi }) => {
      const count = await purgeChanges(strapi);
      strapi.log.info(`[cron] purged ${count} Claude changes older than 30 days`);
      const live = await purgeLive(strapi);
      strapi.log.info(`[cron] purged ${live.commands} live gym commands and ${live.sessions} snapshots older than 7 days`);
    },
    options: { rule: '47 3 * * *', tz: 'UTC' },
  },
  purgeExpiredSessions: {
    task: async ({ strapi }: { strapi: Core.Strapi }) => {
      const count = await purgeExpiredSessions(strapi);
      strapi.log.info(`[cron] purged ${count} expired sessions`);
    },
    options: { rule: '27 3 * * *', tz: 'UTC' },
  },
  purgeAttempts: {
    task: async ({ strapi }: { strapi: Core.Strapi }) => {
      const count = await purgeAttempts(strapi);
      strapi.log.info(`[cron] purged ${count} expired attempts`);
    },
    options: { rule: '7 * * * *', tz: 'UTC' },
  },
  purgeRateLimits: {
    task: async ({ strapi }: { strapi: Core.Strapi }) => {
      const count = await purgeRateLimits(strapi);
      strapi.log.info(`[cron] purged ${count} expired sign-in rate-limit rows`);
    },
    options: { rule: '17 * * * *', tz: 'UTC' },
  },
  sweepExpiredLeftovers: {
    task: async ({ strapi }: { strapi: Core.Strapi }) => {
      const count = await sweepExpiredLeftovers(strapi);
      strapi.log.info(`[cron] tombstoned ${count} expired leftovers`);
    },
    options: { rule: '37 3 * * *', tz: 'UTC' },
  },
};
