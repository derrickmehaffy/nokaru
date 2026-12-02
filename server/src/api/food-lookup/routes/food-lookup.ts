/**
 * The barcode lookup (docs/contracts/foods-barcode.md §1): a signed-in Member only. A POST, so the
 * code never appears in a URL and so never in a request or proxy log (security on #404).
 */
const member = {
  policies: ['plugin::end-users.is-authenticated', { name: 'plugin::end-users.has-role', config: { roles: ['Member'] } }],
};

export default {
  routes: [{ method: 'POST', path: '/foods/barcode', handler: 'food-lookup.lookup', config: member }],
};
