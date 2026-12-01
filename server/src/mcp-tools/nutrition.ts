import { z } from 'zod';

import { localDateOf } from '../shared/dates';
import { LocalDateArg, NO_DIAGNOSIS, READ_SCOPE, TEXT_NOTE, daysBetween, localTime, num, round1, userSetup, userText, type Ctx } from './common';
import { sessionSummary, SessionSummary } from './workouts';

const MEAL = 'api::meal-entry.meal-entry';
const DAY_OFF = 'api::day-off.day-off';
const WEIGHT = 'api::weight-entry.weight-entry';
const SESSION = 'api::workout-session.workout-session';
const STEPS = 'api::daily-step.daily-step';
const MEAL_FIELDS = ['localDate', 'eatenAt', 'slot', 'description', 'calories', 'proteinG', 'source', 'estimateStatus'];

const Meal = z.object({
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
});

const targetsOut = (t: { calories: number; proteinG: number; proteinDayG: number; stepsTarget: number | null }) => ({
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
    description: `Today in the user’s time zone: calories and protein eaten against their targets (protein against the daily goal, \`proteinGoalG\`), the meals logged, today’s actual steps against the step target, today’s weigh-in if any, today’s gym session if done, and whether today is a day off. ${TEXT_NOTE} ${NO_DIAGNOSIS}`,
    scope: READ_SCOPE,
    annotations: { readOnlyHint: true },
    outputSchema: z.object({
      date: z.string(),
      targets: Targets,
      eaten: z.object({ calories: z.number(), proteinG: z.number() }),
      remaining: z
        .object({ calories: z.number(), proteinG: z.number() })
        .describe('What is left of the calorie target and of the protein goal (`proteinGoalG`) today; negative when over.'),
      steps: z.object({ actual: z.number().nullable().describe(STEPS_NOTE), target: z.number().nullable() }),
      meals: z.array(Meal),
      weight: z.object({ weightKg: z.number(), source: z.string() }).nullable(),
      gymSession: SessionSummary.nullable(),
      dayOff: z.boolean(),
    }),
    handler: async (_args: Record<string, unknown>, ctx: Ctx) => {
      const setup = await userSetup(ctx);
      const today = localDateOf(new Date(), setup.timezone);
      const meals = (await ctx.read.listAll(MEAL, { fields: MEAL_FIELDS, where: { localDate: today }, orderBy: 'eatenAt', max: 200 })).map((r) => mealOut(r, setup.timezone));
      const weights = await ctx.read.list(WEIGHT, { fields: ['weightKg', 'source', 'measuredAt'], where: { localDate: today }, orderBy: 'measuredAt', direction: 'desc', limit: 1 });
      const sessions = await ctx.read.list(SESSION, { fields: ['localDate', 'sequenceNo', 'planWeek', 'sets', 'cardio', 'notes'], where: { localDate: today }, orderBy: 'sequenceNo', direction: 'desc', limit: 1 });
      const off = await ctx.read.list(DAY_OFF, { fields: ['localDate'], where: { localDate: today }, limit: 1 });
      const steps = await stepsByDay(ctx, { localDate: today }, 10);
      const eaten = totals(meals);
      const w = weights.rows[0];
      return {
        date: today,
        targets: targetsOut(setup.targets),
        eaten,
        remaining: { calories: setup.targets.calories - eaten.calories, proteinG: round1(setup.targets.proteinG - eaten.proteinG) },
        steps: { actual: steps.get(today) ?? null, target: setup.targets.stepsTarget },
        meals,
        weight: w ? { weightKg: round1(Number(w.weightKg)), source: w.source as string } : null,
        gymSession: sessions.rows[0] ? sessionSummary(sessions.rows[0]) : null,
        dayOff: off.rows.length > 0,
      };
    },
  },
  {
    name: 'get_days',
    title: 'Daily summaries',
    description: `One summary per day from \`from\` to \`to\` (at most 31 days, user-local dates): calories and protein eaten, meals logged, whether the protein-day minimum (\`proteinFloorG\`) was reached, the actual steps (against \`stepsTarget\`), and day-off flags. ${NO_DIAGNOSIS}`,
    scope: READ_SCOPE,
    annotations: { readOnlyHint: true },
    inputSchema: z.object({ from: LocalDateArg, to: LocalDateArg }),
    outputSchema: z.object({
      targets: Targets,
      days: z.array(
        z.object({
          date: z.string(),
          calories: z.number(),
          proteinG: z.number(),
          mealsLogged: z.number(),
          proteinDay: z.boolean().describe('Protein eaten reached the protein-day minimum (`proteinFloorG`).'),
          steps: z.number().nullable().describe(STEPS_NOTE),
          dayOff: z.boolean(),
        })
      ),
    }),
    handler: async (args: { from: string; to: string }, ctx: Ctx) => {
      const dates = daysBetween(args.from, args.to);
      const setup = await userSetup(ctx);
      const where = { localDate: { $gte: args.from, $lte: args.to } };
      const meals = await ctx.read.listAll(MEAL, { fields: ['localDate', 'calories', 'proteinG'], where, max: 31 * 60 });
      const offs = new Set((await ctx.read.listAll(DAY_OFF, { fields: ['localDate'], where, max: 31 })).map((r) => r.localDate as string));
      const steps = await stepsByDay(ctx, where, 31 * 3);
      const days = dates.map((date) => {
        const mine = meals.filter((m) => m.localDate === date).map((m) => ({ calories: num(m.calories), proteinG: num(m.proteinG) }));
        const t = totals(mine);
        return { date, calories: t.calories, proteinG: t.proteinG, mealsLogged: mine.length, proteinDay: t.proteinG >= setup.targets.proteinDayG, steps: steps.get(date) ?? null, dayOff: offs.has(date) };
      });
      return { targets: targetsOut(setup.targets), days };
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
      const setup = await userSetup(ctx);
      const after = args.cursor ? (ctx.position(args.cursor) as { value: unknown; id: number }) : null;
      const page = await ctx.read.list(MEAL, { fields: MEAL_FIELDS, where: { localDate: { $gte: args.from, $lte: args.to } }, orderBy: 'eatenAt', limit: 50, after });
      return { meals: page.rows.map((r) => mealOut(r, setup.timezone)), nextCursor: page.next ? ctx.cursor(page.next) : null };
    },
  },
  {
    name: 'get_targets',
    title: 'Daily targets',
    description: 'The user’s daily targets: calories, the daily protein goal (`proteinGoalG`), the protein-day minimum (`proteinFloorG`), and steps, plus their units and time zone.',
    scope: READ_SCOPE,
    annotations: { readOnlyHint: true },
    outputSchema: z.object({ targets: Targets, units: z.enum(['imperial', 'metric']), timezone: z.string() }),
    handler: async (_args: Record<string, unknown>, ctx: Ctx) => {
      const setup = await userSetup(ctx);
      return { targets: targetsOut(setup.targets), units: setup.units, timezone: setup.timezone };
    },
  },
];
