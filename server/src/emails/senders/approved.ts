/**
 * `nokaru.approved` ("You're in"): sent once when an account goes from Pending to Member, however
 * that happens (the Content Manager's Roles field, `npm run user:approve`, the admin plugin). It's
 * a Document Service middleware on the user's update, so every path is covered, and it sends only
 * after the update commits. A marker on the profile (`approvedEmailSentAt`, private) is claimed
 * first, so a second approval, a retry or two approvals at once never send it twice. It greets by
 * name, so it goes only to a verified address (the admin plugin approves verified accounts only).
 */
import type { Core } from '@strapi/strapi';

import { APP_NAME } from '.';

const USER = 'plugin::end-users.user';
const PROFILE = 'plugin::end-users.profile';

/** Where "Open Nokaru" goes: the site, which links to the app (APP_URL to override). */
export const appUrl = () => process.env.APP_URL || 'https://nokaru.app';

type Context = { uid: string; action: string; params?: { documentId?: string; data?: Record<string, unknown> | null } };
type UserRow = { id: number; email: string; name?: string | null; emailVerified?: boolean | null; preferredLocale?: string | null; roles?: Array<{ name: string }> };

const LOCALE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
const localeOf = (l: unknown) => (typeof l === 'string' && l.length <= 16 && LOCALE.test(l) ? l : undefined);

const read = (strapi: Core.Strapi, documentId: string) =>
  strapi.db.query(USER).findOne({
    where: { documentId },
    select: ['id', 'email', 'name', 'emailVerified', 'preferredLocale'],
    populate: { roles: { select: ['name'] } },
  }) as Promise<UserRow | null>;

const isMember = (u: UserRow | null) => Boolean(u?.roles?.some((r) => r.name === 'Member'));

/** Claims the marker and sends, once. Logs a failure; never throws (the approval stands). */
export const sendApprovedOnce = async (strapi: Core.Strapi, user: UserRow): Promise<boolean> => {
  const claimed = (await strapi.db
    .query(PROFILE)
    .updateMany({ where: { user: { id: user.id }, approvedEmailSentAt: null }, data: { approvedEmailSentAt: new Date() } })) as { count: number };
  if (claimed.count === 0) return false;
  try {
    await strapi
      .plugin('email')
      .service('templates')
      .sendTemplate('nokaru.approved', user.email, { appName: APP_NAME, user: { name: user.name ?? '', email: user.email }, appUrl: appUrl() }, { locale: localeOf(user.preferredLocale) });
    return true;
  } catch (error) {
    strapi.log.error(`[emails] nokaru.approved could not be sent (${(error as Error)?.message})`);
    return false;
  }
};

export const approvedEmailMiddleware =
  (strapi: Core.Strapi) =>
  async (context: Context, next: () => Promise<unknown>): Promise<unknown> => {
    const documentId = context.params?.documentId;
    const data = context.params?.data;
    if (context.uid !== USER || context.action !== 'update' || !documentId || !data || !('roles' in data)) return next();
    const before = await read(strapi, documentId);
    const result = await next();
    if (!before || isMember(before) || !before.roles?.some((r) => r.name === 'Pending')) return result;
    const work = async () => {
      const after = await read(strapi, documentId);
      // It greets by name, so only to a verified address (an unverified one may not be the account holder's)
      if (after && isMember(after) && after.emailVerified === true) await sendApprovedOnce(strapi, after);
    };
    // Inside a transaction: after it commits, never on a rollback. Otherwise the update has
    // committed already, so it's sent before this returns
    if (strapi.db.inTransaction()) {
      await strapi.db.transaction(({ onCommit }: { onCommit(cb: () => void): void }) => {
        onCommit(() => {
          work().catch((error: unknown) => strapi.log.error(`[emails] approved check failed (${(error as Error)?.message})`));
        });
      });
    } else {
      await work().catch((error: unknown) => strapi.log.error(`[emails] approved check failed (${(error as Error)?.message})`));
    }
    return result;
  };
