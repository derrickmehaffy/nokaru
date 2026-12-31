import type { Core } from '@strapi/strapi';

import type { AccessGrant } from '../plugins/end-users-mcp/server/services/tokens';
import { allows, areaOfUid, connectorOf, effectiveAreas, levelNeededFor, type Area, type Areas, type Connector } from './mcp-areas';
import { liveReader, type LiveAnswer, type LogSetInput, type RateSetInput, type SetWeightInput } from './mcp-live';
import { isPerUser, type PerUserUid } from './per-user';
import { NEUTRAL_DAY_TAGS, SENSITIVE_DAY_TAGS, type NeutralDayTag, type SyncedDayTag } from '../shared/day-tags';
import type { RecipeWriters } from './mcp-recipe-write';
import type { RecipeListAnswer } from './mcp-recipe-lists';
import type { FoodWriters } from './mcp-food-write';
import type { PastSetWriters } from './mcp-past-sets';
import { getFoodProfile } from './food-profile';
import type { FoodProfile } from '../shared/food-profile';
import type { FoodProfileWriters } from './mcp-food-profile';
import type { GoalWriters } from './mcp-goal';
import type { BreakWriters } from './mcp-breaks';
export type { PastSetAnswer } from './mcp-past-sets';

/**
 * Owner-scoped reads for the Claude connector's tools (spec §14, plan D6). Tool code reads data
 * only through these: `owner = user` is always applied, tombstones are always left out, only the
 * listed fields are selected, and pages are in keyset order (`orderBy`, then id). EU-019 asks the
 * end-users plugin for a supported `queryAs(auth)` that applies its "is the owner" condition
 * outside a Content API request; until then, this.
 */

export type Where = Record<string, unknown>;

/** Who is reading: the verified MCP grant's user, and its levels per area in effect (lib/mcp-areas.ts). */
export interface Reader {
  userId: number;
  areas: Areas;
  /** The grant's connector: the live types need `gym: write` on the main one (mcp-one-connector.md §1). */
  connector?: Connector;
}

/**
 * A read of an area the grant doesn't have at `read` or above (M7, mcp-write.md §3). Tools that read
 * several areas catch it and leave that part out (an absent key, never an empty one); a tool whose
 * only area is denied is hidden from the grant in the first place.
 */
export class AreaDenied extends Error {
  constructor(readonly area: Area | null) {
    super('area not granted');
    this.name = 'AreaDenied';
  }
}

/**
 * The type's area must be granted at the level it needs (`read`; the live types `write` on the main
 * connector, levelNeededFor); an unmapped type is never readable (mcp-write.md req. 6). No consent
 * wording is checked: every type follows its area (mcp-one-connector.md §3).
 */
const assertArea = (uid: string, reader: Reader) => {
  // day-tags.md §4: either tag area reads the type; dayTagFilter narrows the rows to its keys
  if (uid === DAY_TAG) {
    if (readableDayTags(reader.areas).length === 0) throw new AreaDenied('day_tags');
    return;
  }
  const area = areaOfUid(uid);
  if (!area || !allows(reader.areas, area, levelNeededFor(uid, reader.connector ?? 'main'))) throw new AreaDenied(area);
};

/**
 * Health Connect numbers on a row (activity.md §1a, §2, §6): `enrichment` and a Health Connect
 * `distanceM` (with its `distanceSource`) on an activity session, `enrichment` on a
 * gym session and each of its cardio blocks, and each gym set's `hr`. Without the `health_connect`
 * area they are null: the field is filtered, not the row. Applied here on every read, so no tool can forget it.
 */
