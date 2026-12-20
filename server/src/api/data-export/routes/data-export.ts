/** export.md §1: POST /api/me/export, the app's end-user JWT only (role Member). No Content API routes. */
export default {
  type: 'content-api',
  routes: [
    {
      method: 'POST',
      path: '/me/export',
      handler: 'data-export.create',
      config: {
        policies: ['plugin::end-users.is-authenticated', { name: 'plugin::end-users.has-role', config: { roles: ['Member'] } }],
      },
    },
  ],
};
