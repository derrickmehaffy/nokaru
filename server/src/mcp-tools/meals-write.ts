import type { MealAnswer } from '../lib/owned';
import { z } from 'zod';

import { ClientIdArg, LocalDateArg, TEXT_NOTE, ToolError, WRITE_SCOPE, type Ctx } from './common';

const SLOT = z.enum(['breakfast', 'lunch', 'dinner', 'snack']);
const MealOut = z.object({
  documentId: z.string(),
  clientId: z.string(),
  date: z.string(),
  status: z.enum(['created', 'existing', 'updated', 'deleted']),
  calories: z.number().nullable().optional(),
  proteinG: z.number().nullable().optional(),
  estimateStatus: z.string().nullable().optional(),
  /**
   * food-memory.md §6: the rows (1-based, in the meal's items) that used the user's own numbers
   * instead of a fresh estimate: where from (My foods, a hand edit, a label, a usual, a "Fix this")
   * and the source's date. Never another meal's text.
   */
  yourNumbers: z.array(z.object({ item: z.int().min(1), from: z.enum(['food', 'edit', 'label', 'usual', 'fix']), date: z.string() })).optional(),
});

const out = (done: MealAnswer) => {
  const answer: Record<string, unknown> = { documentId: done.documentId, clientId: done.clientId, date: done.localDate, status: done.status };
  if (done.status !== 'deleted') Object.assign(answer, { calories: done.calories ?? null, proteinG: done.proteinG ?? null, estimateStatus: done.estimateStatus ?? null });
  if (done.yourNumbers && done.yourNumbers.length > 0) answer.yourNumbers = done.yourNumbers;
  return answer;
};

/**
 * Meals (M7b, mcp-write.md §4): log one from text, edit one by hand, delete one. One documentId per
 * call; each goes through its own writer (lib/mcp-write.ts). The user sees and can undo every change
 * in the app.
 */
export const mealWriteTools = () => [
  {
    name: 'log_meal',
    title: 'Log a meal',
    description: `Logs a meal the user describes (\`text\`, as they'd type it in the app) and estimates its calories and protein, as the app does. A food the user corrected before uses their own numbers instead (\`yourNumbers\` lists those rows), as in the app. \`localDate\` is the user’s own date, today by default; at most 30 days back, never in the future. \`slot\` defaults from the time. If the daily estimate limit is reached the meal is still saved, with \`estimateStatus: "failed"\`. Resending the same \`clientId\` returns the first result. ${TEXT_NOTE}`,
    scope: WRITE_SCOPE,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    inputSchema: z.object({ clientId: ClientIdArg, text: z.string().min(1).max(500), localDate: LocalDateArg.optional(), slot: SLOT.optional() }).strict(),
    outputSchema: MealOut,
    handler: async (args: { clientId: string; text: string; localDate?: string; slot?: z.infer<typeof SLOT> }, ctx: Ctx) => {
      const write = ctx.write?.logMeal;
      if (!write) throw new ToolError('Not allowed.', 'not_allowed');
      return out(await write({ clientId: args.clientId, text: args.text, localDate: args.localDate, slot: args.slot }));
    },
  },
  {
    name: 'update_meal',
    title: 'Edit a meal',
    description:
      'Edits one of the user’s own meals of the last 30 days (older ones: "No such meal."; change those in the app) by hand (`documentId` from list_meals or get_today): only `calories`, `proteinG`, `description`, `slot` and `eatenAt` (an ISO time). Calories and protein are kept exactly as sent, as the app’s hand edit does; nothing is re-estimated. Any other field is refused. The user can see and undo the change in the app.',
    scope: WRITE_SCOPE,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    inputSchema: z
      .object({
        documentId: z.string().min(1).max(64),
        calories: z.number().int().min(0).optional(),
        proteinG: z.number().min(0).optional(),
        description: z.string().min(1).max(500).optional(),
        slot: SLOT.optional(),
        eatenAt: z.string().optional(),
      })
      .strict(),
    outputSchema: MealOut,
    handler: async (args: Record<string, unknown> & { documentId: string }, ctx: Ctx) => {
      const write = ctx.write?.updateMeal;
      if (!write) throw new ToolError('Not allowed.', 'not_allowed');
      return out(await write(args));
    },
  },
  {
    name: 'delete_meal',
    title: 'Delete a meal',
    description: 'Deletes one of the user’s own meals of the last 30 days (older ones: "No such meal.") (`documentId` from list_meals or get_today), as the app’s delete does; its photo is removed. One meal per call. The user can see and undo it in the app (the photo doesn’t come back).',
    scope: WRITE_SCOPE,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    inputSchema: z.object({ documentId: z.string().min(1).max(64) }).strict(),
    outputSchema: MealOut,
    handler: async (args: { documentId: string }, ctx: Ctx) => {
      const write = ctx.write?.deleteMeal;
      if (!write) throw new ToolError('Not allowed.', 'not_allowed');
      return out(await write({ documentId: args.documentId }));
    },
  },
];
