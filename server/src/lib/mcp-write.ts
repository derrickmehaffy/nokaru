import type { Core } from '@strapi/strapi';

import { ToolError } from '../plugins/end-users-mcp/server/services/registry';
import type { AccessGrant } from '../plugins/end-users-mcp/server/services/tokens';
import type { Estimator } from '../services/estimator';
import { DEFAULT_TEXT_MODEL } from '../services/estimator/anthropic';
import { isRefusal, reserve, settle } from '../services/ledger';
import { applyEstimate } from '../middlewares/meal-estimate';
import { totalsOf } from '../middlewares/validate-input';
import { defaultSlot, localDateOf } from '../shared/dates';
import { DayOffInput, DayTagInput, IsoDateTime, LocalDate, MAX_WATER_ENTRIES_PER_DAY, MealEntryInput, PUSHUP_RUNGS, PushupRungSchema, SETUP_NOTE_MAX, SETUP_NOTES_MAX, SetupNote, SetupNotes, WaterEntryInput, WeightEntryInput, type MealItem, type PushupRung } from '../shared/schemas';
import { allows, connectorOf, effectiveAreas, type Area, type Areas } from './mcp-areas';
import { MARKED_UIDS, type MarkedUid } from './mcp-marker';
import { NEUTRAL_DAY_TAGS, type NeutralDayTag } from '../shared/day-tags';
import { getOwnProfile, getOwned, listOwned, type DayTagAnswer, type MealAnswer, type OwnedWriters, type PushupRungAnswer, type SetupNoteAnswer, type WaterAnswer, type WriteAnswer } from './owned';
import { GYM_ROW_LOCK, acquireLocalLock, rowLockKey, sharedLockInTransaction } from './owner-lock';
import { isLiftId } from '../shared/gym/lift-ids';
import { withFoodMemory } from './food-memory';
import type { MemoryFrom } from '../shared/food-memory';
import { recipeWriters } from './mcp-recipe-write';
import { breakWriters } from './mcp-breaks';
import { foodWriters } from './mcp-food-write';
import { setRecipeListed } from './mcp-recipe-lists';

/**
 * The Claude connector's writes (M7b, docs/contracts/mcp-write.md §4–§6). A write tool gets only
 * these, bound to the verified grant (SEC-034), and **only its own operation**: the registry asks
 * for the writers of one tool, and every other operation is absent. Each one:
 * 1. checks the area at `write` (a tool without it is hidden in the first place; this is the
 *    backstop);
 * 2. checks its input as the app's create does (the shared zod schema), and the date in the user's
 *    time zone (today by default, at most 30 days back, never in the future);
 * 3. is idempotent by `clientId` (requirement 14);
 * 4. writes the entry with the server-owned marker (`addedBy: 'mcp'`, `byClient`) and the change
 *    log row (`mcp-change`) in one transaction, under the owner's lock.
 * The registry has already reserved the write against the daily caps and audits it.
 *
 * **Weights, days off and water are insert-only** (requirement 11): there is no update or delete for
 * those types here, and a lint rule and a test keep it so.
 */

const WEIGHT = 'api::weight-entry.weight-entry';
const DAY_OFF = 'api::day-off.day-off';
const DAY_TAG = 'api::day-tag.day-tag';
const GYM = 'api::gym.gym';
const MEAL = 'api::meal-entry.meal-entry';
const WATER = 'api::water-entry.water-entry';
const CHANGE = 'api::mcp-change.mcp-change';

/**
 * `log_meal`'s own estimator limits (req. 16), on top of the app's 60 a day and the month's budget:
 * estimates a day per user across all their grants, and the connector's share of the budget.
 */
export const mcpEstimateLimits = () => {
  const perDay = Number(process.env.MCP_ESTIMATES_PER_DAY ?? 30);
  const share = Number(process.env.MCP_BUDGET_SHARE ?? 0.5);
  return { perDay: Number.isFinite(perDay) && perDay >= 0 ? perDay : 30, budgetShare: Number.isFinite(share) && share >= 0 && share <= 1 ? share : 0.5 };
};

/**
 * What `update_meal` may change (req. 12): a hand edit's fields, nothing else. Anything else sent
 * (the owner, `clientId`, `deletedAt`, the estimate's fields, `label`, `source`, `items`, the
 * marker, `restaurantPortion`, `correction`) is refused before validation, and nothing changes.
 */
export const MEAL_EDITABLE = ['calories', 'proteinG', 'description', 'slot', 'eatenAt'] as const;
/** A meal's fields as they were before an MCP edit or delete: what undo restores (req. 19). */
const MEAL_SNAPSHOT = ['calories', 'proteinG', 'description', 'slot', 'eatenAt', 'localDate', 'estimateExact', 'deletedAt', 'lastEditedBy', 'byClient', 'items'] as const;
const NO_SUCH_MEAL = 'No such meal.';

/** How far back an MCP write may date an entry, in the user's days (mcp-write.md §4, "Dates"). */
export const MAX_DAYS_BACK = 30;

