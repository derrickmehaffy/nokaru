/**
 * The plugin's admin actions, registered with the admin RBAC engine. Super Admin holds them all; an
 * "Operator" role can be given a subset later, as configuration. The action id is
 * `plugin::nokaru-admin.<uid>`.
 */
export const PLUGIN_ID = 'nokaru-admin';

export const ACTIONS = {
  signupsRead: `plugin::${PLUGIN_ID}.signups.read`,
  signupsApprove: `plugin::${PLUGIN_ID}.signups.approve`,
  statsRead: `plugin::${PLUGIN_ID}.stats.read`,
  accountsRead: `plugin::${PLUGIN_ID}.accounts.read`,
  accountsManage: `plugin::${PLUGIN_ID}.accounts.manage`,
  noticesManage: `plugin::${PLUGIN_ID}.notices.manage`,
} as const;

const action = (uid: string, displayName: string, subCategory: string) => ({ section: 'plugins', displayName, uid, subCategory, pluginName: PLUGIN_ID });

export const ADMIN_ACTIONS = [
  action('signups.read', 'Read', 'signups'),
  action('signups.approve', 'Approve and reject', 'signups'),
  action('stats.read', 'Read', 'stats'),
  action('accounts.read', 'Look up', 'accounts'),
  action('accounts.manage', 'Sign out, disconnect apps, resend verification, unlock', 'accounts'),
  action('notices.manage', 'Read, write and end notices; set the minimum app version', 'notices'),
];
