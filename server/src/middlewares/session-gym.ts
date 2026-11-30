import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';

const GYM = 'api::gym.gym';
const SESSION = 'api::workout-session.workout-session';

type Ctx = {
  params: { id?: string };
  request: { method: string; body?: { data?: Record<string, unknown> } };
  state: { user?: { documentId?: string } };
};

/**
 * Route middleware on workout-session create and update, after validate-input: a `gymId` that is
 * set must name a gym **the same user owns**. Another user's gym, an unknown id or a clientId is
 * 400 `gym_not_found`. `null`, or leaving it out, is always fine.
 *
 * Two cases stay accepted so offline sync never loses a workout (the app drops an op the server
 * refuses with a 400):
 * - the user's own gym that has since been deleted (tombstoned): a session logged offline at it,
 *   synced after another device deleted the gym;
 * - on update, the `gymId` the session already has, even if that gym is gone (purged after 90 days).
 */
export default (_config: unknown, { strapi }: { strapi: Core.Strapi }) => {
  return async (ctx: Ctx, next: () => Promise<void>) => {
    const data = ctx.request.body?.data;
    const userDocumentId = ctx.state.user?.documentId;
    if (!data || !('gymId' in data) || data.gymId === null || data.gymId === undefined || typeof userDocumentId !== 'string') return next();
    const owner = { documentId: userDocumentId };

    const ownGym = await strapi.db.query(GYM).findOne({ where: { documentId: data.gymId, owner }, select: ['id'] });
    if (ownGym) return next();

    if (ctx.request.method === 'PUT' && ctx.params.id) {
      const session = await strapi.db.query(SESSION).findOne({ where: { documentId: ctx.params.id, owner }, select: ['gymId'] });
      if (session && session.gymId === data.gymId) return next();
    }

    const message = 'gymId must be one of your own gyms';
    throw new errors.ValidationError(message, { code: 'gym_not_found', issues: [{ path: ['gymId'], message, code: 'custom' }] });
  };
};
