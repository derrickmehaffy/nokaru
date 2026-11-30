/** The admin actions each page needs (the server registers them; server/actions.ts). */
export const PERMISSIONS = {
  signupsRead: [{ action: 'plugin::nokaru-admin.signups.read', subject: null }],
  signupsApprove: [{ action: 'plugin::nokaru-admin.signups.approve', subject: null }],
  statsRead: [{ action: 'plugin::nokaru-admin.stats.read', subject: null }],
};
