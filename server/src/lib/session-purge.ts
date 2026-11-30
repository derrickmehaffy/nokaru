import type { Core } from '@strapi/strapi';

/**
 * Deletes the sign-in sessions that have expired (SEC-046). Better Auth removes an expired session
 * only when its token is presented again, so a session on a lost or reset phone would otherwise stay
 * in the database for good. Returns how many were deleted.
 */
export async function purgeExpiredSessions(strapi: Core.Strapi, now = new Date()): Promise<number> {
  const { count } = (await strapi.db.query('plugin::end-users.session').deleteMany({
    where: { expiresAt: { $lt: now } },
  })) as { count: number };
  return count;
}
