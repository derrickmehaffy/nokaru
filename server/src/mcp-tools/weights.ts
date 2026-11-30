import { z } from 'zod';

import { emaTrend } from '../shared/trend';
import { LocalDateArg, NO_DIAGNOSIS, READ_SCOPE, daysBetween, round1, type Ctx } from './common';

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
      const points = rows.map((r) => ({ localDate: r.localDate as string, weightKg: Number(r.weightKg) }));
      const inRange = rows.filter((r) => (r.localDate as string) >= args.from);
      return {
        entries: inRange.map((r) => ({ date: r.localDate as string, weightKg: round1(Number(r.weightKg)), source: r.source as string })),
        trend: emaTrend(points)
          .filter((p) => p.localDate >= args.from)
          .map((p) => ({ date: p.localDate, trendKg: round1(p.trendKg) })),
      };
    },
  },
];
