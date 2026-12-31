import type { Core } from '@strapi/strapi';

import { allows, connectorOf, effectiveAreas, type Area } from './mcp-areas';
import { MARKED_UIDS, type MarkedUid } from './mcp-marker';
import { PUSHUP_RUNG_CHANGE, SETUP_NOTE_CHANGE, pushupRungLock } from './mcp-write';
import { isLiftId } from '../shared/gym/lift-ids';
import { RECIPE_LIST_CHANGE, recipeListItem, recipeListState, recipeListUndoable, undoRecipeListed, withRecipeListLock } from './mcp-recipe-lists';
import { PUSHUP_RUNGS, pruneSupersets } from '../shared/schemas';
import { GYM_ROW_LOCK, acquireLocalLock, rowLockKey, sharedLockInTransaction } from './owner-lock';
import { arraysFingerprint, pastSetUserLock, setsFingerprint, type PastLiftTouched, type PastSetTouched } from './mcp-past-sets';
import { isPlanLift } from '../shared/gym/plans';
import { FOOD_PROFILE_CHANGE, currentField, fieldFingerprint } from './mcp-food-profile';
import { GOAL_CHANGE, GOAL_FIELDS, goalFieldsOf, goalFingerprint, goalLock } from './mcp-goal';
import { ruleCodeOf } from './mcp-breaks';
import { getFoodProfile, patchFoodProfile } from './food-profile';

/**
 * Claude's changes, for the app (M7b, docs/contracts/mcp-write.md §6, requirements 19, 20 and 22):
 * the history list, undo, and the 30-day purge. The change log (`mcp-change`) is written only by
 * the MCP writers (lib/mcp-write.ts); here it is read and undone, owner-scoped, from an app session.
 */

const CHANGE = 'api::mcp-change.mcp-change';
const PROFILE = 'plugin::end-users.profile';
const SESSION = 'api::workout-session.workout-session';
/** mcp-past-sets.md §4: a past-session set edit; its entry is the workout session. */
const PAST_SET_CHANGE = 'workout_set' as const;
/** Changes are kept, listed and undoable this long. */
export const CHANGE_RETENTION_DAYS = 30;
/** At most this many changes per page. */
export const MAX_PAGE = 50;
const DAY = 24 * 60 * 60 * 1000;

const UID_OF: Record<string, MarkedUid> = {
  meal: 'api::meal-entry.meal-entry',
  weight: 'api::weight-entry.weight-entry',
  day_off: 'api::day-off.day-off',
  water: 'api::water-entry.water-entry',
  recipe: 'api::user-recipe.user-recipe',
  saved_meal: 'api::saved-meal.saved-meal',
  my_food: 'api::my-food.my-food',
  day_tag: 'api::day-tag.day-tag',
  // mcp-plan-break.md §4
  pause: 'api::pause.pause',
};

/**
 * mcp-food-tools.md §1 (PM, QA 3): a usual's or a My food's change follows the level of the grant that
 * made it, as it is now. Below `read` it's left out of the list and its undo answers as unknown.
 */
const LEVELED: Record<string, Area> = { saved_meal: 'meals', my_food: 'foods' };
const GRANT = 'plugin::end-users-mcp.mcp-grant';

/** The user's grants that may still read each leveled type's area (revoked grants by their last levels). */
async function grantsReading(strapi: Core.Strapi, userId: number): Promise<Record<string, number[]>> {
  const grants = (await strapi.db.query(GRANT).findMany({ where: { user: { id: userId } }, select: ['id', 'areas', 'includeHealthConnect', 'connector'] })) as Array<{
    id: number;
    areas: unknown;
    includeHealthConnect?: boolean;
    connector?: string;
  }>;
  const out: Record<string, number[]> = {};
  for (const [type, area] of Object.entries(LEVELED)) {
    out[type] = grants.filter((g) => allows(effectiveAreas(g.areas, Boolean(g.includeHealthConnect), connectorOf(g.connector)), area, 'read')).map((g) => g.id);
  }
  return out;
}
/**
 * The types every app gets (older apps parse only these: mcp-live-gym.md §8a). Gym items only with
 * `include=gym`, water items only with `include=water` (mcp-write.md req. 22), recipe changes only
 * with `include=recipes` (mcp-recipes.md §4).
 */
const ENTRY_TYPES = ['meal', 'weight', 'day_off'];
type ChangeType = 'meal' | 'weight' | 'day_off' | 'water' | 'recipe' | 'saved_meal' | 'my_food' | 'day_tag' | 'pause';

/** A row of the change log, as stored. */
type ChangeRow = {
  id: number;
  createdAt: string | Date;
  tool: string;
  type: ChangeType | 'gym' | 'pushup_rung' | typeof PAST_SET_CHANGE | typeof SETUP_NOTE_CHANGE | typeof RECIPE_LIST_CHANGE | typeof FOOD_PROFILE_CHANGE | typeof GOAL_CHANGE;
  entryDocumentId: string;
  entryClientId: string | null;
  byClient: string | null;
  snapshot: Record<string, unknown> | null;
  entryUpdatedAt: string | Date;
  undoneAt: string | Date | null;
  grantId: number | null;
  /** Gym rows only (§8a): the command's last status (null once purged unsettled), and its session. */
  liveStatus?: 'pending' | 'applied' | 'refused' | null;
  liveSessionClientId?: string | null;
};

/** One item of the list (req. 22): ids, times and the host. Never the entry's text or numbers. */
export interface ChangeItem {
  id: number;
  at: string;
  tool: string;
  type: ChangeType | 'pushup_rung' | typeof PAST_SET_CHANGE | typeof SETUP_NOTE_CHANGE | typeof RECIPE_LIST_CHANGE | typeof FOOD_PROFILE_CHANGE | typeof GOAL_CHANGE;
  documentId: string;
  clientId: string | null;
  byClient: string | null;
  undoable: boolean;
  undoneAt: string | null;
  /**
   * `pushup_rung` items only (profile.md `pushupRung`): the surface before and the one Claude set, so
   * the app can show "Push-up surface: Counter → Desk". Rung ids only (`from` null: not chosen).
   */
  pushupRung?: { from: string | null; to: string };
  /**
   * `workout_set` items only (mcp-past-sets.md §4): what the edit touched, ids only, so the app can
   * say "Changed set 2 of Leg press" from its own copy of the session. Null on rows from before it.
   */
  pastSet?: PastSetTouched | null;
  /**
   * `workout_set` items from `change_past_lift` and `add_past_lift` only (mcp-past-sets.md §7c): the
   * lift before and after, library ids only (`from` null for an add), each re-checked on read.
   */
  pastLift?: PastLiftTouched | { action: PastLiftTouched['action']; from: string | null; to: string | null };
  /**
   * `setup_note` items only (gym.md "Setup notes"): the lift's id, so the app can say "Setup note:
   * Leg press". Never the note's text.
   */
  setupNote?: { exerciseId: string };
  /** `recipe_list` items only (#960): which list, which recipe, and whether Claude put it in. Ids only. */
  recipeList?: { list: 'favorite' | 'hidden'; recipeId: string; on: boolean };
  /** `food_profile` items only (mcp-food-profile.md §4): the question's key, never the answer. */
  foodProfile?: { question: string };
  /** `pause` items only (mcp-plan-break.md §4): what Claude did and the pause's dates after it. Dates only. */
  pause?: { action: 'add' | 'end' | 'cancel'; fromDate: string; toDate: string };
}

