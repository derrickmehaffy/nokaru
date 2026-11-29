import type { Core } from '@strapi/strapi';

import { ensureAuthSettings } from './bootstrap/auth-settings';
import { ensureRoles } from './bootstrap/roles';
import { seedRecipes } from './bootstrap/seed-recipes';
import { clientIdConflictMiddleware } from './middlewares/document/client-id-conflict';
import { ownerMiddleware } from './middlewares/document/owner';
import { createAnthropicEstimator } from './services/estimator/anthropic';

export default {
  register({ strapi }: { strapi: Core.Strapi }) {
    // Outermost first: the conflict mapping wraps everything the create does
    strapi.documents.use(clientIdConflictMiddleware() as never);
    strapi.documents.use(ownerMiddleware(strapi) as never);
  },

  async bootstrap({ strapi }: { strapi: Core.Strapi }) {
    await ensureAuthSettings(strapi);
    await ensureRoles(strapi);
    await seedRecipes(strapi);

    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (apiKey) {
      strapi
        .service('api::estimator.estimator')
        .use(
          createAnthropicEstimator({
            apiKey,
            model: process.env.AI_MODEL_TEXT || 'claude-haiku-5-5',
            onError: ({ name, status }) => strapi.log.warn(`[estimator] model call failed: ${name}${status ? ` (HTTP ${status})` : ''}`),
          })
        );
    } else if (process.env.NODE_ENV !== 'test') {
      strapi.log.warn('[estimator] ANTHROPIC_API_KEY is not set: meal estimates will fail (estimateStatus "failed").');
    }
  },
};
