import type { Core } from '@strapi/strapi';

import { inGoodStanding } from '../lib/standing';
import { pluginConfig } from '../routes';

const USER = 'plugin::end-users.user';

type DocCtx = { uid: string; action: string; params?: { documentId?: string; data?: Record<string, unknown> | null } };

/**
 * A Document Service middleware: when a user's roles or ban change and they are no longer allowed
 * to use MCP access (banned, or no allowed role), every grant and token of theirs is revoked
 * (SEC-021). Verify and refresh check the same rule on every call; this makes the revocation
 * durable, so lifting a ban doesn't bring old tokens back.
 */
export const revokeOnStanding =
  (strapi: Core.Strapi) =>
  async (ctx: DocCtx, next: () => Promise<unknown>) => {
    const data = ctx.params?.data;
    if (ctx.uid !== USER || ctx.action !== 'update' || !data || !ctx.params?.documentId) return next();
    if (!('roles' in data) && !('banned' in data) && !('banExpires' in data)) return next();
    const result = await next();
    const documentId = ctx.params.documentId;
    if (!(await inGoodStanding(strapi, documentId, pluginConfig().allowedRoles))) {
      const user = await strapi.db.query(USER).findOne({ where: { documentId }, select: ['id'] });
      if (user) await strapi.plugin('end-users-mcp').service('oauth').revokeUser(user.id);
    }
    return result;
  };
