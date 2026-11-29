import type { Core } from '@strapi/strapi';

/**
 * Route middleware on per-user create and update: a client never chooses an owner. `owner` (and the
 * server-owned estimate fields) are dropped from `data` before validation, so a spoofed owner is
 * ignored rather than refused. The owner is set on create by the document middleware
 * (document/owner.ts) and the end-users "is the owner" condition.
 */
const SERVER_OWNED = ['owner', 'estimateStatus', 'estimateError', 'notes'] as const;

export default (_config: unknown, _ctx: { strapi: Core.Strapi }) => {
  return async (ctx: { request: { body?: { data?: Record<string, unknown> } } }, next: () => Promise<void>) => {
    const data = ctx.request.body?.data;
    if (data && typeof data === 'object') {
      for (const key of SERVER_OWNED) delete data[key];
    }
    await next();
  };
};