/**
 * A live gym command's item (mcp-live-gym.md §8a), only with `?include=gym`: the usual shape with
 * `documentId: null`, the command's `clientId`, never undoable here, and `live`. Ids and an enum
 * only: no numbers, no exercise, no text.
 */
export interface GymChangeItem {
  id: number;
  at: string;
  tool: string;
  type: 'gym';
  documentId: null;
  clientId: string;
  byClient: string | null;
  undoable: false;
  undoneAt: null;
  live: { sessionClientId: string | null; status: 'pending' | 'applied' | 'refused' | null };
}

const iso = (v: string | Date | null) => (v === null ? null : new Date(v).toISOString());
const sameTime = (a: string | Date | null | undefined, b: string | Date | null | undefined) => !!a && !!b && new Date(a).getTime() === new Date(b).getTime();
const SELECT = ['id', 'createdAt', 'tool', 'type', 'entryDocumentId', 'entryClientId', 'byClient', 'entryUpdatedAt', 'undoneAt', 'grantId', 'liveStatus', 'liveSessionClientId'];
/** `pushup_rung` rows need their snapshot (rung ids only) for the item and its staleness. */
const RUNG_SELECT = [...SELECT, 'snapshot'];

/** The entries behind `rows`, by type: their `updatedAt` (the owner's rows only). */
async function entriesOf(strapi: Core.Strapi, userId: number, rows: ChangeRow[]): Promise<Map<string, string | Date>> {
  const found = new Map<string, string | Date>();
  for (const [type, uid] of [...Object.entries(UID_OF), [PAST_SET_CHANGE, SESSION] as const]) {
    const ids = rows.filter((r) => r.type === type).map((r) => r.entryDocumentId);
    if (ids.length === 0) continue;
    const entries = (await strapi.db.query(uid).findMany({ where: { documentId: { $in: ids }, owner: { id: userId } }, select: ['documentId', 'updatedAt'] })) as Array<{ documentId: string; updatedAt: string | Date }>;
    for (const e of entries) found.set(`${type}:${e.documentId}`, e.updatedAt);
  }
  return found;
}

/** A session's fingerprints now: its sets (§4) and its slots and groups (§7c). */
type SessionPrints = { sets: string; arrays: string };

/** The live sessions behind `workout_set` rows (the owner's only): their fingerprints now (§4, §7c). */
async function pastSetSessionsOf(strapi: Core.Strapi, userId: number, rows: ChangeRow[]): Promise<Map<string, SessionPrints>> {
  const ids = [...new Set(rows.filter((r) => r.type === PAST_SET_CHANGE).map((r) => r.entryDocumentId))];
  if (ids.length === 0) return new Map();
  const sessions = (await strapi.db.query(SESSION).findMany({ where: { documentId: { $in: ids }, owner: { id: userId }, deletedAt: null }, select: ['documentId', 'sets', 'slots', 'supersets'] })) as Array<{
    documentId: string;
    sets: unknown;
    slots?: unknown;
    supersets?: unknown;
  }>;
  return new Map(sessions.map((s) => [s.documentId, { sets: setsFingerprint(s.sets), arrays: arraysFingerprint(s.slots, s.supersets) }]));
}

/**
 * mcp-past-sets.md §4: whether a past-set change can still be undone. A row with `after` (the sets'
 * fingerprint right after the edit, heart rate left out): while the session is live and still holds
 * those sets, so a later change that was undone makes it undoable again, and a heart-rate read
 * doesn't block it. An older row without it: by `updatedAt`, as every other type.
 */
const pastSetUndoable = (row: ChangeRow, entryUpdatedAt: string | Date | undefined, current: SessionPrints | undefined): boolean => {
  if (row.undoneAt) return false;
  const after = typeof row.snapshot?.after === 'string' ? (row.snapshot.after as string) : null;
  // §7c (Security on #1197): a lift tool's row also needs the slots and groups it left
  const afterArrays = typeof row.snapshot?.afterArrays === 'string' ? (row.snapshot.afterArrays as string) : null;
  if (afterArrays !== null && current?.arrays !== afterArrays) return false;
  return after !== null ? current !== undefined && current.sets === after : sameTime(entryUpdatedAt, row.entryUpdatedAt);
};

const gymItemOf = (row: ChangeRow): GymChangeItem => ({
  id: row.id,
  at: iso(row.createdAt) as string,
  tool: row.tool,
  type: 'gym',
  documentId: null,
  clientId: row.entryDocumentId,
  byClient: row.byClient,
  undoable: false,
  undoneAt: null,
  // From the row, so it survives the command's 7-day purge (null: purged unsettled)
  live: { sessionClientId: row.liveSessionClientId ?? null, status: row.liveStatus ?? null },
});

const rungId = (v: unknown): string | null => ((PUSHUP_RUNGS as readonly unknown[]).includes(v) ? (v as string) : null);

/**
 * Whether a `pushup_rung` change can still be undone (profile.md `pushupRung`): by the field, not the
 * profile's `updatedAt`, which any other field moves. Stale once the rung is no longer the one Claude
 * wrote, once the marker is gone (any app write of the rung clears it), or once a newer rung change
 * exists (A → B → A never revives the first).
 */
const rungUndoable = (row: ChangeRow, now: { pushupRung: unknown; pushupRungBy: unknown } | null, newestRungChange: number | null): boolean =>
  !row.undoneAt &&
  !!now &&
  rungId(row.snapshot?.written) !== null &&
  now.pushupRung === row.snapshot?.written &&
  now.pushupRungBy === 'mcp' &&
  newestRungChange === row.id;

/** The profile's rung and marker, and the newest rung change's id, for `pushup_rung` rows. */
async function rungStateOf(strapi: Core.Strapi, userId: number, userDocumentId: string | null) {
  const newest = (await strapi.db.query(CHANGE).findOne({ where: { owner: { id: userId }, type: PUSHUP_RUNG_CHANGE }, select: ['id'], orderBy: [{ id: 'desc' }] })) as { id: number } | null;
  const profile = userDocumentId
    ? ((await strapi.plugin('end-users').service('profile').findForUser(userDocumentId, { fields: ['documentId', 'pushupRung', 'pushupRungBy'] })) as {
        documentId?: string;
        pushupRung?: unknown;
        pushupRungBy?: unknown;
      } | null)
    : null;
  return {
    profile: profile ? { pushupRung: profile.pushupRung ?? null, pushupRungBy: profile.pushupRungBy ?? null } : null,
    documentId: profile?.documentId ?? null,
    newest: newest?.id ?? null,
  };
}

/** The signed-in user's documentId, for the profile reads of `pushup_rung` rows. */
async function userDocumentIdOf(strapi: Core.Strapi, userId: number): Promise<string | null> {
  const user = (await strapi.db.query('plugin::end-users.user').findOne({ where: { id: userId }, select: ['documentId'] })) as { documentId?: string } | null;
  return user?.documentId ?? null;
}

