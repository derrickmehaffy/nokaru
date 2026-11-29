export default {
  routes: [
    {
      method: 'GET',
      path: '/me',
      handler: 'me.find',
      config: { policies: ['plugin::end-users.is-authenticated'] },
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
