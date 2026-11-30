import type { StrapiApp } from '@strapi/admin/strapi-admin';
import { Heart } from '@strapi/icons';

import { PERMISSIONS } from './permissions';
import { pluginId } from './pluginId';

/**
 * The "Nokaru" main-menu entry (daily operations, so the main menu, not Settings). Sign-ups (N2), Stats
 * (N3), Accounts (N4) and Notices (N5).
 */
export default {
  register(app: StrapiApp) {
    app.addMenuLink({
      to: `plugins/${pluginId}`,
      icon: Heart,
      intlLabel: { id: `${pluginId}.menu`, defaultMessage: 'Nokaru' },
      // Shown with either page's action (each page checks its own)
      permissions: [...PERMISSIONS.signupsRead, ...PERMISSIONS.statsRead, ...PERMISSIONS.accountsRead, ...PERMISSIONS.noticesManage],
      Component: () => import('./pages/App').then((mod) => ({ default: mod.App })),
    });
    app.registerPlugin({ id: pluginId, name: 'Nokaru' });
  },
};
