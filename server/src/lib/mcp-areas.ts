import { foodProfileOn } from './food-profile';
import { PER_USER_UIDS, type PerUserUid } from './per-user';

/** The live gym types (mcp-live-gym.md §2–§3): owned, transient, not per-user (no sync, no Content API). */
export const LIVE_SESSION = 'api::live-session.live-session';
export const LIVE_COMMAND = 'api::live-command.live-command';
/** A voice request to start a workout (mcp-voice-control.md §3). */
export const LIVE_START = 'api::live-start-request.live-start-request';
export const LIVE_UIDS = [LIVE_SESSION, LIVE_COMMAND, LIVE_START] as const;
export type LiveUid = (typeof LIVE_UIDS)[number];
/** Every type a grant's area is checked for. */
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
  // mcp-one-connector.md §1: the live gym tools and `set_pushup_rung`. Raised only from the app,
  // with `gymLineShown` (§3); the live types need it even to read (presence data)
  gym: 'write',
  checkins: 'read',
  steps: 'read',
  // food-ideas.md, MCP parity: `log_water` (an insert, marked and undoable as a weigh-in). Legacy
  // grants never hold water until the app turns it on
  water: 'write',
  targets: 'read',
  health_connect: 'read',
  hurt_reports: 'read',
  // "My foods" (mcp-food-tools.md §1): list, create, change and delete them, and log one. Opt-in:
  // set only in the app's Settings, never by a preset, and offered only to an app that asks
  foods: 'write',
  // body-measurements.md §3: health-sensitive, read only; no tool reads it and the consent screen
  // doesn't offer it until one does, so no grant has it yet
  body: 'read',
  // Recipes (owner decision on #575, mcp-recipes.md): the user's own recipes and the shared library.
  // Write (mcp-recipes.md §4): create, update and delete the user's own recipes, never the library
  recipes: 'write',
  // day-tags.md §4: the neutral day tags (travel, a short night…): tag and untag a day. Health
  // (never in a preset); `read` until DAY_TAG_WRITES_LIVE (highestOn)
  day_tags: 'write',
  // day-tags.md §4: the sensitive day tags (new medicine, alcohol): health, read only (Security on #572)
  sensitive_tags: 'read',
  // mcp-food-profile.md §1 (#984): the food questions' answers, read and one-at-a-time write. A
  // health area, opt-in, behind FOOD_PROFILE_CONNECTOR; masked to none while the user's
  // eating-disorder setting is on (index.ts, the registry's areas filter)
  food_profile: 'write',
  // mcp-set-goal.md §1 (#1047): set_goal only (none or write). A health area, opt-in, behind
  // GOAL_CONNECTOR; masked to none while the eating-disorder setting is on (index.ts)
  goal: 'write',
} as const satisfies Record<string, Level>;
export type Area = keyof typeof AREAS;

/**
 * The connectors (OAuth resources) a grant can be for (mcp-live-gym.md §7): the main one, and the
 * gym one ("Nokaru gym", voice logging), which takes no new grants and stops at its cutoff
 * (mcp-one-connector.md §1, §7). The highest level is **per connector**: `gym` is the only area a
 * gym grant ever holds, up to write there. The main connector's table is AREAS.
 */
export const CONNECTORS = ['main', 'gym'] as const;
export type Connector = (typeof CONNECTORS)[number];
export const GYM_CONNECTOR_AREAS = { gym: 'write' } as const satisfies Partial<Record<Area, Level>>;
const CONNECTOR_AREAS: Record<Connector, Partial<Record<Area, Level>>> = { main: AREAS, gym: GYM_CONNECTOR_AREAS };
/** The connector a grant is for: its stored key, and the main one for anything else (every grant from before). */
export const connectorOf = (value: unknown): Connector => (value === 'gym' ? 'gym' : 'main');
/**
 * day-tags.md §4, Security's condition 5: Claude's day-tag writes stayed off until Site's reworded
 * privacy line was live (#938, 2026-12-19); on since. A code switch, never an env flag. When off,
 * `day_tags` tops out at `read` (a stored `write` reads as `read`, and the app offers no write).
 */
export const DAY_TAG_WRITES_LIVE = true;
let dayTagWrites: boolean = DAY_TAG_WRITES_LIVE;
/** Tests only: switch the day-tag writes on in this module copy (tests/helpers/day-tag-writes.ts does both copies). */
export const setDayTagWrites = (on: boolean): void => {
  dayTagWrites = on;
};

