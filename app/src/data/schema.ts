/**
 * Local SQLite schema (drizzle). Column names mirror the Strapi content types
 * (camelCase, spec §12 + server plan B4/C2) so sync maps 1:1.
 *
 * Common columns on every entity table:
 *  - clientId   text PK, uuid v4, generated on the device.
 *  - documentId text, nullable, unique; filled once the server has the row.
 *  - updatedAt  ISO-8601 text (the pull cursor compares against it).
 *  - deletedAt  ISO-8601 text, null unless tombstoned. Rows are never hard-deleted.
 *
 * JSON columns are text with `{ mode: 'json' }`.
 */
import type {
  EstimateError as SharedEstimateError,
  EstimateStatus as SharedEstimateStatus,
  FoodUnit as SharedFoodUnit,
  MealSource as SharedMealSource,
  SlotSchema,
  WeightSource as SharedWeightSource,
} from '@nokaru/shared';
import { sql } from 'drizzle-orm';
import { index, integer, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import type { z } from 'zod';

// Enums derived from the shared zod schemas (type-only: nothing from @nokaru/shared
// is loaded at runtime by this file, so drizzle-kit can still read it).
export type Slot = z.infer<typeof SlotSchema>;
export type EstimateStatus = z.infer<typeof SharedEstimateStatus>;
export type EstimateError = z.infer<typeof SharedEstimateError>;
/**
 * Meal sources come from the shared schema. Since server #12 it includes 'photo' and 'label'.
 * The app writes a meal's `label` ("Use the label numbers", docs/contracts/meal-finetune.md §A);
 * the server then sets `source: 'label'` and `estimateExact`.
 */
export type MealSource = z.infer<typeof SharedMealSource>;
export type FoodUnit = z.infer<typeof SharedFoodUnit>;
export type WeightSource = z.infer<typeof SharedWeightSource>;
export type OutboxOpKind = 'create' | 'update' | 'delete';
/**
 * pending: flush sends it (subject to backoff).
 * failed: the server (or the payload) rejected it for good (a 400, or a clientId that
 * collides again after a re-key). Flush skips it, and every later op on the same
 * clientId waits behind it, until retryFailedOp / discardFailedOp (outbox.ts) or a new
 * local edit that coalesces into it.
 */
export type OutboxStatus = 'pending' | 'failed';
/**
 * Synced per-user entities. `workout_sessions` is defined in features/gym/schema.ts,
 * `gyms` in features/gyms/schema.ts (contract: docs/contracts/gym.md), `check_ins` in
 * features/checkin/schema.ts, `daily_steps` in features/health/schema.ts and `water_entries` in
 * features/water/schema.ts (contract: docs/contracts/water.md, draft), and `my_foods` in
 * features/foods/schema.ts (docs/contracts/my-foods.md). Recipes are NOT here: read-only shared data is
 * cached with TanStack Query (task E2, roadmap §3.6), not synced into SQLite.
 */
export type EntityName =
  | 'meal_entries'
  | 'weight_entries'
  | 'saved_meals'
  | 'day_offs'
  | 'gyms'
  | 'workout_sessions'
  | 'check_ins'
  | 'daily_steps'
  | 'water_entries'
  | 'my_foods'
  | 'activity_sessions'
  | 'user_recipes'
  | 'sleep_nights'
  | 'body_measurements'
  | 'kept_lifts'
  | 'training_plans'
  | 'pauses'
  | 'day_tags'
  | 'warmup_templates';

export interface MealItem {
  name: string;
  portion: string;
  calories: number;
  proteinG: number;
  /** The amount the numbers are for (meal-finetune.md §B): both or neither. */
  quantity?: number | null;
  unit?: FoodUnit | null;
  /** The user set this row's numbers (`hand`) or took them from a label (`label`); re-estimates keep it. */
  fixed?: 'hand' | 'label' | null;
  /** The food it came from (My foods, docs/contracts/my-foods.md §3): its documentId. */
  food?: string | null;
  /** Label nutrients for the whole row (§1): only on a `fixed: 'label'` row. */
  nutrients?: Nutrients | null;
  /**
   * Server-owned (§3): a label row's values for one serving, as reads return them. Kept so the
   * app can rescale offline the way the server does; never sent.
   */
  perServing?: { kcal: number; proteinG: number; nutrients?: Nutrients | null } | null;
  /**
   * The estimator guessed this row's amount (portion-questions.md §1): the app asks "About how
   * much?". Only `true` is stored; an answer sends `null`, which clears it on the server.
   */
  amountGuess?: true | null;
  /**
   * Server-owned (food-memory.md §4): this row's numbers came from the user's own earlier ones.
   * Echoed as stored, never made up or changed; a hand edit drops it.
   */
  memory?: ItemMemory | null;
  /** The user chose the estimate over their own numbers ("Use estimate", food-memory.md §4): only `true`. */
  memoryDeclined?: true | null;
}

/** Where a row's numbers came from (food-memory.md §4). */
export interface ItemMemory {
  from: 'food' | 'edit' | 'label' | 'usual' | 'fix';
  /** The source row's day, YYYY-MM-DD. */
  date: string;
  /** The model's own numbers, for "Use estimate". */
  estimate: { calories: number; proteinG: number };
}

/** Label nutrients (my-foods.md §1): each a number ≥ 0, or absent. */
export interface Nutrients {
  fatG?: number;
  carbsG?: number;
  sugarG?: number;
  fibreG?: number;
  sodiumMg?: number;
}
export interface MealLabel {
  servingSize: string;
  kcalPerServing: number;
  proteinPerServing: number;
  servingsEaten: number;
}

// A function: each table needs its own column builders (the unique index name
// is derived from the table the builder is first attached to).
const common = () => ({
  clientId: text('clientId').primaryKey(),
  documentId: text('documentId').unique(),
  updatedAt: text('updatedAt').notNull(),
  deletedAt: text('deletedAt'),
});

export const mealEntries = sqliteTable(
  'meal_entries',
  {
    ...common(),
    eatenAt: text('eatenAt').notNull(),
    localDate: text('localDate').notNull(),
    slot: text('slot').$type<Slot>().notNull(),
    description: text('description').notNull(),
    items: text('items', { mode: 'json' }).$type<MealItem[]>(),
    label: text('label', { mode: 'json' }).$type<MealLabel>(),
    calories: integer('calories'),
    proteinG: real('proteinG'),
    source: text('source').$type<MealSource>().notNull(),
    recipe: text('recipe'),
    savedMeal: text('savedMeal'),
    servings: real('servings').notNull().default(1),
    restaurantPortion: integer('restaurantPortion', { mode: 'boolean' }).notNull().default(false),
    estimateStatus: text('estimateStatus').$type<EstimateStatus>().notNull().default('pending'),
    estimateError: text('estimateError').$type<EstimateError>(),
    notes: text('notes'),
    /** Server-owned: the totals come from a nutrition label (docs/contracts/photo.md). Never sent. */
    estimateExact: integer('estimateExact', { mode: 'boolean' }).notNull().default(false),
    /** The owner's last correction ("Fixed: …", meal-finetune.md §C). Never logged. */
    correction: text('correction'),
    /** Server-owned: a 512 px photo is kept (`GET /api/meal-entries/:documentId/photo`). Never sent. */
    hasPhoto: integer('hasPhoto', { mode: 'boolean' }).notNull().default(false),
    /** Server-owned: the meal-photo calorie factor applied (camera contract S2), or null. Never sent. */
    estimateAdjustment: real('estimateAdjustment'),
    /**
     * A photo meal read from the order receipt (photo.md, "Receipt photos"): `receipt`, else null.
     * Sent on create only (with `source: photo`); pulled only once the server announces `receiptPhoto`.
     */
    photoKind: text('photoKind').$type<'receipt'>(),
  },
  (t) => [index('meal_entries_localDate_idx').on(t.localDate)],
);

export const weightEntries = sqliteTable(
  'weight_entries',
  {
    ...common(),
    measuredAt: text('measuredAt').notNull(),
    localDate: text('localDate').notNull(),
    weightKg: real('weightKg').notNull(),
    source: text('source').$type<WeightSource>().notNull(),
    externalId: text('externalId'),
  },
  (t) => [
    index('weight_entries_localDate_idx').on(t.localDate),
    // Unique among live rows only: a tombstone must not block a re-created row.
    uniqueIndex('weight_entries_externalId_live_unique')
      .on(t.externalId)
      .where(sql`${t.deletedAt} IS NULL`),
  ],
);

export const savedMeals = sqliteTable('saved_meals', {
  ...common(),
  name: text('name').notNull(),
  description: text('description').notNull(),
  items: text('items', { mode: 'json' }).$type<MealItem[]>().notNull(),
  calories: integer('calories').notNull(),
  proteinG: real('proteinG').notNull(),
  /** Server-owned (#215): when it was last logged, and how often. Never sent; ranks "My usuals". */
  lastUsedAt: text('lastUsedAt'),
  useCount: integer('useCount').notNull().default(0),
  /** meal-finetune.md §G: null or 'usual' is a usual; 'leftover' is the rest of a meal, for later. Fixed at create. */
  kind: text('kind').$type<'usual' | 'leftover'>(),
  /** A leftover's end: hidden after it, even offline (the server tombstones it). Fixed at create. */
  expiresAt: text('expiresAt'),
});

export const dayOffs = sqliteTable(
  'day_offs',
  {
    ...common(),
    localDate: text('localDate').notNull(),
    note: text('note'),
  },
  (t) => [
    // One live day-off per date; tombstones may share the date.
    uniqueIndex('day_offs_localDate_live_unique')
      .on(t.localDate)
      .where(sql`${t.deletedAt} IS NULL`),
  ],
);

export const outbox = sqliteTable(
  'outbox',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    entity: text('entity').$type<EntityName>().notNull(),
    clientId: text('clientId').notNull(),
    op: text('op').$type<OutboxOpKind>().notNull(),
    payload: text('payload', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
    attempts: integer('attempts').notNull().default(0),
    status: text('status').$type<OutboxStatus>().notNull().default('pending'),
    /** ISO-8601; when the op moved to 'failed' (null while pending). */
    failedAt: text('failedAt'),
    /** JSON {kind,status,message,issues}: the last error seen (kept on pending ops too, e.g. offline). */
    lastError: text('lastError'),
    /** zod-style issues from the 400 that failed the op (the D1 banner / field errors read these). */
    issues: text('issues', { mode: 'json' }).$type<unknown[]>(),
    /**
     * How many times a create was re-keyed to a fresh clientId after a 409 whose
     * clientId belongs to another account (the server's clientId is globally unique).
     * One re-key is allowed; a second collision fails the op.
     */
    rekeys: integer('rekeys').notNull().default(0),
    /** ISO-8601; null = due now. B3 sets it for backoff. */
    nextAttemptAt: text('nextAttemptAt'),
    /**
     * ISO-8601; set (and committed) before a create is first put on the wire.
     * Non-null = the server may already have the row, so a later delete must
     * not cancel the create locally (see outbox.ts).
     */
    sentAt: text('sentAt'),
    createdAt: text('createdAt').notNull(),
  },
  (t) => [index('outbox_entity_clientId_idx').on(t.entity, t.clientId), index('outbox_status_idx').on(t.status)],
);

/** Pull cursor per entity: the (updatedAt, documentId) of the last row received (roadmap §3.4). */
export const syncState = sqliteTable('sync_state', {
  entity: text('entity').$type<EntityName>().primaryKey(),
  cursorUpdatedAt: text('cursorUpdatedAt'),
  cursorDocumentId: text('cursorDocumentId'),
  /**
   * ISO-8601; when a pull of this entity last reached its short last page (an empty one
   * too). Null until the first complete pull: before it, a missing row may just not be
   * here yet (syncMarks.ts).
   */
  pulledAt: text('pulledAt'),
});

/**
 * A row re-keyed to a fresh clientId after a foreign 409 ({from → to}), written in the
 * re-key's own transaction. Device-only state outside SQLite that names the row (the gym
 * day draft, the trip, the pick: kv-store and memory) follows through the re-key hooks;
 * an entry stays until every hook has run, so a kill between the commit and the hooks is
 * caught up at the next start or read (rekeyMap.ts). Never synced.
 */
export const rekeyMap = sqliteTable('rekey_map', {
  fromClientId: text('fromClientId').primaryKey(),
  entity: text('entity').$type<EntityName>().notNull(),
  toClientId: text('toClientId').notNull(),
  createdAt: text('createdAt').notNull(),
});

export const schema = { mealEntries, weightEntries, savedMeals, dayOffs, outbox, syncState, rekeyMap };
export type Schema = typeof schema;
