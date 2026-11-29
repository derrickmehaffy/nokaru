import { z } from 'zod';

import { EquipmentProfile } from '../shared/gym';
import { WeeklyHours } from '../shared/schemas';
import { READ_SCOPE, TEXT_NOTE, num, userText, type Ctx } from './common';

const parsed = (schema: z.ZodType, value: unknown) => {
  if (value === null || value === undefined) return null;
  const result = schema.safeParse(value);
  return result.success ? result.data : null;
};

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
          // SEC-035: re-parsed on read; anything that isn't valid hours or equipment is dropped
          hours: parsed(WeeklyHours, g.hours),
          checkIn: typeof g.checkIn === 'string' && /^[a-z-]{1,20}$/.test(g.checkIn) ? g.checkIn : null,
          equipment: parsed(EquipmentProfile, g.equipment),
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
