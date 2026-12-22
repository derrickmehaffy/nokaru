/**
 * The outbox validator registry's default: the shared `*Input` schemas from
 * @nokaru/shared (server/src/shared/schemas.ts), checked at enqueue time. An invalid
 * payload throws to the caller and nothing is written. The server validates `data`
 * against the same schemas (docs/contracts/sync.md, "Validation"), so a payload that
 * passes here should never get a 400 there.
 *
 * Only app-side extensions live here, each an explicit `.extend()` / `.strict()`:
 *  - strict: an unknown key is an error locally. The server drops unknown keys
 *    silently, so without this a typo would be stored on the device and lost upstream.
 *  - meal `label` is the shared LabelValues, sent like any field (meal-finetune.md §A).
 *  - meal `correction` (meal-finetune.md §C): on an update only, 1–200 characters or null.
 *  - meal `notes` is NOT accepted: the contract lists it as server-owned and ignored
 *    on writes, like estimateStatus / estimateError, so a local edit would be lost.
 *  - updates: the create schema without clientId, `.partial()` (the contract's update
 *    schema). clientId and owner are immutable and stripped before validation.
 *  - gyms: `equipment` also accepts a family this app doesn't know (a newer server's,
 *    kept as pulled so an edit never drops it); a known family is still checked. A
 *    `monthlyCost` needs a `currency` in the same write (the server's 400
 *    `currency_required`; the shared schema leaves it to the route, docs/contracts/gym.md).
 *  - daily steps: the shared DailyStepsInput, strict (steps 0–100,000, the two sources, the
 *    optional IANA `timeZone`). An update is exactly what is sent: the total, its source and
 *    the zone; a day never moves (`localDate`) and clientId never changes.
 *  - check-ins: the shared CheckInInput, strict (weekOf a Monday, the bounded JSON, the
 *    if-then event shape). An update replaces `ifThenEvents` whole (a PUT does).
 */
import {
  CheckInInput,
  PLAN_TEMPLATES,
  planIssues,
  TrainingPlanFieldsSchema,
  TrainingPlanPatch,
  Correction,
  DailyStepsInput,
  WaterEntryInput,
  MyFoodInput,
  ActivitySessionInput,
  activityIssues,
  DayOffInput,
  DayTagInput,
  PauseFields,
  PauseInput,
  EquipmentProfile,
  GymInput,
  MealEntryInput,
  SavedMealInput,
  WeightEntryInput,
  WorkoutSessionInput,
  CardioEnrichmentPatch,
  MAX_CARDIO,
  MAX_SETS,
  SetHeartRatePatch,
  UserRecipeInput,
  SleepNightInput,
  sleepIssues,
  BodyMeasurementInput,
  bodyIssues,
  sessionRepeatIssues,
  KeptLiftInput,
  WarmupSets,
  WarmupTemplateInput,
} from '@nokaru/shared';
import { z } from 'zod';

import { now } from './clock';
import type { OutboxValidator, PushEntity } from './outbox';

export { MAX_ITEMS } from '@nokaru/shared';

/**
 * `notes` is deliberately NOT added: the contract (docs/contracts/sync.md, "Ignored,
 * never refused") makes it server-owned and ignored on writes, so .strict() refuses it
 * at enqueue rather than store an edit the server would drop (PM ruling, B4 follow-up).
 */
/**
 * `photoFile`: a meal queued with its photo while offline keeps the photo's local file on its
 * create (sync.ts PHOTO_FILE). It never reaches the server: the flush sends the photo itself.
 */
