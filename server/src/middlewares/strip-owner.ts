import type { Core } from '@strapi/strapi';

/**
 * Route middleware on per-user create and update, first in the chain: drops what a client never
 * sets, so it is ignored rather than refused (a refusal would tell a caller whether a value exists).
 * - always: `owner` and the server-owned estimate fields;
 * - on update: `clientId` too. It is fixed at create (idempotency depends on it), and changing it to
 *   another user's value would otherwise answer differently from a free one.
 * The owner is set on create by document/owner.ts and the end-users "is the owner" condition
 * (EU-013 in docs/end-users-feedback.md).
 */
const SERVER_OWNED = ['owner', 'estimateStatus', 'estimateError', 'notes', 'hasPhoto', 'estimateExact'] as const;
const FIXED_AFTER_CREATE = ['clientId'] as const;

export default (_config: unknown, _ctx: { strapi: Core.Strapi }) => {
  return async (
    ctx: { request: { method: string; body?: { data?: Record<string, unknown> } } },
    next: () => Promise<void>
  ) => {
    const data = ctx.request.body?.data;
    if (data && typeof data === 'object') {
      for (const key of SERVER_OWNED) delete data[key];
      if (ctx.request.method !== 'POST') for (const key of FIXED_AFTER_CREATE) delete data[key];
    }
    await next();
  };
};
