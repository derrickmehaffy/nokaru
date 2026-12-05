import type { Core } from '@strapi/strapi';

import { sweepExpiredLeftovers } from '../lib/leftovers';

type Ctx = { state: { user?: { documentId?: string } } };

/**
 * Route middleware on the owner's saved-meal reads (list and one): their expired leftovers are
 * tombstoned first (meal-finetune.md §G), so a pull never returns a live expired leftover and
 * carries the tombstone instead. Only the caller's rows; the daily job sweeps everyone's.
 */
export default (_config: unknown, { strapi }: { strapi: Core.Strapi }) => {
  return async (ctx: Ctx, next: () => Promise<void>) => {
    const documentId = ctx.state.user?.documentId;
    if (typeof documentId === 'string') {
      const owner = (await strapi.db.query('plugin::end-users.user').findOne({ where: { documentId }, select: ['id'] })) as { id: number } | null;
      if (owner) await sweepExpiredLeftovers(strapi, owner.id);
    }
    return next();
  };
};
