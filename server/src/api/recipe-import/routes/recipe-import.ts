/**
 * Recipe import from a link (docs/contracts/recipe-import.md §5): a signed-in Member only. A POST, so
 * the address never appears in a URL, and so never in a request or proxy log.
 */
const member = {
  policies: ['plugin::end-users.is-authenticated', { name: 'plugin::end-users.has-role', config: { roles: ['Member'] } }],
};

export default {
  routes: [{ method: 'POST', path: '/recipes/import', handler: 'recipe-import.import', config: member }],
};
