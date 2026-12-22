import { z } from 'zod';

import { localDateOf } from '../shared/dates';
import { pausedOn } from '../shared/pauses';
import { LocalDateArg, NO_DIAGNOSIS, READ_SCOPE, TEXT_NOTE, daysBetween, granted, localTime, num, round1, userPrefs, userSetup, userText, type Ctx } from './common';
import { DAY_TAGS_NOTE, sortTags } from './day-tags';
import { SESSION_FIELDS, latestSessionFirst, repeatSources, sessionSummary, SessionSummary } from './workouts';

const MEAL = 'api::meal-entry.meal-entry';
const DAY_OFF = 'api::day-off.day-off';
const PAUSE = 'api::pause.pause';
const PAUSED_NOTE = 'Inside a planned break the user marked (pauses.md): Nokaru makes no suggestions then. Present only when true.';
const DAY_TAG = 'api::day-tag.day-tag';
const WEIGHT = 'api::weight-entry.weight-entry';
const SESSION = 'api::workout-session.workout-session';
const STEPS = 'api::daily-step.daily-step';
const MEAL_FIELDS = ['documentId', 'localDate', 'eatenAt', 'slot', 'description', 'calories', 'proteinG', 'source', 'estimateStatus'];

const Meal = z.object({
  /** The meal's id: what update_meal and delete_meal take (M7b). */
  documentId: z.string(),
  date: z.string(),
  time: z.string().nullable(),
  slot: z.string().nullable(),
  mealDescription: z.string().nullable(),
  calories: z.number().nullable(),
  proteinG: z.number().nullable(),
  source: z.string().nullable(),
  estimateStatus: z.string().nullable(),
});
/**
 * The user's targets. `proteinGoalG` and `proteinFloorG` name the two protein numbers (Claude Duet's
 * feedback: they were unlabelled). `proteinG` and `proteinDayG` are the same values under their old
 * names, kept until the next release so nothing that reads them breaks.
 */
const Targets = z.object({
  calories: z.number().describe('The daily calorie target (kcal).'),
  proteinGoalG: z.number().describe('The daily protein goal in grams: what to aim for each day. `remaining.proteinG` counts down from this.'),
  proteinFloorG: z.number().describe('The protein-day minimum in grams: a day at or above it counts as a "protein day". Lower than the goal.'),
  proteinG: z.number().describe('Deprecated: the same as `proteinGoalG`. Removed in the next release.'),
  proteinDayG: z.number().describe('Deprecated: the same as `proteinFloorG`. Removed in the next release.'),
  stepsTarget: z.number().nullable().describe('The daily step target, or null when none is set.'),
  goal: z.enum(['lose', 'maintain']).describe('The user’s goal: lose weight, or keep it steady (`maintain`).'),
  maintainWeightKg: z.number().nullable().describe('In maintain: the weight the user keeps steady around (kg); else null.'),
  maintainSince: z.string().nullable().describe('In maintain: since when (YYYY-MM-DD); else null.'),
  maintainBandKg: z.number().nullable().describe('In maintain: the steady band, plus or minus this many kg around `maintainWeightKg`; else null.'),
});

type GoalOut = { goal: 'lose' | 'maintain'; maintainWeightKg: number | null; maintainSince: string | null; maintainBandKg: number | null };
const targetsOut = (t: { calories: number; proteinG: number; proteinDayG: number; stepsTarget: number | null }, g: GoalOut) => ({
  ...g,
  calories: t.calories,
  proteinGoalG: t.proteinG,
  proteinFloorG: t.proteinDayG,
  proteinG: t.proteinG,
  proteinDayG: t.proteinDayG,
  stepsTarget: t.stepsTarget,
});

/**
 * The actual steps per day. Steps synced from Health Connect are hidden unless the user shared
 * Health Connect data with this connection (owned.ts applies it to every read), so a hidden day reads
 * as null, the same as a day with nothing logged. One live row per day; the newest wins if there are more
 * (read newest first, so a `max` cut drops the oldest).
 */
const STEPS_NOTE = 'Null when no steps are recorded for the day, or when they came from Health Connect and the user didn’t share Health Connect data with this connection.';
const stepsByDay = async (ctx: Ctx, where: Record<string, unknown>, max: number): Promise<Map<string, number>> => {
  // Newest first, and the first row per day wins: if the max ever cuts, it cuts the oldest
  const rows = await ctx.read.listAll(STEPS, { fields: ['localDate', 'steps', 'updatedAt'], where, orderBy: 'updatedAt', direction: 'desc', max });
  const out = new Map<string, number>();
  for (const r of rows) {
    const steps = num(r.steps);
    if (steps !== null && !out.has(r.localDate as string)) out.set(r.localDate as string, steps);
  }
  return out;
};

const mealOut = (r: Record<string, unknown>, tz: string) => ({
  documentId: r.documentId as string,
  date: r.localDate as string,
  time: localTime(r.eatenAt, tz),
  slot: (r.slot as string) ?? null,
  mealDescription: userText(r.description),
  calories: num(r.calories),
  proteinG: num(r.proteinG) === null ? null : round1(num(r.proteinG) as number),
  source: (r.source as string) ?? null,
  estimateStatus: (r.estimateStatus as string) ?? null,
});