const rungItemOf = (row: ChangeRow, undoable: boolean): ChangeItem => ({
  id: row.id,
  at: iso(row.createdAt) as string,
  tool: row.tool,
  type: 'pushup_rung',
  documentId: row.entryDocumentId,
  clientId: null,
  byClient: row.byClient,
  undoable,
  undoneAt: iso(row.undoneAt),
  pushupRung: { from: rungId(row.snapshot?.pushupRung), to: rungId(row.snapshot?.written) ?? 'wall' },
});

/** The touched set a `workout_set` row recorded (ids only), re-read as stored: null when absent or odd. */
const touchedOf = (snapshot: Record<string, unknown> | null): PastSetTouched | null => {
  const t = snapshot?.pastSet as Partial<PastSetTouched> | undefined;
  if (!t || !['add', 'update', 'remove'].includes(t.action as string) || typeof t.exerciseId !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(t.exerciseId)) return null;
  if (!Number.isInteger(t.setIndex) || (t.setIndex as number) < 0 || (t.setIndex as number) > 59 || typeof t.warmup !== 'boolean') return null;
  return { action: t.action as PastSetTouched['action'], exerciseId: t.exerciseId, setIndex: t.setIndex as number, warmup: t.warmup };
};

/** §7c: a lift tool's `pastLift`, its ids re-checked as library lifts (null in place of one that isn't); absent on other rows. */
const liftOf = (snapshot: Record<string, unknown> | null): ChangeItem['pastLift'] => {
  const l = snapshot?.pastLift as Partial<PastLiftTouched> | undefined;
  if (!l || typeof l !== 'object' || (l.action !== 'change' && l.action !== 'add')) return undefined;
  const id = (v: unknown) => (isPlanLift(v) ? v : null);
  return { action: l.action, from: l.action === 'add' ? null : id(l.from), to: id(l.to) };
};

const pastSetItemOf = (row: ChangeRow, undoable: boolean): ChangeItem => {
  const pastLift = liftOf(row.snapshot);
  return { ...itemOf(row, undefined), undoable, pastSet: touchedOf(row.snapshot), ...(pastLift ? { pastLift } : {}) };
};

const itemOf = (row: ChangeRow, entryUpdatedAt: string | Date | undefined): ChangeItem => ({
  id: row.id,
  at: iso(row.createdAt) as string,
  tool: row.tool,
  type: row.type as ChangeItem['type'],
  documentId: row.entryDocumentId,
  clientId: row.entryClientId,
  byClient: row.byClient,
  // Not after an undo, not once the entry changed since (or is gone)
  undoable: !row.undoneAt && sameTime(entryUpdatedAt, row.entryUpdatedAt),
  undoneAt: iso(row.undoneAt),
});

/**
 * The caller's own changes, newest first, within the 30 days (req. 22). Keyset paging by id: `before`
 * is compared inside the owner-scoped query (`id < before`) and never looked up, so any value (the
 * caller's, another user's, unknown) gives an ordinary page of the caller's own rows. A value that
 * isn't a positive whole number is ignored (the first page).
 *
 * Gym items (mcp-live-gym.md §8a) only with `gym: true` (the controller's `?include=gym`), and water
 * items only with `water: true` (`?include=water`); without them they're left out in the query
 * itself, before the page is cut, so an older app never gets a short or empty page.
 */
export async function listChanges(
  strapi: Core.Strapi,
  userId: number,
  opts: { before?: unknown; limit?: unknown; gym?: boolean; water?: boolean; recipes?: boolean; pushupRung?: boolean; workoutSets?: boolean; savedMeals?: boolean; myFoods?: boolean; dayTags?: boolean; setupNotes?: boolean; recipeLists?: boolean; foodProfile?: boolean; goal?: boolean; pauses?: boolean },
  now = new Date()
): Promise<{ changes: Array<ChangeItem | GymChangeItem>; nextBefore: number | null }> {
  const before = typeof opts.before === 'string' && /^[1-9]\d{0,15}$/.test(opts.before) ? Number(opts.before) : null;
  const asked = typeof opts.limit === 'string' && /^\d{1,6}$/.test(opts.limit) ? Number(opts.limit) : MAX_PAGE;
  const limit = Math.min(MAX_PAGE, Math.max(1, asked));
  // mcp-food-tools.md §5: usuals and My foods only with `include=saved_meals` / `include=my_foods`, and
  // (§1) only those made by a grant that may still read their area, left out in the query itself
  const leveled = [...(opts.savedMeals === true ? ['saved_meal'] : []), ...(opts.myFoods === true ? ['my_food'] : [])];
  const reading = leveled.length > 0 ? await grantsReading(strapi, userId) : {};
  const rows = (await strapi.db.query(CHANGE).findMany({
    where: {
      owner: { id: userId },
      createdAt: { $gte: new Date(now.getTime() - CHANGE_RETENTION_DAYS * DAY) },
      ...(before !== null ? { id: { $lt: before } } : {}),
      // Only the types the app asked for: an older app parses only the entry types
      $or: [
        {
          type: {
            $in: [
              ...ENTRY_TYPES,
              ...(opts.water === true ? ['water'] : []),
              ...(opts.gym === true ? ['gym'] : []),
              ...(opts.recipes === true ? ['recipe'] : []),
              ...(opts.pushupRung === true ? [PUSHUP_RUNG_CHANGE] : []),
              // mcp-past-sets.md §4: only with `include=workout_sets`
              ...(opts.workoutSets === true ? [PAST_SET_CHANGE] : []),
              // day-tags.md §4: only with `include=day_tags`
              ...(opts.dayTags === true ? ['day_tag'] : []),
              // gym.md "Setup notes": only with `include=setup_notes`
              ...(opts.setupNotes === true ? [SETUP_NOTE_CHANGE] : []),
              // #960: only with `include=recipe_lists`
              ...(opts.recipeLists === true ? [RECIPE_LIST_CHANGE] : []),
              // mcp-food-profile.md §4: only with `include=food_profile`
              ...(opts.foodProfile === true ? [FOOD_PROFILE_CHANGE] : []),
              // mcp-set-goal.md §4: only with `include=goal`
              ...(opts.goal === true ? [GOAL_CHANGE] : []),
              // mcp-plan-break.md §4: only with `include=pauses`
              ...(opts.pauses === true ? ['pause'] : []),
            ],
          },
        },
        ...leveled.map((type) => ({ type, grantId: { $in: [...(reading[type] ?? []), -1] } })),
      ],
    },
    // The rung's and the past set's items read their snapshot (ids only); others never select it
    select: opts.pushupRung === true || opts.workoutSets === true || opts.setupNotes === true || opts.recipeLists === true || opts.foodProfile === true || opts.goal === true || opts.pauses === true ? RUNG_SELECT : SELECT,
    orderBy: [{ id: 'desc' }],
    limit: limit + 1,
  })) as ChangeRow[];
  const page = rows.slice(0, limit);
  const entries = await entriesOf(strapi, userId, page);
  const pastSetSessions = await pastSetSessionsOf(strapi, userId, page);
  const notes = page.some((r) => r.type === SETUP_NOTE_CHANGE) ? await setupNoteStateOf(strapi, userId, page) : null;
  const answers = page.some((r) => r.type === FOOD_PROFILE_CHANGE) ? await foodProfileStateOf(strapi, userId) : null;
  const goals = page.some((r) => r.type === GOAL_CHANGE) ? await goalStateOf(strapi, userId) : null;
  const pauses = page.some((r) => r.type === 'pause') ? await pauseDatesOf(strapi, userId, page) : null;
  const lists = page.some((r) => r.type === RECIPE_LIST_CHANGE) ? await recipeListState(strapi, userId, await userDocumentIdOf(strapi, userId)) : null;
  const rungs = page.some((r) => r.type === PUSHUP_RUNG_CHANGE) ? await rungStateOf(strapi, userId, await userDocumentIdOf(strapi, userId)) : null;
  return {
    changes: page.map((r) =>
      r.type === 'gym'
        ? gymItemOf(r)
        : r.type === PUSHUP_RUNG_CHANGE
          ? rungItemOf(r, rungUndoable(r, rungs?.profile ?? null, rungs?.newest ?? null))
          : r.type === SETUP_NOTE_CHANGE
            ? setupNoteItemOf(r, setupNoteUndoable(r, notes))
          : r.type === FOOD_PROFILE_CHANGE
            ? foodProfileItemOf(r, foodProfileUndoable(r, answers))
          : r.type === GOAL_CHANGE
            ? goalItemOf(r, goalUndoable(r, goals))
          : r.type === 'pause'
            ? pauseItemOf(r, entries.get(`pause:${r.entryDocumentId}`), pauses)
          : r.type === RECIPE_LIST_CHANGE
            ? recipeListItemOf(r, !!lists && recipeListUndoable(r, lists))
          : r.type === PAST_SET_CHANGE
            ? pastSetItemOf(r, pastSetUndoable(r, entries.get(`${r.type}:${r.entryDocumentId}`), pastSetSessions.get(r.entryDocumentId)))
            : itemOf(r, entries.get(`${r.type}:${r.entryDocumentId}`))
    ),
    nextBefore: rows.length > limit ? page[page.length - 1].id : null,
  };
}