/** The type of each marked uid, as the change log and the app's history name it. */
export type ChangeType = 'meal' | 'weight' | 'day_off' | 'water' | 'recipe' | 'saved_meal' | 'my_food' | 'day_tag' | 'pause';
export const CHANGE_TYPE: Record<MarkedUid, ChangeType> = {
  'api::meal-entry.meal-entry': 'meal',
  'api::weight-entry.weight-entry': 'weight',
  'api::day-off.day-off': 'day_off',
  // listed only with `include=water` (mcp-write.md req. 22)
  'api::water-entry.water-entry': 'water',
  // mcp-recipes.md §4: listed only with `include=recipes`
  'api::user-recipe.user-recipe': 'recipe',
  // mcp-food-tools.md §5: listed only with `include=saved_meals` / `include=my_foods`
  'api::saved-meal.saved-meal': 'saved_meal',
  'api::my-food.my-food': 'my_food',
  // day-tags.md §4: listed only with `include=day_tags`
  'api::day-tag.day-tag': 'day_tag',
  'api::pause.pause': 'pause',
};

/**
 * The change type of a `set_pushup_rung` row (profile.md `pushupRung`): the profile isn't a marked
 * entry type, so it is its own. Its row's `entryDocumentId` is the profile's, and its snapshot is
 * `{ pushupRung: <before>, written: <the rung set> }`; undo is lib/mcp-changes.ts's.
 */
export const PUSHUP_RUNG_CHANGE = 'pushup_rung' as const;
/** Writes of the rung and their undo take this lock, per user. */
export const pushupRungLock = (userId: number) => `mcp-write:pushup_rung:${userId}`;

/**
 * The change type of a `set_setup_note` row (gym.md "Setup notes"): its `entryDocumentId` is the
 * gym's, and its snapshot is `{ exerciseId, before, written }` (notes, null for none); undo is
 * lib/mcp-changes.ts's, under the gym's row lock.
 */
export const SETUP_NOTE_CHANGE = 'setup_note' as const;

/** The rung's answer: its step on the ladder (null reads as the wall, step 1). */
export const rungAnswer = (rung: unknown): { rung: PushupRung | null; step: number; of: number } => {
  const known = PushupRungSchema.safeParse(rung);
  return { rung: known.success ? known.data : null, step: known.success ? PUSHUP_RUNGS.indexOf(known.data) + 1 : 1, of: PUSHUP_RUNGS.length };
};

/** Which writer each write tool gets, and the area it writes. */
export const TOOL_WRITERS = {
  log_weight: { method: 'logWeight', area: 'weights' },
  mark_day_off: { method: 'markDayOff', area: 'days_off' },
  // mcp-plan-break.md §3: add, end or cancel a planned break (behind BREAK_WRITES_LIVE)
  plan_break: { method: 'planBreak', area: 'days_off' },
  log_meal: { method: 'logMeal', area: 'meals' },
  update_meal: { method: 'updateMeal', area: 'meals' },
  delete_meal: { method: 'deleteMeal', area: 'meals' },
  log_water: { method: 'logWater', area: 'water' },
  // mcp-recipes.md §4: the user's own recipes; update and delete are confirmed (mcp-write.md §6a)
  create_recipe: { method: 'createRecipe', area: 'recipes' },
  update_recipe: { method: 'updateRecipe', area: 'recipes' },
  delete_recipe: { method: 'deleteRecipe', area: 'recipes' },
  // profile.md `pushupRung`: the one gym write on the main connector
  set_pushup_rung: { method: 'setPushupRung', area: 'gym' },
  // #960: the favourites and "Not for me" lists, one recipe at a time
  set_recipe_favorite: { method: 'setRecipeFavorite', area: 'recipes' },
  set_recipe_hidden: { method: 'setRecipeHidden', area: 'recipes' },
  // gym.md "Setup notes": one lift's note on the default gym
  set_setup_note: { method: 'setSetupNote', area: 'gym' },
  // mcp-food-tools.md §2–§3: usuals (meals) and My foods (foods); log_food needs both (lib/mcp-tool-areas.ts)
  save_usual: { method: 'saveUsual', area: 'meals' },
  update_usual: { method: 'updateUsual', area: 'meals' },
  delete_usual: { method: 'deleteUsual', area: 'meals' },
  log_usual: { method: 'logUsual', area: 'meals' },
  create_food: { method: 'createFood', area: 'foods' },
  update_food: { method: 'updateFood', area: 'foods' },
  delete_food: { method: 'deleteFood', area: 'foods' },
  log_food: { method: 'logFood', area: 'meals' },
  // day-tags.md §4: the neutral tags only (the input enum is the gate)
  tag_day: { method: 'tagDay', area: 'day_tags' },
  untag_day: { method: 'untagDay', area: 'day_tags' },
} as const satisfies Record<string, { method: keyof OwnedWriters; area: Area }>;
type WriteTool = keyof typeof TOOL_WRITERS;

