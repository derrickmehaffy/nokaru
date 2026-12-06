import { PER_USER_UIDS, type PerUserUid } from './per-user';
import { PUSHUP_CONSENT_WORDING, PUSHUP_WRITE_LINE, pushupRungOn } from './pushup-rung';

/** The live gym types (mcp-live-gym.md §2–§3): owned, transient, not per-user (no sync, no Content API). */
export const LIVE_SESSION = 'api::live-session.live-session';
export const LIVE_COMMAND = 'api::live-command.live-command';
export const LIVE_UIDS = [LIVE_SESSION, LIVE_COMMAND] as const;
export type LiveUid = (typeof LIVE_UIDS)[number];
/** Every type a grant's area and consent wording are checked for. */
export type GatedUid = PerUserUid | LiveUid;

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
  // food-ideas.md, MCP parity: `log_water` (an insert, marked and undoable as a weigh-in). A grant
  // stored at read stays at read: write needs a fresh consent; legacy grants never hold water
  water: 'write',
  targets: 'read',
  health_connect: 'read',
  hurt_reports: 'read',
  // "My foods" (my-foods.md §2): no connector tool reads them yet, so no grant has them; when one
  // does, it needs its own consent (security, on #273)
  foods: 'read',
  // body-measurements.md §3: health-sensitive, read only; no tool reads it and the consent screen
  // doesn't offer it until one does, so no grant has it yet
  body: 'read',
  // Recipes (owner decision on #575, mcp-recipes.md): the user's own recipes and the shared library.
  // Write (mcp-recipes.md §4): create, update and delete the user's own recipes, never the library
  recipes: 'write',
} as const satisfies Record<string, Level>;
export type Area = keyof typeof AREAS;

/**
 * The connectors (OAuth resources) a grant can be for (mcp-live-gym.md §7): the main one, and the
 * gym one ("Nokaru gym", voice logging). The highest level is **per connector**: `gym` is `write`
 * only on the gym connector, and it is the only area a gym grant ever holds. The main connector's
 * table is AREAS, unchanged.
 */
export const CONNECTORS = ['main', 'gym'] as const;
export type Connector = (typeof CONNECTORS)[number];
export const GYM_CONNECTOR_AREAS = { gym: 'write' } as const satisfies Partial<Record<Area, Level>>;
const CONNECTOR_AREAS: Record<Connector, Partial<Record<Area, Level>>> = { main: AREAS, gym: GYM_CONNECTOR_AREAS };
/** The connector a grant is for: its stored key, and the main one for anything else (every grant from before). */
export const connectorOf = (value: unknown): Connector => (value === 'gym' ? 'gym' : 'main');
/**
 * An area's highest level on a connector, or null when the connector never offers it. On the main
 * connector `gym` is `write` while NOKARU_PUSHUP_RUNG is on (profile.md `pushupRung`: its one write
 * tool, `set_pushup_rung`), else `read`. Existing grants keep what they stored: a raise above a
 * grant's ceiling still needs fresh consent (planAreaChange).
 */
export const highestOn = (connector: Connector, area: Area): Level | null => {
  if (connector === 'main' && area === 'gym' && pushupRungOn()) return 'write';
  return CONNECTOR_AREAS[connector][area] ?? null;
};

/** Health-sensitive areas: `none` by default, never in a preset, raised one at a time. */
export const HEALTH_AREAS: readonly Area[] = ['health_connect', 'hurt_reports', 'body'];

/**
 * The area of every per-user type. A type with no entry is `none` for every grant (an unmapped type
 * reads as nothing), and a test checks every PER_USER_UIDS entry is mapped.
 */
export const UID_AREA: Partial<Record<GatedUid, Area>> = {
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
  // activity.md §5: workouts; only grants consented on the 1.4.0 wording read them (lib/owned.ts)
  'api::activity-session.activity-session': 'gym',
  // mcp-recipes.md §1 (owner decision on #575): their own area, no longer meals
  'api::user-recipe.user-recipe': 'recipes',
  // sleep.md §2: Health Connect data; no connector tool reads it in 1.6
  'api::sleep-night.sleep-night': 'health_connect',
  // body-measurements.md §3: its own area, so a grant without `body` reads no row
  'api::body-measurement.body-measurement': 'body',
  // mcp-live-gym.md §2–§3: the gym area, and only on the gym connector's wording (CONSENT_GATED_UIDS)
  [LIVE_SESSION]: 'gym',
  [LIVE_COMMAND]: 'gym',
};

export type Areas = Partial<Record<Area, Level>>;

/**
 * The consent wording versions whose screen named activities (activity.md §5, security on #334): an
 * explicit allowlist (the version strings don't sort). A grant on any other version, or none, reads
 * no activity sessions even with `gym` at read: its screen said "gym sessions and gyms".
 */
