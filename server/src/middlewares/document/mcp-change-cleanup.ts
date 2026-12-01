import type { Core } from '@strapi/strapi';

import { CHANGE_TYPE } from '../../lib/mcp-write';
import { deleteChangesOf } from '../../lib/mcp-changes';
import { isMarked } from '../../lib/mcp-marker';

type Context = { uid: string; action: string; params: { documentId?: string } };

/**
 * Document Service middleware: when a meal, weigh-in or day off is deleted for good (the admin, or
 * any other Document Service delete), its changes in Claude's change log go with it (M7b,
 * mcp-write.md requirement 19). A tombstone keeps them. The tombstone purge (90 days) never meets a
 * change, which the log keeps only 30 days; the account's go with the account (lib/account-data.ts).
 */
export const mcpChangeCleanupMiddleware =
  (strapi: Core.Strapi) =>
  async (context: Context, next: () => Promise<unknown>): Promise<unknown> => {
    const { uid, action, params } = context;
    if (action !== 'delete' || !isMarked(uid) || !params.documentId) return next();
    const result = await next();
    await deleteChangesOf(strapi, CHANGE_TYPE[uid], params.documentId);
    return result;
  };
