import { ACTIONS } from '../actions';

/** Signed in to the admin, and holding the action. Every route has both (tested). */
export const guard = (action: string) => ({
  policies: ['admin::isAuthenticatedAdmin', { name: 'admin::hasPermissions', config: { actions: [action] } }],
});

/**
 * Admin API only (`/nokaru-admin/...`, the admin JWT in Authorization, so no cookie for a
 * cross-site form to ride on). There's no route to read, change or delete audit rows.
 */
export default {
  admin: {
    type: 'admin',
    routes: [
      { method: 'GET', path: '/signups', handler: 'signups.list', config: guard(ACTIONS.signupsRead) },
      { method: 'POST', path: '/signups/approve', handler: 'signups.approveMany', config: guard(ACTIONS.signupsApprove) },
      { method: 'POST', path: '/signups/:documentId/approve', handler: 'signups.approve', config: guard(ACTIONS.signupsApprove) },
      { method: 'POST', path: '/signups/:documentId/reject', handler: 'signups.reject', config: guard(ACTIONS.signupsApprove) },
      { method: 'GET', path: '/stats', handler: 'stats.get', config: guard(ACTIONS.statsRead) },
      { method: 'POST', path: '/accounts/lookup', handler: 'accounts.lookup', config: guard(ACTIONS.accountsRead) },
      { method: 'GET', path: '/accounts/:documentId/connected-apps', handler: 'accounts.connectedApps', config: guard(ACTIONS.accountsRead) },
      { method: 'POST', path: '/accounts/:documentId/:action', handler: 'accounts.act', config: guard(ACTIONS.accountsManage) },
      { method: 'GET', path: '/notices', handler: 'notices.list', config: guard(ACTIONS.noticesManage) },
      { method: 'POST', path: '/notices', handler: 'notices.create', config: guard(ACTIONS.noticesManage) },
      { method: 'PUT', path: '/notices/:documentId', handler: 'notices.update', config: guard(ACTIONS.noticesManage) },
      { method: 'POST', path: '/notices/:documentId/end', handler: 'notices.end', config: guard(ACTIONS.noticesManage) },
      { method: 'GET', path: '/app-config', handler: 'notices.getAppConfig', config: guard(ACTIONS.noticesManage) },
      { method: 'PUT', path: '/app-config', handler: 'notices.setAppConfig', config: guard(ACTIONS.noticesManage) },
    ],
  },
};
