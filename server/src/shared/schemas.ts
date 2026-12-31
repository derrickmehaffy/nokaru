/**
 * The app↔server contract as zod schemas (roadmap §3, spec §12). Inputs are what the app sends in
 * `{ data }`; the entity schemas are what the server answers. Pure: runs in Hermes and Node.
 */
import { z } from 'zod';

import { SYNCED_DAY_TAGS } from './day-tags';
import { EquipmentProfile, PRESET_IDS, SLOTS } from './gym/equipment';
import { isCatalogLift } from './gym/library';
import { isLiftId } from './gym/lift-ids';
import { EQUIPMENT } from './kitchen';
import { FOOD_UNITS, MAX_QUANTITY } from './portion';
import { CALORIE_FLOOR, GOALS } from './targets';

/** The calorie formula's basis (a formula basis, not an identity; see targets.ts). */
export const FormulaBasisSchema = z.enum(['male', 'female', 'average']);
import { lbToKg } from './units';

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
/** training-plans.md §5: a plan's documentId on a session, as Strapi makes them (never an object or an operator). */
export const PlanDocumentId = z.string().regex(/^[a-z0-9]{1,64}$/, 'A documentId');
export const ClientId = z.uuid({ version: 'v4' });

/** An IANA timezone this runtime knows (`America/Chicago`). */
export const TimeZone = z.string().refine((tz) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}, 'Unknown timezone');

/**
 * An IANA zone name (`America/Chicago`, `UTC`, `Etc/GMT+5`), at most 64 characters, that this
 * runtime knows. Unlike {@link TimeZone}, a bare offset (`+05:00`, which Intl also accepts) is refused.
 */
export const IanaTimeZone = z
  .string()
  .max(64)
  .regex(/^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)*$/, 'Not an IANA timezone name')
  .pipe(TimeZone);

export const SlotSchema = z.enum(['breakfast', 'lunch', 'dinner', 'snack']);
export const WeightKg = z.number().gt(20).lt(400);
const Nullable = <T extends z.ZodType>(schema: T) => schema.nullable().optional();

/** Server-owned fields on every per-user entity. */
const Synced = {
  documentId: DocumentId,
  deletedAt: IsoDateTime.nullable(),
  updatedAt: IsoDateTime,
};

/** The units an item's amount may use (docs/contracts/meal-finetune.md §B). */
export const FoodUnit = z.enum(FOOD_UNITS);
export type FoodUnit = z.infer<typeof FoodUnit>;

/** `hand`: the user set the row's numbers; `label`: from a nutrition label. Re-estimates keep fixed rows. */
export const ItemFixed = z.enum(['hand', 'label']);
export type ItemFixed = z.infer<typeof ItemFixed>;

/** An amount: above 0, at most 10,000, at most 3 decimals. */
const Quantity = z
  .number()
  .positive()
  .max(MAX_QUANTITY)
  .refine((n) => Math.abs(Math.round(n * 1000) / 1000 - n) < 1e-9, 'At most 3 decimals');

/**
 * Label nutrients (my-foods.md §1): each optional, only from a label (typed, or a model
 * transcription of a label photo the user confirmed), never a model estimate. `.strict()`: an
 * unknown key is refused. `Nutrients` bounds one serving (a food, a label); `NutrientsRow` a meal
 * item's whole row, at most MAX_NUTRIENT_SERVINGS servings of it.
 */
export const NUTRIENT_MAX = { fatG: 500, carbsG: 500, sugarG: 500, fibreG: 200, sodiumMg: 50_000 } as const;
export const NUTRIENT_KEYS = Object.keys(NUTRIENT_MAX) as Array<keyof typeof NUTRIENT_MAX>;
/** The most servings a row's nutrients may stand for (as `servingsEaten` and a meal's `servings`). */
export const MAX_NUTRIENT_SERVINGS = 20;
const nutrientsUpTo = (factor: number) =>
  z
    .object({
      fatG: z.number().min(0).max(NUTRIENT_MAX.fatG * factor).optional(),
      carbsG: z.number().min(0).max(NUTRIENT_MAX.carbsG * factor).optional(),
      sugarG: z.number().min(0).max(NUTRIENT_MAX.sugarG * factor).optional(),
      fibreG: z.number().min(0).max(NUTRIENT_MAX.fibreG * factor).optional(),
      sodiumMg: z.number().min(0).max(NUTRIENT_MAX.sodiumMg * factor).optional(),
    })
    .strict();
export const Nutrients = nutrientsUpTo(1);
export type Nutrients = z.infer<typeof Nutrients>;
export const NutrientsRow = nutrientsUpTo(MAX_NUTRIENT_SERVINGS);

/**
 * One item of a meal or saved meal. `quantity`, `unit` and `fixed` are optional (meal-finetune.md
 * §B), so every stored row stays valid. `quantity` and `unit` come together or not at all. On an
 * update `null` clears them: `{ quantity: null }` or `{ unit: null }` alone clears both, and `null`
 * for one with a value for the other is refused.
 */
export const MealItem = z
  .object({
    name: z.string().trim().min(1).max(200),
    portion: z.string().max(200),
    calories: z.int().min(0),
    proteinG: z.number().min(0),
    quantity: Quantity.nullable().optional(),
    unit: FoodUnit.nullable().optional(),
    fixed: ItemFixed.nullable().optional(),
    /** The user's own food this row was added from (my-foods.md §3); the server drops any other. */
    food: DocumentId.nullable().optional(),
    /** Label nutrients for the whole row, only on a `fixed: "label"` row (my-foods.md §1). */
    nutrients: NutrientsRow.nullable().optional(),
    /**
     * The estimator guessed this row's amount (portion-questions.md §1): only the literal `true`,
     * never `false`; an answered or edited row drops the key. On an update `null` clears it.
     */
    amountGuess: z.literal(true).nullable().optional(),
    /**
     * food-memory.md §4: the user's own numbers were used. Server-owned: a write may echo the stored
     * note, and anything else is dropped. Strict: only these keys and bounds (Security on #857).
     */
    memory: z
      .strictObject({
        from: z.enum(['food', 'edit', 'label', 'usual', 'fix']),
        date: z.iso.date(),
        estimate: z.strictObject({ calories: z.int().min(0).max(20_000), proteinG: z.number().min(0).max(2_000) }),
        /** The server's signature on a photo preview's note, checked on the save and never stored. */
        proof: z.string().regex(/^[A-Za-z0-9_-]{43}$/).optional(),
      })
      .nullable()
      .optional(),
    /** food-memory.md §4: "Use estimate": only the literal `true`; `null` clears it. */
    memoryDeclined: z.literal(true).nullable().optional(),
    /** food-memory.md §4: server-only; whatever a request sends, the stored value stands. */
    corrected: z.literal(true).nullable().optional(),
  })
  .refine((i) => (i.quantity != null) === (i.unit != null), {
    message: 'quantity and unit come together',
    path: ['quantity'],
  });
export type MealItem = z.infer<typeof MealItem>;

/** At most this many items in one meal or saved meal. */
export const MAX_ITEMS = 50;
export const MealItems = z.array(MealItem).max(MAX_ITEMS);

/** Where a meal's numbers came from. `photo`: estimated from a meal photo; `label`: a nutrition label. */
export const MealSource = z.enum(['ai', 'recipe', 'saved', 'manual', 'photo', 'label']);
/**
 * What a `source: "photo"` meal was read from, when it wasn't the plate (v1.5). A new value goes here,
 * never in `MealSource`: shipped apps parse `MealSource` strictly (photo.md, "Receipt photos").
 */
export const PhotoKind = z.enum(['receipt']);
export type PhotoKind = z.infer<typeof PhotoKind>;

/**
 * A nutrition label as read (or corrected by the user), and how many servings were eaten. The
 * server computes the entry's totals from it exactly (`labelTotals`).
 */
export const LabelValues = z.object({
  servingSize: z.string().trim().min(1).max(100),
  kcalPerServing: z.number().min(0).max(5000),
  proteinPerServing: z.number().min(0).max(500),
  servingsEaten: z.number().positive().max(20),
  /** Per serving, when the label prints them (my-foods.md §3). */
  nutrients: Nutrients.optional(),
});
export type LabelValues = z.infer<typeof LabelValues>;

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
  label: Nullable(LabelValues),
  /** v1.5, additive: a photo meal read from the order receipt (photo.md); only with `source: "photo"`. */
  photoKind: Nullable(PhotoKind),
});
export type MealEntryInput = z.input<typeof MealEntryInput>;

/**
 * A correction to a logged meal, in a few words (meal-finetune.md §C): sent on a `PUT` only, stored
 * on the entry, and it re-estimates the meal. `null` clears it without estimating.
 */
export const Correction = z.string().trim().min(1).max(200);

export const EstimateStatus = z.enum(['pending', 'done', 'low', 'failed']);
/** Why `estimateStatus` is `failed`. `not_food`: the photo showed no food (or a scale, on a meal). */
export const EstimateError = z.enum(['daily_limit', 'budget', 'model', 'model_output_invalid', 'not_food']);

/** A server-owned flag: false when the row has none. */
const Flag = z.boolean().nullish().transform((v) => v ?? false);

export const MealEntry = MealEntryInput.extend({
  ...Synced,
  items: MealItems.nullable().optional(),
  estimateStatus: EstimateStatus,
  estimateError: Nullable(EstimateError),
  notes: Nullable(z.string()),
  /** The owner's 512 px thumbnail exists: fetch it from `GET /api/meal-entries/:documentId/photo`. */
  hasPhoto: Flag,
  /**
   * The meal-photo calorie factor that was applied (camera contract S2), or null: set only by a
   * photo estimate, cleared by a hand edit or a re-estimate. Server-owned.
   */
  estimateAdjustment: z.number().nullish(),
  /** The totals are exact (computed from a nutrition label), not estimated. */
  estimateExact: Flag,
  /** The owner's last correction, shown as "Fixed: …"; null when there is none. */
  correction: Correction.nullish().transform((v) => v ?? null),
});
export type MealEntry = z.infer<typeof MealEntry>;

/**
 * What the photo endpoints are asked to read. `auto`: the model decides. `receipt` (v1.5, photo.md
 * "Receipt photos"): the order receipt; `auto` answers `receipt` only with `allowReceipt=1`.
 */
export const PhotoMode = z.enum(['auto', 'meal', 'label', 'scale', 'receipt', 'recipe', 'package']);
export type PhotoMode = z.infer<typeof PhotoMode>;
export const Confidence = z.enum(['high', 'medium', 'low']);
const PhotoNotes = z.string().max(2000).nullable();

/**
 * The largest plain amount kept before each nutrition unit (security on #396): a food amount, never
 * an identifier. `12345 kcal` and `2300 mg` stay; `4567 oz` or a 16-digit run before `g` don't.
 */
const UNIT_DIGITS: Record<string, number> = { kcal: 5, cal: 5, calories: 5, mg: 5, g: 4, ml: 4, oz: 3, lb: 2, lbs: 2, kg: 2 };
const UNIT_AFTER = /^\s?(kcal|cal|calories|mg|g|ml|oz|lbs|lb|kg)\b/i;

/**
 * Removes identifiers a receipt prints (photo.md, "Receipt photos"): any run of 4 or more digits,
 * where a single space, dash, dot or slash inside counts (a card, phone, loyalty, order or
 * transaction number, `555.123.4567`, a date `12/01/2026`),
 * and the mask before one (`****1234`, `•••• 1234`, `XXXX1234`, `x1234`). Shorter numbers (`#9`,
 * `8 in`, `2 ×`) stay, and so does a plain amount before a nutrition unit, within that unit's
 * digits ({@link UNIT_DIGITS}: `1000 kcal`, `1200 mg`), with at most one decimal and nothing
 * inside it. Applied by the server to every text a receipt answer carries.
 */
export function stripIdentifiers(text: string): string {
  return text
    .replace(/(?:(?:\b[xX]+|[*•·#]+)[ -]?)?\d(?:[ ./-]?\d){3,}(?![ ./-]?\d)/gi, (run: string, at: number, all: string) => {
      const amount = /^(\d+)(?:\.\d)?$/.exec(run);
      const unit = UNIT_AFTER.exec(all.slice(at + run.length));
      return amount && unit && amount[1].length <= UNIT_DIGITS[unit[1].toLowerCase()] ? run : '';
    })
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([,.;:)])/g, '$1')
    .replace(/\(\s*\)/g, '')
    .trim();
}