const shiftDate = (localDate: string, days: number): string => new Date(Date.parse(`${localDate}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * The date an MCP write is for, checked in the user's zone: `requested`, or today when absent; never
 * after today, and at most MAX_DAYS_BACK before it. Anything else is a tool error that writes nothing.
 */
export function writeDate(requested: unknown, timezone: string, now = new Date()): string {
  const today = localDateOf(now, timezone);
  if (requested === undefined || requested === null) return today;
  if (!LocalDate.safeParse(requested).success) throw new ToolError('The date must be a real date as YYYY-MM-DD.');
  const date = requested as string;
  if (date > today) throw new ToolError(`That date is in the future in your time zone (today is ${today}). Nothing was saved.`);
  if (date < shiftDate(today, -MAX_DAYS_BACK)) throw new ToolError(`That date is more than ${MAX_DAYS_BACK} days ago. Add older entries in the app. Nothing was saved.`);
  return date;
}

/** Noon on `localDate` in `timezone`, as an instant: a past weigh-in's time (a whole-day date). */
export function zonedNoon(localDate: string, timezone: string): Date {
  const guess = Date.parse(`${localDate}T12:00:00Z`);
  // The zone's offset at that instant: its wall clock there, read as UTC, minus the instant
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(guess))
    .reduce<Record<string, string>>((acc, p) => ({ ...acc, [p.type]: p.value }), {});
  const wall = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour) % 24, Number(parts.minute), Number(parts.second));
  return new Date(guess - (wall - guess));
}

type Row = { id: number; documentId: string; clientId: string; deletedAt: string | null; updatedAt: string | Date; owner?: { id: number } | null };
export const TAKEN = 'That clientId was already used for something else. Send a new one; nothing was saved.';

/**
 * Requirement 14: an existing `clientId` of this owner and type, live, answers that entry (never
 * updated, whatever the payload). One of another type or another owner, or a tombstoned one, is
 * refused, with one text for all three, so it says nothing about anyone else's data.
 */
export async function existing(strapi: Core.Strapi, uid: MarkedUid, clientId: string, userId: number): Promise<Row | null> {
  for (const type of MARKED_UIDS) {
    const row = (await strapi.db.query(type).findOne({ where: { clientId }, select: ['id', 'documentId', 'clientId', 'deletedAt', 'updatedAt'], populate: { owner: { select: ['id'] } } })) as Row | null;
    if (!row) continue;
    if (type !== uid || row.owner?.id !== userId || row.deletedAt) throw new ToolError(TAKEN, 'conflict');
    return row;
  }
  return null;
}

/** The user's time zone, which every write's date is checked in. */
export async function timezoneOf(strapi: Core.Strapi, grant: AccessGrant): Promise<string> {
  const profile = await getOwnProfile(strapi, grant.userDocumentId, ['timezone']);
  if (!profile?.timezone) throw new ToolError('This account has not finished setting up Nokaru yet. Finish setup in the app first.');
  return profile.timezone as string;
}

export type Entry = { documentId: string; clientId: string; updatedAt: string | Date };

/**
 * Runs one MCP change and writes its change-log row (requirement 19), in one transaction under the
 * owner's lock for the type, so the checks inside `act` (an entry still live, a date still free)
 * can't race another MCP write. `act` answers the entry as written and its snapshot: the
 * user-editable fields as they were (null for a create). The row keeps the entry's `updatedAt`
 * right after the change, which undo compares against (security D).
 */
export async function inChange(
  strapi: Core.Strapi,
  grant: AccessGrant,
  tool: WriteTool,
  uid: MarkedUid,
  act: () => Promise<{ entry: Entry; snapshot: Record<string, unknown> | null }>
): Promise<{ documentId: string; clientId: string }> {
  // Its own key: the write's document middlewares (live-key-unique) take `${uid}:${owner}` inside
  const release = await acquireLocalLock(`mcp-write:${uid}:${grant.userId}`);
  try {
    return await strapi.db.transaction(async ({ trx, onCommit, onRollback }: { trx: never; onCommit(cb: () => void): void; onRollback(cb: () => void): void }) => {
      // SEC-064: the same key across instances (Postgres), held until this transaction ends
      await sharedLockInTransaction(strapi, trx, `mcp-write:${uid}:${grant.userId}`);
      onCommit(release);
      onRollback(release);
      const { entry, snapshot } = await act();
      await strapi.db.query(CHANGE).create({
        data: {
          owner: grant.userId,
          grantId: grant.grantId,
          tool,
          type: CHANGE_TYPE[uid],
          entryDocumentId: entry.documentId,
          entryClientId: entry.clientId,
          byClient: grant.clientHost || null,
          snapshot,
          entryUpdatedAt: entry.updatedAt,
        },
      });
      return { documentId: entry.documentId, clientId: entry.clientId };
    });
  } catch (error) {
    release();
    throw error;
  }
}

/** Creates one entry with the marker (`addedBy: 'mcp'`) and its change row; `check` runs first, inside the lock. */
export const createMarked = (strapi: Core.Strapi, grant: AccessGrant, tool: WriteTool, uid: MarkedUid, data: Record<string, unknown>, check: () => Promise<void>) =>
  inChange(strapi, grant, tool, uid, async () => {
    await check();
    const entry = (await strapi.documents(uid as never).create({
      data: { ...data, owner: { set: [{ documentId: grant.userDocumentId }] }, addedBy: 'mcp', lastEditedBy: null, byClient: grant.clientHost || null } as never,
    })) as unknown as Entry;
    // A create has nothing before it: its undo tombstones the entry
    return { entry, snapshot: null };
  });

/** day-tags.md §4: only the neutral keys are ever written by the connector (checked again here). */
const neutralTag = (tag: unknown): NeutralDayTag => {
  if (typeof tag !== 'string' || !(NEUTRAL_DAY_TAGS as readonly string[]).includes(tag)) throw new ToolError(`The tag must be one of ${NEUTRAL_DAY_TAGS.join(', ')}. Nothing was saved.`);
  return tag as NeutralDayTag;
};
/** Aborts a day-tag change that has nothing to write (rolled back: no row, no change row). */
const ALREADY_TAGGED = new Error('already tagged');
const NOT_TAGGED = new Error('not tagged');

const notAllowed = () => new ToolError('Not allowed: this connection can’t make that change. The user can allow it in the app, under Settings › Claude access.', 'not_allowed');

/** A refusal of the app's own schema, without echoing what was sent. */
const invalid = (what: string) => new ToolError(`That ${what} isn't valid. Nothing was saved.`);

/** The M7b writers (the live gym commands are lib/mcp-live.ts's). */
type M7Writers = Required<Omit<OwnedWriters, 'logSet' | 'doLater' | 'undoLast' | 'startWorkout' | 'endWorkout' | 'skipLift' | 'setNextWeight' | 'addLift' | 'rateSet' | 'addPastSet' | 'updatePastSet' | 'removePastSet' | 'changePastLift' | 'addPastLift' | 'updateFoodProfile' | 'setGoal'>>;

function writersOf(strapi: Core.Strapi, grant: AccessGrant, areas: Areas, now: () => Date): M7Writers {
  const must = (area: Area) => {
    if (!allows(areas, area, 'write')) throw notAllowed();
  };
  /** The user's live row of a tag on a date (owner-scoped through the grant's own readers). */
  const liveTag = async (localDate: string, tag: NeutralDayTag) =>
    (await listOwned<{ documentId: string; clientId: string }>(strapi, DAY_TAG, { userId: grant.userId, areas }, { fields: ['documentId', 'clientId'], where: { localDate, tag }, limit: 1 })).rows[0] ?? null;
  return {
    ...recipeWriters(strapi, grant, areas, now),
    ...foodWriters(strapi, grant, areas, now),
    // mcp-plan-break.md §3
    ...breakWriters(strapi, grant, areas, now),
    async logWeight(input): Promise<WriteAnswer> {
      must('weights');
      const timezone = await timezoneOf(strapi, grant);
      const at = now();
      const localDate = writeDate(input.localDate, timezone, at);
      const parsed = WeightEntryInput.safeParse({
        clientId: input.clientId,
        localDate,
        // Today's weigh-in is now; an earlier day's is that day's noon
        measuredAt: (localDate === localDateOf(at, timezone) ? at : zonedNoon(localDate, timezone)).toISOString(),
        weightKg: input.kg,
        source: 'manual',
        externalId: null,
      });
      if (!parsed.success) throw invalid('weigh-in');
      const found = await existing(strapi, WEIGHT, parsed.data.clientId, grant.userId);
      if (found) return { documentId: found.documentId, clientId: found.clientId, localDate, status: 'existing' };
      const created = await createMarked(strapi, grant, 'log_weight', WEIGHT, parsed.data, async () => {
        // The app shows one weigh-in per day (the later wins), so a second would replace the first:
        // refused. Only the weigh-ins this grant may read count (Health Connect ones only when
        // shared), so the answer says nothing about data it can't see
        const sameDay = await listOwned(strapi, WEIGHT, { userId: grant.userId, areas }, { fields: ['documentId'], where: { localDate }, limit: 1 });
        if (sameDay.rows.length > 0) throw new ToolError(`There's already a weigh-in on ${localDate}, and Nokaru shows one per day. The user can change it in the app. Nothing was saved.`, 'conflict');
      });
      return { ...created, localDate, status: 'created' };
    },

    async markDayOff(input): Promise<WriteAnswer> {
      must('days_off');
      const timezone = await timezoneOf(strapi, grant);
      const localDate = writeDate(input.localDate, timezone, now());
      const parsed = DayOffInput.safeParse({ clientId: input.clientId, localDate, note: null });
      if (!parsed.success) throw invalid('day off');
      const found = await existing(strapi, DAY_OFF, parsed.data.clientId, grant.userId);
      if (found) return { documentId: found.documentId, clientId: found.clientId, localDate, status: 'existing' };
      const created = await createMarked(strapi, grant, 'mark_day_off', DAY_OFF, parsed.data, async () => {
        const sameDay = await listOwned(strapi, DAY_OFF, { userId: grant.userId, areas }, { fields: ['documentId'], where: { localDate }, limit: 1 });
        if (sameDay.rows.length > 0) throw new ToolError(`${localDate} is already a day off. Nothing was saved.`, 'conflict');
      });
      return { ...created, localDate, status: 'created' };
    },

    /**
     * day-tags.md §4: a neutral tag on a date (the input enum keeps sensitive keys and period out;
     * this checks again). The date's live tag, if any, is answered as `existing`: no second row.
     */
    async tagDay(input): Promise<DayTagAnswer> {
      must('day_tags');
      const tag = neutralTag(input.tag);
      const timezone = await timezoneOf(strapi, grant);
      const localDate = writeDate(input.localDate, timezone, now());
      const parsed = DayTagInput.safeParse({ clientId: input.clientId, localDate, tag });
      if (!parsed.success) throw invalid('day tag');
      const found = await existing(strapi, DAY_TAG, parsed.data.clientId, grant.userId);
      if (found) return { documentId: found.documentId, clientId: found.clientId, localDate, tag, status: 'existing' };
      let live: { documentId: string; clientId: string } | null = null;
      const created = await createMarked(strapi, grant, 'tag_day', DAY_TAG, parsed.data, async () => {
        live = await liveTag(localDate, tag);
        // Nothing to write: the abort below rolls back, and no change row is kept
        if (live) throw ALREADY_TAGGED;
      }).catch((error: unknown) => {
        if (error === ALREADY_TAGGED) return null;
        throw error;
      });
      if (!created) {
        const row = live as { documentId: string; clientId: string } | null;
        return { documentId: row?.documentId ?? null, clientId: row?.clientId ?? null, localDate, tag, status: 'existing' };
      }
      return { ...created, localDate, tag, status: 'created' };
    },

    /** day-tags.md §4: the app's untag (a tombstone), marked, with a change row its undo restores. */
    async untagDay(input): Promise<DayTagAnswer> {
      must('day_tags');
      const tag = neutralTag(input.tag);
      const timezone = await timezoneOf(strapi, grant);
      const localDate = writeDate(input.localDate, timezone, now());
      const answer = await inChange(strapi, grant, 'untag_day', DAY_TAG, async () => {
        const row = await liveTag(localDate, tag);
        if (!row) throw NOT_TAGGED;
        const before = (await strapi.db.query(DAY_TAG).findOne({ where: { documentId: row.documentId }, select: ['deletedAt', 'lastEditedBy', 'byClient'] })) as Record<string, unknown>;
        const entry = (await strapi.documents(DAY_TAG as never).update({
          documentId: row.documentId,
          data: { deletedAt: now().toISOString(), lastEditedBy: 'mcp', byClient: grant.clientHost || null } as never,
        })) as unknown as Entry;
        return { entry, snapshot: { deletedAt: before.deletedAt ?? null, lastEditedBy: before.lastEditedBy ?? null, byClient: before.byClient ?? null } };
      }).catch((error: unknown) => {
        if (error === NOT_TAGGED) return null;
        throw error;
      });
      if (!answer) return { documentId: null, clientId: null, localDate, tag, status: 'absent' };
      return { ...answer, localDate, tag, status: 'removed' };
    },

    async logWater(input): Promise<WaterAnswer> {
      must('water');
      const timezone = await timezoneOf(strapi, grant);
      const at = now();
      const localDate = writeDate(input.localDate, timezone, at);
      // Today's drink is now; an earlier day's is that day's noon (as a weigh-in)
      const parsed = WaterEntryInput.safeParse({
        clientId: input.clientId,
        loggedAt: (localDate === localDateOf(at, timezone) ? at : zonedNoon(localDate, timezone)).toISOString(),
        localDate,
        amountMl: input.amountMl,
        source: 'manual',
        timeZone: timezone,
      });
      if (!parsed.success) throw new ToolError('The amount must be above 0 and at most 5000 ml, with at most one decimal. Nothing was saved.');
      const found = await existing(strapi, WATER, parsed.data.clientId, grant.userId);
      if (found) return { documentId: found.documentId, clientId: found.clientId, localDate, status: 'existing', amountMl: null };
      // The app's 100 a day (water.md) is the document cap (water-cap.ts), inside the same lock
      try {
        const created = await createMarked(strapi, grant, 'log_water', WATER, parsed.data, async () => undefined);
        return { ...created, localDate, status: 'created', amountMl: parsed.data.amountMl };
      } catch (error) {
        if ((error as { details?: { code?: string } }).details?.code === 'too_many_water_entries') {
          throw new ToolError(`${localDate} already has ${MAX_WATER_ENTRIES_PER_DAY} drinks, the most Nokaru keeps a day. Nothing was saved.`, 'conflict');
        }
        throw error;
      }
    },

    async logMeal(input): Promise<MealAnswer> {
      must('meals');
      const timezone = await timezoneOf(strapi, grant);
      const at = now();
      const localDate = writeDate(input.localDate, timezone, at);
      const text = typeof input.text === 'string' ? input.text.trim() : '';
      // The app's own limit on a meal's description (req. 17)
      if (text.length < 1 || text.length > 500) throw new ToolError('Describe the meal in 1 to 500 characters. Nothing was saved.');
      const eatenAt = localDate === localDateOf(at, timezone) ? at : zonedNoon(localDate, timezone);
      const base = MealEntryInput.safeParse({
        clientId: input.clientId,
        eatenAt: eatenAt.toISOString(),
        localDate,
        slot: input.slot ?? defaultSlot(eatenAt, timezone),
        description: text,
        calories: null,
        proteinG: null,
        source: 'ai',
        recipe: null,
        savedMeal: null,
        servings: 1,
        label: null,
      });
      if (!base.success) throw invalid('meal');
      const found = await existing(strapi, MEAL, base.data.clientId, grant.userId);
      if (found) return mealAnswer(await mealOf(found.documentId), localDate, 'existing');

      // The estimate, as the app's create runs it: the ledger reserves first (the app's 60 a day and
      // budget, then MCP's own limits), outside any transaction so the ledger is never rolled back;
      // the description goes to the model as data (#226). Past a limit the meal is still saved,
      // with `estimateStatus: 'failed'`
      const data: Record<string, unknown> = { ...base.data };
      const estimator = (strapi.service('api::estimator.estimator') as unknown as { get(): Estimator }).get();
      const model = estimator.model ?? (process.env.AI_MODEL_TEXT || DEFAULT_TEXT_MODEL);
      const reservation = await reserve(strapi, { ownerId: grant.userId, clientId: base.data.clientId, model, mcp: mcpEstimateLimits() });
      if (reservation === 'saved') throw new ToolError(TAKEN, 'conflict');
      if (reservation === 'in_flight') throw new ToolError('That meal is still being estimated. Try again in a minute with the same clientId.', 'conflict');
      // Any other refusal, whatever the ledger adds later (a user's monthly cap, camera S1), is a spent
      // allowance: never a model call, stored as `budget` (1.2.x parses estimateError strictly)
      if (isRefusal(reservation)) applyEstimate(data, { status: 'failed', error: reservation === 'daily_limit' ? 'daily_limit' : 'budget' }, true);
      else {
        const result = await estimator.estimate({ description: text, servings: 1, restaurantPortion: false });
        await settle(strapi, reservation, model, result.usage);
        applyEstimate(data, result, true);
      }
      // food-memory.md §6: the user's own numbers, from the sources this grant may read. A source it
      // can't read is skipped with no hint it exists
      let yourNumbers: MealAnswer['yourNumbers'];
      if (data.estimateStatus !== 'failed' && Array.isArray(data.items)) {
        const remembered = await withFoodMemory(strapi, grant.userId, data.items as MealItem[], { foods: allows(areas, 'foods', 'read'), usuals: allows(areas, 'meals', 'read') });
        if (remembered.matched.length > 0) {
          data.items = remembered.items;
          Object.assign(data, totalsOf(remembered.items));
          yourNumbers = remembered.matched.map((m) => ({ item: m.index + 1, from: m.from as MemoryFrom, date: m.date }));
        }
      }
      const created = await createMarked(strapi, grant, 'log_meal', MEAL, data, async () => undefined);
      const answer = mealAnswer(await mealOf(created.documentId), localDate, 'created');
      return yourNumbers ? { ...answer, yourNumbers } : answer;
    },

    async updateMeal(input): Promise<MealAnswer> {
      must('meals');
      const { documentId, ...fields } = input as Record<string, unknown>;
      // Req. 12: the allowlist, before anything else is looked at
      const sent = Object.keys(fields).filter((k) => fields[k] !== undefined);
      if (sent.some((k) => !(MEAL_EDITABLE as readonly string[]).includes(k))) throw new ToolError(`Only ${MEAL_EDITABLE.join(', ')} can be changed. Nothing was changed.`);
      if (sent.length === 0) throw new ToolError(`Send at least one of ${MEAL_EDITABLE.join(', ')}. Nothing was changed.`);
      if (typeof documentId !== 'string' || documentId.length < 1 || documentId.length > 64) throw new ToolError(NO_SUCH_MEAL, 'not_found');
      // validate-input's update schema: the meal-entry `.partial()`, on the allowlisted fields
      const parsed = MealEntryInput.pick({ calories: true, proteinG: true, description: true, slot: true, eatenAt: true }).partial().safeParse(Object.fromEntries(sent.map((k) => [k, fields[k]])));
      if (!parsed.success || parsed.data.calories === null || parsed.data.proteinG === null) throw invalid('change');
      const change: Record<string, unknown> = { ...parsed.data };
      const timezone = await timezoneOf(strapi, grant);
      if (typeof change.eatenAt === 'string') {
        if (!IsoDateTime.safeParse(change.eatenAt).success) throw invalid('change');
        // A new time moves the meal to its day, which must be a day MCP may write
        change.localDate = writeDate(localDateOf(new Date(change.eatenAt), timezone), timezone, now());
      }
      const answer = await inChange(strapi, grant, 'update_meal', MEAL, async () => {
        const before = await liveMeal(documentId, timezone);
        // food-memory.md §6: on a one-item meal, new numbers are the user's correction of that item,
        // as the app's edit makes it (`fixed: 'hand'`, the memory note dropped). Undo restores the
        // items as they were (the snapshot keeps them)
        const items = Array.isArray(before.items) ? (before.items as MealItem[]) : [];
        const oneItem =
          items.length === 1 && ('calories' in change || 'proteinG' in change)
            ? (() => {
                const { memory: _m, memoryDeclined: _d, corrected: _c, amountGuess: _g, ...item } = items[0] as MealItem & Record<string, unknown>;
                return [{ ...item, calories: (change.calories as number | undefined) ?? items[0].calories, proteinG: (change.proteinG as number | undefined) ?? items[0].proteinG, fixed: 'hand' as const }];
              })()
            : null;
        const entry = (await strapi.documents(MEAL as never).update({
          documentId,
          // An ordinary hand edit (sync.md, "Meal entries edited by hand"): the totals are kept as
          // sent; never exact again; never re-estimated
          data: { ...change, ...(oneItem ? { items: oneItem } : {}), estimateExact: false, lastEditedBy: 'mcp', byClient: grant.clientHost || null } as never,
        })) as unknown as Entry;
        return { entry, snapshot: pick(before, MEAL_SNAPSHOT) };
      });
      const meal = await mealOf(answer.documentId);
      return mealAnswer(meal, String(meal?.localDate ?? ''), 'updated');
    },

    async deleteMeal(input): Promise<MealAnswer> {
      must('meals');
      const documentId = input.documentId;
      if (typeof documentId !== 'string' || documentId.length < 1 || documentId.length > 64) throw new ToolError(NO_SUCH_MEAL, 'not_found');
      const timezone = await timezoneOf(strapi, grant);
      let localDate = '';
      const answer = await inChange(strapi, grant, 'delete_meal', MEAL, async () => {
        const before = await liveMeal(documentId, timezone);
        localDate = String(before.localDate ?? '');
        // The app's delete: a tombstone, through the Document Service, so the thumbnail goes too
        // (meal-photo-cleanup.ts). Nothing is ever hard-deleted
        const entry = (await strapi.documents(MEAL as never).update({
          documentId,
          data: { deletedAt: now().toISOString(), lastEditedBy: 'mcp', byClient: grant.clientHost || null } as never,
        })) as unknown as Entry;
        return { entry, snapshot: pick(before, MEAL_SNAPSHOT) };
      });
      return { documentId: answer.documentId, clientId: answer.clientId, localDate, status: 'deleted' };
    },

    /**
     * profile.md `pushupRung`: sets the rung as given (no ladder rule), with Claude's marker
     * (`pushupRungBy: 'mcp'`) and a change row holding the rung before, in one transaction under the
     * user's rung lock. Only the one field; `null` isn't accepted (clearing is the app's). The same
     * rung again writes nothing.
     */
    setSetupNote,

    setRecipeFavorite: (input) => setRecipeListed(strapi, grant, areas, 'favorite', input?.recipeId, input?.favorite),
    setRecipeHidden: (input) => setRecipeListed(strapi, grant, areas, 'hidden', input?.recipeId, input?.hidden),

    async setPushupRung(input): Promise<PushupRungAnswer> {
      must('gym');
      const parsed = PushupRungSchema.safeParse(input?.rung);
      if (!parsed.success) throw new ToolError(`The surface must be one of ${PUSHUP_RUNGS.join(', ')}. Nothing was saved.`);
      const rung = parsed.data;
      const profiles = () => strapi.plugin('end-users').service('profile');
      const release = await acquireLocalLock(pushupRungLock(grant.userId));
      try {
        return await strapi.db.transaction(async ({ trx, onCommit, onRollback }: { trx: never; onCommit(cb: () => void): void; onRollback(cb: () => void): void }) => {
          await sharedLockInTransaction(strapi, trx, pushupRungLock(grant.userId));
          onCommit(release);
          onRollback(release);
          const before = (await profiles().findForUser(grant.userDocumentId, { fields: ['documentId', 'pushupRung'] })) as { documentId?: string; pushupRung?: string | null } | null;
          if (!before?.documentId) throw new ToolError('This account has not finished setting up Nokaru yet. Finish setup in the app first.');
          const previous = rungAnswer(before.pushupRung).rung;
          if (previous === rung) return { ...rungAnswer(rung), status: 'unchanged' as const };
          const row = (await profiles().updateForUser(grant.userDocumentId, { data: { pushupRung: rung, pushupRungBy: 'mcp' }, fields: ['documentId', 'updatedAt'] })) as {
            documentId: string;
            updatedAt: string | Date;
          };
          await strapi.db.query(CHANGE).create({
            data: {
              owner: grant.userId,
              grantId: grant.grantId,
              tool: 'set_pushup_rung',
              type: PUSHUP_RUNG_CHANGE,
              entryDocumentId: row.documentId,
              entryClientId: null,
              byClient: grant.clientHost || null,
              snapshot: { pushupRung: previous, written: rung },
              entryUpdatedAt: row.updatedAt,
            },
          });
          return { ...rungAnswer(rung), status: 'updated' as const };
        });
      } catch (error) {
        release();
        throw error;
      }
    },
  };

  /**
   * gym.md "Setup notes": sets (or clears, with null) one lift's note on the default gym, under the
   * gym's row lock (the app's PUT takes it too), with a change row holding the note before. The
   * same note again writes nothing.
   */
  async function setSetupNote(input: { exerciseId: string; note: string | null }): Promise<SetupNoteAnswer> {
    if (!allows(areas, 'gym', 'write')) throw notAllowed();
    const id = typeof input?.exerciseId === 'string' ? input.exerciseId : '';
    if (!isLiftId(id)) throw new ToolError('That isn’t a lift from the library. Nothing was saved.');
    let note: string | null = null;
    if (input.note !== null && input.note !== undefined) {
      const parsed = SetupNote.safeParse(input.note);
      if (!parsed.success) throw new ToolError(`A setup note is one plain line of 1 to ${SETUP_NOTE_MAX} characters. Nothing was saved.`);
      note = parsed.data;
    }
    const gym = (await listOwned(strapi, GYM, { userId: grant.userId, areas }, { fields: ['documentId'], where: { isDefault: true }, limit: 1 })).rows[0] as { documentId: string } | undefined;
    if (!gym) throw new ToolError('The user has no default gym in Nokaru yet. Nothing was saved.', 'not_found');
    const key = rowLockKey(GYM, GYM_ROW_LOCK, gym.documentId);
    const release = await acquireLocalLock(key);
    try {
      return await strapi.db.transaction(async ({ trx, onCommit, onRollback }: { trx: never; onCommit(cb: () => void): void; onRollback(cb: () => void): void }) => {
        await sharedLockInTransaction(strapi, trx, key);
        onCommit(release);
        onRollback(release);
        const row = (await getOwned(strapi, GYM, { userId: grant.userId, areas }, gym.documentId, ['documentId', 'setupNotes'])) as { documentId: string; setupNotes?: unknown } | null;
        if (!row) throw new ToolError('The user has no default gym in Nokaru yet. Nothing was saved.', 'not_found');
        const stored = SetupNotes.safeParse(row.setupNotes ?? {});
        const notes: Record<string, string> = stored.success ? { ...stored.data } : {};
        const before = notes[id] ?? null;
        if (before === note) return { exerciseId: id, note, status: 'unchanged' as const };
        if (note === null) delete notes[id];
        else notes[id] = note;
        if (Object.keys(notes).length > SETUP_NOTES_MAX) throw new ToolError(`This gym already has ${SETUP_NOTES_MAX} setup notes. Clear one in the app first. Nothing was saved.`);
        const entry = (await strapi.documents(GYM as never).update({ documentId: gym.documentId, data: { setupNotes: Object.keys(notes).length > 0 ? notes : null } as never })) as unknown as Entry;
        await strapi.db.query(CHANGE).create({
          data: {
            owner: grant.userId,
            grantId: grant.grantId,
            tool: 'set_setup_note',
            type: SETUP_NOTE_CHANGE,
            entryDocumentId: entry.documentId,
            entryClientId: null,
            byClient: grant.clientHost || null,
            snapshot: { exerciseId: id, before, written: note },
            entryUpdatedAt: entry.updatedAt,
          },
        });
        return { exerciseId: id, note, status: 'updated' as const };
      });
    } catch (error) {
      release();
      throw error;
    }
  }

  /**
   * One of the caller's own live meals, read as the grant reads (owner, tombstones, areas), or the
   * one 404 for anything else: another user's, a missing one, a tombstoned one (req. 9). Inside the
   * change's lock, so it is still live when written. Only a meal of the last 30 days (the user's),
   * as log_meal: an MCP change never reaches further back than the undo window (security, on 2b).
   */
  async function liveMeal(documentId: string, timezone: string): Promise<Record<string, unknown>> {
    const row = await getOwned(strapi, MEAL, { userId: grant.userId, areas }, documentId, ['documentId', 'clientId', ...MEAL_SNAPSHOT]);
    if (!row) throw new ToolError(NO_SUCH_MEAL, 'not_found');
    // Older: the same 404 as any other meal it can't change (the PM), so the answer is no oracle
    if (String(row.localDate) < shiftDate(localDateOf(now(), timezone), -MAX_DAYS_BACK)) throw new ToolError(NO_SUCH_MEAL, 'not_found');
    return row;
  }

  async function mealOf(documentId: string) {
    return getOwned(strapi, MEAL, { userId: grant.userId, areas }, documentId, ['documentId', 'clientId', 'localDate', 'calories', 'proteinG', 'estimateStatus']);
  }
}

export const pick = (row: Record<string, unknown>, keys: readonly string[]) => Object.fromEntries(keys.map((k) => [k, row[k] ?? null]));

/** What a meal tool answers: the entry, its day and, for the model, the totals now stored. */
function mealAnswer(meal: Record<string, unknown> | null, localDate: string, status: MealAnswer['status']): MealAnswer {
  if (!meal) throw new ToolError(NO_SUCH_MEAL, 'not_found');
  return {
    documentId: meal.documentId as string,
    clientId: meal.clientId as string,
    localDate: String(meal.localDate ?? localDate),
    status,
    calories: meal.calories === null || meal.calories === undefined ? null : Number(meal.calories),
    proteinG: meal.proteinG === null || meal.proteinG === undefined ? null : Number(meal.proteinG),
    estimateStatus: (meal.estimateStatus as string | null) ?? null,
  };
}

/**
 * The registry's writer factory (registry.setWriters): for one call of one write tool, only that
 * tool's operation, bound to the grant this call verified (its user, its areas as stored now, its
 * client host for the marker). An unknown tool gets nothing.
 */
export const ownedWriters =
  (strapi: Core.Strapi, now: () => Date = () => new Date()) =>
  (grant: AccessGrant, tool: string): OwnedWriters => {
    if (!Object.prototype.hasOwnProperty.call(TOOL_WRITERS, tool)) return Object.freeze({});
    const { method } = TOOL_WRITERS[tool as WriteTool];
    const all = writersOf(strapi, grant, effectiveAreas(grant.areas, grant.includeHealthConnect, connectorOf(grant.connector)), now);
    return Object.freeze({ [method]: all[method] }) as OwnedWriters;
  };

/** Every operation the writers have, for the insert-only test (requirement 11). */
export const writerMethods = (): string[] => Object.keys(writersOf({} as Core.Strapi, {} as AccessGrant, {}, () => new Date()));