/**
 * mcp-food-profile.md §1: Claude's food-profile area. On since Site's privacy line went live (#1076,
 * 2026-12-20) after the build's review (#1077). A code switch, never an env flag. Off (or with the
 * food profile itself off), `food_profile` is offered nowhere and a stored level reads as `none`.
 */
export const FOOD_PROFILE_CONNECTOR = true;
let foodProfileConnector: boolean = FOOD_PROFILE_CONNECTOR;
/** Tests only: switch the food-profile area on in this module copy (tests/helpers/food-profile-connector.ts does both copies). */
export const setFoodProfileConnector = (on: boolean): void => {
  foodProfileConnector = on;
};
export const foodProfileConnectorOn = (): boolean => foodProfileConnector && foodProfileOn();

/**
 * mcp-set-goal.md §1 (Security on #1090): Claude's weight-goal area. On since Site's privacy line
 * went live (#1093, 2026-12-20) after the build's review (#1091). A code switch, never an env flag.
 * Off, `goal` is offered nowhere and a stored level reads as `none`.
 */
export const GOAL_CONNECTOR = true;
let goalConnector: boolean = GOAL_CONNECTOR;
/** Tests only: switch the goal area on in this module copy (tests/helpers/goal-connector.ts does both copies). */
export const setGoalConnector = (on: boolean): void => {
  goalConnector = on;
};
export const goalConnectorOn = (): boolean => goalConnector;

/**
 * mcp-plan-break.md §1 (Security on #1104): Claude's break writes (`plan_break`), on since 2026-12-20,
 * once Site's privacy line said Claude can add, end or cancel a planned break (#1106). A code switch,
 * never an env flag. Off, `plan_break` isn't listed and a call gets the area-off answer;
 * `list_breaks` works.
 */
export const BREAK_WRITES_LIVE = true;
let breakWrites: boolean = BREAK_WRITES_LIVE;
/** Tests only: switch break writes on in this module copy (tests/helpers/break-writes.ts does both copies). */
export const setBreakWrites = (on: boolean): void => {
  breakWrites = on;
};
export const breakWritesOn = (): boolean => breakWrites;

/** An area's highest level on a connector, or null when the connector never offers it. */
export const highestOn = (connector: Connector, area: Area): Level | null => {
  if (area === 'food_profile' && !foodProfileConnectorOn()) return null;
  if (area === 'goal' && !goalConnectorOn()) return null;
  const highest = CONNECTOR_AREAS[connector][area] ?? null;
  return area === 'day_tags' && highest === 'write' && !dayTagWrites ? 'read' : highest;
};

/** Health-sensitive areas: `none` by default and never in a preset (mcp-one-connector.md §3). */
export const HEALTH_AREAS: readonly Area[] = ['health_connect', 'hurt_reports', 'body', 'day_tags', 'sensitive_tags', 'food_profile', 'goal'];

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
  // activity.md §5: workouts, at gym like every other gym type (mcp-one-connector.md §3)
  'api::activity-session.activity-session': 'gym',
  // mcp-recipes.md §1 (owner decision on #575): their own area, no longer meals
  'api::user-recipe.user-recipe': 'recipes',
  // sleep.md §2: Health Connect data; no connector tool reads it in 1.6
  'api::sleep-night.sleep-night': 'health_connect',
  // body-measurements.md §3: its own area, so a grant without `body` reads no row
  'api::body-measurement.body-measurement': 'body',
  // gym.md "Kept lifts": the gym area (get_gym lists them, read-only)
  'api::kept-lift.kept-lift': 'gym',
  // training-plans.md §2, §8: the gym area (get_gym's active plan, read-only)
  'api::training-plan.training-plan': 'gym',
  // mcp-live-gym.md §2–§3: the gym area, at write on the main connector (levelNeededFor)
  [LIVE_SESSION]: 'gym',
  [LIVE_COMMAND]: 'gym',
  [LIVE_START]: 'gym',
  // day-tags.md §4: readable with day_tags **or** sensitive_tags; lib/owned.ts filters each row's
  // key to the areas the grant reads (readableDayTags)
  'api::day-tag.day-tag': 'day_tags',
  // pauses.md §4: planned breaks read with days off (dates only, not a health area)
  'api::pause.pause': 'days_off',
  // warmup-templates.md §2: the gym area, though no tool reads or writes them yet (parity is later)
  'api::warmup-template.warmup-template': 'gym',
};

