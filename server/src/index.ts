import type { Core } from '@strapi/strapi';

import { ensureAuthSettings } from './bootstrap/auth-settings';

export default {
  register(/* { strapi }: { strapi: Core.Strapi } */) {},

  async bootstrap({ strapi }: { strapi: Core.Strapi }) {
    await ensureAuthSettings(strapi);
  },
};