/** Bounds a scale reading must meet: a weight the weight log can store. */
const WEIGHT_KG_MIN = 20;
const WEIGHT_KG_MAX = 400;

/** A bathroom-scale display as read. `weightKg` is `value` in kilograms (3 dp, as stored). */
export const ScaleReading = z
  .object({
    value: z.number().positive(),
    unit: z.enum(['lb', 'kg']),
    weightKg: z.number().gt(WEIGHT_KG_MIN).lt(WEIGHT_KG_MAX),
    confidence: Confidence,
    notes: PhotoNotes,
  })
  .refine((r) => Math.abs((r.unit === 'lb' ? lbToKg(r.value) : r.value) - r.weightKg) < 0.05, {
    message: 'weightKg does not match value and unit',
    path: ['weightKg'],
  });
export type ScaleReading = z.infer<typeof ScaleReading>;

/**
 * The answer of `POST /api/estimate/photo`: what the photo shows, and what was read from it.
 * Totals of a meal are the sums of its items.
 */
export const PhotoEstimate = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('meal'),
    items: MealItems.min(1),
    calories: z.int().min(0),
    proteinG: z.number().min(0),
    confidence: Confidence,
    notes: PhotoNotes,
    /** Camera contract S2: the calorie factor applied (1 when skipped), optional for older servers. */
    adjustment: z.number().min(1).max(2).optional(),
    /** The total before the factor. */
    rawCalories: z.int().min(0).optional(),
    /** For display only: the likely range of the adjusted total. */
    range: z.object({ low: z.int().min(0), high: z.int().min(0) }).optional(),
  }),
  z.object({
    kind: z.literal('label'),
    servingSize: LabelValues.shape.servingSize,
    kcalPerServing: LabelValues.shape.kcalPerServing,
    proteinPerServing: LabelValues.shape.proteinPerServing,
    confidence: Confidence,
    notes: PhotoNotes,
  }),
  z.object({
    kind: z.literal('scale'),
    value: z.number().positive(),
    unit: z.enum(['lb', 'kg']),
    weightKg: z.number().gt(WEIGHT_KG_MIN).lt(WEIGHT_KG_MAX),
    confidence: Confidence,
    notes: PhotoNotes,
  }),
  z.object({
    kind: z.literal('receipt'),
    /** The restaurant's name as printed, or null (≤ 80, identifiers stripped). */
    place: z.string().max(80).nullable(),
    items: MealItems.min(1),
    calories: z.int().min(0),
    proteinG: z.number().min(0),
    confidence: Confidence,
    notes: PhotoNotes,
    /** For display only: the likely range of the total (no calibration factor on a receipt). */
    range: z.object({ low: z.int().min(0), high: z.int().min(0) }).optional(),
  }),
  z.object({
    kind: z.literal('unknown'),
    reason: z.string().max(500),
    /** v1.5: what the request asked for (`receipt`), so the app can say "That doesn't look like a receipt". */
    wanted: z.literal('receipt').optional(),
  }),
]);
export type PhotoEstimate = z.infer<typeof PhotoEstimate>;

export const WeightSource = z.enum(['manual', 'photo', 'health_connect']);

export const WeightEntryInput = z.object({
  clientId: ClientId,
  measuredAt: IsoDateTime,
  localDate: LocalDate,
  weightKg: WeightKg,
  source: WeightSource,
  externalId: Nullable(z.string().min(1).max(200)),
});
export type WeightEntryInput = z.infer<typeof WeightEntryInput>;

export const WeightEntry = WeightEntryInput.extend(Synced);
export type WeightEntry = z.infer<typeof WeightEntry>;

/** A saved meal's kind (meal-finetune.md §G): absent or null is `usual`. */
export const SavedMealKind = z.enum(['usual', 'leftover']);
export type SavedMealKind = z.infer<typeof SavedMealKind>;

export const SavedMealInput = z.object({
  clientId: ClientId,
  name: z.string().trim().min(1).max(120),
  description: z.string().max(500),
  items: MealItems,
  calories: z.int().min(0),
  proteinG: z.number().min(0),
  /** v1.3.0, additive; fixed at create (ignored on update). */
  kind: Nullable(SavedMealKind),
  /** A leftover only: defaults to, and is at most, the server's time + 72 h. Fixed at create. */
  expiresAt: Nullable(IsoDateTime),
  /** Create only, never stored: the leftover this one is the rest of; caps `expiresAt` at its own. */
  fromLeftover: DocumentId.optional(),
});
export type SavedMealInput = z.infer<typeof SavedMealInput>;

/** At most this many live (not tombstoned) saved meals per owner; the next create is 400 `too_many_saved_meals`. */
export const MAX_SAVED_MEALS = 200;

/** At most this many live foods per user ("My foods", my-foods.md §2). */
export const MAX_MY_FOODS = 300;

/**
 * Whether `code` is a GTIN (foods-barcode.md §1): 8, 12, 13 or 14 digits whose last digit is the
 * GS1 check digit (weights 3 and 1 alternating from the right, before the check digit).
 */