/** Why an undo was refused (req. 20): the app maps each. */
export class UndoRefused extends Error {
  constructor(readonly code: 'not_found' | 'changed_since' | 'already_undone' | 'leftover_expired' | 'pause_overlap' | 'too_many_pauses' | 'pause_too_far_back' | 'pause_too_long' | 'pause_too_far_ahead' | 'pause_history_full') {
    super(code);
    this.name = 'UndoRefused';
  }
}

/** The fields an undo of an edit or a delete restores: the snapshot's, exactly. */
const RESTORED: Record<MarkedUid, readonly string[]> = {
  'api::meal-entry.meal-entry': ['calories', 'proteinG', 'description', 'slot', 'eatenAt', 'localDate', 'estimateExact', 'deletedAt', 'lastEditedBy', 'byClient', 'items'],
  'api::weight-entry.weight-entry': ['deletedAt', 'lastEditedBy', 'byClient'],
  'api::day-off.day-off': ['deletedAt', 'lastEditedBy', 'byClient'],
  // day-tags.md §4: an untag's undo brings the row back (the live-key rule runs again)
  'api::day-tag.day-tag': ['deletedAt', 'lastEditedBy', 'byClient'],
  // mcp-plan-break.md §4: an end's undo brings toDate back; a cancel's, the row (the pause rules run again)
  'api::pause.pause': ['toDate', 'deletedAt', 'lastEditedBy', 'byClient'],
  'api::water-entry.water-entry': ['deletedAt', 'lastEditedBy', 'byClient'],
  // mcp-food-tools.md §5: the fields Claude's writes change (lib/mcp-food-write.ts snapshots them)
  'api::saved-meal.saved-meal': ['name', 'description', 'items', 'calories', 'proteinG', 'deletedAt', 'lastEditedBy', 'byClient'],
  'api::my-food.my-food': ['name', 'brand', 'servingSize', 'kcalPerServing', 'proteinPerServing', 'deletedAt', 'lastEditedBy', 'byClient'],
  'api::user-recipe.user-recipe': [
    'title',
    'summary',
    'source',
    'ingredients',
    'steps',
    'servings',
    'prepMinutes',
    'tags',
    'caloriesPerServing',
    'proteinPerServing',
    // recipe-equipment.md §2 (#959)
    'equipment',
    'keepsDays',
    'freezes',
    'estimate',
    'estimateKey',
    'deletedAt',
    'lastEditedBy',
    'byClient',
  ],
};

/**
 * Undoes one of the caller's changes, from the app only (req. 20). Under the same lock as the MCP
 * writes of that type, in one transaction:
 * - another user's change, an unknown one, one past the 30 days or whose entry is gone: not_found;
 * - undone before: already_undone (an undo happens once);
 * - the entry's `updatedAt` differs from the one stored right after the change (the user edited it
 *   since): changed_since. Compared server-side, never against a client time (security D);
 * - otherwise the snapshot is restored exactly through the Document Service (so the owner and live
 *   checks, and the type's document rules, run again): a create's undo tombstones the entry, an
 *   edit's restores the fields, a delete's brings the entry back (without its photo, which the delete
 *   removed: `hasPhoto` stays false, security B). Never a model call.
 * Answers the change as listed after it (`undoable: false`, `undoneAt` set).
 */
