import type { Core } from '@strapi/strapi';

export type AppRole = 'Pending' | 'Member';

/**
 * Gives the end user with `email` exactly the role `role` (by default Member), through the end-users
 * user service, as the admin's Roles field would. Returns what the user had and has now.
 * Throws when there is no such user or role.
 */
export async function approveUser(
  strapi: Core.Strapi,
  email: string,
  role: AppRole = 'Member'
): Promise<{ documentId: string; email: string; before: string[]; after: string[] }> {
  const address = email.trim().toLowerCase();
  const user = (await strapi.db
    .query('plugin::end-users.user')
    .findOne({ where: { email: address }, select: ['documentId', 'email'] })) as { documentId: string; email: string } | null;
  if (!user) throw new Error(`No end user with the email ${address}`);

  return approveUserById(strapi, user.documentId, role).then((r) => ({ ...r, email: user.email }));
}

/**
 * Gives the end user `documentId` exactly the role `role`, through the end-users user service (as
 * the admin's Roles field would). Returns what the user had and has now. Throws when there is no
 * such role. Used by the CLI and the Nokaru admin plugin.
 */
export async function approveUserById(
  strapi: Core.Strapi,
  documentId: string,
  role: AppRole = 'Member'
): Promise<{ documentId: string; before: string[]; after: string[] }> {
  const target = (await strapi.db
    .query('plugin::end-users.role')
    .findOne({ where: { name: role }, select: ['documentId'] })) as { documentId: string } | null;
  if (!target) throw new Error(`No role named ${role}`);

  const roles = strapi.plugin('end-users').service('role');
  const names = async () => ((await roles.getForUser(documentId)) as Array<{ name: string }>).map((r) => r.name).sort();
  const before = await names();
  await strapi
    .plugin('end-users')
    .service('user')
    .update(documentId, { data: { roles: { set: [{ documentId: target.documentId }] } } });
  return { documentId, before, after: await names() };
}

/** The CLI's arguments, and whether it may run: never in production without --force. */
export function parseApproveArgs(
  argv: string[],
  env: NodeJS.ProcessEnv
): { ok: true; email: string; role: AppRole } | { ok: false; message: string } {
  const args = [...argv];
  const force = args.includes('--force');
  const roleAt = args.indexOf('--role');
  const role = roleAt >= 0 ? args[roleAt + 1] : 'Member';
  const email = args.find((a, i) => !a.startsWith('--') && (roleAt < 0 || i !== roleAt + 1));
  if (!email) return { ok: false, message: 'Usage: npm run user:approve -- <email> [--role Member|Pending] [--force]' };
  if (role !== 'Member' && role !== 'Pending') return { ok: false, message: `Unknown role ${role}: use Member or Pending` };
  if (env.NODE_ENV === 'production' && !force) {
    return { ok: false, message: 'Refusing to change a user in production without --force (or use the admin: Content Manager > End users).' };
  }
  return { ok: true, email, role };
}
