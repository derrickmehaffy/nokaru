/**
 * The outbox validator registry's default: zod `*Input` schemas checked at enqueue
 * time (an invalid payload throws to the caller and nothing is written). The server
 * answers 400 with `error.details.issues[]` when these schemas fail, so a payload
 * that passes here should never fail there.
 *
 * TODO(@nokaru/shared): this is the one module that imports the input schemas. When
 * the app can import the shared package, change the import below to '@nokaru/shared'
 * and delete inputSchemas.ts. Nothing else changes.
 *
 * App-side rules layered on the shared schemas (B4 report, decisions):
 *  - strict: an unknown key is an error, because Strapi answers 400 "Invalid key" for
 *    unknown attributes, and the shared z.object would silently accept one;
 *  - meal `label` (LOCAL_ONLY_FIELDS in sync.ts) is allowed and shape-checked locally,
 *    but never sent;
 *  - meal `notes` is allowed: it is a MealEntry attribute the server accepts on PUT;
 *  - meal and saved-meal `items` are capped at MAX_ITEMS (shared: 50);
 *  - updates are the create schema without clientId, `.partial()` (clientId and owner
 *    are immutable and stripped before validation).
 */
import { z } from 'zod';

import { DayOffInput, MealEntryInput, SavedMealInput, WeightEntryInput } from './inputSchemas';
import type { OutboxValidator, PushEntity } from './outbox';

/** Re-exported shared cap on meal / saved-meal items. */
export { MAX_ITEMS } from './inputSchemas';

/** Local-only: stored on the device, never sent until the server has the attribute. */
export const MealLabel = z.strictObject({
  servingSize: z.string(),
  kcalPerServing: z.number().min(0),
  proteinPerServing: z.number().min(0),
  servingsEaten: z.number().positive(),
});

const MealCreate = MealEntryInput.extend({
  notes: z.string().nullable().optional(),
  label: MealLabel.nullable().optional(),
}).strict();
const WeightCreate = WeightEntryInput.strict();
const SavedMealCreate = SavedMealInput.strict();
const DayOffCreate = DayOffInput.strict();

const updateOf = <T extends z.ZodObject>(create: T) => create.omit({ clientId: true } as never).partial();

export const INPUT_SCHEMAS: Record<PushEntity, { create: z.ZodType; update: z.ZodType }> = {
  meal_entries: { create: MealCreate, update: updateOf(MealCreate) },
  weight_entries: { create: WeightCreate, update: updateOf(WeightCreate) },
  saved_meals: { create: SavedMealCreate, update: updateOf(SavedMealCreate) },
  day_offs: { create: DayOffCreate, update: updateOf(DayOffCreate) },
};

/** Registered by default for every entity (outbox.ts). Returns zod issues, or null when valid. */
export const validateInput: OutboxValidator = (entity, payload, op) => {
  const result = INPUT_SCHEMAS[entity][op].safeParse(payload);
  return result.success ? null : result.error.issues;
};
