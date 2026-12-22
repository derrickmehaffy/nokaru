import { z } from 'zod';

import { EquipmentProfile, catalogEntry } from '../shared/gym';
import { MAX_KEPT_LIFTS, SETUP_NOTE_MAX, SetupNotes } from '../shared/schemas';
import { WeeklyHours } from '../shared/schemas';
import { PUSHUP_RUNGS } from '../shared/schemas';
import { READ_SCOPE, TEXT_NOTE, ToolError, WRITE_SCOPE, num, userText, type Ctx } from './common';
import { activePlanOf, dayLifts, planPositionOf } from './plans';

/** training-plans.md §8: the active plan as get_gym shows it. Names are user text; lifts are library ids. */
const ActivePlan = z
  .object({
    userPlanName: z.string().nullable(),
    week: z.number(),
    weeks: z.number(),
    beyondPlan: z.boolean(),
    nextDay: z.object({
      userDayName: z.string().nullable(),
      lifts: z.array(z.object({ exercise: z.string(), sets: z.number(), optionalSets: z.number(), repMin: z.number(), repMax: z.number(), group: z.int().min(1).max(7).nullable().describe('Lifts with the same number are done as a superset (alternating rounds); null when not grouped.') })),
    }),
  })
  .nullable();

const parsed = (schema: z.ZodType, value: unknown) => {
  if (value === null || value === undefined) return null;
  const result = schema.safeParse(value);
  return result.success ? result.data : null;
};

const GYM = 'api::gym.gym';
const KEPT = 'api::kept-lift.kept-lift';

/** The rung tools' answer (profile.md `pushupRung`): the surface, or null when not chosen (step 1). */
const RungAnswer = z.object({ rung: z.enum(PUSHUP_RUNGS).nullable(), step: z.number().int().min(1).max(PUSHUP_RUNGS.length), of: z.literal(PUSHUP_RUNGS.length) });
const rungOf = (value: unknown) => {
  const known = z.enum(PUSHUP_RUNGS).safeParse(value);
  return known.success ? { rung: known.data, step: PUSHUP_RUNGS.indexOf(known.data) + 1, of: PUSHUP_RUNGS.length } : { rung: null, step: 1, of: PUSHUP_RUNGS.length };
};
const LADDER = PUSHUP_RUNGS.join(' → ');

/** gym.md "Setup notes": re-parsed on read (anything invalid drops the map), each note labelled as user text. */
const setupNotesOut = (value: unknown): Record<string, string> => {
  const notes = parsed(SetupNotes, value) as Record<string, string> | null;
  return Object.fromEntries(Object.entries(notes ?? {}).flatMap(([id, note]) => {
    const text = userText(note, SETUP_NOTE_MAX);
    return text === null ? [] : [[id, text]];
  }));
};

