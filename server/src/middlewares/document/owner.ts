import type { Core } from '@strapi/strapi';

import { isPerUser } from '../../lib/per-user';

type Params = { data?: Record<string, unknown> };
type Context = { uid: string; action: string; params: Params };

/** The signed-in end user of the request being served, if any. */
export const requestUser = (strapi: Core.Strapi): { documentId: string } | undefined => {
  const user = strapi.requestContext.get()?.state?.user as { documentId?: unknown } | undefined;
  return typeof user?.documentId === 'string' && user.documentId !== '' ? { documentId: user.documentId } : undefined;
};

/**
 * Document Service middleware for the per-user types:
 * - create: `owner` is the signed-in end user of the request (whatever the data said);
 * - update: `owner` is removed from the data, so an entry never changes hands.
 * Writes outside a request (seeds, the admin) are left alone.
 */
export const ownerMiddleware =
  (strapi: Core.Strapi) =>
  async (context: Context, next: () => Promise<unknown>): Promise<unknown> => {
    if (!isPerUser(context.uid)) return next();

    const data = context.params.data;
    if (context.action === 'create' && data) {
      const user = requestUser(strapi);
      if (user) data.owner = { set: [{ documentId: user.documentId }] };
    }
    if (context.action === 'update' && data) {
      delete data.owner;
    }
    return next();
  };