export function isValidGtin(code: string): boolean {
  if (!/^(\d{8}|\d{12,14})$/.test(code)) return false;
  const digits = [...code].map(Number);
  const check = digits.pop()!;
  const sum = digits.reverse().reduce((total, d, i) => total + d * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}
/** A GTIN as a GTIN-14, left-padded with zeros: one product, one key, however it was scanned. */
export const toGtin14 = (code: string): string => code.padStart(14, '0');
export const Gtin = z.string().refine(isValidGtin, 'A GTIN: 8, 12, 13 or 14 digits with a valid check digit');

/** Where a food's numbers came from, beside its barcode (foods-barcode.md §4). */
export const FOOD_DATA_SOURCES = ['openfoodfacts'] as const;
export const FoodDataSource = z.enum(FOOD_DATA_SOURCES);

/** A food of the user's own, per serving (my-foods.md §2). Nutrients only with `source: "label"`. */
export const MyFoodInput = z
  .object({
    clientId: ClientId,
    name: z.string().trim().min(1).max(200),
    brand: Nullable(z.string().trim().max(100)),
    servingSize: z.string().trim().min(1).max(100),
    kcalPerServing: z.number().min(0).max(5000),
    proteinPerServing: z.number().min(0).max(500),
    nutrients: Nullable(Nutrients),
    source: z.enum(['label', 'manual']),
    /** v1.6 (foods-barcode.md §4): the scanned GTIN, only with `source: "label"`. */
    barcode: Nullable(Gtin),
    /** v1.6: `openfoodfacts`, only with a `barcode`. */
    dataSource: Nullable(FoodDataSource),
  });
export type MyFoodInput = z.infer<typeof MyFoodInput>;

export const MyFood = MyFoodInput.extend({
  ...Synced,
  lastUsedAt: Nullable(IsoDateTime),
  useCount: z.number().int().min(0).nullish(),
});
export type MyFood = z.infer<typeof MyFood>;

/**
 * `POST /api/foods/barcode`'s body (foods-barcode.md §1): the digits only. `.strict()`: another key is
 * 400 `invalid_barcode`, unlike per-user inputs, whose unknown keys are dropped (QA on #404).
 */
/**
 * `myFoods` (package-photos.md §3a): the caller's own My foods are checked first. Sent only with
 * app-config `packagePhoto`; an older server's strict input refuses it.
 */
export const BarcodeLookupInput = z.object({ code: Gtin, myFoods: z.literal(true).optional() }).strict();
/** package-photos.md §3a: a hit among the caller's own My foods, by its id only. */
export const BarcodeMyFoodResult = z.object({ found: z.literal(true), barcode: Gtin, myFood: z.object({ documentId: z.string().min(1).max(64) }) });
export type BarcodeMyFoodResult = z.infer<typeof BarcodeMyFoodResult>;

const per = (kcalMax: number, proteinMax: number) =>
  z.object({
    kcal: z.number().min(0).max(kcalMax).nullable(),
    proteinG: z.number().min(0).max(proteinMax).nullable(),
    nutrients: Nutrients,
  });

/** A barcode lookup's answer (foods-barcode.md §1): a product from Open Food Facts, or not found. */
export const BarcodeLookupResult = z.discriminatedUnion('found', [
  z.object({
    found: z.literal(true),
    barcode: Gtin,
    name: z.string().min(1).max(200),
    brand: z.string().max(100).nullable(),
    servingSize: z.string().min(1).max(100).nullable(),
    servingQuantityG: z.number().positive().max(5_000).nullable(),
    per100g: per(900, 100),
    perServing: per(5_000, 500).nullable(),
    complete: z.boolean(),
    // The product page on OFF's fixed host, never another scheme or host (security on #407)
    source: z.object({ name: z.literal('Open Food Facts'), licence: z.literal('ODbL'), url: z.string().regex(/^https:\/\/world\.openfoodfacts\.org\/product\/\d{8,14}$/) }),
    fetchedOn: LocalDate,
  }),
  z.object({ found: z.literal(false), barcode: Gtin }),
]);
export type BarcodeLookupResult = z.infer<typeof BarcodeLookupResult>;

/** At most this many live leftovers that haven't expired, per owner (meal-finetune.md §G). */
export const MAX_LEFTOVERS = 20;
/** How long a leftover is offered. */
export const LEFTOVER_HOURS = 72;

/**
 * Server-owned use of a saved meal, for ranking "My usuals": bumped when the owner logs a meal entry
 * with `source: 'saved'` that names it (create only). Ignored on input. A row from before these
 * fields may answer `useCount: null`, which parses as 0.
 */
const SavedMealUse = {
  lastUsedAt: IsoDateTime.nullish().transform((v) => v ?? null),
  useCount: z.int().min(0).nullish().transform((v) => v ?? 0),
};

export const SavedMeal = SavedMealInput.omit({ fromLeftover: true })
  .extend(Synced)
  .extend(SavedMealUse)
  .extend({ kind: SavedMealKind.nullish().transform((v) => v ?? 'usual'), expiresAt: IsoDateTime.nullish().transform((v) => v ?? null) });
export type SavedMeal = z.infer<typeof SavedMeal>;

export const DayOffInput = z.object({
  clientId: ClientId,
  localDate: LocalDate,
  note: Nullable(z.string().trim().max(500)),
});
export type DayOffInput = z.infer<typeof DayOffInput>;

export const DayOff = DayOffInput.extend(Synced);
export type DayOff = z.infer<typeof DayOff>;

/**
 * A synced day tag (day-tags.md §2): a preset key on a date, never free text. `period` is not a
 * key here: it never leaves the phone (§1).
 */
export const DayTagInput = z.object({
  clientId: ClientId,
  localDate: LocalDate,
  tag: z.enum(SYNCED_DAY_TAGS),
});
export type DayTagInput = z.infer<typeof DayTagInput>;

export const DayTag = DayTagInput.extend(Synced);
export type DayTag = z.infer<typeof DayTag>;

/** No sleep night is dated before this (sleep.md §1). */
export const SLEEP_EARLIEST = '2010-01-01';
const SleepMinutes = z.int().min(0).max(1_440);

/**
 * One night's sleep (docs/contracts/sleep.md, v1.6): the totals of the main sleep block read from
 * Health Connect, dated by the wake-up `localDate` (the window 18:00 the day before to 18:00 on it,
 * in `timeZone`). One live row per owner and `localDate`. Health data. The rules across fields are
 * {@link sleepIssues}, checked on the row as it will be stored.
 */
export const SleepNightInput = z.object({
  clientId: ClientId,
  localDate: LocalDate,
  /** Time asleep: the stages LIGHT + DEEP + REM + SLEEPING when `staged`, else the block's span. */
  minutesAsleep: SleepMinutes,
  /** The main block's span; at least `minutesAsleep`. */
  minutesInBed: Nullable(SleepMinutes),
  /** The main block's start. */
  sleepStart: Nullable(IsoDateTime),
  staged: z.boolean(),
  source: z.enum(['health_connect']),
  timeZone: IanaTimeZone,
});
export type SleepNightInput = z.input<typeof SleepNightInput>;

export const SleepNight = SleepNightInput.extend(Synced);
export type SleepNight = z.infer<typeof SleepNight>;

/**
 * The cross-field rules of a sleep night (sleep.md §1), on the row as it will be stored. Each issue's
 * `code` is the 400's `error.details.code`. Messages name the field, never the value. Empty when fine.
 */
export function sleepIssues(
  row: { localDate?: unknown; minutesAsleep?: unknown; minutesInBed?: unknown; sleepStart?: unknown },
  now = Date.now(),
): Array<{ path: string[]; message: string; code: 'sleep_in_bed_below_asleep' | 'sleep_start_out_of_range' | 'sleep_date_out_of_range' }> {
  const out: ReturnType<typeof sleepIssues> = [];
  if (typeof row.minutesInBed === 'number' && typeof row.minutesAsleep === 'number' && row.minutesInBed < row.minutesAsleep) {
    out.push({ path: ['minutesInBed'], message: 'At least minutesAsleep', code: 'sleep_in_bed_below_asleep' });
  }
  const day = typeof row.localDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.localDate) ? Date.parse(`${row.localDate}T00:00:00Z`) : NaN;
  if (Number.isFinite(day) && ((row.localDate as string) < SLEEP_EARLIEST || day > now + 86_400_000)) {
    out.push({ path: ['localDate'], message: `From ${SLEEP_EARLIEST} to a day from now`, code: 'sleep_date_out_of_range' });
  }
  const start = typeof row.sleepStart === 'string' || row.sleepStart instanceof Date ? new Date(row.sleepStart).getTime() : NaN;
  if (Number.isFinite(day) && Number.isFinite(start) && Math.abs(start - day) > 86_400_000) {
    out.push({ path: ['sleepStart'], message: 'Within a day of localDate', code: 'sleep_start_out_of_range' });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Body measurements (docs/contracts/body-measurements.md §1, P10). Health data: never logged.

/** The sites, each a `<site>Cm` field. */
export const BODY_SITES = ['waist', 'hips', 'chest', 'arm', 'thigh'] as const;
export type BodySite = (typeof BODY_SITES)[number];
export const BODY_CM = { min: 20, max: 250 } as const;
export const BODY_EARLIEST = '2010-01-01';

/** At most 1 decimal: refused, never rounded (the app averages and rounds before sending). */
const BodyCm = z.number().min(BODY_CM.min).max(BODY_CM.max).refine((n) => oneDecimal(n), { message: 'At most 1 decimal' });

/**
 * A body measurement as the client sends it. One live row per owner and `localDate`. The rules
 * across fields (at least one site, `armSide` only with `armCm`, the date ranges) are
 * {@link bodyIssues}, checked on the row as it will be stored.
 */
export const BodyMeasurementInput = z.object({
  clientId: ClientId,
  localDate: LocalDate,
  measuredAt: IsoDateTime,
  waistCm: Nullable(BodyCm),
  hipsCm: Nullable(BodyCm),
  chestCm: Nullable(BodyCm),
  armCm: Nullable(BodyCm),
  thighCm: Nullable(BodyCm),
  armSide: Nullable(z.enum(['left', 'right'])),
});
export type BodyMeasurementInput = z.input<typeof BodyMeasurementInput>;

export const BodyMeasurement = BodyMeasurementInput.extend(Synced);
export type BodyMeasurement = z.infer<typeof BodyMeasurement>;

export type BodyIssueCode = 'body_measurement_empty' | 'body_arm_side_without_arm' | 'body_date_out_of_range' | 'body_measured_at_out_of_range';

/**
 * The cross-field rules of a body measurement (body-measurements.md §1), on the row as it will be
 * stored. Each issue's `code` is the 400's `error.details.code`. Messages name the field, never the
 * value. Empty when fine.
 */
export function bodyIssues(
  row: { localDate?: unknown; measuredAt?: unknown; waistCm?: unknown; hipsCm?: unknown; chestCm?: unknown; armCm?: unknown; thighCm?: unknown; armSide?: unknown },
  now = Date.now(),
): Array<{ path: string[]; message: string; code: BodyIssueCode }> {
  const out: ReturnType<typeof bodyIssues> = [];
  const cm = (site: BodySite) => row[`${site}Cm`];
  if (BODY_SITES.every((site) => cm(site) === null || cm(site) === undefined)) {
    out.push({ path: ['waistCm'], message: 'At least one measurement', code: 'body_measurement_empty' });
  }
  if (row.armSide !== null && row.armSide !== undefined && (row.armCm === null || row.armCm === undefined)) {
    out.push({ path: ['armSide'], message: 'Only with armCm', code: 'body_arm_side_without_arm' });
  }
  const day = typeof row.localDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.localDate) ? Date.parse(`${row.localDate}T00:00:00Z`) : NaN;
  if (Number.isFinite(day) && ((row.localDate as string) < BODY_EARLIEST || day > now + 86_400_000)) {
    out.push({ path: ['localDate'], message: `From ${BODY_EARLIEST} to a day from now`, code: 'body_date_out_of_range' });
  }
  // Within a day of measuredAt's UTC date, the same looseness as an activity's localDate: a 9 pm
  // reading in UTC-8 is the next UTC day, a 7 am one in UTC+14 the day before
  const at = typeof row.measuredAt === 'string' || row.measuredAt instanceof Date ? new Date(row.measuredAt).getTime() : NaN;
  const utcDay = Number.isFinite(at) ? Date.parse(`${new Date(at).toISOString().slice(0, 10)}T00:00:00Z`) : NaN;
  if (Number.isFinite(day) && Number.isFinite(utcDay) && Math.abs(utcDay - day) > 86_400_000) {
    out.push({ path: ['measuredAt'], message: 'Within a day of localDate', code: 'body_measured_at_out_of_range' });
  }
  return out;
}

/** A JSON value whose serialised size is bounded, for fields the server stores without reading. */
const BoundedJson = <T extends z.ZodType>(schema: T, maxChars: number) =>
  schema.refine((v) => JSON.stringify(v).length <= maxChars, { message: `At most ${maxChars} characters as JSON` });

/** A Monday, as `YYYY-MM-DD`. */
const Monday = LocalDate.refine((d) => new Date(`${d}T00:00:00Z`).getUTCDay() === 1, { message: 'weekOf must be a Monday' });

const PlanArea = z.enum(['logging', 'protein', 'steps', 'workouts']);

/**
 * One stored event of the if-then plans, in the shape the shared `ifThenReduce` replays (so the
 * plan list is rebuilt from the events alone), plus the plan's own words (`cue`, `action`).
 */
export const IfThenEventRecord = z.object({
  week: z.int().min(1).max(520),
  type: z.enum(['checkIn', 'tryIt', 'stuckYes', 'stuckNo', 'remove']),
  /** checkIn: a safety message showed that week (no suggestion, A30). */
  safetyMessage: z.boolean().optional(),
  /** tryIt */
  area: PlanArea.optional(),
  kind: z.enum(['plan', 'barrier']).optional(),
  /** stuckYes / stuckNo / remove: the plan's id */
  id: z.int().min(1).max(10_000).optional(),
  cue: z.string().trim().max(200).optional(),
  action: z.string().trim().max(200).optional(),
});
export type IfThenEventRecord = z.infer<typeof IfThenEventRecord>;

const JsonObject = z.record(z.string().max(64), z.unknown());

/**
 * A weekly check-in (spec §8.4–8.6, phase 2 S-CI2). The if-then plans are event-sourced: the
 * events live in `ifThenEvents`, so there is no plan type. One per owner per `weekOf`, merged by
 * the app (the server keeps no uniqueness, like the other per-user types).
 */
export const CheckInInput = z.object({
  clientId: ClientId,
  weekOf: Monday,
  weekNo: z.int().min(1).max(520),
  stats: BoundedJson(JsonObject, 4000).default({}),
  /** The safety message keys shown. */
  safety: z.array(z.string().trim().min(1).max(64)).max(10).default([]),
  suggestion: Nullable(BoundedJson(JsonObject, 2000)),
  suggestionResponse: Nullable(z.string().trim().max(32)),
  ifThenEvents: z.array(IfThenEventRecord).max(50).default([]),
  adjustmentOffered: Nullable(BoundedJson(JsonObject, 2000)),
  adjustmentResponse: Nullable(z.enum(['accepted', 'declined', 'later'])),
  stepsChange: Nullable(
    z.object({ action: z.string().trim().min(1).max(32), from: z.int().min(0).max(100_000), to: z.int().min(0).max(100_000), undone: z.boolean() })
  ),
  completedAt: Nullable(IsoDateTime),
});
export type CheckInInput = z.input<typeof CheckInInput>;

export const CheckIn = CheckInInput.extend(Synced);
export type CheckIn = z.infer<typeof CheckIn>;

/** A day's steps (phase 2). The app keeps one live row per `localDate`. */
export const DailyStepsInput = z.object({
  clientId: ClientId,
  localDate: LocalDate,
  steps: z.int().min(0).max(100_000),
  source: z.enum(['health_connect', 'manual']),
  /**
   * The phone's IANA zone when the day was counted, so a later reader knows what "that day" meant
   * (additive; optional, stored as sent, and older apps leave it out).
   */
  timeZone: Nullable(IanaTimeZone),
});
export type DailyStepsInput = z.infer<typeof DailyStepsInput>;

export const DailySteps = DailyStepsInput.extend(Synced);
export type DailySteps = z.infer<typeof DailySteps>;

/** At most this many live water entries per owner and `localDate` (400 `too_many_water_entries`). */
export const MAX_WATER_ENTRIES_PER_DAY = 100;

/** One drink of water (v1.3.0). Always ml: above 0, at most 5000, at most 1 decimal. */
export const WaterEntryInput = z.object({
  clientId: ClientId,
  loggedAt: IsoDateTime,
  localDate: LocalDate,
  amountMl: z
    .number()
    .positive()
    .max(5000)
    .refine((n) => Math.abs(Math.round(n * 10) / 10 - n) < 1e-9, 'At most 1 decimal'),
  source: z.enum(['manual']),
  /** The phone's IANA zone when it was logged (optional, stored as sent). */
  timeZone: Nullable(IanaTimeZone),
});
export type WaterEntryInput = z.infer<typeof WaterEntryInput>;

export const WaterEntry = WaterEntryInput.extend(Synced);
export type WaterEntry = z.infer<typeof WaterEntry>;

/** At most 1 decimal place (a stored decimal(…, 1) column). */
const oneDecimal = (n: number) => Math.abs(Math.round(n * 10) / 10 - n) < 1e-9;

/** An Android package name (`com.huami.watch.hmwatchmanager`): the app that wrote a Health Connect record. */
export const PackageName = z
  .string()
  .trim()
  .max(255)
  .regex(/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/, 'Not a package name');

/**
 * What the phone read from Health Connect for a workout's window (docs/contracts/activity.md §2), on
 * an activity session and on a gym session's cardio block. Health data: a later read replaces it
 * whole; on the connector only with the `health_connect` area.
 */
export const ActivityEnrichment = z
  .object({
    avgHr: Nullable(z.int().min(20).max(250)),
    maxHr: Nullable(z.int().min(20).max(250)),
    activeKcal: Nullable(z.number().min(0).max(10_000).refine(oneDecimal, 'At most 1 decimal')),
    /**
     * Total energy over the window, including resting (1.7, activity.md §2): only when there's no
     * `activeKcal`, for watches that write only a total. Never added back to "eaten".
     */
    totalKcal: Nullable(z.number().min(0).max(10_000).refine(oneDecimal, 'At most 1 decimal')),
    distanceM: Nullable(z.number().min(0).max(1_000_000).refine(oneDecimal, 'At most 1 decimal')),
    from: z.array(PackageName).max(10).default([]),
    readAt: IsoDateTime,
  })
  .refine((e) => e.avgHr == null || e.maxHr == null || e.maxHr >= e.avgHr, { path: ['maxHr'], message: 'maxHr is at least avgHr' })
  .refine((e) => e.activeKcal == null || e.totalKcal == null, { path: ['totalKcal'], message: 'totalKcal only when activeKcal is null' });
export type ActivityEnrichment = z.infer<typeof ActivityEnrichment>;

/** The kinds of activity session (v1.4.0). */
export const ACTIVITY_TYPES = ['walk', 'run', 'ride', 'hike', 'elliptical', 'row', 'swim', 'yoga', 'other'] as const;
export const ActivityType = z.enum(ACTIVITY_TYPES);
/** At most this many live activity sessions per owner and `localDate` (400 `too_many_activity_sessions`). */
export const MAX_ACTIVITY_SESSIONS_PER_DAY = 50;
/** An activity session lasts at most this long (24 h). */
export const MAX_ACTIVITY_SECONDS = 86_400;
export const MAX_ACTIVITY_PAUSES = 100;
/** No activity session starts before this (Health Connect history reaches back years, not decades). */
export const ACTIVITY_EARLIEST = '2010-01-01T00:00:00Z';

export const ActivityPause = z.object({ from: IsoDateTime, to: IsoDateTime });

/**
 * A session's effort (session-effort.md, v1.6): the user's own 0–10 rating of the whole session
 * (Foster's CR-10), on gym and activity sessions alike. Null or absent: not rated.
 */
export const SessionEffort = z.int().min(0).max(10);

/**
 * Where an activity's `distanceM` came from (activity.md §1a, v1.6): the phone's GPS while tracking,
 * Health Connect, or typed. Null or absent: unknown (apps ≤ 1.5, and rows from before 1.6).
 */
export const DISTANCE_SOURCES = ['gps', 'health_connect', 'typed'] as const;
export const DistanceSource = z.enum(DISTANCE_SOURCES);
export type DistanceSource = z.infer<typeof DistanceSource>;

/**
 * A workout outside the 12-week plan (docs/contracts/activity.md §1): timed in Nokaru or imported
 * from Health Connect. The rules across fields are {@link activityIssues}, checked on the row as it
 * will be stored (an update merges with the stored row first).
 */
export const ActivitySessionInput = z.object({
  clientId: ClientId,
  localDate: LocalDate,
  type: ActivityType,
  startedAt: IsoDateTime,
  endedAt: IsoDateTime,
  movingSeconds: z.int().min(0).max(MAX_ACTIVITY_SECONDS),
  pauses: z.array(ActivityPause).max(MAX_ACTIVITY_PAUSES).default([]),
  distanceM: Nullable(z.number().positive().max(1_000_000).refine(oneDecimal, 'At most 1 decimal')),
  /** v1.6 (activity.md §1a): sent only with a distance, and only when the server announces `gpsDistance`. */
  distanceSource: Nullable(DistanceSource),
  feel: Nullable(z.enum(['easy', 'ok', 'hard'])),
  /** v1.6 (session-effort.md): the user's 0–10 "how hard overall?" rating. Never derived from `feel`. */
  effort: Nullable(SessionEffort),
  notes: Nullable(z.string().trim().max(500)),
  source: z.enum(['nokaru', 'health_connect']),
  hcRecordId: Nullable(z.string().trim().min(1).max(128)),
  hcOrigin: Nullable(PackageName),
  enrichment: Nullable(ActivityEnrichment),
  timeZone: Nullable(IanaTimeZone),
});
export type ActivitySessionInput = z.input<typeof ActivitySessionInput>;

export const ActivitySession = ActivitySessionInput.extend(Synced);
export type ActivitySession = z.infer<typeof ActivitySession>;

type Issue = { path: (string | number)[]; message: string; code: 'custom' };

/**
 * The cross-field rules of an activity session (§1), on the row as it will be stored. Messages name
 * the field, never the value. Empty when it is fine.
 */
export function activityIssues(row: {
  localDate?: unknown;
  startedAt?: unknown;
  endedAt?: unknown;
  movingSeconds?: unknown;
  pauses?: unknown;
  source?: unknown;
  hcRecordId?: unknown;
}, now = Date.now()): Issue[] {
  const out: Issue[] = [];
  const at = (v: unknown) => (typeof v === 'string' || v instanceof Date ? new Date(v).getTime() : NaN);
  const start = at(row.startedAt);
  const end = at(row.endedAt);
  // A real workout: not more than a day ahead of now, and not before ACTIVITY_EARLIEST (security, #334)
  if (Number.isFinite(start) && (start > now + 86_400_000 || start < Date.parse(ACTIVITY_EARLIEST))) {
    out.push({ path: ['startedAt'], message: `From ${ACTIVITY_EARLIEST.slice(0, 10)} to a day from now`, code: 'custom' });
  }
  // The day it started, in any zone: within a day of startedAt's UTC date (security, #334), so the
  // per-day cap bounds the total
  if (Number.isFinite(start) && typeof row.localDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.localDate)) {
    const day = Date.parse(`${row.localDate}T00:00:00Z`);
    const utcDay = Date.parse(`${new Date(start).toISOString().slice(0, 10)}T00:00:00Z`);
    if (Math.abs(day - utcDay) > 86_400_000) out.push({ path: ['localDate'], message: 'Within a day of startedAt', code: 'custom' });
  }
  if (Number.isFinite(start) && Number.isFinite(end)) {
    if (end <= start) out.push({ path: ['endedAt'], message: 'endedAt is after startedAt', code: 'custom' });
    else if (end - start > MAX_ACTIVITY_SECONDS * 1000) out.push({ path: ['endedAt'], message: 'At most 24 hours after startedAt', code: 'custom' });
    else if (typeof row.movingSeconds === 'number' && row.movingSeconds > Math.ceil((end - start) / 1000)) {
      out.push({ path: ['movingSeconds'], message: 'At most the time from startedAt to endedAt', code: 'custom' });
    }
    // Each pause has a length (a zero-length one is invalid; the app drops them), lies inside the
    // window, and starts at or after the previous one ends (in order, not overlapping)
    let previousTo = -Infinity;
    (Array.isArray(row.pauses) ? row.pauses : []).forEach((p: { from?: unknown; to?: unknown }, i) => {
      const from = at(p?.from);
      const to = at(p?.to);
      if (!(from < to)) out.push({ path: ['pauses', i, 'to'], message: 'A pause ends after it starts', code: 'custom' });
      else if (from < start || to > end) out.push({ path: ['pauses', i], message: 'A pause is inside startedAt to endedAt', code: 'custom' });
      else if (from < previousTo) out.push({ path: ['pauses', i, `from`], message: 'Pauses are in order and don’t overlap', code: 'custom' });
      if (from < to) previousTo = Math.max(previousTo, to);
    });
  }
  if (row.source === 'health_connect' && (typeof row.hcRecordId !== 'string' || row.hcRecordId.trim() === '')) {
    out.push({ path: ['hcRecordId'], message: 'An import from Health Connect has its hcRecordId', code: 'custom' });
  }
  return out;
}