export type Areas = Partial<Record<Area, Level>>;

/**
 * The level a grant needs on a type's area to read it: `read`, except the live types (presence:
 * what's open right now) on the main connector, which need `write` (mcp-one-connector.md §1). The
 * gym connector keeps its own rule until the cutoff: `read`.
 */
export const levelNeededFor = (uid: string, connector: Connector): Exclude<Level, 'none'> =>
  connector === 'main' && (LIVE_UIDS as readonly string[]).includes(uid) ? 'write' : 'read';

const isArea = (key: string): key is Area => Object.prototype.hasOwnProperty.call(AREAS, key);
const isLevel = (value: unknown): value is Level => typeof value === 'string' && (LEVELS as readonly string[]).includes(value);

/**
 * Areas the read-only consent wording never named ("food log, calories and protein, weight and
 * trend, gym sessions, steps and targets", copy.ts `consent.read`), so a legacy grant never covers
 * them: they need a fresh per-area consent. Water (added in v1.3.0), check-ins (security) and My
 * foods (security, on #273), body measurements (body-measurements.md §3), and recipes (security on
 * #598: find_recipes).
 */
export const NOT_IN_LEGACY: readonly Area[] = ['water', 'checkins', 'foods', 'body', 'recipes', 'day_tags', 'sensitive_tags', 'food_profile', 'goal'];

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
 * is never a legacy grant (null reads as nothing).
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
 * A new connection's levels (mcp-one-connector.md §2): read on every non-health area the app has a
 * toggle for, write off everywhere, and the health areas, `foods` and `body` at none.
 */
export function startingLevels(): Areas {
  const out: Areas = {};
  for (const area of Object.keys(AREAS) as Area[]) out[area] = 'none';
  for (const row of AREA_TABLE) if (!row.health && !OPT_IN_AREAS.includes(row.id)) out[row.id] = 'read';
  return out;
}

/** The plain consent screen's wording version (mcp-one-connector.md §2). */
export const ONE_CONNECTOR_WORDING = 'draft-G-one-connector-2026-12-07';

export type AreaChange = { area: Area; from: Level; to: Level };
export type ChangePlan =
  | { ok: true; next: Areas; changes: AreaChange[]; raises: AreaChange[] }
  | { ok: false; code: 'invalid_areas' | 'gym_line_required' };

/**
 * Areas the app turns on one by one and only when it asks for them (mcp-food-tools.md §1, App 1 on
 * #858): a shipped app's "Read only" preset raises every area the server lists, so these are listed
 * (and changeable) only for a request with `?include=<area>`, and no preset ever raises them.
 */
export const OPT_IN_AREAS: readonly Area[] = ['foods', 'food_profile', 'goal'];

/** The presets the app offers (mcp-one-connector.md §3). They never touch a health area. */
export const PRESETS = ['read_only', 'read_write_all'] as const;
export type Preset = (typeof PRESETS)[number];

/**
 * The most `read_write_all` sets an area to on a connector (mcp-one-connector.md §3): none for the
 * health areas (presets never touch them), `read` for `gym` (its write carries presence, so only
 * its own toggle turns it on), and the area's highest elsewhere. Null where the connector never
 * offers the area.
 */
export function presetHighestOn(connector: Connector, area: Area): Level | null {
  const highest = highestOn(connector, area);
  if (!highest) return null;
  if (HEALTH_AREAS.includes(area) || OPT_IN_AREAS.includes(area)) return 'none';
  if (area === 'gym') return 'read';
  return highest;
}

/**
 * What a settings PATCH changes (mcp-one-connector.md §3), all or nothing. Levels are toggles set
 * only from the signed-in app: there is no consented ceiling and no step-up.
 * - `requested` is a merge: an area it leaves out keeps its level, and one sent at its current
 *   level is no change. A `preset` sets every non-health area first (read_only: `read`;
 *   read_write_all: presetHighestOn), then `requested` overrides it.
 * - Every level must be a known level on a known area, at most the area's highest on the connector,
 *   else `invalid_areas`; so is turning on an area the app has no toggle for (offeredOn). A gym
 *   grant holds only `gym`: other areas sent to it are dropped.
 * - Raising `gym` (by `requested` or a preset) needs `gymLineShown` (the 1.9 app showed the Gym
 *   line), else `gym_line_required`. Lowering never needs it.
 * - `raises` are the changes that go up; `changes` every one.
 */