export const ACTIVITY_CONSENT_VERSIONS: readonly string[] = [
  'draft-B-areas-2026-12-01',
  'draft-B-areas-write-2026-12-01',
  // draft-C (mcp-recipes.md §1): the same screen with a Recipes row added
  'draft-C-areas-2026-12-04',
  'draft-C-areas-write-2026-12-04',
  // draft-C (#578, never served): the write line named water
  'draft-C-areas-write-2026-12-03',
  // draft-D (mcp-recipes.md §4): the write section names recipes
  'draft-D-areas-write-2026-12-05',
  // draft-E (the 1.8 cut): one screen for #578 and #650; the write wording names water and recipes
  'draft-E-areas-2026-12-05',
  'draft-E-areas-write-2026-12-05',
  // draft-F (profile.md `pushupRung`): the screen with the gym write line, only while NOKARU_PUSHUP_RUNG is on
  PUSHUP_CONSENT_WORDING.areas,
  PUSHUP_CONSENT_WORDING.write,
];

/**
 * The gym connector's consent wording (mcp-live-gym.md §7): the only one that named "the workout you
 * have open now" (presence) and logging sets. Mirrors the plugin's CONSENT_GYM_WORDING_VERSION (a
 * test checks they match), so no existing grant reads the live types.
 */
export const LIVE_CONSENT_VERSIONS: readonly string[] = ['draft-C-gym-voice-2026-12-02'];

/** Types readable only by a grant whose consent wording named them (beyond the area check). */
export const CONSENT_GATED_UIDS: Partial<Record<GatedUid, readonly string[]>> = {
  'api::activity-session.activity-session': ACTIVITY_CONSENT_VERSIONS,
  [LIVE_SESSION]: LIVE_CONSENT_VERSIONS,
  [LIVE_COMMAND]: LIVE_CONSENT_VERSIONS,
};

const isArea = (key: string): key is Area => Object.prototype.hasOwnProperty.call(AREAS, key);
const isLevel = (value: unknown): value is Level => typeof value === 'string' && (LEVELS as readonly string[]).includes(value);

/**
 * Areas the read-only consent wording never named ("food log, calories and protein, weight and
 * trend, gym sessions, steps and targets", copy.ts `consent.read`), so a legacy grant never covers
 * them: they need a fresh per-area consent. Water (added in v1.3.0), check-ins (security) and My
 * foods (security, on #273), body measurements (body-measurements.md §3), and recipes (security on
 * #598: find_recipes).
 */
export const NOT_IN_LEGACY: readonly Area[] = ['water', 'checkins', 'foods', 'body', 'recipes'];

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
 * Unknown areas and values are dropped (so they are `none`), and no level exceeds its area's highest
 * **on the grant's connector**: a gym grant holds only `gym` (up to write), whatever is stored, and
 * is never a legacy grant (null reads as nothing); the main connector keeps `gym` at read.
 */
export function effectiveAreas(stored: unknown, includeHealthConnect: boolean, connector: Connector = 'main'): Areas {
  if (stored === null || stored === undefined) return connector === 'main' ? legacyAreas(includeHealthConnect) : {};
  if (typeof stored !== 'object' || Array.isArray(stored)) return {};
  const out: Areas = {};
  for (const [key, value] of Object.entries(stored as Record<string, unknown>)) {
    if (!isArea(key) || !isLevel(value)) continue;
    const highest = highestOn(connector, key);
    if (!highest) continue;
    out[key] = RANK[value] > RANK[highest] ? highest : value;
  }
  return out;
}

/** The level of `area` (absent means `none`). */
export const levelOf = (areas: Areas, area: Area): Level => areas[area] ?? 'none';

/** Whether `areas` gives at least `need` on `area` (write implies read). */
export const allows = (areas: Areas, area: Area, need: Exclude<Level, 'none'>): boolean => RANK[levelOf(areas, area)] >= RANK[need];

/** The area of a per-user type, or null when it is unmapped (which means no access). */
export const areaOfUid = (uid: string): Area | null => UID_AREA[uid as GatedUid] ?? null;

/** Every per-user type without an area (tests keep this empty). */
export const unmappedUids = (): string[] => PER_USER_UIDS.filter((uid) => !UID_AREA[uid]);

/**
 * The areas as the consent screen offers them (M7a slice 1b), in plain words. Health areas are
 * checkboxes of their own, off unless ticked; Health Connect keeps its form field and disclosure.
 */
