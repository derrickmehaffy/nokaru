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
    // Settings › Connected apps (the Claude connector): Members only
    { method: 'GET', path: '/me/connected-apps', handler: 'connected-apps.list', config: {
        policies: [
          'plugin::end-users.is-authenticated',
          { name: 'plugin::end-users.has-role', config: { roles: ['Member'] } },
        ],
      } },
    { method: 'PUT', path: '/me/mcp-sharing', handler: 'connected-apps.setSharing', config: {
        policies: [
          'plugin::end-users.is-authenticated',
          { name: 'plugin::end-users.has-role', config: { roles: ['Member'] } },
        ],
      } },
    // mcp-one-connector.md §3: a connection's level changes, for the app's access history
    { method: 'GET', path: '/me/connected-apps/:id/access-history', handler: 'connected-apps.history', config: {
        policies: [
          'plugin::end-users.is-authenticated',
          { name: 'plugin::end-users.has-role', config: { roles: ['Member'] } },
        ],
      } },
    { method: 'PATCH', path: '/me/connected-apps/:id', handler: 'connected-apps.setAreas', config: {
        policies: [
          'plugin::end-users.is-authenticated',
          { name: 'plugin::end-users.has-role', config: { roles: ['Member'] } },
        ],
      } },
    { method: 'DELETE', path: '/me/connected-apps/:id', handler: 'connected-apps.revoke', config: {
        policies: [
          'plugin::end-users.is-authenticated',
          { name: 'plugin::end-users.has-role', config: { roles: ['Member'] } },
        ],
      } },
    { method: 'POST', path: '/me/connected-apps/revoke-all', handler: 'connected-apps.revokeAll', config: {
        policies: [
          'plugin::end-users.is-authenticated',
          { name: 'plugin::end-users.has-role', config: { roles: ['Member'] } },
        ],
      } },
    // Claude's changes (M7b): the history and Undo, in the app only
    { method: 'GET', path: '/me/claude-changes', handler: 'claude-changes.list', config: {
        policies: [
          'plugin::end-users.is-authenticated',
          { name: 'plugin::end-users.has-role', config: { roles: ['Member'] } },
        ],
      } },
    { method: 'POST', path: '/me/claude-changes/:id/undo', handler: 'claude-changes.undo', config: {
        policies: [
          'plugin::end-users.is-authenticated',
          { name: 'plugin::end-users.has-role', config: { roles: ['Member'] } },
        ],
      } },
  ],
};