const ENRICHED: Record<string, (row: Record<string, unknown>) => Record<string, unknown>> = {
  // An activity: its enrichment, and a distance read from Health Connect (activity.md §1a, security on
  // #383). A read that selects distanceM without distanceSource can't tell, so its distance is null
  'api::activity-session.activity-session': (row) => {
    const out: Record<string, unknown> = { ...row };
    if ('enrichment' in out) out.enrichment = null;
    if ('distanceM' in out && (!('distanceSource' in out) || out.distanceSource === 'health_connect')) out.distanceM = null;
    if (out.distanceSource === 'health_connect') out.distanceSource = null;
    return out;
  },
  // A gym session: its own enrichment, each cardio block's, and each set's heart rate
  'api::workout-session.workout-session': (row) => {
    const out: Record<string, unknown> = { ...row };
    if ('enrichment' in out) out.enrichment = null;
    if (Array.isArray(row.cardio)) out.cardio = row.cardio.map((b: unknown) => (b && typeof b === 'object' ? { ...(b as object), enrichment: null } : b));
    if (Array.isArray(row.sets)) out.sets = row.sets.map((x: unknown) => (x && typeof x === 'object' ? { ...(x as object), hr: null } : x));
    return out;
  },
};
const redact = <T extends Record<string, unknown>>(uid: string, reader: Reader, row: T): T =>
  allows(reader.areas, 'health_connect', 'read') || !ENRICHED[uid] ? row : (ENRICHED[uid](row) as T);

/**
 * Health Connect rows are left out unless the grant has the `health_connect` area (SEC-031), for
 * every type whose `source` can be `health_connect`, and for weights any row with an `externalId`
 * (SEC-069): applied here, so no tool can forget it, and it composes with the type's own area (req. 7).
 */
const healthConnect = (strapi: Core.Strapi, uid: string, reader: Reader): Where => {
  if (allows(reader.areas, 'health_connect', 'read')) return {};
  // SEC-069: an imported weigh-in the user edited becomes `source: manual` but keeps its Health
  // Connect record id, so for weights any `externalId` marks Health Connect data too. Weights only:
  // a Nokaru-timed workout matched to Health Connect carries an id and stays the user's own.
  if (uid === 'api::weight-entry.weight-entry') return { $and: [{ source: { $ne: 'health_connect' } }, { externalId: { $null: true } }] };
  const source = (strapi.contentType(uid as never) as unknown as { attributes?: Record<string, unknown> } | undefined)?.attributes?.source as { enum?: string[] } | undefined;
  return source?.enum?.includes('health_connect') ? { source: { $ne: 'health_connect' } } : {};
};

const DAY_TAG = 'api::day-tag.day-tag';

/**
 * The day-tag keys a grant reads (day-tags.md §4): the neutral ones with `day_tags`, the sensitive
 * ones with `sensitive_tags`. Period is never on the server, so never here.
 */
export const readableDayTags = (areas: Areas): SyncedDayTag[] => [
  ...(allows(areas, 'day_tags', 'read') ? NEUTRAL_DAY_TAGS : []),
  ...(allows(areas, 'sensitive_tags', 'read') ? SENSITIVE_DAY_TAGS : []),
];

/**
 * Day-tag rows are narrowed to the keys the grant reads, on every read here, so no tool can forget
 * it: a filtered-out tag is absent, never hinted at (day-tags.md §4).
 */
const dayTagFilter = (uid: string, reader: Reader): Where => (uid === DAY_TAG ? { tag: { $in: readableDayTags(reader.areas) } } : {});

export interface ListOptions {
  fields: string[];
  /** Extra conditions (never `owner` or `deletedAt`: those are fixed here). */
  where?: Where;
  /** A sortable field; ties broken by id. Default: id. */
  orderBy?: string;
  /** Default ascending. */
  direction?: 'asc' | 'desc';
  /** At most this many rows (1–500). */
  limit: number;
  /** The keyset position after which to continue (from a previous page's `next`). */
  after?: { value: unknown; id: number } | null;
}

export interface Page<T> {
  rows: T[];
  /** The position to pass as `after` for the next page, or null when this was the last. */
  next: { value: unknown; id: number } | null;
}

const assertUid = (uid: string): PerUserUid => {
  if (!isPerUser(uid)) throw new Error(`owned: ${uid} is not a per-user type`);
  return uid;
};

