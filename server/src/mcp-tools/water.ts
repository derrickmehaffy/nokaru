import { z } from 'zod';

import { ClientIdArg, LocalDateArg, ToolError, WRITE_SCOPE, READ_SCOPE, daysBetween, granted, localTime, round1, userPrefs, type Ctx } from './common';

const WATER = 'api::water-entry.water-entry';
/** Every drink of the longest range: 31 days at the app's 100 a day. */
const MAX_ROWS = 31 * 100;
/** 1 US fluid ounce in ml, for the descriptions (the server stores ml only: water.md). */
const FL_OZ_ML = 29.5735;

/** Water (food-ideas.md, MCP parity): read the drinks, and log one. Insert-only, as weigh-ins. */
export const waterTools = () => [
  {
    name: 'list_water',
    title: 'Water',
    description: `The water the user logged from \`from\` to \`to\` (at most 31 days, user-local dates): each drink in ml with its local time, and each day's total. \`goalMl\` is the daily goal the user saved, or null when they haven't (the app then uses its own, 64 fl oz by default); it's present only when the user shares their targets. \`units\` is how the user likes amounts shown (imperial: fl oz, 1 fl oz = ${FL_OZ_ML} ml).`,
    scope: READ_SCOPE,
    annotations: { readOnlyHint: true },
    inputSchema: z.object({ from: LocalDateArg, to: LocalDateArg }),
    outputSchema: z.object({
      units: z.enum(['imperial', 'metric']),
      showBothUnits: z.boolean(),
      goalMl: z.number().nullable().optional(),
      days: z.array(z.object({ date: z.string(), totalMl: z.number(), drinks: z.number() })),
      entries: z.array(z.object({ date: z.string(), time: z.string().nullable(), amountMl: z.number() })),
    }),
    handler: async (args: { from: string; to: string }, ctx: Ctx) => {
      const dates = daysBetween(args.from, args.to);
      const { timezone, units, showBothUnits } = await userPrefs(ctx);
      const rows = await ctx.read.listAll(WATER, {
        fields: ['localDate', 'loggedAt', 'amountMl'],
        where: { localDate: { $gte: args.from, $lte: args.to } },
        orderBy: 'loggedAt',
        max: MAX_ROWS,
      });
      const entries = rows.map((r) => ({ date: r.localDate as string, time: localTime(r.loggedAt, timezone), amountMl: round1(Number(r.amountMl)) }));
      const days = dates.map((date) => {
        const that = entries.filter((e) => e.date === date);
        return { date, totalMl: round1(that.reduce((sum, e) => sum + e.amountMl, 0)), drinks: that.length };
      });
      // The goal is a profile setting, so the targets area: left out (absent) without it
      const profile = await granted(() => ctx.read.profile(['waterGoalMl']));
      const goal = profile === undefined ? undefined : profile?.waterGoalMl === null || profile?.waterGoalMl === undefined ? null : Number(profile.waterGoalMl);
      return { units, showBothUnits, ...(goal === undefined ? {} : { goalMl: goal }), days, entries };
    },
  },
  {
    name: 'log_water',
    title: 'Log water',
    description: `Adds one drink of water, in ml (convert first: 1 US fl oz = ${FL_OZ_ML} ml; a cup is 8 fl oz). Above 0, at most 5000, at most one decimal. \`localDate\` is the user’s own date, today by default; at most 30 days back, never in the future. Confirm the amount with the user before calling. Insert-only: it never changes or deletes a drink. At most 100 drinks a day. The user can see and undo it in the app. Resending the same \`clientId\` returns the first result.`,
    scope: WRITE_SCOPE,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    inputSchema: z.object({ clientId: ClientIdArg, amountMl: z.number().describe('The amount drunk, in ml.'), localDate: LocalDateArg.optional() }),
    outputSchema: z.object({ documentId: z.string(), clientId: z.string(), date: z.string(), status: z.enum(['created', 'existing']), amountMl: z.number().nullable() }),
    handler: async (args: { clientId: string; amountMl: number; localDate?: string }, ctx: Ctx) => {
      const write = ctx.write?.logWater;
      if (!write) throw new ToolError('Not allowed.', 'not_allowed');
      const done = await write({ clientId: args.clientId, amountMl: args.amountMl, localDate: args.localDate });
      return { documentId: done.documentId, clientId: done.clientId, date: done.localDate, status: done.status as 'created' | 'existing', amountMl: done.amountMl };
    },
  },
];
