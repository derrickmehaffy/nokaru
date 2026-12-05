/**
 * The food profile, the app's endpoints (docs/contracts/food-profile.md §4): Members with an app
 * session only. An MCP access token is unknown to end-users, so it is a 401 here (no connector in v1).
 */
const member = {
  policies: ['plugin::end-users.is-authenticated', { name: 'plugin::end-users.has-role', config: { roles: ['Member'] } }],
};

export default {
  routes: [
    { method: 'GET', path: '/me/food-profile', handler: 'food-profile.find', config: member },
    { method: 'PATCH', path: '/me/food-profile', handler: 'food-profile.patch', config: member },
    { method: 'DELETE', path: '/me/food-profile', handler: 'food-profile.remove', config: member },
  ],
};
