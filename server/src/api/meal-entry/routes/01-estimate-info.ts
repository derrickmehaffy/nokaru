/**
 * GET /api/meal-entries/:documentId/estimate-info: developer options' AI details (spec §8.8), for a
 * signed-in Member's own meal (granted to Member in src/bootstrap/roles.ts).
 */
export default {
  routes: [
    {
      method: 'GET',
      path: '/meal-entries/:documentId/estimate-info',
      handler: 'estimate-info.find',
      config: { policies: ['plugin::end-users.is-authenticated', { name: 'plugin::end-users.has-role', config: { roles: ['Member'] } }] },
    },
  ],
};