const MealCreate = MealEntryInput.extend({ photoFile: z.string().min(1).max(1000).optional() }).strict();
const WeightCreate = WeightEntryInput.strict();
const SavedMealCreate = SavedMealInput.strict();
const DayOffCreate = DayOffInput.strict();
/** day-tags.md §2: a preset synced tag on a day; never Period (phone only), never free text. localDate and tag are fixed after create. */
const DayTagCreate = DayTagInput.strict();
const DayTagUpdate = z.object({}).strict();
/** sleep.md §1, with its cross-field rules (sleepIssues) checked at enqueue as the server will. */
const sleepRules = (v: Record<string, unknown>, ctx: z.RefinementCtx) => {
  for (const i of sleepIssues(v)) ctx.addIssue({ code: 'custom', path: i.path, message: i.message });
};
const SleepNightCreate = SleepNightInput.strict().superRefine(sleepRules);
/** body-measurements.md §1 (P10), with its cross-field rules checked at enqueue as the server will. */
const bodyRules = (v: Record<string, unknown>, ctx: z.RefinementCtx) => {
  for (const i of bodyIssues(v, now())) ctx.addIssue({ code: 'custom', path: i.path, message: i.message });
};
const BodyCreate = BodyMeasurementInput.strict().superRefine(bodyRules);
const BodyUpdate = BodyMeasurementInput.omit({ clientId: true }).partial().strict().superRefine(bodyRules);
const SleepNightUpdate = SleepNightInput.omit({ clientId: true }).partial().strict().superRefine(sleepRules);
/** A PUT replaces `sets` / `cardio` whole (docs/contracts/gym.md), so updates send full arrays. */
const WorkoutSessionCreate = WorkoutSessionInput.strict();
/**
 * gym-repeats.md §1: a create's repeat fields checked as the server will (routineId and routineName
 * together, never with repeatOf, repeatOf not the session itself). An update is checked by the
 * server against its stored row; the app never edits these fields.
 */
const WorkoutSessionCreateChecked = WorkoutSessionCreate.superRefine((v, ctx) => {
  for (const i of sessionRepeatIssues(v)) ctx.addIssue({ code: 'custom', path: i.path, message: i.message });
});
const CheckInCreate = CheckInInput.strict();
const DailyStepsCreate = DailyStepsInput.strict();
const DailyStepsUpdate = DailyStepsInput.pick({ steps: true, source: true, timeZone: true }).partial().strict();
// Water (draft contract): a drink is created and deleted; an update may only correct the amount
const WaterCreate = WaterEntryInput.strict();
const WaterUpdate = WaterEntryInput.pick({ amountMl: true }).partial().strict();
// My foods (docs/contracts/my-foods.md §2): nutrients only on a label food, as the server checks
const noNutrientsUnlessLabel = (v: { source?: string; nutrients?: unknown }, ctx: z.RefinementCtx) => {
  if (v.source === 'manual' && v.nutrients != null) {
    ctx.addIssue({ code: 'custom', path: ['nutrients'], message: 'A food of your own numbers has no label nutrients' });
  }
};
const MyFoodCreate = MyFoodInput.strict().superRefine(noNutrientsUnlessLabel);
const MyFoodUpdate = MyFoodInput.omit({ clientId: true }).partial().strict().superRefine(noNutrientsUnlessLabel);

// Ad-hoc workouts (docs/contracts/activity.md §1): the shared cross-field rules on a create. An
// update is checked on the merged row by the server; locally its fields are checked one by one.
const crossFields = (v: Record<string, unknown>, ctx: z.RefinementCtx) => {
  for (const issue of activityIssues(v)) ctx.addIssue(issue);
};
const ActivityCreate = ActivitySessionInput.strict().superRefine(crossFields);
const ActivityUpdate = ActivitySessionInput.omit({ clientId: true }).partial().strict();
// user-recipes.md §2 (the local copy until @nokaru/shared has it); the server's `estimate` is never sent,
// and `reestimate` is a write-only update key (§3)
const UserRecipeCreate = UserRecipeInput.strict();
const UserRecipeUpdate = UserRecipeInput.omit({ clientId: true }).partial().extend({ reestimate: z.literal(true).optional() }).strict();

const updateOf = <T extends z.ZodObject>(create: T) => create.omit({ clientId: true } as never).partial();

/**
 * The heart-rate patch on a workout session (activity.md §2): write-only fields the server applies
 * onto its stored sets and blocks, so a heart-rate read never resends (and overwrites) `sets` or
 * `cardio`. Never together with them (the server answers 400 `heart_rate_patch_with_arrays`).
 */