export async function undoChange(strapi: Core.Strapi, userId: number, id: unknown, now = new Date()): Promise<ChangeItem> {
  if (typeof id !== 'string' || !/^[1-9]\d{0,15}$/.test(id)) throw new UndoRefused('not_found');
  const where = { id: Number(id), owner: { id: userId }, createdAt: { $gte: new Date(now.getTime() - CHANGE_RETENTION_DAYS * DAY) } };
  const first = (await strapi.db.query(CHANGE).findOne({ where, select: ['type', 'grantId'] })) as { type: string; grantId: number | null } | null;
  // mcp-food-tools.md §1: a change whose grant can no longer read its area answers as unknown
  if (first && LEVELED[first.type] && !((await grantsReading(strapi, userId))[first.type] ?? []).includes(first.grantId ?? -1)) throw new UndoRefused('not_found');
  if (first?.type === PUSHUP_RUNG_CHANGE) return undoRung(strapi, userId, where, now);
  if (first?.type === SETUP_NOTE_CHANGE) return undoSetupNote(strapi, userId, where, now);
  if (first?.type === FOOD_PROFILE_CHANGE) return undoFoodProfile(strapi, userId, where, now);
  if (first?.type === GOAL_CHANGE) return undoGoal(strapi, userId, where, now);
  if (first?.type === RECIPE_LIST_CHANGE) return undoRecipeList(strapi, userId, where, now);
  if (first?.type === PAST_SET_CHANGE) return undoPastSet(strapi, userId, where, now);
  const uid = first ? UID_OF[first.type] : undefined;
  if (!uid || !(MARKED_UIDS as readonly string[]).includes(uid)) throw new UndoRefused('not_found');

  const release = await acquireLocalLock(`mcp-write:${uid}:${userId}`);
  try {
    return await strapi.db.transaction(async ({ trx, onCommit, onRollback }: { trx: never; onCommit(cb: () => void): void; onRollback(cb: () => void): void }) => {
      // SEC-064: the same key across instances (Postgres), held until this transaction ends
      await sharedLockInTransaction(strapi, trx, `mcp-write:${uid}:${userId}`);
      onCommit(release);
      onRollback(release);
      // Read again inside the lock: a concurrent undo of the same change has finished by now
      const row = (await strapi.db.query(CHANGE).findOne({ where, select: [...SELECT, 'snapshot'] })) as ChangeRow | null;
      if (!row) throw new UndoRefused('not_found');
      if (row.undoneAt) throw new UndoRefused('already_undone');
      const entry = (await strapi.db.query(uid).findOne({ where: { documentId: row.entryDocumentId, owner: { id: userId } }, select: ['documentId', 'updatedAt'] })) as {
        documentId: string;
        updatedAt: string | Date;
      } | null;
      if (!entry) throw new UndoRefused('not_found');
      if (!sameTime(entry.updatedAt, row.entryUpdatedAt)) throw new UndoRefused('changed_since');
      // mcp-food-tools.md §2: undoing a log of a leftover brings it back, as deleting the meal does; once
      // the leftover has expired there's nothing to bring back, so the undo is refused
      if (row.snapshot === null && uid === 'api::meal-entry.meal-entry') await assertLeftoverLive(strapi, entry.documentId, now);

      const data: Record<string, unknown> =
        row.snapshot === null
          ? // A create: the entry goes, as the app's delete (a tombstone; a meal's photo with it)
            { deletedAt: now.toISOString(), lastEditedBy: null }
          : Object.fromEntries(RESTORED[uid].filter((k) => k in (row.snapshot as object)).map((k) => [k, (row.snapshot as Record<string, unknown>)[k]]));
      let updated: unknown;
      try {
        updated = await strapi.documents(uid as never).update({ documentId: entry.documentId, data: data as never });
      } catch (error) {
        // mcp-plan-break.md §4: a pause rule refusing the undo is a 409 with the rule's code
        const code = uid === 'api::pause.pause' ? ruleCodeOf(error) : null;
        if (code) throw new UndoRefused(code as UndoRefused['code']);
        throw error;
      }
      if (!updated) throw new UndoRefused('not_found');
      await strapi.db.query(CHANGE).update({ where: { id: row.id }, data: { undoneAt: now } });
      await strapi
        .plugin('end-users-mcp')
        .service('audit')
        .record({ userId, grantId: row.grantId, tool: 'undo', status: 'ok', entryDocumentId: row.entryDocumentId });
      return itemOf({ ...row, undoneAt: now }, undefined);
    });
  } catch (error) {
    release();
    throw error;
  }
}

/** A meal that used a leftover up: refused once that leftover has expired (it can't come back). */
async function assertLeftoverLive(strapi: Core.Strapi, mealDocumentId: string, now: Date): Promise<void> {
  const meal = (await strapi.db.query('api::meal-entry.meal-entry').findOne({ where: { documentId: mealDocumentId }, select: ['fromLeftoverId'] })) as { fromLeftoverId?: string | null } | null;
  if (!meal?.fromLeftoverId) return;
  const leftover = (await strapi.db.query('api::saved-meal.saved-meal').findOne({ where: { documentId: meal.fromLeftoverId }, select: ['expiresAt'] })) as { expiresAt?: string | Date | null } | null;
  if (leftover?.expiresAt && new Date(leftover.expiresAt).getTime() <= now.getTime()) throw new UndoRefused('leftover_expired');
}

/**
 * Undoes a `set_pushup_rung` change (profile.md `pushupRung`), under the rung lock in one
 * transaction: stale (rungUndoable) is changed_since; otherwise the rung before is restored exactly,
 * `null` included, and Claude's marker is cleared.
 */
async function undoRung(strapi: Core.Strapi, userId: number, where: Record<string, unknown>, now: Date): Promise<ChangeItem> {
  const release = await acquireLocalLock(pushupRungLock(userId));
  try {
    return await strapi.db.transaction(async ({ trx, onCommit, onRollback }: { trx: never; onCommit(cb: () => void): void; onRollback(cb: () => void): void }) => {
      await sharedLockInTransaction(strapi, trx, pushupRungLock(userId));
      onCommit(release);
      onRollback(release);
      const row = (await strapi.db.query(CHANGE).findOne({ where, select: RUNG_SELECT })) as ChangeRow | null;
      if (!row) throw new UndoRefused('not_found');
      if (row.undoneAt) throw new UndoRefused('already_undone');
      const documentId = await userDocumentIdOf(strapi, userId);
      const state = await rungStateOf(strapi, userId, documentId);
      if (!documentId || !state.profile) throw new UndoRefused('not_found');
      if (!rungUndoable(row, state.profile, state.newest)) throw new UndoRefused('changed_since');
      // A compare-and-set: the app's own writes of the rung don't take the rung lock, so one can
      // commit between the check above and this restore. The restore lands only while the profile
      // still holds Claude's rung and marker; 0 rows means the app changed it since.
      const { count } = (await strapi.db.query(PROFILE).updateMany({
        where: { documentId: state.documentId, pushupRung: row.snapshot?.written, pushupRungBy: 'mcp' },
        data: { pushupRung: rungId(row.snapshot?.pushupRung), pushupRungBy: null, updatedAt: now },
      })) as { count: number };
      if (count !== 1) throw new UndoRefused('changed_since');
      await strapi.db.query(CHANGE).update({ where: { id: row.id }, data: { undoneAt: now } });
      await strapi
        .plugin('end-users-mcp')
        .service('audit')
        .record({ userId, grantId: row.grantId, tool: 'undo', status: 'ok', entryDocumentId: row.entryDocumentId });
      return rungItemOf({ ...row, undoneAt: now }, false);
    });
  } catch (error) {
    release();
    throw error;
  }
}

/**
 * Undoes a past-session set edit (mcp-past-sets.md §4), under the user's past-set lock and then the
 * session's arrays lock (the app's PUT of `sets` and its heart-rate patches take the same one), in one
 * transaction:
 * - the session gone, tombstoned or not the caller's: not_found;
 * - undone before: already_undone;
 * - the session's `updatedAt` moved since the edit (any later write: an app save, a heart-rate patch,
 *   another edit by Claude): changed_since;
 * - otherwise the sets before the edit are written back through the Document Service, so phones pull
 *   them as any edit.
 */
