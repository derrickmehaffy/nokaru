/**
 * The photo endpoints (docs/contracts/photo.md). Every one needs a signed-in Member: the route
 * permission and these policies run before the controller, so no image is decoded and no model is
 * called for anyone else. The image arrives as multipart (`image`); the body middleware caps it at
 * 4 MB while uploading.
 */
const member = {
  policies: ['plugin::end-users.is-authenticated', { name: 'plugin::end-users.has-role', config: { roles: ['Member'] } }],
};

export default {
  routes: [
    { method: 'POST', path: '/estimate/photo', handler: 'photo.estimate', config: member },
    { method: 'POST', path: '/estimate/scale', handler: 'photo.scale', config: member },
    { method: 'POST', path: '/meal-entries/photo', handler: 'photo.createMeal', config: member },
    { method: 'GET', path: '/meal-entries/:documentId/photo', handler: 'photo.thumbnail', config: member },
  ],
};