const assertWhere = (where: Where | undefined) => {
  for (const key of Object.keys(where ?? {})) {
    if (key === 'owner' || key === 'deletedAt' || key === 'source' || key === '$or' || key === '$not') throw new Error(`owned: ${key} cannot be set by a caller`);
  }
};

const fieldsOf = (fields: string[], orderBy: string) => [...new Set(['id', orderBy, ...fields])].filter((f) => f !== 'owner');

export async function listOwned<T extends Record<string, unknown>>(strapi: Core.Strapi, uid: string, reader: Reader, opts: ListOptions): Promise<Page<T>> {
  assertUid(uid);
  assertArea(uid, reader);
  assertWhere(opts.where);
  const orderBy = opts.orderBy ?? 'id';
  const dir = opts.direction ?? 'asc';
  const past = dir === 'asc' ? '$gt' : '$lt';
  const limit = Math.min(500, Math.max(1, Math.floor(opts.limit)));
  const after = opts.after
    ? orderBy === 'id'
      ? { id: { [past]: opts.after.id } }
      : { $or: [{ [orderBy]: { [past]: opts.after.value } }, { [orderBy]: opts.after.value, id: { [past]: opts.after.id } }] }
    : {};
  const rows = (await strapi.db.query(uid).findMany({
    select: fieldsOf(opts.fields, orderBy),
    where: { $and: [{ owner: { id: reader.userId } }, { deletedAt: null }, healthConnect(strapi, uid, reader), dayTagFilter(uid, reader), opts.where ?? {}, after] },
    orderBy: orderBy === 'id' ? [{ id: dir }] : [{ [orderBy]: dir }, { id: dir }],
    limit: limit + 1,
  })) as T[];
  const more = rows.length > limit;
  const page = (more ? rows.slice(0, limit) : rows).map((row) => redact(uid, reader, row));
  const last = page[page.length - 1] as T | undefined;
  return { rows: page, next: more && last ? { value: last[orderBy], id: last.id as number } : null };
}

export async function getOwned<T extends Record<string, unknown>>(strapi: Core.Strapi, uid: string, reader: Reader, documentId: string, fields: string[]): Promise<T | null> {
  assertUid(uid);
  assertArea(uid, reader);
  const row = (await strapi.db.query(uid).findOne({
    select: fieldsOf(fields, 'id'),
    where: { $and: [{ owner: { id: reader.userId } }, { deletedAt: null }, healthConnect(strapi, uid, reader), dayTagFilter(uid, reader), { documentId }] },
  })) as T | null;
  return row ? redact(uid, reader, row) : null;
}

/** Every matching row, page by page, up to `max` (a guard, not a page size). */
export async function listAllOwned<T extends Record<string, unknown>>(strapi: Core.Strapi, uid: string, reader: Reader, opts: Omit<ListOptions, 'limit' | 'after'> & { max: number }): Promise<T[]> {
  const out: T[] = [];
  let after: ListOptions['after'] = null;
  do {
    const page: Page<T> = await listOwned<T>(strapi, uid, reader, { ...opts, limit: Math.min(500, opts.max - out.length), after });
    out.push(...page.rows);
    after = page.next;
  } while (after && out.length < opts.max);
  return out;
}

/** Profile fields any grant may read: preferences the tools need for dates and units, not targets. */
export const PROFILE_PREFERENCES = ['timezone', 'units', 'showBothUnits'];

/**
 * Profile fields a grant with `targets` may read beyond the preferences: what the tools need to
 * compute the targets as the app does (mcp-tools/common.ts `userSetup`), the water goal (`list_water`'s
 * `goalMl`), and the start date `get_month_review` counts from (#961: used as a filter, never answered).
 */
export const PROFILE_TARGET_FIELDS = ['formulaBasis', 'birthDate', 'heightCm', 'startWeightKg', 'goalWeightKg', 'activityLevel', 'calorieTarget', 'proteinTargetG', 'stepsTarget', 'targetsVersion', 'waterGoalMl', 'startDate', 'goal', 'maintainWeightKg', 'maintainSince'];

