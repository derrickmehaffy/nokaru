import { z } from 'zod';

import { EXERCISE_LIBRARY } from '../shared/gym';
import { localDateOf } from '../shared/dates';
import { REVIEW_TREND_LEAD_DAYS, monthReview, monthSpan, personalBests, shownDay, type PbSession } from '../shared/month-review';
import { emaTrend, isManualWeighIn } from '../shared/trend';
import { NO_DIAGNOSIS, READ_SCOPE, ToolError, granted, isExerciseSlug, round1, userPrefs, type Ctx } from './common';

const SESSION = 'api::workout-session.workout-session';
const ACTIVITY = 'api::activity-session.activity-session';
const WEIGHT = 'api::weight-entry.weight-entry';
/** Guards, not page sizes: every strength session up to the month's end (personal bests look back), and a month's activities and weigh-ins. */
const MAX_SESSIONS = 5000;
const MAX_ACTIVITIES = 1000;
const MAX_WEIGH_INS = 2000;

/** Library names by id (exercises, swaps and catalogue lifts): a lift's name, never user text. */
const NAMES: ReadonlyMap<string, string> = new Map(
  [
    ...(EXERCISE_LIBRARY.exercises as ReadonlyArray<{ id: string; name: string; swaps?: ReadonlyArray<{ id: string; name: string }> }>).flatMap((e) => [[e.id, e.name] as const, ...(e.swaps ?? []).map((s) => [s.id, s.name] as const)]),
    ...(EXERCISE_LIBRARY.catalog as ReadonlyArray<{ id: string; name: string }>).map((l) => [l.id, l.name] as const),
  ].reverse(),
);

const shiftDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : typeof v === 'string' ? v : undefined);
const previousMonth = (today: string) => {
  const [y, m] = today.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
};

/** Month in review on the connector (#961): the app's month card, from the same shared function. */
export const monthReviewTools = () => [
  {
    name: 'get_month_review',
    title: 'Month in review',
    description: `One month in review, as the app's month card shows it: the days with a workout or an activity (\`workoutDays\`), the personal bests (\`personalBests\`: how many, one per session and lift, and which lifts; \`name\` is the library's, null for a lift outside it) and the weight trend's change over the month in kg (\`trendChangeKg\`, negative is down; null with fewer than 3 weigh-ins in the month). \`month\` is "YYYY-MM", last month by default, never in the future. A part with nothing in it is null. Workouts and bests need Gym: read, the trend Weight: read; a part that's off is left out. It's a record, not a score: don't rank months or call one good or bad. ${NO_DIAGNOSIS}`,
    scope: READ_SCOPE,
    annotations: { readOnlyHint: true },
    inputSchema: z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'a month as YYYY-MM').optional() }),
    outputSchema: z.object({
      month: z.string(),
      units: z.enum(['imperial', 'metric']),
      workoutDays: z.number().nullable().optional(),
      personalBests: z
        .object({ count: z.number(), lifts: z.array(z.object({ exerciseId: z.string(), name: z.string().nullable() })) })
        .nullable()
        .optional(),
      trendChangeKg: z.number().nullable().optional(),
    }),
    handler: async (args: { month?: string }, ctx: Ctx) => {
      const { timezone, units } = await userPrefs(ctx);
      const today = localDateOf(new Date(), timezone);
      const month = args.month ?? previousMonth(today);
      if (month > today.slice(0, 7)) throw new ToolError(`That month is in the future in the user's time zone (this month is ${today.slice(0, 7)}).`);
      if (month < '2010-01') throw new ToolError('That month is before anything Nokaru keeps.');
      const { from, to } = monthSpan(month);
      // The start date is a filter only (the targets area); without it every day up to today counts
      const startDate = ((await granted(() => ctx.read.profile(['startDate']))) ?? null)?.startDate;
      const inRange = (d: string) => shownDay(d, today, typeof startDate === 'string' ? startDate : null) && d >= from && d <= to;

      const sessions = await granted(() =>
        ctx.read.listAll(SESSION, { fields: ['clientId', 'localDate', 'startedAt', 'sequenceNo', 'sets'], where: { localDate: { $lte: to } }, orderBy: 'startedAt', max: MAX_SESSIONS })
      );
      const activities = await granted(() => ctx.read.listAll(ACTIVITY, { fields: ['localDate'], where: { localDate: { $gte: from, $lte: to } }, max: MAX_ACTIVITIES }));
      const weighIns = await granted(() =>
        ctx.read.listAll(WEIGHT, { fields: ['localDate', 'measuredAt', 'weightKg', 'source'], where: { localDate: { $gte: shiftDays(from, -REVIEW_TREND_LEAD_DAYS), $lte: to } }, orderBy: 'measuredAt', max: MAX_WEIGH_INS })
      );
      if (sessions === undefined && weighIns === undefined) throw new ToolError('Not allowed.', 'not_allowed');

      // As the app: a strength session is one with sets; every session and activity marks its day
      const strength = (sessions ?? []).filter((s) => Array.isArray(s.sets) && s.sets.length > 0);
      const pbs = personalBests(strength.map((s) => ({ clientId: String(s.clientId), startedAt: iso(s.startedAt) ?? '', sequenceNo: Number(s.sequenceNo) || 0, sets: s.sets as PbSession['sets'] })));
      const dateOf = new Map(strength.map((s) => [String(s.clientId), String(s.localDate)]));
      const review = monthReview({
        month,
        moveDays: [...(sessions ?? []).map((s) => String(s.localDate)), ...(activities ?? []).map((a) => String(a.localDate))],
        bests: [...pbs].map(([clientId, ids]) => ({ localDate: dateOf.get(clientId) ?? '', exerciseIds: ids })),
        trend: emaTrend((weighIns ?? []).map((w) => ({ localDate: String(w.localDate), weightKg: Number(w.weightKg), measuredAt: iso(w.measuredAt), manual: isManualWeighIn(w.source as string) }))),
        inRange,
      });

      const out: Record<string, unknown> = { month, units };
      if (sessions !== undefined) {
        out.workoutDays = review.workoutDays;
        // Security on #1021: a stored id is free text, so only a slug is answered, and only a library
        // lift has a name (null otherwise); the count still counts every best
        out.personalBests = review.bests
          ? { count: review.bests.count, lifts: review.bests.exerciseIds.filter(isExerciseSlug).map((id) => ({ exerciseId: id, name: NAMES.get(id) ?? null })) }
          : null;
      }
      if (weighIns !== undefined) out.trendChangeKg = review.trendChangeKg === null ? null : round1(review.trendChangeKg);
      return out;
    },
  },
];
