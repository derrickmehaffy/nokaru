/** The per-user collection types: owner-scoped, idempotent by clientId, tombstoned by deletedAt. */
export const PER_USER_UIDS = [
  'api::meal-entry.meal-entry',
  'api::weight-entry.weight-entry',
  'api::saved-meal.saved-meal',
  'api::day-off.day-off',
] as const;

export type PerUserUid = (typeof PER_USER_UIDS)[number];

export const isPerUser = (uid: string): uid is PerUserUid => (PER_USER_UIDS as readonly string[]).includes(uid);

/**
 * Route config for the core router of a per-user type: strip what a client never sets, then
 * validate `data` against the shared zod contract.
 */
export const perUserRouteConfig = (uid: PerUserUid) => {
  const middlewares = ['global::strip-owner', { name: 'global::validate-input', config: { uid } }];
  return { create: { middlewares }, update: { middlewares } };
};