/**
 * Profile fields never on the connector, whatever the grant (profile.md; food-ideas.md, Security's
 * build notes): the eating-disorder setting. A tool asking for one gets an error, never the value.
 * The allow-list already leaves it out; this list says so by name, and a test keeps them apart.
 */
export const PROFILE_NEVER_ON_CONNECTOR = ['eatingDisorderSafe'];

/** Every profile field the connector may ever read (Security on #579): anything else is refused. */
export const PROFILE_CONNECTOR_FIELDS: readonly string[] = [...PROFILE_PREFERENCES, ...PROFILE_TARGET_FIELDS];

/**
 * Profile fields one area reads, beyond the global allow-list (profile.md `pushupRung`, Security on
 * #694): only a grant with that area at read gets them, whatever else it holds. Never in PROFILE_CONNECTOR_FIELDS, so no other grant can read them.
 */
export const PROFILE_AREA_FIELDS: Readonly<Partial<Record<Area, readonly string[]>>> = { gym: ['pushupRung'] };
const areaOfProfileField = (field: string): Area | null => {
  for (const [area, fields] of Object.entries(PROFILE_AREA_FIELDS) as Array<[Area, readonly string[]]>) if (fields.includes(field)) return area;
  return null;
};

/** The shared library's fields the connector may read (mcp-recipes.md §2): all of a recipe, nothing private. */
export const LIBRARY_RECIPE_FIELDS: readonly string[] = ['documentId', 'title', 'summary', 'ingredients', 'steps', 'prepMinutes', 'servings', 'caloriesPerServing', 'proteinPerServing', 'tags', 'equipment', 'keepsDays', 'freezes'];
/** At most this many library recipes per read: a guard, well above the library's size. */
export const MAX_LIBRARY_READ = 2000;

/**
 * The shared recipe library (`api::recipe.recipe`, not per-user): for a grant with `recipes` at
 * read only (mcp-recipes.md §1), and only the listed fields.
 */
export async function readLibrary(strapi: Core.Strapi, reader: Reader, fields: string[], documentId?: string): Promise<Record<string, unknown>[]> {
  if (!allows(reader.areas, 'recipes', 'read')) throw new AreaDenied('recipes');
  if (!Array.isArray(fields) || fields.length === 0 || fields.some((f) => !LIBRARY_RECIPE_FIELDS.includes(f))) throw new Error('owned: not a library recipe field');
  return (await strapi.db.query('api::recipe.recipe').findMany({
    select: [...new Set(['id', 'documentId', ...fields])],
    where: documentId === undefined ? {} : { documentId },
    orderBy: [{ id: 'asc' }],
    limit: documentId === undefined ? MAX_LIBRARY_READ : 1,
  })) as Record<string, unknown>[];
}

/** The user's own profile fields (the end-users profile), or null before setup. */
export async function getOwnProfile(strapi: Core.Strapi, userDocumentId: string, fields: string[]): Promise<Record<string, unknown> | null> {
  return (await strapi.plugin('end-users').service('profile').findForUser(userDocumentId, { fields })) as Record<string, unknown> | null;
}

/**
 * The readers an MCP tool handler gets (SEC-034): every one bound to the verified grant, so the
 * owner, tombstone and Health Connect filters can't be skipped or widened. The registry builds a
 * fresh set per call; a tool never sees `strapi` or a database handle.
 */
