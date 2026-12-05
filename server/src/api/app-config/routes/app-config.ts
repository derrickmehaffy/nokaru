/**
 * GET /api/app-config, with `auth: false`: no role permission, so a signed-in user (who doesn't get
 * Public's grants, EU-015) reads it too. Read-only; it's written in the admin.
 */
export default {
  routes: [{ method: 'GET', path: '/app-config', handler: 'app-config.find', config: { auth: false } }],
};
