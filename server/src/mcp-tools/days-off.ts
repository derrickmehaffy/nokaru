import { z } from 'zod';

import { ClientIdArg, LocalDateArg, ToolError, WRITE_SCOPE, type Ctx } from './common';

/** Days off (M7b): insert-only, through the tool's own writer (lib/mcp-write.ts). */
export const dayOffTools = () => [
  {
    name: 'mark_day_off',
    title: 'Mark a day off',
    description:
      'Marks one of the user’s own dates (`localDate`, YYYY-MM-DD) as a day off from tracking: at most 30 days back, never in the future. Insert-only: it never removes a day off, and a date that is already one is refused. The user can see and undo it in the app. Resending the same `clientId` returns the first result.',
    scope: WRITE_SCOPE,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    inputSchema: z.object({ clientId: ClientIdArg, localDate: LocalDateArg }),
    outputSchema: z.object({ documentId: z.string(), clientId: z.string(), date: z.string(), status: z.enum(['created', 'existing']) }),
    handler: async (args: { clientId: string; localDate: string }, ctx: Ctx) => {
      const write = ctx.write?.markDayOff;
      if (!write) throw new ToolError('Not allowed.', 'not_allowed');
      const done = await write({ clientId: args.clientId, localDate: args.localDate });
      return { documentId: done.documentId, clientId: done.clientId, date: done.localDate, status: done.status };
    },
  },
];