export interface OwnedReaders {
  list<T extends Record<string, unknown>>(uid: string, opts: ListOptions): Promise<Page<T>>;
  listAll<T extends Record<string, unknown>>(uid: string, opts: Omit<ListOptions, 'limit' | 'after'> & { max: number }): Promise<T[]>;
  get<T extends Record<string, unknown>>(uid: string, documentId: string, fields: string[]): Promise<T | null>;
  /** The user's own profile fields. */
  profile(fields: string[]): Promise<Record<string, unknown> | null>;
  /** The shared recipe library (mcp-recipes.md §2): needs `recipes` at read; only LIBRARY_RECIPE_FIELDS. */
  library(fields: string[]): Promise<Record<string, unknown>[]>;
  /** One library recipe by documentId, or null. Same rules as `library`. */
  libraryRecipe(documentId: string, fields: string[]): Promise<Record<string, unknown> | null>;
  /**
   * Whether the user hid a recipe (mcp-recipes.md §2–§3): a test, never the list, so a tool can leave
   * hidden recipes out without being able to answer them. Needs `recipes` at read.
   */
  hiddenRecipes(): Promise<(documentId: string) => boolean>;
  /**
   * The workout open on the phone, from the projection (mcp-live-gym.md §5–§6): only for a gym
   * connector grant with `gym` at read on the gym wording, else refused.
   */
  liveStatus(): Promise<LiveAnswer>;
  /**
   * mcp-food-profile.md §3: the user's own food profile, or null with none (no row is made). Needs
   * `food_profile` at read; the eating-disorder setting already masked the area (index.ts).
   */
  foodProfile(): Promise<FoodProfile | null>;
}

/** What an MCP write answers (M7b): the entry, and whether it was made now or already existed (a retry). */
export interface WriteAnswer {
  documentId: string;
  clientId: string;
  localDate: string;
  status: 'created' | 'existing';
}

/**
 * The writes an MCP write tool gets (M7b, lib/mcp-write.ts): each bound to the verified grant, and
 * a tool gets **only its own** (the others are absent). Weights, days off and water are insert-only:
 * there is no update or delete for them (mcp-write.md requirement 11).
 */
