import type { Core } from '@strapi/strapi';

import { ensureAuthSettings } from './bootstrap/auth-settings';
import { ensureRoles } from './bootstrap/roles';

export default {
  register(/* { strapi }: { strapi: Core.Strapi } */) {},

  async bootstrap({ strapi }: { strapi: Core.Strapi }) {
    await ensureAuthSettings(strapi);
    await ensureRoles(strapi);
  },
};
