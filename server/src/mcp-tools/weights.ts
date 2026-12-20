import { z } from 'zod';

import { MAINTAIN_CONSTANTS } from '../shared/checkin/constants';
import { emaTrend, isManualWeighIn } from '../shared/trend';
import { ClientIdArg, LocalDateArg, NO_DIAGNOSIS, READ_SCOPE, ToolError, WRITE_SCOPE, daysBetween, granted, round1, type Ctx } from './common';

const WEIGHT = 'api::weight-entry.weight-entry';
/** Weigh-ins before `from` that seed the trend, so it matches the app's at `from`. */
const SEED_DAYS = 120;

export const weightTools = () => [
  {
    name: 'get_weights',
    title: 'Weigh-ins and trend',
    description: `Weigh-ins from \`from\` to \`to\` (at most 31 days, user-local dates) and the smoothed weight trend the app shows, in kg. Health Connect weigh-ins appear only if the user chose to share them. ${NO_DIAGNOSIS}`,
    scope: READ_SCOPE,
    annotations: { readOnlyHint: true },
    inputSchema: z.object({ from: LocalDateArg, to: LocalDateArg }),
    outputSchema: z.object({
      entries: z.array(z.object({ date: z.string(), weightKg: z.number(), source: z.string() })),
      trend: z.array(z.object({ date: z.string(), trendKg: z.number() })),
      /** maintenance.md §4: in maintain, the steady band in kg; absent otherwise. */
      steadyBand: z.object({ lowKg: z.number(), highKg: z.number() }).optional(),
    }),
    handler: async (args: { from: string; to: string }, ctx: Ctx) => {
      daysBetween(args.from, args.to);
      const seedFrom = new Date(Date.parse(`${args.from}T00:00:00Z`) - SEED_DAYS * 86_400_000).toISOString().slice(0, 10);
      const rows = await ctx.read.listAll(WEIGHT, {
        fields: ['localDate', 'measuredAt', 'weightKg', 'source'],
        where: { localDate: { $gte: seedFrom, $lte: args.to } },
        orderBy: 'measuredAt',
        max: 2000,
      });
      // weight-trend.md A2: the day's pick, as in the app (manual beats an import, then the earliest)
      const points = rows.map((r) => ({
        localDate: r.localDate as string,
        weightKg: Number(r.weightKg),
        measuredAt: r.measuredAt instanceof Date ? r.measuredAt.toISOString() : (r.measuredAt as string | undefined),
        manual: isManualWeighIn(r.source as string),
      }));
      const inRange = rows.filter((r) => (r.localDate as string) >= args.from);
      // maintenance.md §4: the band, only in maintain and only when the profile's goal is readable
      const goal = await granted(() => ctx.read.profile(['goal', 'maintainWeightKg']));
      const centre = goal?.goal === 'maintain' ? Number(goal.maintainWeightKg) : NaN;
      const steadyBand = Number.isFinite(centre) ? { lowKg: round1(centre - MAINTAIN_CONSTANTS.bandKg), highKg: round1(centre + MAINTAIN_CONSTANTS.bandKg) } : undefined;
      return {
        ...(steadyBand ? { steadyBand } : {}),
        entries: inRange.map((r) => ({ date: r.localDate as string, weightKg: round1(Number(r.weightKg)), source: r.source as string })),
        trend: emaTrend(points)
          .filter((p) => p.localDate >= args.from)
          .map((p) => ({ date: p.localDate, trendKg: round1(p.trendKg) })),
      };
    },
  },
  {
    name: 'log_weight',
    title: 'Log a weigh-in',
    description:
      'Adds a weigh-in, in kg (convert pounds first: 1 lb = 0.45359237 kg). `localDate` is the user’s own date, today by default; at most 30 days back, never in the future. Insert-only: it never changes or deletes a weigh-in, and it refuses a date that already has one (Nokaru shows one per day). The user can see and undo it in the app. Resending the same `clientId` returns the first result.',
    scope: WRITE_SCOPE,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    inputSchema: z.object({ clientId: ClientIdArg, kg: z.number().describe('The weight in kg.'), localDate: LocalDateArg.optional() }),
    outputSchema: z.object({ documentId: z.string(), clientId: z.string(), date: z.string(), status: z.enum(['created', 'existing']) }),
    handler: async (args: { clientId: string; kg: number; localDate?: string }, ctx: Ctx) => {
      const write = ctx.write?.logWeight;
      if (!write) throw new ToolError('Not allowed.', 'not_allowed');
      const done = await write({ clientId: args.clientId, kg: args.kg, localDate: args.localDate });
      return { documentId: done.documentId, clientId: done.clientId, date: done.localDate, status: done.status };
    },
  },
];