/** At most this many sets, and cardio blocks, in one workout session. */
export const MAX_SETS = 60;
export const MAX_CARDIO = 4;

/** An exercise id from the app's bundled library (`goblet-squat`); the server keeps no library. */
export const ExerciseId = z.string().trim().min(1).max(64);

/** At most this many live kept lifts per user (gym.md "Kept lifts"). */
export const MAX_KEPT_LIFTS = 20;
/** How far ahead of the server's clock a kept lift's `addedAt` may be (a phone clock a little fast). */
export const KEPT_LIFT_FUTURE_MS = 24 * 60 * 60 * 1000;

/**
 * A kept lift (gym.md "Kept lifts", 1.9): a catalogue lift the user chose to keep for later
 * sessions. `exerciseId` and `addedAt` are fixed at create (an update ignores them). No sets or
 * weights: the plan's week decides those. Messages name the field, never the value.
 */
export const KeptLiftInput = z.object({
  clientId: ClientId,
  // A library lift, never one of the plan's own (as for added slots; Security on #766): the plan has those already
  exerciseId: ExerciseId.refine((id) => isCatalogLift(id) && !(SLOTS as readonly string[]).includes(id), 'A lift from the library, not one of the plan’s'),
  addedAt: IsoDateTime.refine((at) => Date.parse(at) <= Date.now() + KEPT_LIFT_FUTURE_MS, 'Not in the future'),
});
export type KeptLiftInput = z.infer<typeof KeptLiftInput>;

export const KeptLift = KeptLiftInput.extend(Synced);
export type KeptLift = z.infer<typeof KeptLift>;

/**
 * A set's heart-rate summary (v1.4.0, activity.md §2): numbers the phone worked out from Health
 * Connect, never raw samples. Health data: on the connector only with `health_connect`.
 */
export const SetHeartRate = z
  .object({
    /** Average bpm over the set. */
    avg: Nullable(z.int().min(20).max(250)),
    /** Highest bpm over the set. */
    max: Nullable(z.int().min(20).max(250)),
    /** How far the rate fell in the minute after the set, in bpm. */
    recoveryDrop: Nullable(z.int().min(0).max(200)),
  })
  .refine((h) => h.avg == null || h.max == null || h.max >= h.avg, { path: ['max'], message: 'max is at least avg' });
export type SetHeartRate = z.infer<typeof SetHeartRate>;

/** gym.md "Set effort and tags" (#950): how a set felt, in three words (not RIR). */
export const SET_EFFORTS = ['easy', 'ok', 'hard'] as const;
export type SetEffort = (typeof SET_EFFORTS)[number];
/** gym.md "Set effort and tags" (#950): a drop set, or a set taken to failure. A warm-up stays `warmup`. */
export const SET_TAGS = ['drop', 'failure'] as const;
export type SetTag = (typeof SET_TAGS)[number];

/** One set as logged. `swapId`: the exercise done instead; `reps` null: not logged yet. */
export const WorkoutSet = z.object({
  exerciseId: ExerciseId,
  swapId: Nullable(ExerciseId),
  setIndex: z.int().min(0).max(MAX_SETS - 1),
  warmup: z.boolean(),
  weight: z.number().min(0).max(2000),
  unit: z.enum(['lb', 'kg']),
  reps: z.int().min(0).max(50).nullable(),
  done: z.boolean(),
  /** v1.4.0, additive: when the set was ticked done (activity.md §2). Omitted on a PUT keeps the stored one while still done. */
  doneAt: Nullable(IsoDateTime),
  /** v1.4.0, additive: its heart-rate summary (activity.md §2). Omitted on a PUT keeps the stored one while still done. */
  hr: Nullable(SetHeartRate),
  /**
   * 1.7, additive (eased-sets.md): a lighter set the user chose on a sore day. Progression, "last
   * time", records and e1RM ignore it. Cleared on a warm-up by the server; omitted on a PUT keeps it.
   */
  eased: z.boolean().optional(),
  /**
   * #950, additive (gym.md "Set effort and tags"): how the set felt. Omitted on a PUT keeps it;
   * cleared by the server on a warm-up and on a set that isn't done. Sent only with `setEffort`.
   */
  effort: z.enum(SET_EFFORTS).nullable().optional(),
  /** #950, additive: a drop set or a set to failure. Omitted on a PUT keeps it; cleared on a warm-up. */
  tag: z.enum(SET_TAGS).nullable().optional(),
});
export type WorkoutSet = z.infer<typeof WorkoutSet>;

/** The units a cardio block's `speed` can be in (gym.md "CardioBlock"). */
export const CARDIO_SPEED_UNITS = ['mph', 'km/h'] as const;
export type CardioSpeedUnit = (typeof CARDIO_SPEED_UNITS)[number];

/** A cardio block. `inclinePct` and `speed` as the treadmill shows them. */
export const CardioBlock = z.object({
  kind: z.enum(['warmup', 'finisher', 'incline_walk']),
  minutes: z.number().min(0).max(90),
  inclinePct: Nullable(z.number().min(0).max(8)),
  speed: Nullable(z.number().min(0).max(25)),
  /**
   * Additive (gym.md "CardioBlock"): the unit `speed` was read in. Null or absent means unknown, as
   * for every block saved before it. Omitted on a PUT keeps the stored one.
   */
  speedUnit: Nullable(z.enum(CARDIO_SPEED_UNITS)),
  /** v1.4.0, additive: when the block started, so its Health Connect window is exact (activity.md §2). */
  startedAt: Nullable(IsoDateTime),
  /** v1.4.0, additive: Health Connect numbers for the block's window (activity.md §2). Omitted on a PUT keeps the stored one. */
  enrichment: Nullable(ActivityEnrichment),
});
export type CardioBlock = z.infer<typeof CardioBlock>;

