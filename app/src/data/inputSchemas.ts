/**
 * LOCAL MIRROR of the `*Input` schemas in @nokaru/shared (server/src/shared/schemas.ts,
 * server PR #2), copied field for field, with the same export names and caps.
 *
 * TODO(@nokaru/shared): delete this file once the app can import the shared package.
 * inputValidators.ts is the only importer: change its one import line to '@nokaru/shared'.
 * Do not add app-specific rules here; those belong in inputValidators.ts.
 */
import { z } from 'zod';

/** A calendar date, `YYYY-MM-DD`, that exists. */
export const LocalDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD')
  .refine((s) => {
    const [y, m, d] = s.split('-').map(Number);
    const date = new Date(Date.UTC(y, m - 1, d));
    return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
  }, 'Not a calendar date');

export const IsoDateTime = z.iso.datetime({ offset: true });
export const DocumentId = z.string().min(1).max(64);
export const ClientId = z.uuid({ version: 'v4' });

export const SlotSchema = z.enum(['breakfast', 'lunch', 'dinner', 'snack']);
const WeightKg = z.number().gt(20).lt(400);
const Nullable = <T extends z.ZodType>(schema: T) => schema.nullable().optional();

export const MealItem = z.object({
  name: z.string().trim().min(1).max(200),
  portion: z.string().max(200),
  calories: z.int().min(0),
  proteinG: z.number().min(0),
});

/** At most this many items in one meal or saved meal. */
export const MAX_ITEMS = 50;
export const MealItems = z.array(MealItem).max(MAX_ITEMS);

export const MealSource = z.enum(['ai', 'recipe', 'saved', 'manual']);

export const MealEntryInput = z.object({
  clientId: ClientId,
  eatenAt: IsoDateTime,
  localDate: LocalDate,
  slot: SlotSchema,
  description: z.string().trim().min(1).max(500),
  items: MealItems.optional(),
  calories: Nullable(z.int().min(0)),
  proteinG: Nullable(z.number().min(0)),
  source: MealSource,
  recipe: Nullable(DocumentId),
  savedMeal: Nullable(DocumentId),
  servings: z.number().positive().default(1),
  restaurantPortion: z.boolean().optional(),
});

export const WeightSource = z.enum(['manual', 'photo', 'health_connect']);

export const WeightEntryInput = z.object({
  clientId: ClientId,
  measuredAt: IsoDateTime,
  localDate: LocalDate,
  weightKg: WeightKg,
  source: WeightSource,
  externalId: Nullable(z.string().min(1).max(200)),
});

export const SavedMealInput = z.object({
  clientId: ClientId,
  name: z.string().trim().min(1).max(120),
  description: z.string().max(500),
  items: MealItems,
  calories: z.int().min(0),
  proteinG: z.number().min(0),
});

export const DayOffInput = z.object({
  clientId: ClientId,
  localDate: LocalDate,
  note: Nullable(z.string().trim().max(500)),
});