export const CONSENT_AREAS: Array<{ key: Area; label: string; highest: 'read' | 'write'; health: boolean; field?: string; disclosure?: string; writeLine?: string }> = [
  { key: 'meals', label: 'your food log (meals and saved meals)', highest: AREAS.meals, health: false },
  { key: 'weights', label: 'weight', highest: AREAS.weights, health: false },
  { key: 'days_off', label: 'days off', highest: AREAS.days_off, health: false },
  { key: 'gym', label: 'workouts (gym sessions, activities) and gyms', highest: AREAS.gym, health: false },
  { key: 'checkins', label: 'weekly check-ins', highest: AREAS.checkins, health: false },
  { key: 'steps', label: 'steps', highest: AREAS.steps, health: false },
  { key: 'water', label: 'water', highest: AREAS.water, health: false },
  { key: 'targets', label: 'your targets and settings', highest: AREAS.targets, health: false },
  { key: 'recipes', label: 'recipes (your own and the recipe library)', highest: AREAS.recipes, health: false },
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

/**
 * The main connector's consent screen as served now: CONSENT_AREAS, and while NOKARU_PUSHUP_RUNG is
 * on, `gym` up to write with its write line (profile.md `pushupRung`). Read on every request.
 */
export const mainConsentAreas = (): typeof CONSENT_AREAS =>
  pushupRungOn() ? CONSENT_AREAS.map((a) => (a.key === 'gym' ? { ...a, highest: 'write' as const, writeLine: PUSHUP_WRITE_LINE } : a)) : CONSENT_AREAS;

/** The wording versions the main screen is logged with now: draft-F while NOKARU_PUSHUP_RUNG is on, else the plugin's. */
export const mainConsentWording = (): { areas: string; write: string } | null => (pushupRungOn() ? { ...PUSHUP_CONSENT_WORDING } : null);

/**
 * The gym connector's consent screen (mcp-live-gym.md §7): one area, `gym`, which defaults to none
 * there. Its wording is the plugin's gym copy (what it can and can't do).
 */
export const GYM_CONSENT_AREAS: Array<{ key: Area; label: string; highest: 'read' | 'write'; health: boolean }> = [
  { key: 'gym', label: 'the workout you have open now', highest: GYM_CONNECTOR_AREAS.gym, health: false },
];

export type AreaChange = { area: Area; from: Level; to: Level };
export type ChangePlan =
  | { ok: true; next: Areas; changes: AreaChange[]; raises: AreaChange[] }
  | { ok: false; code: 'invalid_areas' | 'reconsent_required' | 'health_one_at_a_time' | 'disclosure_required' };

/** The presets the app offers (mcp-write.md §1). They never touch a health area. */
export const PRESETS = ['read_only', 'read_write_all'] as const;
export type Preset = (typeof PRESETS)[number];

/**
 * What a settings PATCH would change (mcp-write.md §2.2), all or nothing:
 * - `requested` names areas and levels; a `preset` sets every non-health area to `read`
 *   (read_only) or to its highest (read_write_all), and is then overridden by `requested`;
 * - every level must be a known level on a known area, at most the area's highest, else
 *   `invalid_areas`; and at most the grant's ceiling, else `reconsent_required`;
 * - a health area is never set by a preset; at most one health area may be raised per PATCH, and
 *   raising `health_connect` needs the disclosure flag;
 * - `raises` are the changes that go up (they need step-up), the rest go down or stay.
 */
export function planAreaChange(input: {
  current: Areas;
  ceiling: Areas;
  requested: Record<string, unknown>;
  preset?: Preset;
  disclosureShown?: boolean;
  /** The grant's connector (mcp-live-gym.md §7): its areas and highest levels. Default: the main one. */
  connector?: Connector;
}): ChangePlan {
  const connector = input.connector ?? 'main';
  const table = CONNECTOR_AREAS[connector];
  const target: Areas = { ...input.current };
  if (input.preset) {
    for (const area of Object.keys(table) as Area[]) {
      if (HEALTH_AREAS.includes(area)) continue;
      target[area] = input.preset === 'read_only' ? 'read' : (highestOn(connector, area) as Level);
    }
  }
  for (const [key, value] of Object.entries(input.requested)) {
    if (!isArea(key) || !isLevel(value)) return { ok: false, code: 'invalid_areas' };
    const highest = highestOn(connector, key);
    // A gym grant holds only `gym`: any other area it is sent is dropped (§7), never stored
    if (!highest && connector !== 'main') continue;
    if (!highest || RANK[value] > RANK[highest]) return { ok: false, code: 'invalid_areas' };
    target[key] = value;
  }
  // A preset or a request can't go above what was consented: those areas cap at the ceiling only
  // when the preset (not the user) asked for more; an explicit request above it needs consent
  for (const area of Object.keys(target) as Area[]) {
    const wanted = levelOf(target, area);
    const ceiling = levelOf(input.ceiling, area);
    if (RANK[wanted] <= RANK[ceiling]) continue;
    if (Object.prototype.hasOwnProperty.call(input.requested, area)) return { ok: false, code: 'reconsent_required' };
    target[area] = ceiling;
  }
  const changes: AreaChange[] = [];
  for (const area of Object.keys(table) as Area[]) {
    const from = levelOf(input.current, area);
    const to = levelOf(target, area);
    if (from !== to) changes.push({ area, from, to });
  }
  const raises = changes.filter((c) => RANK[c.to] > RANK[c.from]);
  const healthRaises = raises.filter((c) => HEALTH_AREAS.includes(c.area));
  if (healthRaises.length > 1) return { ok: false, code: 'health_one_at_a_time' };
  if (healthRaises.some((c) => c.area === 'health_connect') && input.disclosureShown !== true) return { ok: false, code: 'disclosure_required' };
  const next: Areas = {};
  for (const area of Object.keys(table) as Area[]) next[area] = levelOf(target, area);
  return { ok: true, next, changes, raises };
}