/**
 * Heart-rate patches on a workout-session `PUT` (activity.md §2, after #352): write-only fields that
 * set one set's `hr` or one cardio block's `enrichment` on the **stored** arrays, so a phone saving
 * heart rate never sends (and never overwrites) the whole `sets` or `cardio`. Never stored as
 * fields themselves; a `PUT` sends them without `sets` and `cardio`.
 */
export const SetHeartRatePatch = z.object({
  exerciseId: ExerciseId,
  setIndex: z.int().min(0).max(MAX_SETS - 1),
  /** The new summary, or null to clear it. */
  hr: SetHeartRate.nullable(),
});
export type SetHeartRatePatch = z.infer<typeof SetHeartRatePatch>;

export const CardioEnrichmentPatch = z.object({
  index: z.int().min(0).max(MAX_CARDIO - 1),
  /** Applied only while the stored block at `index` still has this kind. */
  kind: CardioBlock.shape.kind,
  /** The new numbers, or null to clear them. */
  enrichment: ActivityEnrichment.nullable(),
});
export type CardioEnrichmentPatch = z.infer<typeof CardioEnrichmentPatch>;

/** The patch fields a workout-session `PUT` may carry (with no `sets` or `cardio`). */
export const WorkoutSessionPatches = {
  setHeartRates: z.array(SetHeartRatePatch).max(MAX_SETS).optional(),
  cardioEnrichment: z.array(CardioEnrichmentPatch).max(MAX_CARDIO).optional(),
};

/** At most this many slot outcomes in one session (docs/contracts/gym.md, "Slot outcomes"). */
export const MAX_SLOTS = 20;

export const SlotOutcomeKind = z.enum(['done', 'skipped', 'done_later', 'swapped']);
/** `sore` (eased-sets.md §1, 1.7): skipped on a sore day; the app sends it only with `easedSets`. */
export const SkipReason = z.enum(['equipment_busy', 'equipment_missing', 'pain', 'time', 'energy', 'sore', 'other']);
export const SwapReason = z.enum(['equipment_busy', 'equipment_missing', 'pain', 'preference', 'other']);

/**
 * How one planned slot went. `reason` is required for `skipped` (a {@link SkipReason}) and
 * `swapped` (a {@link SwapReason}), and refused for `done` and `done_later`. `order` is required for
 * every slot that was done (`done`, `done_later`, `swapped`) and must be null for `skipped`. A slot
 * swapped and done later is `swapped`: its `order` shows the move. Unknown keys are stripped.
 * Messages name the field, never the value.
 *
 * `added: true` (1.9, gym.md "Added lifts in `slots`"): a lift added to today's session, not a plan
 * slot. Its `exerciseId` is a catalogue lift and never one of the six plan slot ids, and it can only
 * be `done` or `skipped` (it can't be moved or swapped). The other rules are a plan slot's.
 */
export const SlotOutcome = z
  .object({
    exerciseId: ExerciseId,
    order: z.int().min(1).max(MAX_SLOTS).nullable().optional(),
    outcome: SlotOutcomeKind,
    reason: z.string().nullable().optional(),
    added: z.boolean().optional(),
  })
  .superRefine((slot, ctx) => {
    if (slot.added === true) {
      if (!isCatalogLift(slot.exerciseId) || (SLOTS as readonly string[]).includes(slot.exerciseId)) {
        ctx.addIssue({ code: 'custom', path: ['exerciseId'], message: 'An added slot names a library lift that isn’t a plan slot' });
      }
      if (slot.outcome !== 'done' && slot.outcome !== 'skipped') ctx.addIssue({ code: 'custom', path: ['outcome'], message: 'An added slot is done or skipped' });
    }
    const reasons = slot.outcome === 'skipped' ? SkipReason : slot.outcome === 'swapped' ? SwapReason : null;
    if (reasons && !reasons.safeParse(slot.reason).success) {
      ctx.addIssue({ code: 'custom', path: ['reason'], message: `A ${slot.outcome} slot needs a reason: ${reasons.options.join(', ')}` });
    }
    if (!reasons && slot.reason != null) ctx.addIssue({ code: 'custom', path: ['reason'], message: 'Only a skipped or swapped slot has a reason' });
    if (slot.outcome === 'skipped' && slot.order != null) ctx.addIssue({ code: 'custom', path: ['order'], message: 'A skipped slot has no order' });
    if (slot.outcome !== 'skipped' && slot.order == null) ctx.addIssue({ code: 'custom', path: ['order'], message: `A ${slot.outcome} slot needs its order` });
  });
export type SlotOutcome = z.infer<typeof SlotOutcome>;

/** The slots of one session: unique `exerciseId`, and unique `order` where set. */
export const SlotOutcomes = z
  .array(SlotOutcome)
  .max(MAX_SLOTS)
  .superRefine((slots, ctx) => {
    slots.forEach((slot, i) => {
      if (slots.findIndex((s) => s.exerciseId === slot.exerciseId) !== i) ctx.addIssue({ code: 'custom', path: [i, 'exerciseId'], message: 'Each exerciseId once' });
      if (slot.order != null && slots.findIndex((s) => s.order === slot.order) !== i) ctx.addIssue({ code: 'custom', path: [i, 'order'], message: 'Each order once' });
    });
  });

export const HurtArea = z.enum(['knee', 'back', 'shoulder', 'other']);

/**
 * "Did something hurt?" Health data: owner-only, in export and deletion, never logged or sent to
 * analytics, not on the connector. `area` and `note` only with `yes`; the note is the only free
 * text (never logged: at most its length).
 */
export const SomethingHurt = z
  .object({
    answer: z.enum(['none', 'yes']),
    area: HurtArea.nullable().optional(),
    note: z.string().trim().min(1).max(100).nullable().optional(),
  })
  .superRefine((hurt, ctx) => {
    if (hurt.answer === 'none') {
      if (hurt.area != null) ctx.addIssue({ code: 'custom', path: ['area'], message: 'Only with answer yes' });
      if (hurt.note != null) ctx.addIssue({ code: 'custom', path: ['note'], message: 'Only with answer yes' });
    }
  });
export type SomethingHurt = z.infer<typeof SomethingHurt>;

/**
 * gym-repeats.md §1: a routine's name as stored on a session, 1-60 characters after trimming, with
 * no control characters, bidi overrides or line separators (the same set the connector strips).
 */
// eslint-disable-next-line no-control-regex -- refusing control characters is the point
export const UNSAFE_TEXT = /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028-\u202E\u2060-\u2069\uFEFF]/;
export const ROUTINE_NAME_MAX = 60;
export const RoutineName = z
  .string()
  .trim()
  .min(1)
  .max(ROUTINE_NAME_MAX)
  .refine((v) => !UNSAFE_TEXT.test(v), { message: 'No control characters' });

/**
 * supersets.md §3 (#956): the lifts done paired in a session, by each set's `exerciseId` (never a
 * `swapId`, so a swap keeps the group). At most 11 groups (22 live exercises, paired); each 2–3
 * distinct ids, each id in one group. Every id of a **sent** group needs a done working set in the
 * session (`supersetLiftsNotDone`); stored groups a write doesn't send are pruned instead
 * (`pruneSupersets`), never refused.
 */
export const SESSION_SUPERSETS_MAX = 11;
export const SessionSuperset = z.object({
  exerciseIds: z
    .array(ExerciseId)
    .min(2)
    .max(3)
    .refine((ids) => new Set(ids).size === ids.length, { message: 'Each lift once in a group' }),
});
export type SessionSuperset = z.infer<typeof SessionSuperset>;
export const SessionSupersets = z
  .array(SessionSuperset)
  .max(SESSION_SUPERSETS_MAX)
  .superRefine((groups, ctx) => {
    const seen = new Set<string>();
    groups.forEach((g, i) => {
      for (const id of g.exerciseIds) {
        if (seen.has(id)) ctx.addIssue({ code: 'custom', path: [i, 'exerciseIds'], message: 'A lift in one group only' });
        seen.add(id);
      }
    });
  });

type SetLike = { exerciseId?: unknown; warmup?: unknown; done?: unknown } | null | undefined;
/** The `exerciseId`s that have a done working set. */
const doneLifts = (sets: readonly SetLike[]): Set<string> =>
  new Set(sets.filter((x): x is NonNullable<SetLike> => !!x && x.done === true && x.warmup !== true && typeof x.exerciseId === 'string').map((x) => x.exerciseId as string));

/** supersets.md §3: the index of each sent group with an id that has no done working set (400 `superset_lift_not_done`). */
export function supersetLiftsNotDone(groups: readonly SessionSuperset[], sets: readonly SetLike[]): number[] {
  const done = doneLifts(sets);
  return groups.flatMap((g, i) => (g.exerciseIds.every((id) => done.has(id)) ? [] : [i]));
}

/**
 * supersets.md §3: stored groups against the sets a write leaves: each id with no done working set
 * is dropped, then each group under 2. Anything that isn't a valid group is dropped. Never refuses.
 */
export function pruneSupersets(groups: unknown, sets: readonly SetLike[]): SessionSuperset[] {
  if (!Array.isArray(groups)) return [];
  const done = doneLifts(sets);
  const seen = new Set<string>();
  const out: SessionSuperset[] = [];
  for (const g of groups) {
    const ids = g && typeof g === 'object' && Array.isArray((g as { exerciseIds?: unknown }).exerciseIds) ? ((g as { exerciseIds: unknown[] }).exerciseIds as unknown[]) : [];
    const kept = ids.filter((id): id is string => typeof id === 'string' && ExerciseId.safeParse(id).success && done.has(id) && !seen.has(id)).slice(0, 3);
    if (kept.length < 2 || out.length >= SESSION_SUPERSETS_MAX) continue;
    kept.forEach((id) => seen.add(id));
    out.push({ exerciseIds: kept });
  }
  return out;
}

/** supersets.md §5: each grouped `exerciseId`'s 1-based group number, from groups already pruned. */
export const supersetGroupOf = (groups: readonly SessionSuperset[]): Map<string, number> =>
  new Map(groups.slice(0, SESSION_SUPERSETS_MAX).flatMap((g, i) => g.exerciseIds.map((id) => [id, i + 1] as const)));

/**
 * A gym session. `sequenceNo` is the Nth session (the plan follows the sequence, not the
 * calendar); `planWeek` is the app's week of the 12-week plan. A PUT replaces `sets` and `cardio`
 * as a whole.
 */
