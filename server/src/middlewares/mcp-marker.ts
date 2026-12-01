import type { Core } from '@strapi/strapi';

import { isMarked } from '../lib/mcp-marker';

/**
 * Route middleware on the app's update of a marked type (meal entries, weight entries, days off),
 * after validate-input: the app's edit is now the latest, so `lastEditedBy` is cleared. `addedBy`,
 * `byClient`, the change log and the audit stay (mcp-write.md requirement 18). A client never sets
 * the marker itself: strip-owner drops it from every create and update.
 */
export default (config: { uid?: string } | undefined, _ctx: { strapi: Core.Strapi }) => {
  const marked = isMarked(config?.uid);
  return async (ctx: { request: { method: string; body?: { data?: Record<string, unknown> } } }, next: () => Promise<void>) => {
    const data = ctx.request.body?.data;
    if (marked && ctx.request.method !== 'POST' && data && typeof data === 'object') data.lastEditedBy = null;
    await next();
  };
};