async function undoPastSet(strapi: Core.Strapi, userId: number, where: Record<string, unknown>, now: Date): Promise<ChangeItem> {
  const first = (await strapi.db.query(CHANGE).findOne({ where, select: ['entryDocumentId'] })) as { entryDocumentId: string } | null;
  if (!first) throw new UndoRefused('not_found');
  const userKey = pastSetUserLock(userId);
  const rowKey = rowLockKey(SESSION, 'arrays', first.entryDocumentId);
  const releaseUser = await acquireLocalLock(userKey);
  let releaseRow: (() => void) | null = null;
  const release = () => {
    releaseRow?.();
    releaseUser();
  };
  try {
    releaseRow = await acquireLocalLock(rowKey);
    return await strapi.db.transaction(async ({ trx, onCommit, onRollback }: { trx: never; onCommit(cb: () => void): void; onRollback(cb: () => void): void }) => {
      await sharedLockInTransaction(strapi, trx, userKey);
      await sharedLockInTransaction(strapi, trx, rowKey);
      onCommit(release);
      onRollback(release);
      const row = (await strapi.db.query(CHANGE).findOne({ where, select: [...SELECT, 'snapshot'] })) as ChangeRow | null;
      if (!row) throw new UndoRefused('not_found');
      if (row.undoneAt) throw new UndoRefused('already_undone');
      const session = (await strapi.db.query(SESSION).findOne({
        where: { documentId: row.entryDocumentId, owner: { id: userId }, deletedAt: null },
        select: ['documentId', 'updatedAt', 'sets', 'setsRev', 'slots', 'supersets'],
      })) as { documentId: string; updatedAt: string | Date; sets: unknown; setsRev?: number | null; slots?: unknown; supersets?: unknown } | null;
      if (!session) throw new UndoRefused('not_found');
      if (!pastSetUndoable(row, session.updatedAt, { sets: setsFingerprint(session.sets), arrays: arraysFingerprint(session.slots, session.supersets) })) throw new UndoRefused('changed_since');
      const before = Array.isArray(row.snapshot?.sets) ? (row.snapshot.sets as unknown[]) : null;
      if (!before) throw new UndoRefused('not_found');
      const current = (Array.isArray(session.sets) ? session.sets : []) as Array<Record<string, unknown> | null>;
      // §7c: a lift tool keeps every set where it was (an add appends), so heart rates match by position
      const restored = liftOf(row.snapshot) ? keepHeartRatesInPlace(before, current) : keepHeartRates(before, current, touchedOf(row.snapshot));
      // gym.md `setsRev`: the undo changes the sets, so it moves the revision too
      // supersets.md §3: the groups from before the edit come back with its sets (an edit that pruned one restores it)
      // a null kept by a lift tool means the session had no groups, and it gets none back (QA 3 on #1204)
      const groups =
        row.snapshot && 'supersets' in row.snapshot
          ? { supersets: row.snapshot.supersets === null ? null : pruneSupersets(row.snapshot.supersets, restored as Array<Record<string, unknown>>) }
          : {};
      // mcp-past-sets.md §7c: the slots a lift tool replaced come back too
      const slots = row.snapshot && Array.isArray(row.snapshot.slots) ? { slots: row.snapshot.slots } : {};
      const updated = await strapi.documents(SESSION as never).update({ documentId: session.documentId, data: { sets: restored, setsRev: (Number(session.setsRev) || 0) + 1, ...groups, ...slots } as never });
      if (!updated) throw new UndoRefused('not_found');
      await strapi.db.query(CHANGE).update({ where: { id: row.id }, data: { undoneAt: now } });
      await strapi
        .plugin('end-users-mcp')
        .service('audit')
        .record({ userId, grantId: row.grantId, tool: 'undo', status: 'ok', entryDocumentId: row.entryDocumentId });
      return pastSetItemOf({ ...row, undoneAt: now }, false);
    });
  } catch (error) {
    release();
    throw error;
  }
}

/**
 * §4: the sets from before an edit, with each set keeping a heart rate read since the edit. The
 * session holds the sets right after the edit (the undo checked it, `hr` aside), so the two arrays
 * line up by position around the one set the edit touched: an add inserted it into `current`, a
 * remove took it out of `before`, an update kept every position. A set takes the newer `hr` only
 * when both are done. With nothing recorded about the edit, `before` is restored as it was.
 */
/** A lift tool's undo: each done set keeps a heart rate read since, from the set at its own position. */
function keepHeartRatesInPlace(before: unknown[], current: Array<Record<string, unknown> | null>): unknown[] {
  return before.map((raw, i) => {
    const set = raw as Record<string, unknown> | null;
    const now = current[i];
    return set && typeof set === 'object' && now && now.hr != null && now.done === true && set.done === true && now.setIndex === set.setIndex ? { ...set, hr: now.hr } : raw;
  });
}

function keepHeartRates(before: unknown[], current: Array<Record<string, unknown> | null>, touched: PastSetTouched | null): unknown[] {
  if (!touched) return before;
  const at = (list: ReadonlyArray<unknown>) =>
    list.findIndex((s) => !!s && typeof s === 'object' && (s as Record<string, unknown>).exerciseId === touched.exerciseId && (s as Record<string, unknown>).setIndex === touched.setIndex);
  const inserted = touched.action === 'add' ? at(current) : -1;
  const dropped = touched.action === 'remove' ? at(before) : -1;
  if ((touched.action === 'add' && inserted < 0) || (touched.action === 'remove' && dropped < 0)) return before;
  return before.map((raw, i) => {
    const set = raw as Record<string, unknown> | null;
    if (!set || typeof set !== 'object' || i === dropped) return raw;
    const j = touched.action === 'add' ? (i < inserted ? i : i + 1) : touched.action === 'remove' ? (i < dropped ? i : i - 1) : i;
    const now = current[j];
    return now && now.hr != null && now.done === true && set.done === true ? { ...set, hr: now.hr } : set;
  });
}

/** Deletes changes older than the 30 days (the daily cron, config/cron-tasks.ts). Answers the count. */
export async function purgeChanges(strapi: Core.Strapi, now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - CHANGE_RETENTION_DAYS * DAY);
  return ((await strapi.db.query(CHANGE).deleteMany({ where: { createdAt: { $lt: cutoff } } })) as { count: number }).count;
}

/** Deletes the changes of an entry that is itself deleted for good (req. 19: "deleted with the entry"). */
export async function deleteChangesOf(strapi: Core.Strapi, type: ChangeType, documentId: string): Promise<void> {
  await strapi.db.query(CHANGE).deleteMany({ where: { type, entryDocumentId: documentId } });
}

const GYM = 'api::gym.gym';
/** A setup-note row's lift id, re-read as stored: null when absent or odd. */
const noteLiftOf = (row: ChangeRow): string | null => {
  const id = row.snapshot?.exerciseId;
  return typeof id === 'string' && isLiftId(id) ? id : null;
};
const noteOrNull = (v: unknown): string | null => (typeof v === 'string' ? v : null);

/**
 * The current notes of the gyms on a page's `setup_note` rows, and the newest change per (gym, lift):
 * a row is undoable only while it is the newest for its lift and the note is still the one written.
 */
async function setupNoteStateOf(strapi: Core.Strapi, userId: number, rows: ChangeRow[]) {
  const gyms = [...new Set(rows.filter((r) => r.type === SETUP_NOTE_CHANGE).map((r) => r.entryDocumentId))];
  const notes = new Map<string, Record<string, unknown>>();
  for (const documentId of gyms) {
    const gym = (await strapi.db.query(GYM).findOne({ where: { documentId, owner: { id: userId }, deletedAt: null }, select: ['setupNotes'] })) as { setupNotes?: unknown } | null;
    if (gym) notes.set(documentId, gym.setupNotes && typeof gym.setupNotes === 'object' ? (gym.setupNotes as Record<string, unknown>) : {});
  }
  const all = (await strapi.db.query(CHANGE).findMany({ where: { owner: { id: userId }, type: SETUP_NOTE_CHANGE, entryDocumentId: { $in: gyms } }, select: ['id', 'entryDocumentId', 'snapshot'], orderBy: [{ id: 'desc' }] })) as ChangeRow[];
  const newest = new Map<string, number>();
  for (const r of all) {
    const key = `${r.entryDocumentId}:${String(r.snapshot?.exerciseId)}`;
    if (!newest.has(key)) newest.set(key, r.id);
  }
  return { notes, newest };
}