export function planAreaChange(input: {
  current: Areas;
  requested: Record<string, unknown>;
  preset?: Preset;
  gymLineShown?: boolean;
  /** The grant's connector: its areas and highest levels. Default: the main one. */
  connector?: Connector;
  /** The opt-in areas this request asked for (`?include=foods`); a change to any other is refused. */
  optIn?: readonly Area[];
}): ChangePlan {
  const connector = input.connector ?? 'main';
  const table = CONNECTOR_AREAS[connector];
  const target: Areas = { ...input.current };
  if (input.preset) {
    for (const area of Object.keys(table) as Area[]) {
      if (HEALTH_AREAS.includes(area) || OPT_IN_AREAS.includes(area) || !offeredOn(connector, area)) continue;
      target[area] = input.preset === 'read_only' ? 'read' : (presetHighestOn(connector, area) as Level);
    }
  }
  for (const [key, value] of Object.entries(input.requested)) {
    if (!isArea(key) || !isLevel(value)) return { ok: false, code: 'invalid_areas' };
    const highest = highestOn(connector, key);
    // A gym grant holds only `gym`: any other area it is sent is dropped (mcp-live-gym.md §7), never stored
    if (!highest && connector !== 'main') continue;
    if (!highest || RANK[value] > RANK[highest]) return { ok: false, code: 'invalid_areas' };
    // An area the app has no toggle for (`foods`, `body`: no tool reads them yet) can't be turned
    // on; turning it off is always fine
    if (!offeredOn(connector, key) && value !== 'none') return { ok: false, code: 'invalid_areas' };
    // An opt-in area changes only from a request that asked for it (mcp-food-tools.md §1); resending
    // its current level is no change
    if (OPT_IN_AREAS.includes(key) && !(input.optIn ?? []).includes(key) && value !== levelOf(input.current, key)) return { ok: false, code: 'invalid_areas' };
    target[key] = value;
  }
  const changes: AreaChange[] = [];
  for (const area of Object.keys(table) as Area[]) {
    const from = levelOf(input.current, area);
    const to = levelOf(target, area);
    if (from !== to) changes.push({ area, from, to });
  }
  const raises = changes.filter((c) => RANK[c.to] > RANK[c.from]);
  if (raises.some((c) => c.area === 'gym') && input.gymLineShown !== true) return { ok: false, code: 'gym_line_required' };
  const next: Areas = {};
  for (const area of Object.keys(table) as Area[]) next[area] = levelOf(target, area);
  return { ok: true, next, changes, raises };
}

/**
 * The `ceiling` the GET still answers, for 1.8 and older apps (mcp-one-connector.md §3, "The
 * wire"): they show their toggles only when it is present and cap every choice by it. Each area's
 * highest on the grant's connector, except `gym` on the main connector: its current level, capped at
 * `read`, so a 1.8 app never sends a Gym raise (it can't send `gymLineShown`). Never read on a PATCH.
 */
export function ceilingForOlderApps(connector: Connector, current: Areas): Areas {
  if (connector === 'gym') return { ...GYM_CONNECTOR_AREAS };
  const out: Areas = {};
  for (const area of Object.keys(AREAS) as Area[]) out[area] = highestOn('main', area) as Level;
  // An older app never offers an opt-in area (mcp-food-tools.md §1)
  for (const area of OPT_IN_AREAS) out[area] = 'none';
  out.gym = RANK[levelOf(current, 'gym')] >= RANK.read ? 'read' : 'none';
  return out;
}

/**
 * The area table the app draws Settings › Claude access from (mcp-one-connector.md §3), in display
 * order. The labels and one-line descriptions are the server's, so a new area needs no app release.
 * `writeLine` is null where the highest level is `read`.
 */
