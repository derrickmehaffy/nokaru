import type { StrapiApp } from '@strapi/admin/strapi-admin';
import { Heart } from '@strapi/icons';

import { PERMISSIONS } from './permissions';
import { pluginId } from './pluginId';

/**
 * The "Nokaru" main-menu entry (daily operations, so the main menu, not Settings). N2: the Sign-ups
 * page. Stats, account tools and notices come in N3 to N5.
 */
export default {
  register(app: StrapiApp) {
    app.addMenuLink({
      to: `plugins/${pluginId}`,
      icon: Heart,
      intlLabel: { id: `${pluginId}.menu`, defaultMessage: 'Nokaru' },
      permissions: PERMISSIONS.signupsRead,
      Component: () => import('./pages/App').then((mod) => ({ default: mod.App })),
    });
    app.registerPlugin({ id: pluginId, name: 'Nokaru' });
  },
};