export interface OwnedWriters {
  logWeight?(input: { clientId: string; kg: number; localDate?: string }): Promise<WriteAnswer>;
  markDayOff?(input: { clientId: string; localDate: string }): Promise<WriteAnswer>;
  logMeal?(input: { clientId: string; text: string; localDate?: string; slot?: 'breakfast' | 'lunch' | 'dinner' | 'snack' }): Promise<MealAnswer>;
  /** A hand edit of the allowlisted fields only (mcp-write.md req. 12); never re-estimated. */
  updateMeal?(input: { documentId: string; calories?: number; proteinG?: number; description?: string; slot?: string; eatenAt?: string }): Promise<MealAnswer>;
  /** A tombstone, as the app's delete (req. 10). */
  deleteMeal?(input: { documentId: string }): Promise<MealAnswer>;
  /** One drink, in ml (food-ideas.md, MCP parity): insert-only, as a weigh-in. */
  logWater?(input: { clientId: string; amountMl: number; localDate?: string }): Promise<WaterAnswer>;
  /** day-tags.md §4: a neutral tag on a date; `existing` when the date already has it live. */
  tagDay?(input: { clientId: string; localDate?: string; tag: NeutralDayTag }): Promise<DayTagAnswer>;
  /** day-tags.md §4: tombstones the live neutral tag on a date; `absent` when there is none. */
  untagDay?(input: { localDate: string; tag: NeutralDayTag }): Promise<DayTagAnswer>;
  /** The user's own recipes (mcp-recipes.md §4): update and delete answer a preview without `confirmToken`. */
  createRecipe?: RecipeWriters['createRecipe'];
  /** Usuals and My foods (mcp-food-tools.md §2–§3): deletes answer a preview without `confirmToken`. */
  saveUsual?: FoodWriters['saveUsual'];
  updateUsual?: FoodWriters['updateUsual'];
  deleteUsual?: FoodWriters['deleteUsual'];
  logUsual?: FoodWriters['logUsual'];
  createFood?: FoodWriters['createFood'];
  updateFood?: FoodWriters['updateFood'];
  deleteFood?: FoodWriters['deleteFood'];
  logFood?: FoodWriters['logFood'];
  updateRecipe?: RecipeWriters['updateRecipe'];
  deleteRecipe?: RecipeWriters['deleteRecipe'];
  /** Live gym commands (mcp-live-gym.md §6): appended for the phone, never a write to a session. */
  logSet?(input: LogSetInput): Promise<LiveAnswer>;
  doLater?(input: { clientId: string }): Promise<LiveAnswer>;
  undoLast?(input: { clientId: string }): Promise<LiveAnswer>;
  // mcp-voice-control.md
  startWorkout?(input: { clientId: string; repeat?: boolean }): Promise<LiveAnswer>;
  endWorkout?(input: { clientId: string; confirm?: boolean }): Promise<LiveAnswer>;
  skipLift?(input: { clientId: string; confirm?: boolean }): Promise<LiveAnswer>;
  setNextWeight?(input: SetWeightInput): Promise<LiveAnswer>;
  addLift?(input: { clientId: string; exerciseId: string }): Promise<LiveAnswer>;
  rateSet?(input: RateSetInput): Promise<LiveAnswer>;
  /** Past-session set edits (mcp-past-sets.md): one set of one finished session per call. */
  addPastSet?: PastSetWriters['addPastSet'];
  updatePastSet?: PastSetWriters['updatePastSet'];
  // mcp-food-profile.md §4
  updateFoodProfile?: FoodProfileWriters['updateFoodProfile'];
  // mcp-set-goal.md §3
  setGoal?: GoalWriters['setGoal'];
  // mcp-plan-break.md §3
  planBreak?: BreakWriters['planBreak'];
  removePastSet?: PastSetWriters['removePastSet'];
  /** mcp-past-sets.md §7: one exercise of a finished session made another lift, or a lift added. */
  changePastLift?: PastSetWriters['changePastLift'];
  addPastLift?: PastSetWriters['addPastLift'];
  /** The push-up ladder's surface (profile.md `pushupRung`): one profile field, nothing else. */
  setPushupRung?(input: { rung: string }): Promise<PushupRungAnswer>;
  /** #960: one recipe in or out of the favourites, or of "Not for me" (the profile's two lists). */
  setRecipeFavorite?(input: { recipeId: string; favorite: boolean }): Promise<RecipeListAnswer>;
  setRecipeHidden?(input: { recipeId: string; hidden: boolean }): Promise<RecipeListAnswer>;
  /** gym.md "Setup notes": one lift's note on the default gym; null clears it. */
  setSetupNote?(input: { exerciseId: string; note: string | null }): Promise<SetupNoteAnswer>;
}

/** What `set_setup_note` answers: the lift, the note now stored (null: none), and whether it changed. */
export interface SetupNoteAnswer {
  exerciseId: string;
  note: string | null;
  status: 'updated' | 'unchanged';
}

/** What the rung tools answer (profile.md `pushupRung`): the rung (null: not chosen), its step of six. */
export interface PushupRungAnswer {
  rung: string | null;
  step: number;
  of: number;
  /** set_pushup_rung only: `unchanged` when it was already that rung (nothing written, no change row). */
  status?: 'updated' | 'unchanged';
}

/** What `tag_day` and `untag_day` answer (day-tags.md §4): the row (null when absent), the date and key. */
export interface DayTagAnswer {
  documentId: string | null;
  clientId: string | null;
  localDate: string;
  tag: NeutralDayTag;
  status: 'created' | 'existing' | 'removed' | 'absent';
}

/** What `log_water` answers: the entry, and the amount stored (null on a retry, which never re-reads it). */
export interface WaterAnswer extends WriteAnswer {
  amountMl: number | null;
}

/** What a meal tool answers (M7b): the entry, and the totals now stored (none for a delete). */
export interface MealAnswer {
  documentId: string;
  clientId: string;
  localDate: string;
  status: 'created' | 'existing' | 'updated' | 'deleted';
  calories?: number | null;
  proteinG?: number | null;
  estimateStatus?: string | null;
  /** food-memory.md §6: the rows (1-based) that used the user's own numbers, where from and when. */
  yourNumbers?: Array<{ item: number; from: 'food' | 'edit' | 'label' | 'usual' | 'fix'; date: string }>;
}

