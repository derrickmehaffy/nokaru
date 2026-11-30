import type { Core } from '@strapi/strapi';

const SESSION = 'plugin::end-users.session';
const BATCH = 500;

/**
 * Deletes the sign-in sessions that have expired (SEC-046), in batches of 500 so a large backlog
 * never makes one long statement. Better Auth deletes an expired session only when its token is
 * presented again, so a session on a lost or reset phone would otherwise stay in the database for
 * good. Returns how many were deleted.
 */
export async function purgeExpiredSessions(strapi: Core.Strapi, now = new Date()): Promise<number> {
  let total = 0;
  for (;;) {
    const rows = (await strapi.db.query(SESSION).findMany({
      where: { expiresAt: { $lt: now } },
      select: ['id'],
      limit: BATCH,
    })) as Array<{ id: number }>;
    if (rows.length === 0) return total;
    const { count } = (await strapi.db.query(SESSION).deleteMany({ where: { id: { $in: rows.map((r) => r.id) } } })) as { count: number };
    total += count;
    if (rows.length < BATCH) return total;
  }
}