export const WorkoutSessionInput = z.object({
  clientId: ClientId,
  localDate: LocalDate,
  startedAt: IsoDateTime,
  endedAt: Nullable(IsoDateTime),
  sequenceNo: z.int().min(1).max(100_000),
  planWeek: z.int().min(1).max(12),
  /** The gym it was at (a `gym` documentId). A plain id, like a meal's `recipe`: a dangling one is kept. */
  gymId: Nullable(DocumentId),
  sets: z.array(WorkoutSet).max(MAX_SETS).default([]),
  cardio: z.array(CardioBlock).max(MAX_CARDIO).default([]),
  notes: Nullable(z.string().trim().max(500)),
  /** v1.3.0, additive: how each planned slot went. A PUT replaces it whole; null clears it. */
  slots: Nullable(SlotOutcomes),
  /** v1.3.0, additive: health data (see {@link SomethingHurt}). */
  somethingHurt: Nullable(SomethingHurt),
  /** v1.4.0, additive: the whole session's Health Connect numbers (activity.md §2); health data. */
  enrichment: Nullable(ActivityEnrichment),
  /** v1.6 (session-effort.md): the user's 0–10 "how hard overall?" rating. */
  effort: Nullable(SessionEffort),
  /** P14 phase 2 (gym-repeats.md §1): the clientId of the session this repeats; never looked up on write. */
  repeatOf: Nullable(ClientId),
  /** P14 phase 2: the saved routine's clientId, with a snapshot of its name; set together. */
  routineId: Nullable(ClientId),
  routineName: Nullable(RoutineName),
  /**
   * training-plans.md §5, additive: the custom plan the session was done on, its day, revision and
   * week. All four or none; never with `repeatOf` or `routineId`. `planId` is a plain documentId
   * string, never looked up on write and read owner-first.
   */
  planId: Nullable(PlanDocumentId),
  planDay: Nullable(z.string().regex(/^[a-z0-9-]{1,16}$/, 'Lowercase letters, digits and hyphens, 1–16')),
  planRevision: Nullable(z.int().min(1).max(1_000_000)),
  planWeekNo: Nullable(z.int().min(1).max(24)),
  /**
   * gym.md "Imported sessions" (#955), additive: the app the session was imported from. Write-once:
   * only POST /api/workout-sessions/import sets it; a PUT that leaves it out keeps it.
   */
  importedFrom: Nullable(z.enum(['strong', 'hevy'])),
  /** supersets.md §3 (#956), additive: the lifts done paired. A PUT that leaves it out keeps it (pruned); null clears it. */
  supersets: Nullable(SessionSupersets),
});

/** gym.md "Imported sessions": the apps a session may be imported from. */
export const IMPORT_SOURCES = ['strong', 'hevy'] as const;

/** training-plans.md §5: the session plan fields, set together. */
export const SESSION_PLAN_FIELDS = ['planId', 'planDay', 'planRevision', 'planWeekNo'] as const;

export type SessionRepeatIssueCode = 'routine_name_mismatch' | 'repeat_and_routine' | 'repeat_of_self' | 'plan_fields_mismatch';

/**
 * gym-repeats.md §1: the rules across the repeat fields, on the row as it will be stored (a create's
 * input, or a PUT merged onto the stored row). Messages name the field, never the value.
 */
export function sessionRepeatIssues(row: {
  clientId?: unknown;
  repeatOf?: unknown;
  routineId?: unknown;
  routineName?: unknown;
  planId?: unknown;
  planDay?: unknown;
  planRevision?: unknown;
  planWeekNo?: unknown;
}): Array<{ path: string[]; message: string; code: SessionRepeatIssueCode }> {
  const out: ReturnType<typeof sessionRepeatIssues> = [];
  const set = (v: unknown) => v !== null && v !== undefined;
  // training-plans.md §5: the plan fields all four or none, and never on a repeat or a routine session
  const planSet = SESSION_PLAN_FIELDS.filter((key) => set(row[key]));
  if (planSet.length > 0 && planSet.length < SESSION_PLAN_FIELDS.length) {
    const missing = SESSION_PLAN_FIELDS.find((key) => !set(row[key]))!;
    out.push({ path: [missing], message: 'planId, planDay, planRevision and planWeekNo come together', code: 'plan_fields_mismatch' });
  }
  if (planSet.length > 0 && (set(row.repeatOf) || set(row.routineId))) {
    out.push({ path: ['planId'], message: 'A plan session is not a repeat or a routine session', code: 'plan_fields_mismatch' });
  }
  if (set(row.routineId) !== set(row.routineName)) {
    out.push({ path: [set(row.routineId) ? 'routineName' : 'routineId'], message: 'routineId and routineName come together', code: 'routine_name_mismatch' });
  }
  if (set(row.repeatOf) && set(row.routineId)) {
    out.push({ path: ['repeatOf'], message: 'A repeat or a routine session, not both', code: 'repeat_and_routine' });
  }
  if (set(row.repeatOf) && row.repeatOf === row.clientId) {
    out.push({ path: ['repeatOf'], message: 'Not the session itself', code: 'repeat_of_self' });
  }
  return out;
}
export type WorkoutSessionInput = z.input<typeof WorkoutSessionInput>;

export const WorkoutSession = WorkoutSessionInput.extend({
  ...Synced,
  /**
   * gym.md `setsRev`, server-owned: +1 on every write that changes `sets` (an app PUT with `sets`, the
   * connector's past-set tools, their undo), never on a heart-rate patch. A row from before it reads 0.
   */
  setsRev: z.int().min(0).nullable().optional(),
});
export type WorkoutSession = z.infer<typeof WorkoutSession>;

/** At most this many live gyms per owner ("My gyms"). */
export const MAX_GYMS = 20;

const ClockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$|^24:00$/, 'Expected HH:MM (00:00-24:00)');
const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/** One opening interval in the gym's local time; `close` after `open` (24:00 for midnight). */
export const OpeningInterval = z
  .object({ open: ClockTime, close: ClockTime })
  .refine((i) => i.open !== '24:00' && minutes(i.close) > minutes(i.open), 'close must be after open');

/** Up to 3 intervals a day, in order and not overlapping; an empty day is closed. */
const DayHours = z
  .array(OpeningInterval)
  .max(3)
  .refine((day) => day.every((i, n) => n === 0 || minutes(i.open) >= minutes(day[n - 1].close)), 'Intervals must be in order and not overlap');

/**
 * A gym's weekly hours, in its local time (no timezone). A day left out is unknown; `[]` is
 * closed. Overnight hours are two intervals (22:00-24:00, then 00:00-02:00 the next day).
 */
export const WeeklyHours = z
  .object({ mon: DayHours, tue: DayHours, wed: DayHours, thu: DayHours, fri: DayHours, sat: DayHours, sun: DayHours })
  .partial()
  .strict();
export type WeeklyHours = z.infer<typeof WeeklyHours>;

/** How the member gets in. The method only: never a code, barcode or membership number. */
export const CheckInMethod = z.enum(['app', 'card', 'key-fob', 'code', 'front-desk', 'other']);

/** The plate-loaded machine families (gym.md "Plates"): the `EquipmentProfile` keys a sled or carriage can carry plates on. */
export const PLATE_FAMILIES = ['leg-press', 'chest-press', 'seated-row', 'shoulder-press', 'lat-pulldown', 'leg-curl'] as const;
export type PlateFamily = (typeof PLATE_FAMILIES)[number];
const multipleOf = (step: number) => (n: number) => Math.abs(Math.round(n / step) * step - n) < 1e-9;

/** One plate-loaded machine: its empty sled or carriage weight. */
const MachineBase = z.object({ base: z.number().min(0).max(500).refine(multipleOf(0.5), 'A multiple of 0.5') }).strict();

/**
 * A gym's plates and plate-loaded machines (gym.md "Plates", v1.5): every number in `unit`. Strict at
 * every level, so no other key (`__proto__` and `constructor` included) is ever stored.
 */
export const GymPlates = z
  .object({
    unit: z.enum(['lb', 'kg']),
    /** Plate sizes on hand (pairs assumed), each > 0, ≤ 100, a multiple of 0.25; at most 12, unique. */
    available: z
      .array(z.number().positive().max(100).refine(multipleOf(0.25), 'A multiple of 0.25'))
      .max(12)
      .refine((a) => new Set(a).size === a.length, 'Each size once'),
    /** The empty sled or carriage weight of each plate-loaded machine: 0–500, a multiple of 0.5; 0 = unknown or none. */
    machines: z
      .object({
        'leg-press': MachineBase,
        'chest-press': MachineBase,
        'seated-row': MachineBase,
        'shoulder-press': MachineBase,
        'lat-pulldown': MachineBase,
        'leg-curl': MachineBase,
      })
      .partial()
      .strict()
      .default({}),
  })
  .strict();
export type GymPlates = z.infer<typeof GymPlates>;

/** `available`, as the server stores it: high to low. */
export const sortedPlates = (available: readonly number[]): number[] => [...available].sort((a, b) => b - a);

/** gym.md "Setup notes": one note per lift per gym, and at most this many on a gym. */
export const SETUP_NOTE_MAX = 80;
export const SETUP_NOTES_MAX = 150;

/**
 * gym.md "Setup notes": how the user sets up each lift's machine at this gym ("Seat 4 · pin 7").
 * Keys are a closed set (a library exercise, a swap or a catalogue lift: never `__proto__` or a
 * free key); each note is trimmed, 1–80 characters, one plain line (no UNSAFE_TEXT character).
 */
export const SetupNote = z
  .string()
  .trim()
  .min(1)
  .max(SETUP_NOTE_MAX)
  // Control, zero-width and bidi characters and line separators (the RoutineName set): one plain line
  .refine((s) => !UNSAFE_TEXT.test(s), 'One plain line');
export const SetupNotes = z
  .record(
    z.string().refine((id) => isLiftId(id), 'Not a library lift'),
    SetupNote,
  )
  .refine((m) => Object.keys(m).length <= SETUP_NOTES_MAX, `At most ${SETUP_NOTES_MAX} notes`);
export type SetupNotes = z.infer<typeof SetupNotes>;

/**
 * "My gyms": a gym the user trains at. `location` is free text (no coordinates); `monthlyCost`
 * needs a `currency` (checked by the gym route rules, since a refinement here wouldn't survive
 * `.partial()` on update). At most one gym per owner is the default (the server keeps it so).
 */
export const GymInput = z.object({
  clientId: ClientId,
  name: z.string().trim().min(1).max(80),
  location: Nullable(z.string().trim().max(200)),
  hours: Nullable(WeeklyHours),
  holidayNotes: Nullable(z.string().trim().max(500)),
  planName: Nullable(z.string().trim().max(80)),
  monthlyCost: Nullable(z.number().min(0).max(10_000).multipleOf(0.01)),
  currency: Nullable(z.string().regex(/^[A-Z]{3}$/, 'Expected an ISO 4217 code, e.g. USD')),
  renewalDate: Nullable(LocalDate),
  checkIn: Nullable(CheckInMethod),
  equipment: EquipmentProfile.default({}),
  preset: Nullable(z.enum(PRESET_IDS as [string, ...string[]])),
  isDefault: z.boolean().default(false),
  notes: Nullable(z.string().trim().max(500)),
  /** v1.5, additive: plates and plate-loaded machines (gym.md "Plates"); a PUT without it leaves it as is. */
  plates: Nullable(GymPlates),
  /** Additive: a setup note per lift (gym.md "Setup notes"); a PUT without it leaves it as is. */
  setupNotes: Nullable(SetupNotes),
});
export type GymInput = z.input<typeof GymInput>;

export const Gym = GymInput.extend(Synced);
export type Gym = z.infer<typeof Gym>;

export const RecipeTag = z.enum(['breakfast', 'lunch', 'dinner', 'snack', 'quick', 'meal-prep', 'protein-powder']);

/** At most this many live user recipes per owner (user-recipes.md §2: 400 `too_many_user_recipes`). */
export const MAX_USER_RECIPES = 200;
/** The caps of a user recipe (user-recipes.md §2). */
export const USER_RECIPE_LIMITS = {
  title: 120,
  summary: 500,
  ingredients: 60,
  ingredientQty: 40,
  ingredientName: 120,
  steps: 40,
  step: 1_000,
  servings: 50,
  prepMinutes: 1_440,
  tags: 7,
  caloriesPerServing: 5_000,
  proteinPerServing: 500,
  /** v1.6 (recipe-import.md §1): where the recipe came from. */
  source: 120,
} as const;
const L = USER_RECIPE_LIMITS;
const twoDecimals = (n: number) => Math.abs(Math.round(n * 100) / 100 - n) < 1e-9;

/** One ingredient line: an amount (may be empty, "to taste") and a name. */
export const UserRecipeIngredient = z.object({
  qty: z.string().trim().max(L.ingredientQty),
  name: z.string().trim().min(1).max(L.ingredientName),
});

/**
 * A user's own private recipe (user-recipes.md §2), what the app sends. Unknown keys are dropped, as
 * on every per-user input; the values are strict. `estimate` is the server's and isn't sent;
 * `reestimate` is a write-only flag on a `PUT`, handled by the server.
 */
/**
 * recipe-equipment.md §1 (#959), additive: what a recipe needs (`[]` no cooking, null not known), how
 * many days it keeps in the fridge (0 eat fresh) and whether it freezes. Writes take the list only.
 */
