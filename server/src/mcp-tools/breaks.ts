import { z } from 'zod';

import { localDateOf } from '../shared/dates';
import { pauseAddDays } from '../shared/pauses';
import { ClientIdArg, LocalDateArg, READ_SCOPE, ToolError, WRITE_SCOPE, userPrefs, type Ctx } from './common';

/**
 * Planned breaks on the connector (docs/contracts/mcp-plan-break.md, #981): the user's breaks, and
 * adding, ending or cancelling one. Days off area; `plan_break` behind BREAK_WRITES_LIVE.
 */

const PAUSE = 'api::pause.pause';
/** §2: the default range, and the most a call may ask for. */
const BACK_DAYS = 14;
const AHEAD_DAYS = 365;
const MAX_RANGE_DAYS = 400;
const span = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

export const breakTools = () => [
  {
    name: 'list_breaks',
    title: 'Planned breaks',
    description:
      'The user’s planned breaks (days they marked as a break: travel, illness, a holiday) touching `from`–`to` (default: 14 days back to a year ahead; at most 400 days). During a break Nokaru makes no suggestions. `open` means it ends today or later; `byClaude` means it was added through Claude and the user hasn’t changed it since. Use `id` with plan_break.',
    scope: READ_SCOPE,
    annotations: { readOnlyHint: true },
    inputSchema: z.object({ from: LocalDateArg.optional(), to: LocalDateArg.optional() }),
    outputSchema: z.object({
      breaks: z.array(z.object({ id: z.string(), fromDate: z.string(), toDate: z.string(), open: z.boolean(), byClaude: z.boolean() })),
    }),
    handler: async (args: { from?: string; to?: string }, ctx: Ctx) => {
      const { timezone } = await userPrefs(ctx);
      const today = localDateOf(new Date(), timezone);
      const from = args.from ?? pauseAddDays(today, -BACK_DAYS);
      const to = args.to ?? pauseAddDays(today, AHEAD_DAYS);
      if (span(from, to) < 0 || span(from, to) > MAX_RANGE_DAYS) throw new ToolError(`\`from\` must be on or before \`to\`, at most ${MAX_RANGE_DAYS} days apart.`);
      // The owned reader drops tombstones: live pauses only
      const rows = await ctx.read.listAll(PAUSE, { fields: ['fromDate', 'toDate', 'addedBy', 'lastEditedBy'], where: { fromDate: { $lte: to }, toDate: { $gte: from } }, orderBy: 'fromDate', max: 200 });
      return {
        breaks: rows.map((r) => ({
          id: String(r.documentId),
          fromDate: String(r.fromDate),
          toDate: String(r.toDate),
          open: String(r.toDate) >= today,
          byClaude: r.addedBy === 'mcp' && r.lastEditedBy === 'mcp',
        })),
      };
    },
  },
  {
    name: 'plan_break',
    title: 'Plan or change a break',
    description: [
      'Adds a planned break (`action: add`, `fromDate`, `toDate`, at most 28 days, starting at most 14 days back), ends one early (`end`, `id`, `onDate`, default today), or cancels one that hasn’t started (`cancel`, `id`). Use it when the user asks for a break; a break only pauses Nokaru’s suggestions and reminders.',
      'Past days can’t be changed here: a break ends today at the earliest, and a started one is ended, not cancelled.',
      'Ending or cancelling a break the user set answers `needs_confirmation` with `say` and a `confirmToken`, and changes nothing: read `say` to the user, then call again with the same arguments and the token only after their yes.',
      'The user can see and undo every change in the app.',
    ].join(' '),
    scope: WRITE_SCOPE,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    inputSchema: z
      .object({
        clientId: ClientIdArg,
        action: z.enum(['add', 'end', 'cancel']),
        id: z.string().max(64).optional(),
        fromDate: LocalDateArg.optional(),
        toDate: LocalDateArg.optional(),
        onDate: LocalDateArg.optional(),
        confirmToken: z.string().min(1).max(100).optional().describe('The token from a needs_confirmation answer, only after the user said yes.'),
      })
      .strict(),
    outputSchema: z.object({
      status: z.enum(['saved', 'existing', 'needs_confirmation']),
      say: z.string(),
      action: z.enum(['add', 'end', 'cancel']),
      id: z.string().optional(),
      fromDate: z.string().optional(),
      toDate: z.string().optional(),
      confirmToken: z.string().optional(),
      expiresAt: z.string().optional(),
    }),
    // §4: the audit row holds the tool and the action (and the pause as its entry), never a date
    audit: (args: Record<string, unknown>, data: Record<string, unknown>) => ({
      status: `${typeof args.action === 'string' ? args.action : 'break'}${data.status === 'needs_confirmation' ? '_ask' : ''}`.slice(0, 32),
      entryId: typeof data.id === 'string' ? data.id : typeof args.id === 'string' ? args.id : null,
    }),
    handler: async (args: Record<string, unknown>, ctx: Ctx) => {
      const write = ctx.write?.planBreak;
      if (!write) throw new ToolError('Days off changes are off. Turn them on in Nokaru › Settings › Claude access.', 'not_allowed');
      return write(args);
    },
  },
];
