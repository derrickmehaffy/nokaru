import { factories } from '@strapi/strapi';

import { perUserRouteConfig } from '../../../lib/per-user';

/** Stock Content API routes (training-plans.md §2). DELETE exists but no role is granted it: deletes are tombstones. */
export default factories.createCoreRouter('api::training-plan.training-plan', { config: perUserRouteConfig('api::training-plan.training-plan') });
