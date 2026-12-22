import { isMarked } from './mcp-marker';

/** The per-user collection types: owner-scoped, idempotent by clientId, tombstoned by deletedAt. */
export const PER_USER_UIDS = [
  'api::meal-entry.meal-entry',
  'api::weight-entry.weight-entry',
  'api::saved-meal.saved-meal',
  'api::day-off.day-off',
  'api::workout-session.workout-session',
  'api::gym.gym',
  'api::check-in.check-in',
  'api::daily-step.daily-step',
  'api::water-entry.water-entry',
  'api::my-food.my-food',
  'api::activity-session.activity-session',
  'api::user-recipe.user-recipe',
  'api::sleep-night.sleep-night',
  'api::body-measurement.body-measurement',
  // gym.md "Kept lifts" (1.9): lifts the user keeps for later sessions
  'api::kept-lift.kept-lift',
  // training-plans.md §2: the user's own plans, built on the web
  'api::training-plan.training-plan',
  // day-tags.md §2: preset tags on a day (period never reaches the server)
  'api::day-tag.day-tag',
  // pauses.md §1: planned breaks, dates only
  'api::pause.pause',
  // warmup-templates.md §1: saved warm-up ramps per lift, percentages and reps only
  'api::warmup-template.warmup-template',
] as const;

export type PerUserUid = (typeof PER_USER_UIDS)[number];

export const isPerUser = (uid: string): uid is PerUserUid => (PER_USER_UIDS as readonly string[]).includes(uid);

/**
 * Route config for the core router of a per-user type: strip what a client never sets, validate
 * `data` against the shared zod contract, then (meal entries only) compute label totals
 * (middlewares/meal-label.ts) and estimate the meal (middlewares/meal-estimate.ts), so the model only
 * ever sees validated input and a label entry is never estimated.
 */
export const perUserRouteConfig = (uid: PerUserUid) => {
  const middlewares: Array<string | { name: string; config: object }> = [
    { name: 'global::strip-owner', config: { uid } },
    { name: 'global::validate-input', config: { uid } },
  ];
  // M7b: the app's edit clears the MCP marker's `lastEditedBy` (meal entries, weight entries, days off)
  if (isMarked(uid)) middlewares.push({ name: 'global::mcp-marker', config: { uid } });
  if (uid === 'api::meal-entry.meal-entry') middlewares.push('global::meal-label', 'global::meal-estimate');
  if (uid === 'api::gym.gym') middlewares.push('global::gym-rules');
  // user-recipes.md §3: the estimate on create, and on "Estimate again"
  if (uid === 'api::user-recipe.user-recipe') middlewares.push('global::recipe-estimate');
  if (uid === 'api::workout-session.workout-session') middlewares.push('global::session-gym');
  if (uid === 'api::saved-meal.saved-meal') {
    middlewares.push('global::saved-meal-rules');
    // Expired leftovers are tombstoned before the owner reads (meal-finetune.md §G)
    const reads = { middlewares: ['global::leftover-sweep'] };
    return { create: { middlewares }, update: { middlewares }, find: reads, findOne: reads };
  }
  return { create: { middlewares }, update: { middlewares } };
};
