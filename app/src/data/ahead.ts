/**
 * Types the app ships before the server has them (a draft contract), and the answers that mean
 * "the server doesn't have this route yet". In a module of its own so the banner counts
 * (queries.ts) can use it without importing sync. See sync.ts for how they're handled.
 */
import type { EntityName } from './schema';

/**
 * Water entries (docs/contracts/water.md) until every server has `water-entries`; my foods
 * (docs/contracts/my-foods.md) on a server that doesn't announce `myFoods` yet.
 */
export const AHEAD_OF_SERVER: ReadonlySet<EntityName> = new Set<EntityName>(['water_entries', 'my_foods', 'activity_sessions', 'user_recipes', 'sleep_nights', 'body_measurements', 'kept_lifts', 'day_tags']);

/** Strapi answers 404 for a missing route, or 405 when another route shares the path; a proxy may say 501. */
export const NOT_ON_SERVER_STATUSES = [404, 405, 501] as const;
