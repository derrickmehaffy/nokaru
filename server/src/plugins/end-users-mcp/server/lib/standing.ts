import type { Core } from '@strapi/strapi';

/** A ban is in force when `banned` is set and `banExpires` is unset or still ahead (end-users' rule). */
export function banActive(user: { banned?: unknown; banExpires?: unknown }, now = Date.now()): boolean {
  if (!user.banned) return false;
  if (user.banExpires === null || user.banExpires === undefined || user.banExpires === '') return true;
  const endsAt = new Date(user.banExpires as string).getTime();
  return Number.isNaN(endsAt) || endsAt > now;
}

/**
 * Whether the user may use MCP access right now: not banned, and holding one of the allowed roles.
 * Checked on every token verify and every refresh (SEC-021), so a demotion or a ban takes effect
 * on the next call.
 */
export async function inGoodStanding(strapi: Core.Strapi, userDocumentId: string, allowedRoles: string[], now = Date.now()): Promise<boolean> {
  const user = (await strapi.db.query('plugin::end-users.user').findOne({ where: { documentId: userDocumentId }, select: ['banned', 'banExpires'] })) as { banned?: unknown; banExpires?: unknown } | null;
  if (!user || banActive(user, now)) return false;
  const roles = (await strapi.plugin('end-users').service('role').getForUser(userDocumentId)) as Array<{ name: string }>;
  return roles.some((r) => allowedRoles.includes(r.name));
}