export const gymTools = () => [
  {
    name: 'get_gym',
    title: 'Default gym',
    description: `The user’s default gym only: its name, opening hours, check-in method and equipment, and the lifts the user keeps adding to their sessions (\`keptLifts\`, read-only). \`activePlan\` is the user’s own training plan when one is active (null runs Nokaru’s built-in plan): its week and the next day’s lifts; \`userPlanName\` and \`userDayName\` are names the user typed. Set \`includeDetails\` to true only when the user asks about their membership or where the gym is: it adds the location, plan, cost and renewal date. ${TEXT_NOTE}`,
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
          setupNotes: z.record(z.string(), z.string()).describe('gym.md "Setup notes": per lift id, how the user sets up that machine here. User text.'),
          details: z
            .object({ location: z.string().nullable(), planName: z.string().nullable(), monthlyCost: z.number().nullable(), currency: z.string().nullable(), renewalDate: z.string().nullable() })
            .optional(),
        })
        .nullable(),
      /** gym.md "Kept lifts": live rows, oldest first, named from the library; never user text. */
      keptLifts: z.array(z.object({ exerciseId: z.string(), name: z.string() })),
      activePlan: ActivePlan,
    }),
    handler: async (args: { includeDetails?: boolean }, ctx: Ctx) => {
      // gym.md "Kept lifts": read-only here; an id no longer in the catalogue is left out
      const kept = await ctx.read.list(KEPT, { fields: ['exerciseId', 'addedAt'], orderBy: 'addedAt', limit: MAX_KEPT_LIFTS });
      const keptLifts = kept.rows.flatMap((r) => {
        // A plain shape: the generated type is `never` while the catalogue is empty
        const entry = (typeof r.exerciseId === 'string' ? catalogEntry(r.exerciseId) : null) as { id: string; name: string } | null;
        return entry ? [{ exerciseId: entry.id, name: entry.name }] : [];
      });
      // training-plans.md §8: read-only, re-parsed; a lift's note is never read
      const plan = await activePlanOf(ctx);
      let activePlan: z.infer<typeof ActivePlan> = null;
      if (plan) {
        const at = await planPositionOf(ctx, plan);
        activePlan = { userPlanName: plan.userPlanName, week: at.week, weeks: plan.weeks, beyondPlan: at.beyondPlan, nextDay: { userDayName: userText(at.day.name, 40), lifts: dayLifts(plan, at.day, at.week) } };
      }
      const fields = ['name', 'hours', 'checkIn', 'equipment', 'notes', 'holidayNotes', 'setupNotes', ...(args.includeDetails ? ['location', 'planName', 'monthlyCost', 'currency', 'renewalDate'] : [])];
      const page = await ctx.read.list(GYM, { fields, where: { isDefault: true }, limit: 1 });
      const g = page.rows[0];
      if (!g) return { gym: null, keptLifts, activePlan };
      return {
        gym: {
          gymName: userText(g.name, 100),
          // SEC-035: re-parsed on read; anything that isn't valid hours or equipment is dropped
          hours: parsed(WeeklyHours, g.hours),
          checkIn: typeof g.checkIn === 'string' && /^[a-z-]{1,20}$/.test(g.checkIn) ? g.checkIn : null,
          equipment: parsed(EquipmentProfile, g.equipment),
          userNote: userText(g.notes),
          holidayNote: userText(g.holidayNotes),
          setupNotes: setupNotesOut(g.setupNotes),
          ...(args.includeDetails
            ? { details: { location: userText(g.location, 200), planName: userText(g.planName, 100), monthlyCost: num(g.monthlyCost), currency: (g.currency as string) ?? null, renewalDate: (g.renewalDate as string) ?? null } }
            : {}),
        },
        keptLifts,
        activePlan,
      };
    },
  },
  {
    name: 'set_setup_note',
    title: 'Set a lift’s setup note',
    description: `Sets how the user sets up one lift’s machine at their default gym (\`note\`, one line of at most ${SETUP_NOTE_MAX} characters, such as "Seat 4, pin 7"), or clears it (\`note\`: null). \`exerciseId\` is a library lift id, as in \`get_gym\` or a workout. Only when the user asks for it. The app shows it was changed by Claude, and the user can undo it there. The same note again changes nothing.`,
    scope: WRITE_SCOPE,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    inputSchema: z.object({ exerciseId: z.string().max(64), note: z.string().max(200).nullable() }),
    outputSchema: z.object({ exerciseId: z.string(), note: z.string().nullable(), status: z.enum(['updated', 'unchanged']) }),
    handler: async (args: { exerciseId: string; note: string | null }, ctx: Ctx) => {
      const write = ctx.write?.setSetupNote;
      if (!write) throw new ToolError('Not allowed.', 'not_allowed');
      return write({ exerciseId: args.exerciseId, note: args.note });
    },
  },
  {
    // profile.md `pushupRung`: the main connector only (never the gym voice one)
    name: 'get_pushup_rung',
    title: 'Push-up surface',
    description: `The surface the user does their incline push-ups on, on the desk break’s six-step ladder (${LADDER}, easiest first): \`rung\`, its \`step\` and \`of\` (6). \`rung\` is null when the user hasn’t chosen one yet; the app then starts at the wall (step 1).`,
    scope: READ_SCOPE,
    annotations: { readOnlyHint: true },
    inputSchema: z.object({}),
    outputSchema: RungAnswer,
    handler: async (_args: Record<string, never>, ctx: Ctx) => {
      const p = await ctx.read.profile(['pushupRung']);
      return rungOf(p?.pushupRung);
    },
  },
  {
    name: 'set_pushup_rung',
    title: 'Change the push-up surface',
    description: `Changes the surface the user does their incline push-ups on (\`rung\`: one of ${PUSHUP_RUNGS.join(', ')}, easiest first). Only when the user asks for it: it sets exactly that surface, whatever their last answer was. The app shows it was changed by Claude, and the user can undo it there. The same surface again changes nothing.`,
    scope: WRITE_SCOPE,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    inputSchema: z.object({ rung: z.enum(PUSHUP_RUNGS) }),
    outputSchema: RungAnswer.extend({ status: z.enum(['updated', 'unchanged']) }),
    handler: async (args: { rung: string }, ctx: Ctx) => {
      const write = ctx.write?.setPushupRung;
      if (!write) throw new ToolError('Not allowed.', 'not_allowed');
      const done = await write({ rung: args.rung });
      return { rung: done.rung, step: done.step, of: done.of, status: done.status ?? 'updated' };
    },
  },
];
