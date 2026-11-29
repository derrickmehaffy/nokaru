import type { Core } from '@strapi/strapi';

import { deleteAccountData } from '../../lib/account-data';

const USER = 'plugin::end-users.user';

type Context = { uid: string; action: string; params: { documentId?: string } };

/**
 * Document Service middleware (SEC-016): deleting an end user deletes everything they own, in the
 * same transaction as the user. Every way a user is deleted goes through the Document Service: the
 * admin's content manager, the end-users plugin's user service and controller, and Better Auth's
 * adapter (its user writes are Document Service writes). See src/lib/account-data.ts for what is
 * deleted and what is anonymised.
 */
export const accountDeleteMiddleware =
  (strapi: Core.Strapi) =>
  async (context: Context, next: () => Promise<unknown>): Promise<unknown> => {
    if (context.uid !== USER || context.action !== 'delete' || !context.params.documentId) return next();
    const user = (await strapi.db.query(USER).findOne({ where: { documentId: context.params.documentId }, select: ['id'] })) as { id: number } | null;
    if (!user) return next();

    return strapi.db.transaction(async ({ trx }: { trx: Core.Strapi['db']['connection'] }) => {
      const done = await deleteAccountData(strapi, user.id, trx);
      const result = await next();
      const total = Object.values(done).reduce((a, b) => a + b, 0);
      strapi.log.info(`[account] deleted a user and ${total} owned rows (ledger rows anonymised)`);
      return result;
    });
  };