const setupNoteUndoable = (row: ChangeRow, state: Awaited<ReturnType<typeof setupNoteStateOf>> | null): boolean => {
  const lift = noteLiftOf(row);
  if (row.undoneAt || !state || !lift) return false;
  const gym = state.notes.get(row.entryDocumentId);
  if (!gym) return false;
  return state.newest.get(`${row.entryDocumentId}:${lift}`) === row.id && noteOrNull(gym[lift]) === noteOrNull(row.snapshot?.written);
};

const setupNoteItemOf = (row: ChangeRow, undoable: boolean): ChangeItem => ({
  id: row.id,
  at: iso(row.createdAt) as string,
  tool: row.tool,
  type: SETUP_NOTE_CHANGE,
  documentId: row.entryDocumentId,
  clientId: null,
  byClient: row.byClient,
  undoable,
  undoneAt: iso(row.undoneAt),
  setupNote: { exerciseId: noteLiftOf(row) ?? '' },
});

/**
 * Undoes a `set_setup_note` change (gym.md "Setup notes") under the gym's row lock, which the app's
 * PUT of `setupNotes` takes too: stale (setupNoteUndoable) is changed_since; otherwise the note
 * before is restored exactly (none removes the key).
 */
async function undoSetupNote(strapi: Core.Strapi, userId: number, where: Record<string, unknown>, now: Date): Promise<ChangeItem> {
  const first = (await strapi.db.query(CHANGE).findOne({ where, select: ['entryDocumentId'] })) as { entryDocumentId: string } | null;
  if (!first) throw new UndoRefused('not_found');
  const key = rowLockKey(GYM, GYM_ROW_LOCK, first.entryDocumentId);
  const release = await acquireLocalLock(key);
  try {
    return await strapi.db.transaction(async ({ trx, onCommit, onRollback }: { trx: never; onCommit(cb: () => void): void; onRollback(cb: () => void): void }) => {
      await sharedLockInTransaction(strapi, trx, key);
      onCommit(release);
      onRollback(release);
      const row = (await strapi.db.query(CHANGE).findOne({ where, select: RUNG_SELECT })) as ChangeRow | null;
      if (!row) throw new UndoRefused('not_found');
      if (row.undoneAt) throw new UndoRefused('already_undone');
      const lift = noteLiftOf(row);
      const state = await setupNoteStateOf(strapi, userId, [row]);
      const gym = state.notes.get(row.entryDocumentId);
      if (!lift || !gym) throw new UndoRefused('not_found');
      if (!setupNoteUndoable(row, state)) throw new UndoRefused('changed_since');
      const next: Record<string, unknown> = { ...gym };
      const before = noteOrNull(row.snapshot?.before);
      if (before === null) delete next[lift];
      else next[lift] = before;
      const updated = await strapi.documents(GYM as never).update({ documentId: row.entryDocumentId, data: { setupNotes: Object.keys(next).length > 0 ? next : null } as never });
      if (!updated) throw new UndoRefused('not_found');
      await strapi.db.query(CHANGE).update({ where: { id: row.id }, data: { undoneAt: now } });
      await strapi
        .plugin('end-users-mcp')
        .service('audit')
        .record({ userId, grantId: row.grantId, tool: 'undo', status: 'ok', entryDocumentId: row.entryDocumentId });
      return setupNoteItemOf({ ...row, undoneAt: now }, false);
    });
  } catch (error) {
    release();
    throw error;
  }
}

const recipeListItemOf = (row: ChangeRow, undoable: boolean): ChangeItem => ({
  id: row.id,
  at: iso(row.createdAt) as string,
  tool: row.tool,
  type: RECIPE_LIST_CHANGE,
  documentId: row.entryDocumentId,
  clientId: null,
  byClient: row.byClient,
  undoable,
  undoneAt: iso(row.undoneAt),
  ...(recipeListItem(row) ? { recipeList: recipeListItem(row)! } : {}),
});

/**
 * Undoes a `recipe_list` change (#960) under the recipe-list lock (the app's profile writes of the
 * lists take it too): stale (recipeListUndoable) is changed_since; otherwise the membership before is
 * restored.
 */
async function undoRecipeList(strapi: Core.Strapi, userId: number, where: Record<string, unknown>, now: Date): Promise<ChangeItem> {
  const documentId = await userDocumentIdOf(strapi, userId);
  if (!documentId) throw new UndoRefused('not_found');
  return withRecipeListLock(strapi, documentId, async () => {
    const row = (await strapi.db.query(CHANGE).findOne({ where, select: RUNG_SELECT })) as ChangeRow | null;
    if (!row) throw new UndoRefused('not_found');
    if (row.undoneAt) throw new UndoRefused('already_undone');
    if (!(await undoRecipeListed(strapi, userId, documentId, row))) throw new UndoRefused('changed_since');
    await strapi.db.query(CHANGE).update({ where: { id: row.id }, data: { undoneAt: now } });
    await strapi.plugin('end-users-mcp').service('audit').record({ userId, grantId: row.grantId, tool: 'undo', status: 'ok', entryDocumentId: row.entryDocumentId });
    return recipeListItemOf({ ...row, undoneAt: now }, false);
  });
}

// ——— mcp-food-profile.md §4: food-profile answers ———

const answerKeyOf = (row: ChangeRow): string | null => (typeof row.snapshot?.question === 'string' ? (row.snapshot.question as string) : null);

/** The user's answers now, and the newest change per question: Undo is for the newest only. */
async function foodProfileStateOf(strapi: Core.Strapi, userId: number) {
  const profile = await getFoodProfile(strapi, userId);
  const all = (await strapi.db.query(CHANGE).findMany({ where: { owner: { id: userId }, type: FOOD_PROFILE_CHANGE }, select: ['id', 'snapshot'], orderBy: [{ id: 'desc' }] })) as ChangeRow[];
  const newest = new Map<string, number>();
  for (const r of all) {
    const key = answerKeyOf(r);
    if (key && !newest.has(key)) newest.set(key, r.id);
  }
  return { profile, newest };
}

/** Undoable while it's the newest for its question and the field still holds what it wrote. */
const foodProfileUndoable = (row: ChangeRow, state: Awaited<ReturnType<typeof foodProfileStateOf>> | null): boolean => {
  const key = answerKeyOf(row);
  // A profile the user cleared in the app is gone: nothing comes back (not_found as changed_since)
  if (row.undoneAt || !state || !key || !state.profile) return false;
  return state.newest.get(key) === row.id && fieldFingerprint(currentField(state.profile, key)) === row.snapshot?.written;
};

