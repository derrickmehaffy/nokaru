/** gym.md "Imported sessions" (#955): the bulk import, role Member. Loaded before the core router (01-). */
export default {
  type: 'content-api',
  routes: [
    {
      method: 'POST',
      path: '/workout-sessions/import',
      handler: 'workout-session.importSessions',
      config: {
        policies: ['plugin::end-users.is-authenticated', { name: 'plugin::end-users.has-role', config: { roles: ['Member'] } }],
      },
    },
  ],
};