export const ownedReaders =
  (strapi: Core.Strapi) =>
  (grant: { userId: number; userDocumentId: string; includeHealthConnect: boolean; areas: unknown; consentVersion?: string | null; connector?: string; grantId?: number }): OwnedReaders => {
    // The levels as stored on the grant this call verified (a change in the app applies at once),
    // on its own connector (mcp-live-gym.md §7)
    const connector = connectorOf(grant.connector);
    const reader: Reader = { userId: grant.userId, areas: effectiveAreas(grant.areas, grant.includeHealthConnect, connector), connector };
    return Object.freeze({
      list: (uid, opts) => listOwned(strapi, uid, reader, opts),
      listAll: (uid, opts) => listAllOwned(strapi, uid, reader, opts),
      get: (uid, documentId, fields) => getOwned(strapi, uid, reader, documentId, fields),
      // An allow-list (Security on #579): at least one field, each one the connector may read; anything
      // else (an empty list, an unknown field, a never-field) is refused for every grant, so no
      // future tool can read the whole profile. Beyond the preferences is the targets area. Async,
      // so a refusal is always a rejected promise
      profile: async (fields) => {
        if (!Array.isArray(fields) || fields.length === 0) throw new Error('Ask for at least one profile field.');
        const ofArea = (f: string) => (PROFILE_CONNECTOR_FIELDS.includes(f) ? null : areaOfProfileField(f));
        if (fields.some((f) => PROFILE_NEVER_ON_CONNECTOR.includes(f) || (!PROFILE_CONNECTOR_FIELDS.includes(f) && !ofArea(f))))
          throw new Error('That profile field is not available to connected apps.');
        if (fields.some((f) => PROFILE_CONNECTOR_FIELDS.includes(f) && !PROFILE_PREFERENCES.includes(f)) && !allows(reader.areas, 'targets', 'read')) throw new AreaDenied('targets');
        // An area's own fields (PROFILE_AREA_FIELDS): that area at read, never targets or any other
        for (const f of fields) {
          const area = ofArea(f);
          if (area && !allows(reader.areas, area, 'read')) throw new AreaDenied(area);
        }
        // preferences.md §5 (Security on #894): `showBothUnits` is derived here from the stored
        // preferences; the object itself is never readable, so a later key can't reach a tool
        const wantsShowBoth = fields.includes('showBothUnits');
        const stored = fields.filter((f) => f !== 'showBothUnits');
        const row = await getOwnProfile(strapi, grant.userDocumentId, wantsShowBoth ? [...stored, 'preferences'] : stored);
        if (!wantsShowBoth || !row) return row;
        const { preferences, ...rest } = row;
        return { ...rest, showBothUnits: !!preferences && typeof preferences === 'object' && (preferences as { showBothUnits?: unknown }).showBothUnits === true };
      },
      library: (fields) => readLibrary(strapi, reader, fields),
      libraryRecipe: async (documentId, fields) => (await readLibrary(strapi, reader, fields, documentId))[0] ?? null,
      hiddenRecipes: async () => {
        if (!allows(reader.areas, 'recipes', 'read')) throw new AreaDenied('recipes');
        const row = await getOwnProfile(strapi, grant.userDocumentId, ['hiddenRecipes']);
        const hidden = new Set(Array.isArray(row?.hiddenRecipes) ? (row.hiddenRecipes as unknown[]).filter((id): id is string => typeof id === 'string') : []);
        return (documentId: string) => hidden.has(documentId);
      },
      liveStatus: liveReader(strapi, grant as AccessGrant),
      foodProfile: async () => {
        if (!allows(reader.areas, 'food_profile', 'read')) throw new AreaDenied('food_profile');
        return getFoodProfile(strapi, grant.userId);
      },
    } as OwnedReaders);
  };
