import { PER_USER_UIDS, type PerUserUid } from './per-user';

/**
 * The Claude connector's areas and levels (M7, docs/contracts/mcp-write.md §1). Each connection
 * (an `mcp-grant`) has one level per area: `none`, `read` or `write`, and write implies read. An area
 * a grant doesn't list is `none`. The plugin stores the levels opaquely; this file defines them,
 * and lib/owned.ts enforces them on every read.
 */
export const LEVELS = ['none', 'read', 'write'] as const;
export type Level = (typeof LEVELS)[number];

const RANK: Record<Level, number> = { none: 0, read: 1, write: 2 };

/** Every area, with the highest level it can ever be given (write only where write tools exist). */
export const AREAS = {
  meals: 'write',
  weights: 'write',
  days_off: 'write',
  gym: 'read',
  checkins: 'read',
  steps: 'read',
  water: 'read',
  targets: 'read',
  health_connect: 'read',
  hurt_reports: 'read',
  // "My foods" (my-foods.md §2): no connector tool reads them yet, so no grant has them; when one
  // does, it needs its own consent (security, on #273)
  foods: 'read',
} as const satisfies Record<string, Level>;
export type Area = keyof typeof AREAS;

/** Health-sensitive areas: `none` by default, never in a preset, raised one at a time. */
export const HEALTH_AREAS: readonly Area[] = ['health_connect', 'hurt_reports'];

/**
 * The area of every per-user type. A type with no entry is `none` for every grant (an unmapped type
 * reads as nothing), and a test checks every PER_USER_UIDS entry is mapped.
 */
export const UID_AREA: Partial<Record<PerUserUid, Area>> = {
  'api::meal-entry.meal-entry': 'meals',
  'api::saved-meal.saved-meal': 'meals',
  'api::weight-entry.weight-entry': 'weights',
  'api::day-off.day-off': 'days_off',
  'api::workout-session.workout-session': 'gym',
  'api::gym.gym': 'gym',
  'api::check-in.check-in': 'checkins',
  'api::daily-step.daily-step': 'steps',
  'api::water-entry.water-entry': 'water',
  'api::my-food.my-food': 'foods',
};

export type Areas = Partial<Record<Area, Level>>;

const isArea = (key: string): key is Area => Object.prototype.hasOwnProperty.call(AREAS, key);
const isLevel = (value: unknown): value is Level => typeof value === 'string' && (LEVELS as readonly string[]).includes(value);

/**
 * Areas the read-only consent wording never named ("food log, calories and protein, weight and
 * trend, gym sessions, steps and targets", copy.ts `consent.read`), so a legacy grant never covers
 * them: they need a fresh per-area consent. Water (added in v1.3.0), check-ins (security) and My
 * foods (security, on #273).
 */
export const NOT_IN_LEGACY: readonly Area[] = ['water', 'checkins', 'foods'];

/**
 * The legacy grant (from before areas, or consented on the read-only screen): every non-health
 * area that screen covered at `read` (never above its highest), and Health Connect only when it was
 * shared. No `write`, and nothing added since (NOT_IN_LEGACY).
 */
export function legacyAreas(includeHealthConnect: boolean): Areas {
  const out: Areas = {};
  for (const area of Object.keys(AREAS) as Area[]) {
    if (HEALTH_AREAS.includes(area) || NOT_IN_LEGACY.includes(area)) continue;
    out[area] = 'read';
  }
  if (includeHealthConnect) out.health_connect = 'read';
  return out;
}

/**
 * A grant's levels in effect: its stored `areas` when it has them, the legacy ones when it is null.
 * Unknown areas and values are dropped (so they are `none`), and no level exceeds its area's highest.
 */
export function effectiveAreas(stored: unknown, includeHealthConnect: boolean): Areas {
  if (stored === null || stored === undefined) return legacyAreas(includeHealthConnect);
  if (typeof stored !== 'object' || Array.isArray(stored)) return {};
  const out: Areas = {};
  for (const [key, value] of Object.entries(stored as Record<string, unknown>)) {
    if (!isArea(key) || !isLevel(value)) continue;
    out[key] = RANK[value] > RANK[AREAS[key]] ? AREAS[key] : value;
  }
  return out;
}

/** The level of `area` (absent means `none`). */
export const levelOf = (areas: Areas, area: Area): Level => areas[area] ?? 'none';

/** Whether `areas` gives at least `need` on `area` (write implies read). */
export const allows = (areas: Areas, area: Area, need: Exclude<Level, 'none'>): boolean => RANK[levelOf(areas, area)] >= RANK[need];

/** The area of a per-user type, or null when it is unmapped (which means no access). */
export const areaOfUid = (uid: string): Area | null => UID_AREA[uid as PerUserUid] ?? null;

/** Every per-user type without an area (tests keep this empty). */
export const unmappedUids = (): string[] => PER_USER_UIDS.filter((uid) => !UID_AREA[uid]);

/**
 * The areas as the consent screen offers them (M7a slice 1b), in plain words. Health areas are
 * checkboxes of their own, off unless ticked; Health Connect keeps its form field and disclosure.
 */
export const CONSENT_AREAS: Array<{ key: Area; label: string; highest: 'read' | 'write'; health: boolean; field?: string; disclosure?: string }> = [
  { key: 'meals', label: 'your food log (meals and saved meals)', highest: AREAS.meals, health: false },
  { key: 'weights', label: 'weight', highest: AREAS.weights, health: false },
  { key: 'days_off', label: 'days off', highest: AREAS.days_off, health: false },
  { key: 'gym', label: 'gym sessions and gyms', highest: AREAS.gym, health: false },
  { key: 'checkins', label: 'weekly check-ins', highest: AREAS.checkins, health: false },
  { key: 'steps', label: 'steps', highest: AREAS.steps, health: false },
  { key: 'water', label: 'water', highest: AREAS.water, health: false },
  { key: 'targets', label: 'your targets and settings', highest: AREAS.targets, health: false },
  { key: 'health_connect', label: 'Health Connect data', highest: AREAS.health_connect, health: true, field: 'include_health_connect' },
  {
    key: 'hurt_reports',
    label: 'Include “something hurt” notes',
    highest: AREAS.hurt_reports,
    health: true,
    field: 'area_hurt_reports',
    disclosure: 'Whether something hurt during a workout, where, and your short note. Off unless you tick it.',
  },
];
