import { z } from 'zod';

import { READ_SCOPE, TEXT_NOTE, num, userText, type Ctx } from './common';

const GYM = 'api::gym.gym';

export const gymTools = () => [
  {
    name: 'get_gym',
    title: 'Default gym',
    description: `The user’s default gym only: its name, opening hours, check-in method and equipment. Set \`includeDetails\` to true only when the user asks about their membership or where the gym is: it adds the location, plan, cost and renewal date. ${TEXT_NOTE}`,
    scope: READ_SCOPE,
    annotations: { readOnlyHint: true },
    inputSchema: z.object({ includeDetails: z.boolean().optional() }),
    outputSchema: z.object({
      gym: z
        .object({
          gymName: z.string().nullable(),
          hours: z.unknown(),
          checkIn: z.string().nullable(),
          equipment: z.unknown(),
          userNote: z.string().nullable(),
          holidayNote: z.string().nullable(),
          details: z
            .object({ location: z.string().nullable(), planName: z.string().nullable(), monthlyCost: z.number().nullable(), currency: z.string().nullable(), renewalDate: z.string().nullable() })
            .optional(),
        })
        .nullable(),
    }),
    handler: async (args: { includeDetails?: boolean }, ctx: Ctx) => {
      const fields = ['name', 'hours', 'checkIn', 'equipment', 'notes', 'holidayNotes', ...(args.includeDetails ? ['location', 'planName', 'monthlyCost', 'currency', 'renewalDate'] : [])];
      const page = await ctx.read.list(GYM, { fields, where: { isDefault: true }, limit: 1 });
      const g = page.rows[0];
      if (!g) return { gym: null };
      return {
        gym: {
          gymName: userText(g.name, 100),
          hours: g.hours ?? null,
          checkIn: (g.checkIn as string) ?? null,
          equipment: g.equipment ?? null,
          userNote: userText(g.notes),
          holidayNote: userText(g.holidayNotes),
          ...(args.includeDetails
            ? { details: { location: userText(g.location, 200), planName: userText(g.planName, 100), monthlyCost: num(g.monthlyCost), currency: (g.currency as string) ?? null, renewalDate: (g.renewalDate as string) ?? null } }
            : {}),
        },
      };
    },
  },
];
