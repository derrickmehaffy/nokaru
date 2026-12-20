import { factories } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import createError from 'http-errors';

import { ImportBody, ImportRefused, importSessions, parseBatch } from '../../../lib/workout-import';
import { isWebState } from '../../../auth/web-session';

type Ctx = {
  state: { user?: { documentId?: string }; nokaruWeb?: boolean; nokaruWebSession?: boolean };
  request: { body?: unknown };
  status: number;
  body: unknown;
  set(name: string, value: string): void;
};

/**
 * The stock controller, plus POST /api/workout-sessions/import (gym.md "Imported sessions", #955):
 * the app's end-user JWT only, a batch of 1–100 imported sessions, stored all or nothing.
 */
export default factories.createCoreController('api::workout-session.workout-session', ({ strapi }) => ({
  async importSessions(ctx: Ctx) {
    // A web session never imports (the guard's own refusal; /api/me is deny-by-default, this route isn't
    // under it). Both of the middleware's marks, as auth/web-session-guard.ts reads them: a content route
    // carries `nokaruWebSession` (QA 3 on #1042)
    if (isWebState(ctx.state)) {
      const err = createError(403, 'This is done in the Nokaru app.', { details: { code: 'WEB_NOT_ALLOWED' } });
      err.name = 'ForbiddenError';
      throw err;
    }
    const documentId = ctx.state.user?.documentId;
    if (!documentId) throw new errors.UnauthorizedError('Sign in first');
    const user = (await strapi.db.query('plugin::end-users.user').findOne({ where: { documentId }, select: ['id'] })) as { id: number } | null;
    if (!user) throw new errors.UnauthorizedError('Sign in first');
    const body = ImportBody.safeParse(ctx.request.body);
    if (!body.success) throw new errors.ValidationError('Send 1–100 sessions', { code: 'invalid_import', issues: body.error.issues.map((i) => ({ path: i.path.map(String), code: i.code })) });
    try {
      const results = await importSessions(strapi, user.id, parseBatch(body.data.sessions));
      ctx.status = 200;
      ctx.body = { results };
    } catch (error) {
      if (!(error instanceof ImportRefused)) throw error;
      if (error.status === 400) throw new errors.ValidationError('Invalid import', { code: error.code, ...error.details });
      if (error.status === 429) {
        ctx.set('Retry-After', String(error.details.retryAfter));
        throw new errors.RateLimitError('Too many imported sessions today', { code: error.code, ...error.details });
      }
      const conflict = createError(409, 'A session id is taken', { details: { code: error.code, ...error.details } });
      conflict.name = 'ConflictError';
      throw conflict;
    }
  },
}));
