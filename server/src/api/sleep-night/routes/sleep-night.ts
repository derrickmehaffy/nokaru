import { factories } from '@strapi/strapi';

import { perUserRouteConfig } from '../../../lib/per-user';

/** Stock Content API routes. DELETE exists but no role is granted it: deletes are tombstones. */
export default factories.createCoreRouter('api::sleep-night.sleep-night', { config: perUserRouteConfig('api::sleep-night.sleep-night') });
