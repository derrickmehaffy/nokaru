import { factories } from '@strapi/strapi';

import { perUserRouteConfig } from '../../../lib/per-user';

/** Stock Content API routes. DELETE exists but no role is granted it: deletes are tombstones. */
export default factories.createCoreRouter('api::user-recipe.user-recipe', { config: perUserRouteConfig('api::user-recipe.user-recipe') });
