/**
 * Read-only: GET /api/notices for any signed-in user, Pending included (granted to both roles in
 * src/bootstrap/roles.ts). There are no Content API write routes: notices are written in the admin.
 */
export default {
  routes: [
    {
      method: 'GET',
      path: '/notices',
      handler: 'notice.list',
      config: { policies: ['plugin::end-users.is-authenticated'] },
    },
  ],
};