export const AREA_TABLE: ReadonlyArray<{ id: Area; label: string; readLine: string; writeLine: string | null; health: boolean }> = [
  { id: 'meals', label: 'Meals', readLine: 'See your food log and saved meals.', writeLine: 'Log, change and delete meals for you.', health: false },
  { id: 'weights', label: 'Weight', readLine: 'See your weigh-ins and trend.', writeLine: 'Log a weigh-in for you.', health: false },
  { id: 'days_off', label: 'Days off', readLine: 'See your days off.', writeLine: 'Mark a day off for you.', health: false },
  {
    id: 'gym',
    label: 'Gym',
    readLine: 'See your gyms, gym sessions, workouts and push-up surface. Workouts and numbers from Health Connect also need the Health Connect toggle.',
    // mcp-one-connector.md §1, §3 and mcp-voice-control.md: the live and voice tools (and presence)
    // and the push-up surface. Display text only: no consent version or grant follows it
    writeLine: 'In your open workout, log sets, skip or add a lift, change the next weight, and end it once every set is done. Ask to start a workout, see whether you’re working out right now, and change your push-up surface.',
    health: false,
  },
  { id: 'checkins', label: 'Check-ins', readLine: 'See your weekly check-ins.', writeLine: null, health: false },
  { id: 'steps', label: 'Steps', readLine: 'See your daily steps.', writeLine: null, health: false },
  { id: 'water', label: 'Water', readLine: 'See your water log and goal.', writeLine: 'Log water for you.', health: false },
  { id: 'targets', label: 'Targets and settings', readLine: 'See your targets, units and time zone.', writeLine: null, health: false },
  { id: 'recipes', label: 'Recipes', readLine: 'See your own recipes and the recipe library.', writeLine: 'Create, change and delete your own recipes.', health: false },
  // mcp-food-tools.md §1: opt-in, listed only with `?include=foods`
  { id: 'foods', label: 'My foods', readLine: 'See your My foods.', writeLine: 'Add, change and delete your My foods, and log one as a meal.', health: false },
  {
    id: 'health_connect',
    label: 'Health Connect',
    readLine: 'See data from Health Connect: imported workouts and weigh-ins, heart rate, calories and distances.',
    writeLine: null,
    health: true,
  },
  { id: 'hurt_reports', label: '“Something hurt” notes', readLine: 'See whether something hurt during a workout, where, and your short note.', writeLine: null, health: true },
  // day-tags.md §4 (Security, 2026-12-19): both tag areas are health areas, each its own switch
  { id: 'day_tags', label: 'Day tags', readLine: 'See your day tags, like travel or a short night.', writeLine: 'Tag or untag a day for you (not medicine or alcohol).', health: true },
  { id: 'sensitive_tags', label: 'Medicine and alcohol tags', readLine: 'See your New medicine and Alcohol day tags.', writeLine: null, health: true },
  // mcp-food-profile.md §1: opt-in (`?include=food_profile`), a health area
  {
    id: 'food_profile',
    label: 'Food preferences',
    readLine: 'See your food questions’ answers (cuisines, foods you like or avoid, textures, spice, cooking time and equipment, your note).',
    writeLine: 'Update your food questions’ answers, one at a time. Changing an answer you already gave asks you first.',
    health: true,
  },
  // mcp-set-goal.md §1: opt-in (`?include=goal`), a health area, write only
  {
    id: 'goal',
    label: 'Weight goal',
    readLine: 'Switch between losing and keeping your weight steady, and set your goal weight. Claude asks you first every time.',
    writeLine: 'Switch between losing and keeping your weight steady, and set your goal weight. Claude asks you first every time.',
    health: true,
  },
];

/** Whether the app has a toggle for an area on a connector: the area table's rows on the main one. */
export function offeredOn(connector: Connector, area: Area): boolean {
  if (!highestOn(connector, area)) return false;
  return connector !== 'main' || AREA_TABLE.some((row) => row.id === area);
}

/**
 * The area table on a connector, as the GET answers it: each row with its highest and preset levels.
 * An opt-in area's row only when the request asked for it (`optIn`).
 */
export function areaTableOn(connector: Connector, optIn: readonly Area[] = []) {
  return AREA_TABLE.filter((row) => highestOn(connector, row.id) && (!OPT_IN_AREAS.includes(row.id) || optIn.includes(row.id))).map((row) => {
    const highest = highestOn(connector, row.id) as Level;
    return { id: row.id, label: row.label, highest, presetHighest: presetHighestOn(connector, row.id) as Level, health: row.health, readLine: row.readLine, writeLine: highest === 'write' ? row.writeLine : null };
  });
}
