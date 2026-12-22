/**
 * export.md §1: POST /api/me/export and, since #1039, GET /api/me/export (the app's native file
 * download), one handler: the app's end-user JWT only (role Member). HEAD, which the router answers
 * for a GET route, is refused in the handler. No Content API routes.
 */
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
    {
      method: 'GET',
      path: '/me/export',
      handler: 'data-export.create',
      config: {
        policies: ['plugin::end-users.is-authenticated', { name: 'plugin::end-users.has-role', config: { roles: ['Member'] } }],
      },
    },
  ],
};
