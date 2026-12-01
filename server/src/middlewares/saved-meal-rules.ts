import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';

import { LEFTOVER_HOURS } from '../shared/schemas';

const SAVED = 'api::saved-meal.saved-meal';

type Data = Record<string, unknown>;
type Ctx = {
  request: { method: string; body?: { data?: Data } };
  state: { user?: { documentId?: string } };
};

const refuse = (path: string, message: string): never => {
  throw new errors.ValidationError('Invalid input', { code: 'leftover_only', issues: [{ path: [path], message, code: 'custom' }] });
};

/**
 * Route middleware on saved-meal create and update, after validate-input (meal-finetune.md §G):
 * - create, a leftover: `expiresAt` defaults to the server's time + 72 h and is lowered to it, and
 *   with `fromLeftover` naming one of the caller's own leftovers (live or used up) it is lowered to
 *   that one's, so a chain of "Save the rest" never outlives the first meal's offer. Any other
 *   `fromLeftover` is ignored, and nothing about it is read back;
 * - create, a usual: `expiresAt` or `fromLeftover` is 400 `leftover_only`;
 * - update: `kind`, `expiresAt` and `fromLeftover` are ignored (fixed at create, like `clientId`).
 * `fromLeftover` is never stored.
 */
export default (_config: unknown, { strapi }: { strapi: Core.Strapi }) => {
  return async (ctx: Ctx, next: () => Promise<void>) => {
    const data = ctx.request.body?.data;
    const userDocumentId = ctx.state.user?.documentId;
    if (!data || typeof userDocumentId !== 'string') return next();

    if (ctx.request.method !== 'POST') {
      delete data.kind;
      delete data.expiresAt;
      delete data.fromLeftover;
      return next();
    }

    const from = data.fromLeftover;
    delete data.fromLeftover;
    if (data.kind !== 'leftover') {
      if (data.expiresAt != null) refuse('expiresAt', 'Only a leftover expires');
      if (from !== undefined) refuse('fromLeftover', 'Only a leftover comes from a leftover');
      return next();
    }

    const latest = Date.now() + LEFTOVER_HOURS * 60 * 60 * 1000;
    let expires = typeof data.expiresAt === 'string' ? Math.min(Date.parse(data.expiresAt), latest) : latest;
    if (typeof from === 'string') {
      const original = (await strapi.db.query(SAVED).findOne({
        where: { documentId: from, kind: 'leftover', owner: { documentId: userDocumentId } },
        select: ['expiresAt'],
      })) as { expiresAt: string | null } | null;
      if (original?.expiresAt) expires = Math.min(expires, Date.parse(original.expiresAt));
    }
    data.expiresAt = new Date(expires).toISOString();
    return next();
  };
};
