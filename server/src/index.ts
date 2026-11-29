import type { Core } from '@strapi/strapi';

import { ensureAuthSettings } from './bootstrap/auth-settings';
import { ensureRoles } from './bootstrap/roles';
import { seedRecipes } from './bootstrap/seed-recipes';
import { clientIdConflictMiddleware } from './middlewares/document/client-id-conflict';
import { ownerMiddleware } from './middlewares/document/owner';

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
  },
};