const WorkoutSessionUpdate = z.preprocess(
  (raw, ctx) => {
    // On the raw payload: the parsed one always holds `sets`/`cardio` (their schema defaults)
    const p = (raw ?? {}) as Record<string, unknown>;
    if (('setHeartRates' in p || 'cardioEnrichment' in p) && ('sets' in p || 'cardio' in p)) {
      ctx.addIssue({ code: 'custom', path: ['setHeartRates'], message: 'heart_rate_patch_with_arrays', input: raw });
    }
    return raw;
  },
  // The shared shapes (server #356), strict here: an unknown key never goes out
  updateOf(WorkoutSessionCreate).extend({
    setHeartRates: z.array(SetHeartRatePatch.strict()).max(MAX_SETS).optional(),
    cardioEnrichment: z.array(CardioEnrichmentPatch.strict()).max(MAX_CARDIO).optional(),
    // Edit sets' precondition (gym.md workout-sessions): write-only, with `sets`
    ifSetsRev: z.int().min(0).optional(),
  }),
);

/** The known families, checked as the server checks them, plus any other family as an object. */
const KnownOrFutureEquipment = z.object(EquipmentProfile.shape).catchall(z.looseObject({}));

/** A cost without a currency is the server's 400 `currency_required`. */
const costNeedsCurrency = (v: { monthlyCost?: number | null; currency?: string | null }, ctx: z.RefinementCtx) => {
  if (v.monthlyCost != null && !v.currency) {
    ctx.addIssue({ code: 'custom', path: ['currency'], message: 'A monthly cost needs a currency' });
  }
};
const GymFields = GymInput.extend({ equipment: KnownOrFutureEquipment.default({}) }).strict();
/** Refined last: zod refuses `.omit()` on a refined object, so the update is built from the fields. */
const GymCreate = GymFields.superRefine(costNeedsCurrency);
/** An update carrying a cost carries its currency too (it can't see the row's current one). */
const GymUpdate = updateOf(GymFields).superRefine(costNeedsCurrency);

/**
 * Kept lifts (gym.md "Kept lifts"): the shared KeptLiftInput (a catalogue id, `addedAt` at most 24
 * hours ahead), strict, with the 24 hours checked against the app's clock too. Both fields are fixed
 * at create, so an update carries nothing; a removal is the outbox's delete op.
 */
const KEPT_AHEAD_MS = 24 * 60 * 60 * 1000;
const KeptLiftCreate = KeptLiftInput.strict().refine((v) => Date.parse(v.addedAt) <= now() + KEPT_AHEAD_MS, {
  message: 'Not in the future',
  path: ['addedAt'],
});
const KeptLiftUpdate = z.object({}).strict();
/**
 * Saved warm-ups (warmup-templates.md §1, #976): the shared WarmupTemplateInput (an external-load plan
 * lift, 1–2 rising sets of `{ pct, reps }`), strict. An update replaces `sets` whole and nothing else
 * (`exerciseId` is fixed at create).
 */
const WarmupTemplateCreate = WarmupTemplateInput.strict();
const WarmupTemplateUpdate = z.object({ sets: WarmupSets }).strict();

/**
 * Training plans (training-plans.md §2, §7, §7a). This phone starts a plan from a template, unedited,
 * builds and edits plans in its editor (#1002), and switches which one is active.
 * - A create is either a template's plan exactly as bundled (`source: 'template'`, a known
 *   `templateId`, the template's own name and content), or the user's own (`scratch` or `copy`,
 *   `templateId` null) under the whole-plan rules (`planIssues`). `revision` 1 stays on the local
 *   row; sync never sends it.
 * - An update is the shared PUT schema (`TrainingPlanPatch`), strict. The editor checks the merged
 *   plan with `TrainingPlanInput` before it enqueues (planEditor.ts); the server checks it again.
 */
