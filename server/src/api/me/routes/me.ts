export default {
  routes: [
    {
      method: 'GET',
      path: '/me',
      handler: 'me.find',
      config: { policies: ['plugin::end-users.is-authenticated'] },
    },
    {
      // Self-deletion: Pending users too (docs/contracts/auth-endpoints.md, "Deleting an account")
      method: 'DELETE',
      path: '/me',
      handler: 'me.deleteAccount',
      config: { policies: ['plugin::end-users.is-authenticated'] },
    },
    // Settings › Security, sessions (phase 4, P4-2): Pending users too
    {
      method: 'GET',
      path: '/me/sessions',
      handler: 'sessions.list',
      config: { policies: ['plugin::end-users.is-authenticated'] },
    },
    {
      method: 'POST',
      path: '/me/sessions/revoke-others',
      handler: 'sessions.revokeOthers',
      config: { policies: ['plugin::end-users.is-authenticated'] },
    },
    {
      method: 'DELETE',
      path: '/me/sessions/:id',
      handler: 'sessions.revoke',
      config: { policies: ['plugin::end-users.is-authenticated'] },
    },
    {
      // Only the fields sent (phase 2 follow-up): two devices don't overwrite each other's edits
      method: 'PATCH',
      path: '/me/profile',
      handler: 'me.patchProfile',
      config: {
        policies: [
          'plugin::end-users.is-authenticated',
          { name: 'plugin::end-users.has-role', config: { roles: ['Member'] } },
        ],
      },
    },
    {
      method: 'PUT',
      path: '/me/profile',
      handler: 'me.updateProfile',
      config: {
        policies: [
          'plugin::end-users.is-authenticated',
          { name: 'plugin::end-users.has-role', config: { roles: ['Member'] } },
        ],
      },
    },
  ],
};