export const RECIPE_KEEPS_MAX_DAYS = 7;
export const RecipeEquipment = z
  .array(z.enum(EQUIPMENT))
  .max(EQUIPMENT.length)
  .refine((e) => new Set(e).size === e.length, 'Each once');
const RecipeKeepingFields = {
  equipment: Nullable(RecipeEquipment),
  keepsDays: Nullable(z.int().min(0).max(RECIPE_KEEPS_MAX_DAYS)),
  freezes: Nullable(z.boolean()),
};
/** The read side (§1): any string in `equipment`, all three nullish, so a newer value or a cached row never fails a parse. */
export const RecipeKeepingRead = {
  equipment: z.array(z.string().max(40)).max(EQUIPMENT.length * 2).nullish(),
  keepsDays: z.number().nullish(),
  freezes: z.boolean().nullish(),
};

export const UserRecipeInput = z.object({
  clientId: ClientId,
  title: z.string().trim().min(1).max(L.title),
  summary: Nullable(z.string().trim().max(L.summary)),
  /** v1.6 (recipe-import.md §1): where it came from, the user's own text. Empty becomes null. */
  source: Nullable(z.string().trim().max(L.source).transform((s) => (s === '' ? null : s))),
  ingredients: z.array(UserRecipeIngredient).min(1).max(L.ingredients),
  steps: z.array(z.string().trim().min(1).max(L.step)).max(L.steps).default([]),
  servings: z.number().positive().max(L.servings).refine(twoDecimals, 'At most 2 decimals'),
  prepMinutes: z.int().min(0).max(L.prepMinutes),
  tags: z
    .array(RecipeTag)
    .max(L.tags)
    .refine((t) => new Set(t).size === t.length, 'Each tag once')
    .default([]),
  caloriesPerServing: Nullable(z.int().min(1).max(L.caloriesPerServing)),
  proteinPerServing: Nullable(
    z
      .number()
      .min(0)
      .max(L.proteinPerServing)
      .refine((n) => Math.abs(Math.round(n * 10) / 10 - n) < 1e-9, 'At most 1 decimal')
  ),
  ...RecipeKeepingFields,
});
export type UserRecipeInput = z.input<typeof UserRecipeInput>;

/** The last estimate of a user recipe's numbers (server-owned). */
export const UserRecipeEstimate = z.object({ status: z.enum(['done', 'low', 'failed']), at: IsoDateTime });

export const UserRecipe = UserRecipeInput.extend({ ...Synced, estimate: UserRecipeEstimate.nullable().optional(), ...RecipeKeepingRead });
export type UserRecipe = z.infer<typeof UserRecipe>;

/**
 * `POST /api/estimate/photo` with `mode=recipe` (recipe-import.md §2): a printed recipe read for the
 * user to review, already trimmed to the user-recipe caps (`truncated` counts what was cut), or
 * `unknown` with `wanted: "recipe"`. `perServing` only when the recipe prints it.
 */
export const RecipePhotoEstimate = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('recipe'),
    title: z.string().min(1).max(L.title),
    servings: z.number().positive().max(L.servings).refine(twoDecimals, 'At most 2 decimals').nullable(),
    prepMinutes: z.int().min(0).max(L.prepMinutes).nullable(),
    ingredients: z.array(UserRecipeIngredient).min(1).max(L.ingredients),
    steps: z.array(z.string().min(1).max(L.step)).max(L.steps),
    tags: z
      .array(RecipeTag)
      .max(L.tags)
      .refine((t) => new Set(t).size === t.length, 'Each tag once'),
    perServing: z.object({ kcal: z.int().min(1).max(L.caloriesPerServing), proteinG: z.number().min(0).max(L.proteinPerServing) }).nullable(),
    truncated: z.object({ ingredients: z.int().min(0), steps: z.int().min(0) }),
  }),
  z.object({ kind: z.literal('unknown'), wanted: z.literal('recipe'), reason: z.string().max(500).optional() }),
]);
export type RecipePhotoEstimate = z.infer<typeof RecipePhotoEstimate>;

/**
 * package-photos.md §2 (#952): the fields a package read may flag for the user to check, the closed
 * set of `unclear`: the name, brand, serving, kcal, protein and the `Nutrients` keys.
 */
export const PACKAGE_UNCLEAR = ['name', 'brand', 'servingSize', 'kcal', 'proteinG', ...NUTRIENT_KEYS] as const;
export type PackageUnclear = (typeof PACKAGE_UNCLEAR)[number];
/** package-photos.md §2: one printed column, per serving or per 100 g. */
export const PackageColumn = z.object({
  kcal: z.int().min(0).max(5000),
  proteinG: z.number().min(0).max(500),
  nutrients: Nutrients.optional(),
});
export type PackageColumn = z.infer<typeof PackageColumn>;
/**
 * `POST /api/estimate/photo` with `mode=package` (package-photos.md §2): a nutrition panel, and
 * optionally the front of the pack, read into a draft My food for the user to review. Each column
 * read as printed; `unclear` names what to check; `unknown` when the panel image shows no panel.
 */
export const PackagePhotoEstimate = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('package'),
    name: z.string().min(1).max(200).nullable(),
    brand: z.string().min(1).max(100).nullable(),
    packageSize: z.string().min(1).max(100).nullable(),
    servingSize: LabelValues.shape.servingSize,
    servingGrams: z.number().positive().max(2000).nullable(),
    perServing: PackageColumn,
    per100g: PackageColumn.nullable(),
    confidence: Confidence,
    unclear: z
      .array(z.enum(PACKAGE_UNCLEAR))
      .max(PACKAGE_UNCLEAR.length)
      .refine((u) => new Set(u).size === u.length, 'Each once'),
    notes: PhotoNotes,
  }),
  z.object({ kind: z.literal('unknown'), wanted: z.literal('package'), reason: z.string().max(500).optional() }),
]);
export type PackagePhotoEstimate = z.infer<typeof PackagePhotoEstimate>;

/**
 * The app's read of a package answer (App 2 on #1064): the same shape, tolerant where a later server
 * may add values, so an older app never fails to parse a good read. `unclear` is any short key, and
 * a column's nutrients any short key with a number; the app ignores keys it doesn't know (and sends
 * only known `Nutrients` keys when it saves the food). The server checks its own output with the
 * strict {@link PackagePhotoEstimate}.
 */
const ReadColumn = z.object({
  kcal: z.number().min(0),
  proteinG: z.number().min(0),
  nutrients: z.record(z.string().max(32), z.number().min(0)).optional(),
});
export const PackagePhotoRead = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('package'),
    name: z.string().max(200).nullable(),
    brand: z.string().max(100).nullable(),
    packageSize: z.string().max(100).nullable(),
    servingSize: z.string().max(100),
    servingGrams: z.number().positive().nullable(),
    perServing: ReadColumn,
    per100g: ReadColumn.nullable(),
    confidence: z.string().max(16),
    unclear: z.array(z.string().max(32)).max(64),
    notes: z.string().max(2000).nullable(),
  }),
  z.object({ kind: z.literal('unknown'), wanted: z.string().max(32).optional(), reason: z.string().max(500).optional() }),
]);
export type PackagePhotoRead = z.infer<typeof PackagePhotoRead>;

/** `POST /api/recipes/import`'s body (recipe-import.md §5.1): the address only. */
export const RecipeImportInput = z.object({ url: z.string().min(1).max(2_048) }).strict();

/**
 * The answer to a link import (recipe-import.md §5.1): the same as a recipe photo's, plus `site`, the host
 * of the URL the user sent (plain, lowercase, at most 100 characters), or null when it's longer.
 */
const Site = { site: z.string().min(1).max(100).regex(/^[a-z0-9.-]+$/).nullable() };
export const RecipeImportResult = z.discriminatedUnion('kind', [RecipePhotoEstimate.options[0].extend(Site), RecipePhotoEstimate.options[1].extend(Site)]);
export type RecipeImportResult = z.infer<typeof RecipeImportResult>;

export const Recipe = z.object({
  documentId: DocumentId,
  title: z.string().trim().min(1),
  summary: z.string(),
  ingredients: z.array(z.object({ qty: z.string(), name: z.string().trim().min(1) })),
  steps: z.array(z.string().min(1)),
  prepMinutes: z.int().min(0),
  servings: z.number().positive(),
  caloriesPerServing: z.int().positive(),
  proteinPerServing: z.number().min(0),
  tags: z.array(RecipeTag),
  ...RecipeKeepingRead,
});
export type Recipe = z.infer<typeof Recipe>;

/** Whole years between `birthDate` and `today`, both YYYY-MM-DD. */
const yearsBetween = (birthDate: string, today: string): number => {
  const [by, bm, bd] = birthDate.split('-').map(Number);
  const [ty, tm, td] = today.split('-').map(Number);
  return ty - by - (tm > bm || (tm === bm && td >= bd) ? 0 : 1);
};

export const MIN_AGE = 18;
export const MAX_AGE = 120;

/** A birth date for an adult: not in the future, age 18–120 today (UTC). */
export const BirthDate = LocalDate.superRefine((value, ctx) => {
  const today = new Date().toISOString().slice(0, 10);
  if (value > today) {
    ctx.addIssue({ code: 'custom', message: 'Birth date is in the future' });
    return;
  }
  const age = yearsBetween(value, today);
  if (age < MIN_AGE || age > MAX_AGE) {
    ctx.addIssue({ code: 'custom', message: `Age must be ${MIN_AGE}–${MAX_AGE}` });
  }
});

/**
 * The push-up ladder's six surfaces, easiest first (profile.md `pushupRung`, gym-extras.md §2): the
 * one list of ids and their order. The app keeps its own copy of the names and where the hands go.
 */
export const PUSHUP_RUNGS = ['wall', 'counter', 'desk', 'bench', 'knees', 'floor'] as const;
export const PushupRungSchema = z.enum(PUSHUP_RUNGS);
export type PushupRung = z.infer<typeof PushupRungSchema>;

const ProfileBase = z.object({
  heightCm: z.number().min(100).max(250),
  birthDate: BirthDate,
  /** Context only: the starting target uses a fixed factor by `targetsVersion` (targets-v2.md), never this. */
  activityLevel: z.enum(['sedentary', 'light', 'moderate', 'active']),
  goalWeightKg: WeightKg,
  startWeightKg: WeightKg,
  startDate: LocalDate,
  /** A manual override of the computed target; null = use the computed one. Never below the floor. */
  calorieTarget: Nullable(z.int().max(6000)),
  proteinTargetG: Nullable(z.int().min(20).max(400)),
  stepsTarget: Nullable(z.int().min(0).max(100_000)),
  /**
   * The daily water goal in ml (water.md), so it syncs across devices; null = the app's default.
   * Left out of a PUT: unchanged (an older app never clears it).
   */
  waterGoalMl: Nullable(z.int().min(500).max(6000)),
  units: z.enum(['imperial', 'metric']),
  timezone: TimeZone,
  theme: z.enum(['dark', 'light', 'system']),
  /** Recipe documentIds, at most 500 (the stored JSON stays small) */
  favoriteRecipes: z.array(DocumentId).max(500).optional(),
  /**
   * Recipes the user marked "Not for me" (REC-04): documentIds, at most 500. The app hides them from
   * the library and restores them from Settings. Left out of a PUT: unchanged.
   */
  hiddenRecipes: z.array(DocumentId).max(500).optional(),
  /**
   * Medication mode (phase 2 S-CI3, spec §8.5): the check-in uses prescriber wording, offers no
   * calorie cut and never raises steps on its own. Left out of a write: unchanged.
   */
  medicationMode: z.boolean().optional(),
  medicationStartDate: Nullable(LocalDate),
  /**
   * The eating-disorder setting (profile.md `eatingDisorderSafe`, food-ideas.md Q2): true hides the
   * taste profile, the better-order cards and any fasting line in the apps. Left out of a write:
   * unchanged. Never on the Claude connector (no tool can read or write it).
   */
  eatingDisorderSafe: z.boolean().optional(),
  /**
   * The starting-targets formula (targets-v2.md): the literals 1 or 2, or null (= 1). Left out of a
   * PUT: unchanged. The app sends it only when a change carries it, and only with the
   * `targetsVersion` flag.
   */
  targetsVersion: Nullable(z.union([z.literal(1), z.literal(2)])),
  /**
   * The steps ramp's ceiling the user chose (profile.md `stepRampCap`): 6,000–12,000 in steps of
   * 1,000, or null (= 8,000). Left out of a PUT: unchanged. Never coerced.
   */
  stepRampCap: Nullable(z.int().min(6000).max(12000).multipleOf(1000)),
  /**
   * The push-up ladder's surface (profile.md `pushupRung`): one of PUSHUP_RUNGS, or null (not chosen;
   * the app starts at the wall). Left out of a PUT: unchanged. The app sends it only with the
   * `pushupRung` flag.
   */
  pushupRung: Nullable(PushupRungSchema),
  /**
   * maintenance.md §1 (#958): the goal (absent or null reads as `'lose'`) and the steady band's
   * centre. Left out of a PUT: unchanged. The app sends them only with `maintenanceGoal`.
   */
  goal: Nullable(z.enum(GOALS)),
  maintainWeightKg: Nullable(WeightKg),
});

