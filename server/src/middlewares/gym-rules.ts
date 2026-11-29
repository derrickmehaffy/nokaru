import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';

import { MAX_GYMS } from '../shared/schemas';

const GYM = 'api::gym.gym';

type Data = Record<string, unknown>;
type Ctx = {
  params: { id?: string };
  request: { method: string; body?: { data?: Data } };
  state: { user?: { documentId?: string } };
};

const refuse = (path: string, message: string, code: string): never => {
  throw new errors.ValidationError(message, { code, issues: [{ path: [path], message, code: 'custom' }] });
};

/**
 * Route middleware on gym create and update, after validate-input (what zod can't check per field):
 * - a `monthlyCost` needs a `currency`, on the row as it will be after the write;
 * - create: at most {@link MAX_GYMS} live gyms per owner (400 `too_many_gyms`).
 * Another user's gym on update is left to the controller, which answers 404.
 */
export default (_config: unknown, { strapi }: { strapi: Core.Strapi }) => {
  return async (ctx: Ctx, next: () => Promise<void>) => {
    const data = ctx.request.body?.data;
    const userDocumentId = ctx.state.user?.documentId;
    if (!data || typeof userDocumentId !== 'string') return next();
    const owner = { documentId: userDocumentId };

    if (ctx.request.method === 'POST') {
      if (data.monthlyCost !== null && data.monthlyCost !== undefined && !data.currency) {
        refuse('currency', 'A monthly cost needs a currency', 'currency_required');
      }
      const live = await strapi.db.query(GYM).count({ where: { owner, deletedAt: null } });
      if (live >= MAX_GYMS) refuse('clientId', `At most ${MAX_GYMS} gyms`, 'too_many_gyms');
      return next();
    }

    if (('monthlyCost' in data || 'currency' in data) && ctx.params.id) {
      const current = (await strapi.db.query(GYM).findOne({
        where: { documentId: ctx.params.id, owner },
        select: ['monthlyCost', 'currency'],
      })) as { monthlyCost: number | string | null; currency: string | null } | null;
      if (current) {
        const cost = 'monthlyCost' in data ? data.monthlyCost : current.monthlyCost;
        const currency = 'currency' in data ? data.currency : current.currency;
        if (cost !== null && cost !== undefined && !currency) refuse('currency', 'A monthly cost needs a currency', 'currency_required');
      }
    }
    return next();
  };
};