const foodProfileItemOf = (row: ChangeRow, undoable: boolean): ChangeItem => ({
  id: row.id,
  at: iso(row.createdAt) as string,
  tool: row.tool,
  type: FOOD_PROFILE_CHANGE,
  documentId: row.entryDocumentId,
  clientId: null,
  byClient: row.byClient,
  undoable,
  undoneAt: iso(row.undoneAt),
  foodProfile: { question: answerKeyOf(row) ?? '' },
});

/**
 * Undoes an `update_food_profile` change under the profile's own lock (the app's PATCH takes it
 * too): stale is changed_since; otherwise the field's value before comes back.
 */
async function undoFoodProfile(strapi: Core.Strapi, userId: number, where: Record<string, unknown>, now: Date): Promise<ChangeItem> {
  const row = (await strapi.db.query(CHANGE).findOne({ where, select: RUNG_SELECT })) as ChangeRow | null;
  if (!row) throw new UndoRefused('not_found');
  if (row.undoneAt) throw new UndoRefused('already_undone');
  const key = answerKeyOf(row);
  if (!key) throw new UndoRefused('not_found');
  const outcome = await patchFoodProfile(strapi, userId, { [key]: row.snapshot?.before ?? null } as never, now, {
    guard: async (held) => {
      const state = await foodProfileStateOf(strapi, userId);
      const fresh = (await strapi.db.query(CHANGE).findOne({ where: { id: row.id }, select: ['undoneAt'] })) as { undoneAt: unknown } | null;
      if (fresh?.undoneAt) throw new UndoRefused('already_undone');
      if (!foodProfileUndoable(row, { ...state, profile: held })) throw new UndoRefused('changed_since');
    },
    after: async () => {
      await strapi.db.query(CHANGE).update({ where: { id: row.id }, data: { undoneAt: now } });
    },
  });
  if (!outcome.ok) throw new UndoRefused('changed_since');
  await strapi.plugin('end-users-mcp').service('audit').record({ userId, grantId: row.grantId, tool: 'undo', status: 'ok', entryDocumentId: row.entryDocumentId });
  return foodProfileItemOf({ ...row, undoneAt: now }, false);
}

// ——— mcp-set-goal.md §4: weight-goal changes ———

/** The user's goal fields now (with the profile's documentId and updatedAt), and their newest goal change. */
async function goalStateOf(strapi: Core.Strapi, userId: number) {
  const profile = (await strapi.db.query(PROFILE).findOne({ where: { user: { id: userId } }, select: ['documentId', 'updatedAt', ...GOAL_FIELDS] })) as Record<string, unknown> | null;
  const newest = (await strapi.db.query(CHANGE).findOne({ where: { owner: { id: userId }, type: GOAL_CHANGE }, select: ['id'], orderBy: [{ id: 'desc' }] })) as { id: number } | null;
  return { profile, newest: newest?.id ?? null };
}

/** Undoable while it's the user's newest goal change and the profile still holds what it wrote. */
const goalUndoable = (row: ChangeRow, state: Awaited<ReturnType<typeof goalStateOf>> | null): boolean => {
  if (row.undoneAt || !state?.profile || state.newest !== row.id) return false;
  return goalFingerprint(goalFieldsOf(state.profile)) === row.snapshot?.written;
};

const goalItemOf = (row: ChangeRow, undoable: boolean): ChangeItem => ({
  id: row.id,
  at: iso(row.createdAt) as string,
  tool: row.tool,
  type: GOAL_CHANGE,
  documentId: row.entryDocumentId,
  clientId: null,
  byClient: row.byClient,
  undoable,
  undoneAt: iso(row.undoneAt),
});

/**
 * Undoes a `set_goal` change under the user's goal lock. The app's own PATCH doesn't take it, so the
 * restore is a compare-and-set on the profile's updatedAt as read: 0 rows means the app wrote since,
 * changed_since. The five fields come back exactly (a manual calorie target as its number, auto as null).
 */
async function undoGoal(strapi: Core.Strapi, userId: number, where: Record<string, unknown>, now: Date): Promise<ChangeItem> {
  const release = await acquireLocalLock(goalLock(userId));
  try {
    return await strapi.db.transaction(async ({ trx, onCommit, onRollback }: { trx: never; onCommit(cb: () => void): void; onRollback(cb: () => void): void }) => {
      await sharedLockInTransaction(strapi, trx, goalLock(userId));
      onCommit(release);
      onRollback(release);
      const row = (await strapi.db.query(CHANGE).findOne({ where, select: RUNG_SELECT })) as ChangeRow | null;
      if (!row) throw new UndoRefused('not_found');
      if (row.undoneAt) throw new UndoRefused('already_undone');
      const state = await goalStateOf(strapi, userId);
      if (!state.profile) throw new UndoRefused('not_found');
      if (!goalUndoable(row, state)) throw new UndoRefused('changed_since');
      const before = goalFieldsOf((row.snapshot?.before ?? null) as Record<string, unknown> | null);
      const { count } = (await strapi.db.query(PROFILE).updateMany({
        where: { documentId: state.profile.documentId, updatedAt: state.profile.updatedAt },
        data: { ...before, updatedAt: now },
      })) as { count: number };
      if (count !== 1) throw new UndoRefused('changed_since');
      await strapi.db.query(CHANGE).update({ where: { id: row.id }, data: { undoneAt: now } });
      await strapi.plugin('end-users-mcp').service('audit').record({ userId, grantId: row.grantId, tool: 'undo', status: 'ok', entryDocumentId: row.entryDocumentId });
      return goalItemOf({ ...row, undoneAt: now }, false);
    });
  } catch (error) {
    release();
    throw error;
  }
}

// ——— mcp-plan-break.md §4: planned-break changes ———

/** The dates of the pauses on a page's `pause` rows (the owner's own, tombstoned ones included: a cancel's). */
async function pauseDatesOf(strapi: Core.Strapi, userId: number, rows: ChangeRow[]) {
  const ids = [...new Set(rows.filter((r) => r.type === 'pause').map((r) => r.entryDocumentId))];
  const found = (await strapi.db.query('api::pause.pause').findMany({ where: { documentId: { $in: ids }, owner: { id: userId } }, select: ['documentId', 'fromDate', 'toDate'] })) as Array<{ documentId: string; fromDate: string; toDate: string }>;
  return new Map(found.map((p) => [p.documentId, p]));
}

/**
 * A `pause` change as the app lists it: the generic item (undoable while the pause is as the change
 * left it), plus what Claude did, read from the snapshot (none: an add; `toDate`: an end; `deletedAt`:
 * a cancel), and the pause's dates. Dates only.
 */
const pauseItemOf = (row: ChangeRow, entryUpdatedAt: string | Date | undefined, dates: Awaited<ReturnType<typeof pauseDatesOf>> | null): ChangeItem => {
  const snap = row.snapshot as Record<string, unknown> | null;
  const action: 'add' | 'end' | 'cancel' = snap === null ? 'add' : 'toDate' in snap ? 'end' : 'cancel';
  const pause = dates?.get(row.entryDocumentId);
  return { ...itemOf(row, entryUpdatedAt), ...(pause ? { pause: { action, fromDate: String(pause.fromDate), toDate: String(pause.toDate) } } : {}) };
};