/** The stored profile's fields: `formulaBasis` is always set. */
const ProfileFields = ProfileBase.extend({ formulaBasis: FormulaBasisSchema });

/** preferences.md §1: the synced preferences' keys and values. Device-only settings are never here. */
export const GYM_DAY_LAYOUTS = ['list', 'one-at-a-time', 'swipe'] as const;
const PREFERENCE_VALUES = {
  showBothUnits: z.boolean(),
  gymDayLayout: z.enum(GYM_DAY_LAYOUTS),
  warmupSets: z.enum(['auto', 'off']),
  tickVibrate: z.boolean(),
  musicButtons: z.boolean(),
  checkInLine: z.boolean(),
  /** #950: "Rate each set", the optional effort per set and set tags (gym.md "Set effort and tags"). */
  rateSets: z.boolean(),
};
export const PREFERENCE_KEYS = Object.keys(PREFERENCE_VALUES) as Array<keyof typeof PREFERENCE_VALUES>;
/**
 * preferences.md §2: a strict object, every key optional; a key left out is "not set". An unknown
 * key (a device-only setting included), a wrong type or a value off the list is a 400.
 */
export const Preferences = z.strictObject({
  showBothUnits: PREFERENCE_VALUES.showBothUnits.optional(),
  gymDayLayout: PREFERENCE_VALUES.gymDayLayout.optional(),
  warmupSets: PREFERENCE_VALUES.warmupSets.optional(),
  tickVibrate: PREFERENCE_VALUES.tickVibrate.optional(),
  musicButtons: PREFERENCE_VALUES.musicButtons.optional(),
  checkInLine: PREFERENCE_VALUES.checkInLine.optional(),
  rateSets: PREFERENCE_VALUES.rateSets.optional(),
});
export type Preferences = z.infer<typeof Preferences>;
/** A PATCH's `preferences`: the same keys, each also `null` (clears it back to not set). */
export const PreferencesPatch = z.strictObject({
  showBothUnits: PREFERENCE_VALUES.showBothUnits.nullable().optional(),
  gymDayLayout: PREFERENCE_VALUES.gymDayLayout.nullable().optional(),
  warmupSets: PREFERENCE_VALUES.warmupSets.nullable().optional(),
  tickVibrate: PREFERENCE_VALUES.tickVibrate.nullable().optional(),
  musicButtons: PREFERENCE_VALUES.musicButtons.nullable().optional(),
  checkInLine: PREFERENCE_VALUES.checkInLine.nullable().optional(),
  rateSets: PREFERENCE_VALUES.rateSets.nullable().optional(),
});
/** preferences.md §2: when the server last wrote each key (server-set, read-only). */
export const PreferencesUpdatedAt = z.record(z.string(), IsoDateTime);

/**
 * The profile **answer**'s `preferences` (App 2 on #894): lenient, so a key a later server adds, or a
 * value off a list, never fails an older app's parse of the whole profile (it would stop sending
 * profile changes). Unknown keys pass through untouched; a bad value under a known key reads as not
 * set. Input stays strict: {@link Preferences} and {@link PreferencesPatch}.
 */
export const PreferencesAnswer = z.looseObject({
  showBothUnits: PREFERENCE_VALUES.showBothUnits.optional().catch(undefined),
  gymDayLayout: PREFERENCE_VALUES.gymDayLayout.optional().catch(undefined),
  warmupSets: PREFERENCE_VALUES.warmupSets.optional().catch(undefined),
  tickVibrate: PREFERENCE_VALUES.tickVibrate.optional().catch(undefined),
  musicButtons: PREFERENCE_VALUES.musicButtons.optional().catch(undefined),
  checkInLine: PREFERENCE_VALUES.checkInLine.optional().catch(undefined),
  rateSets: PREFERENCE_VALUES.rateSets.optional().catch(undefined),
});
/** The answer's per-key times, as leniently: any string under any key. */
export const PreferencesUpdatedAtAnswer = z.record(z.string(), z.string());

/** A calorie target, when set, is at least the floor for the formula basis (1,500 / 1,200 / 1,350). */
const calorieTargetAboveFloor = (
  p: { formulaBasis: 'male' | 'female' | 'average'; calorieTarget?: number | null },
  ctx: z.RefinementCtx,
) => {
  if (p.calorieTarget !== null && p.calorieTarget !== undefined && p.calorieTarget < CALORIE_FLOOR[p.formulaBasis]) {
    ctx.addIssue({
      code: 'custom',
      path: ['calorieTarget'],
      message: `Calorie target must be at least ${CALORIE_FLOOR[p.formulaBasis]}`,
    });
  }
};

/** The formula basis a profile write carries: `formulaBasis`, else the deprecated `sex`. */
export const formulaBasisOfInput = (p: { formulaBasis?: FormulaBasis | null; sex?: FormulaBasis | null }): FormulaBasis | undefined =>
  p.formulaBasis ?? p.sex ?? undefined;
type FormulaBasis = z.infer<typeof FormulaBasisSchema>;

/**
 * What `PUT /api/me/profile` takes. The formula basis is `formulaBasis`, or, for one release, the
 * deprecated `sex` (the app's group C code still sends it); one of them is required, and
 * `formulaBasis` wins when both are sent. The parsed value keeps whichever was sent, unchanged:
 * the server maps `sex` to `formulaBasis` when it stores it.
 */
export const ProfileInput = ProfileBase.extend({
  formulaBasis: FormulaBasisSchema.optional(),
  /** preferences.md §2: replaces the object when sent (no client does); left out, it's kept. */
  preferences: Preferences.optional(),
  /**
   * @deprecated Use `formulaBasis`. Accepted on write for one release; removed once the app sends
   * `formulaBasis` (docs/contracts/profile.md).
   */
  sex: FormulaBasisSchema.optional(),
}).superRefine((p, ctx) => {
  const basis = formulaBasisOfInput(p);
  if (!basis) {
    ctx.addIssue({ code: 'custom', path: ['formulaBasis'], message: 'Required' });
    return;
  }
  calorieTargetAboveFloor({ formulaBasis: basis, calorieTarget: p.calorieTarget }, ctx);
});
export type ProfileInput = z.infer<typeof ProfileInput>;

/**
 * What `PATCH /api/me/profile` takes: any subset of the profile's fields, each validated as in
 * `ProfileInput`; only those are written, so a device can't overwrite another device's newer edit
 * of a field it didn't touch. Unknown keys are refused (a typo is an error, not a silent no-op), and
 * the deprecated `sex` is not accepted here. The calorie floor depends on the formula basis, so the
 * server checks it against the stored profile merged with the patch.
 */
export const ProfilePatchInput = ProfileBase.extend({
  formulaBasis: FormulaBasisSchema,
  /** preferences.md §2: merged by key; `null` for a key clears it. `preferences: null` is a 400. */
  preferences: PreferencesPatch,
})
  .partial()
  .strict();
export type ProfilePatchInput = z.infer<typeof ProfilePatchInput>;
/** @deprecated The write type with the deprecated `sex`; the same as {@link ProfileInput}. */
export type ProfileWriteInput = ProfileInput;

export const Profile = ProfileFields.extend({
  documentId: DocumentId,
  // Always sent by the server; optional in the type so app fixtures typed before S-CI3 still compile
  medicationMode: z.boolean().optional(),
  medicationStartDate: LocalDate.nullable().optional(),
  /** Always sent by the server (false until set); optional so older fixtures still compile. */
  eatingDisorderSafe: z.boolean().optional(),
  favoriteRecipes: z.array(DocumentId),
  /** Always sent by the server; optional so fixtures from before REC-04 still compile. */
  hiddenRecipes: z.array(DocumentId).optional(),
  updatedAt: IsoDateTime,
  /**
   * The Monday (`weekOf`) of the week the steps target last changed from one value to another; the
   * server sets it, and the app reads it so two devices don't apply the same automatic steps change
   * twice. `null` until a first change; optional so older fixtures still compile.
   */
  stepsChangedWeekOf: LocalDate.nullable().optional(),
  /** @deprecated A mirror of `formulaBasis` for one release, for apps that still read `sex`. */
  sex: FormulaBasisSchema.optional(),
  /** Connected apps may read this user's data (the separate sharing consent); set by PUT /api/me/mcp-sharing. */
  mcpSharing: z.boolean().optional(),
  /**
   * `mcp` while the push-up surface is one Claude set (`set_pushup_rung`), else null (profile.md
   * `pushupRung`). Server-owned: ignored in any write, cleared by the app's next write of the rung.
   * Optional so older fixtures still compile.
   */
  pushupRungBy: z.literal('mcp').nullable().optional(),
  /**
   * preferences.md §2: always sent by the server (`{}` when none is set); optional for older
   * fixtures. Lenient (App 2 on #894): a later key or value never fails an older app's parse.
   */
  preferences: PreferencesAnswer.optional().catch(undefined),
  preferencesUpdatedAt: PreferencesUpdatedAtAnswer.optional().catch(undefined),
  /** maintenance.md §1: lenient, so a later goal never fails an older app's parse (it reads as lose). */
  goal: z.enum(GOALS).nullable().optional().catch(null),
  /** maintenance.md §1: server-set on each switch to maintain; not writable. */
  maintainSince: LocalDate.nullable().optional(),
})
  .partial({ favoriteRecipes: true })
  .superRefine(calorieTargetAboveFloor);
export type Profile = z.infer<typeof Profile>;

export const Role = z.enum(['Pending', 'Member']);

export const MeResponse = z.object({
  user: z.object({ documentId: DocumentId, name: z.string(), email: z.email() }),
  role: Role,
  profile: Profile.nullable(),
});
export type MeResponse = z.infer<typeof MeResponse>;

export const HealthResponse = z.object({
  ok: z.literal(true),
  strapiVersion: z.string().min(1),
  serverTime: IsoDateTime,
  /**
   * The short commit SHA of the running build, or "unknown". Always sent; optional here so the
   * app's "Test connection" still accepts a server deployed before the field existed.
   */
  commit: z.string().regex(/^([0-9a-f]{7}|unknown)$/).optional(),
  /**
   * The build's source fingerprint (`sha256:` and 64 hex characters, docs/ops/production-branch.md §3a), or
   * "unknown". Always sent; optional for servers deployed before it existed.
   */
  source: z.string().regex(/^(sha256:[0-9a-f]{64}|unknown)$/).optional(),
});
export type HealthResponse = z.infer<typeof HealthResponse>;

/** PUT /api/me/mcp-sharing: the separate consent for connected apps (off revokes them all). */
export const McpSharingInput = z.object({ enabled: z.boolean() });

/** One connected app, as GET /api/me/connected-apps lists it (never a token). */
export const ConnectedApp = z.object({
  id: z.string(),
  clientHost: z.string(),
  verified: z.boolean(),
  scopes: z.array(z.string()),
  includeHealthConnect: z.boolean(),
  connectedAt: z.string(),
  lastUsedAt: z.string().nullable(),
});
export type ConnectedApp = z.infer<typeof ConnectedApp>;