const totals = (meals: Array<{ calories: number | null; proteinG: number | null }>) => ({
  calories: meals.reduce((s, m) => s + (m.calories ?? 0), 0),
  proteinG: round1(meals.reduce((s, m) => s + (m.proteinG ?? 0), 0)),
});

export const nutritionTools = () => [
  {
    name: 'get_today',
    title: 'Today so far',
    description: `Today in the user’s time zone: calories and protein eaten against their targets (protein against the daily goal, \`proteinGoalG\`), the meals logged, today’s actual steps against the step target, today’s weigh-in if any, today’s gym session if done, and whether today is a day off. A part the user hasn’t shared with this connection is left out. ${TEXT_NOTE} ${NO_DIAGNOSIS}`,
    scope: READ_SCOPE,
    annotations: { readOnlyHint: true },
    // Each part is its area's (mcp-write.md §2.4): absent when the grant lacks it, never empty
    outputSchema: z.object({
      date: z.string(),
      targets: Targets.optional(),
      eaten: z.object({ calories: z.number(), proteinG: z.number() }).optional(),
      remaining: z
        .object({ calories: z.number(), proteinG: z.number() })
        .describe('What is left of the calorie target and of the protein goal (`proteinGoalG`) today; negative when over.')
        .optional(),
      steps: z.object({ actual: z.number().nullable().describe(STEPS_NOTE), target: z.number().nullable().optional() }).optional(),
      meals: z.array(Meal).optional(),
      weight: z.object({ weightKg: z.number(), source: z.string() }).nullable().optional(),
      gymSession: SessionSummary.nullable().optional(),
      dayOff: z.boolean().optional(),
      paused: z.literal(true).describe(PAUSED_NOTE).optional(),
      dayTags: z.array(z.string()).describe(DAY_TAGS_NOTE).optional(),
    }),
    handler: async (_args: Record<string, unknown>, ctx: Ctx) => {
      const { timezone } = await userPrefs(ctx);
      const today = localDateOf(new Date(), timezone);
      const setup = await granted(() => userSetup(ctx));
      const meals = await granted(async () =>
        (await ctx.read.listAll(MEAL, { fields: MEAL_FIELDS, where: { localDate: today }, orderBy: 'eatenAt', max: 200 })).map((r) => mealOut(r, timezone))
      );
      const weights = await granted(() => ctx.read.list(WEIGHT, { fields: ['weightKg', 'source', 'measuredAt'], where: { localDate: today }, orderBy: 'measuredAt', direction: 'desc', limit: 1 }));
      const sessions = await granted(async () => (await ctx.read.listAll(SESSION, { fields: SESSION_FIELDS, where: { localDate: today }, orderBy: 'sequenceNo', direction: 'desc', max: 20 })).sort(latestSessionFirst));
      const off = await granted(() => ctx.read.list(DAY_OFF, { fields: ['localDate'], where: { localDate: today }, limit: 1 }));
      // pauses.md §4: a live planned break covering today, with days_off (the reader drops tombstones)
      const pause = await granted(() => ctx.read.list(PAUSE, { fields: ['fromDate', 'toDate'], where: { fromDate: { $lte: today }, toDate: { $gte: today } }, limit: 1 }));
      const steps = await granted(() => stepsByDay(ctx, { localDate: today }, 10));
      // day-tags.md §4: today's tags, filtered to the keys the grant reads (lib/owned.ts)
      const tags = await granted(() => ctx.read.listAll(DAY_TAG, { fields: ['tag'], where: { localDate: today }, max: 20 }));
      const out: Record<string, unknown> = { date: today };
      if (setup) out.targets = targetsOut(setup.targets, setup.goal);
      if (meals) {
        const eaten = totals(meals);
        out.eaten = eaten;
        if (setup) out.remaining = { calories: setup.targets.calories - eaten.calories, proteinG: round1(setup.targets.proteinG - eaten.proteinG) };
      }
      // The step target is the targets area's; the actual count is the steps area's
      if (steps) out.steps = setup ? { actual: steps.get(today) ?? null, target: setup.targets.stepsTarget } : { actual: steps.get(today) ?? null };
      if (meals) out.meals = meals;
      if (weights) {
        const w = weights.rows[0];
        out.weight = w ? { weightKg: round1(Number(w.weightKg)), source: w.source as string } : null;
      }
      if (sessions) out.gymSession = sessions[0] ? sessionSummary(sessions[0], await repeatSources(ctx, [sessions[0]])) : null;
      if (off) out.dayOff = off.rows.length > 0;
      if (pause && pause.rows.length > 0) out.paused = true;
      if (tags) out.dayTags = sortTags(tags.map((r) => r.tag as string));
      return out;
    },
  },
  {
    name: 'get_days',
    title: 'Daily summaries',
    description: `One summary per day from \`from\` to \`to\` (at most 31 days, user-local dates): calories and protein eaten, meals logged, whether the protein-day minimum (\`proteinFloorG\`) was reached, the actual steps (against \`stepsTarget\`), and day-off flags. ${NO_DIAGNOSIS}`,
    scope: READ_SCOPE,
    annotations: { readOnlyHint: true },
    inputSchema: z.object({ from: LocalDateArg, to: LocalDateArg }),
    // Per area, as get_today: a part the grant lacks is absent from every day
    outputSchema: z.object({
      targets: Targets.optional(),
      days: z.array(
        z.object({
          date: z.string(),
          calories: z.number().optional(),
          proteinG: z.number().optional(),
          mealsLogged: z.number().optional(),
          proteinDay: z.boolean().describe('Protein eaten reached the protein-day minimum (`proteinFloorG`).').optional(),
          steps: z.number().nullable().describe(STEPS_NOTE).optional(),
          dayOff: z.boolean().optional(),
          paused: z.literal(true).describe(PAUSED_NOTE).optional(),
        })
      ),
    }),
    handler: async (args: { from: string; to: string }, ctx: Ctx) => {
      const dates = daysBetween(args.from, args.to);
      const setup = await granted(() => userSetup(ctx));
      const where = { localDate: { $gte: args.from, $lte: args.to } };
      const meals = await granted(() => ctx.read.listAll(MEAL, { fields: ['localDate', 'calories', 'proteinG'], where, max: 31 * 60 }));
      const offRows = await granted(() => ctx.read.listAll(DAY_OFF, { fields: ['localDate'], where, max: 31 }));
      const offs = offRows ? new Set(offRows.map((r) => r.localDate as string)) : undefined;
      // pauses.md §4: the live planned breaks touching the range (at most 31 days: a few rows)
      const pauses = await granted(() => ctx.read.listAll(PAUSE, { fields: ['fromDate', 'toDate'], where: { fromDate: { $lte: args.to }, toDate: { $gte: args.from } }, max: 40 }));
      const pauseRows = pauses?.map((r) => ({ fromDate: String(r.fromDate), toDate: String(r.toDate) }));
      const steps = await granted(() => stepsByDay(ctx, where, 31 * 3));
      const days = dates.map((date) => {
        const day: Record<string, unknown> = { date };
        if (meals) {
          const mine = meals.filter((m) => m.localDate === date).map((m) => ({ calories: num(m.calories), proteinG: num(m.proteinG) }));
          const t = totals(mine);
          Object.assign(day, { calories: t.calories, proteinG: t.proteinG, mealsLogged: mine.length });
          if (setup) day.proteinDay = t.proteinG >= setup.targets.proteinDayG;
        }
        if (steps) day.steps = steps.get(date) ?? null;
        if (offs) day.dayOff = offs.has(date);
        if (pauseRows && pausedOn(pauseRows, date)) day.paused = true;
        return day;
      });
      return setup ? { targets: targetsOut(setup.targets, setup.goal), days } : { days };
    },
  },
  {
    name: 'list_meals',
    title: 'Meals',
    description: `The meals logged from \`from\` to \`to\` (at most 31 days, user-local dates), oldest first, 50 per page; pass \`cursor\` from the previous page to continue. ${TEXT_NOTE} ${NO_DIAGNOSIS}`,
    scope: READ_SCOPE,
    annotations: { readOnlyHint: true },
    inputSchema: z.object({ from: LocalDateArg, to: LocalDateArg, cursor: z.string().max(1024).optional() }),
    outputSchema: z.object({ meals: z.array(Meal), nextCursor: z.string().nullable() }),
    handler: async (args: { from: string; to: string; cursor?: string }, ctx: Ctx) => {
      daysBetween(args.from, args.to);
      const { timezone } = await userPrefs(ctx);
      const after = args.cursor ? (ctx.position(args.cursor) as { value: unknown; id: number }) : null;
      const page = await ctx.read.list(MEAL, { fields: MEAL_FIELDS, where: { localDate: { $gte: args.from, $lte: args.to } }, orderBy: 'eatenAt', limit: 50, after });
      return { meals: page.rows.map((r) => mealOut(r, timezone)), nextCursor: page.next ? ctx.cursor(page.next) : null };
    },
  },
  {
    name: 'get_targets',
    title: 'Daily targets',
    description: 'The user’s daily targets: calories, the daily protein goal (`proteinGoalG`), the protein-day minimum (`proteinFloorG`), and steps, plus their units and time zone.',
    scope: READ_SCOPE,
    annotations: { readOnlyHint: true },
    outputSchema: z.object({ targets: Targets, units: z.enum(['imperial', 'metric']), showBothUnits: z.boolean(), timezone: z.string() }),
    handler: async (_args: Record<string, unknown>, ctx: Ctx) => {
      const setup = await userSetup(ctx);
      return { targets: targetsOut(setup.targets, setup.goal), units: setup.units, showBothUnits: setup.showBothUnits, timezone: setup.timezone };
    },
  },
];