const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const TrainingPlanTemplateCreate = TrainingPlanFieldsSchema.extend({ source: z.literal('template'), templateId: z.string(), revision: z.literal(1) })
  .strict()
  .superRefine((plan, ctx) => {
    const t = PLAN_TEMPLATES.find((x) => x.id === plan.templateId);
    if (!t) {
      ctx.addIssue({ code: 'custom', path: ['templateId'], message: 'Not a template' });
      return;
    }
    const p = t.plan;
    const unedited =
      plan.name === p.name &&
      plan.weeks === p.weeks &&
      sameJson(plan.days, p.days) &&
      sameJson(plan.weekdays ?? null, p.weekdays ?? null) &&
      sameJson(plan.lighterWeeks, p.lighterWeeks) &&
      sameJson(plan.weekSets, p.weekSets) &&
      (plan.lighterLoadPct ?? null) === (p.lighterLoadPct ?? null);
    if (!unedited) ctx.addIssue({ code: 'custom', path: ['days'], message: 'A template’s plan, unedited' });
    for (const issue of planIssues(plan)) ctx.addIssue({ code: 'custom', path: issue.path, message: issue.message });
  });
const TrainingPlanOwnCreate = TrainingPlanFieldsSchema.extend({ source: z.enum(['scratch', 'copy']), templateId: z.null(), revision: z.literal(1) })
  .strict()
  .superRefine((plan, ctx) => {
    for (const issue of planIssues(plan)) ctx.addIssue({ code: 'custom', path: issue.path, message: issue.message });
  });
const TrainingPlanCreate = z.union([TrainingPlanTemplateCreate, TrainingPlanOwnCreate]);
const TrainingPlanUpdate = TrainingPlanPatch.strict();
/**
 * Planned breaks (pauses.md §1): the shared shape and length rule; the date-relative rules (14 back,
 * 365 ahead, no overlap, 5 open) are pauses/data.ts's before enqueue, and the server's.
 */
const PauseCreate = PauseInput;
const PauseUpdate = PauseFields.omit({ clientId: true }).partial().strict();

export const INPUT_SCHEMAS: Record<PushEntity, { create: z.ZodType; update: z.ZodType }> = {
  meal_entries: { create: MealCreate, update: updateOf(MealCreate).extend({ correction: Correction.nullable().optional() }).strict() },
  weight_entries: { create: WeightCreate, update: updateOf(WeightCreate) },
  saved_meals: { create: SavedMealCreate, update: updateOf(SavedMealCreate) },
  day_offs: { create: DayOffCreate, update: updateOf(DayOffCreate) },
  gyms: { create: GymCreate, update: GymUpdate },
  workout_sessions: { create: WorkoutSessionCreateChecked, update: WorkoutSessionUpdate },
  check_ins: { create: CheckInCreate, update: updateOf(CheckInCreate) },
  daily_steps: { create: DailyStepsCreate, update: DailyStepsUpdate },
  water_entries: { create: WaterCreate, update: WaterUpdate },
  my_foods: { create: MyFoodCreate, update: MyFoodUpdate },
  activity_sessions: { create: ActivityCreate, update: ActivityUpdate },
  user_recipes: { create: UserRecipeCreate, update: UserRecipeUpdate },
  sleep_nights: { create: SleepNightCreate, update: SleepNightUpdate },
  body_measurements: { create: BodyCreate, update: BodyUpdate },
  kept_lifts: { create: KeptLiftCreate, update: KeptLiftUpdate },
  warmup_templates: { create: WarmupTemplateCreate, update: WarmupTemplateUpdate },
  training_plans: { create: TrainingPlanCreate, update: TrainingPlanUpdate },
  day_tags: { create: DayTagCreate, update: DayTagUpdate },
  pauses: { create: PauseCreate, update: PauseUpdate },
};

/** Registered by default for every entity (outbox.ts). Returns zod issues, or null when valid. */
export const validateInput: OutboxValidator = (entity, payload, op) => {
  const result = INPUT_SCHEMAS[entity][op].safeParse(payload);
  return result.success ? null : result.error.issues;
};
