import { z } from 'zod';

import { MAX_LEFTOVERS, MAX_MY_FOODS, MAX_SAVED_MEALS } from '../shared/schemas';
import { ClientIdArg, LocalDateArg, READ_SCOPE, TEXT_NOTE, ToolError, WRITE_SCOPE, userText, type Ctx } from './common';

/**
 * Usuals and My foods on the connector (mcp-food-tools.md): read, save, change, delete and log from
 * them. Usuals are meal data (`meals`); My foods their own opt-in area (`foods`), whose tools aren't
 * listed at all at none (lib/mcp-tool-areas.ts). Deletes are confirmed; unlikely numbers ask first.
 */

const SAVED = 'api::saved-meal.saved-meal';
const FOOD = 'api::my-food.my-food';

const IdArg = (what: string) => z.string().regex(/^[A-Za-z0-9]{1,64}$/, `an id from ${what}`);
const ConfirmTokenArg = z.string().min(1).max(100).describe('The token from this tool’s preview, only after the user said yes to it.');
const ConfirmArg = z.literal(true).optional().describe('Only after a `needs_confirmation` answer and the user’s yes, with the same values.');
const SlotArg = z.enum(['breakfast', 'lunch', 'dinner', 'snack']).optional();
const ClaudeItem = z
  .object({
    name: z.string().min(1).max(200),
    portion: z.string().min(1).max(200),
    calories: z.number().int().min(0).max(20_000),
    proteinG: z.number().min(0).max(2_000),
  })
  .strict();
const ASK_NOTE =
  'If a number looks unlikely it answers `needs_confirmation` and saves nothing: read `say` to the user, then call again with `confirm: true` and the same values after their yes.';
const DELETE_NOTE = 'The first call answers a preview and `confirmToken`; call again with the token only after the user said yes.';

const AskOut = { status: z.string(), unlikely: z.array(z.string()).optional(), say: z.string().optional() };
const PreviewOut = {
  preview: z.object({ userTitle: z.string(), action: z.literal('delete') }).optional(),
  confirmToken: z.string().optional(),
  expiresAt: z.string().optional(),
};
const MealOut = z.object({ documentId: z.string(), clientId: z.string(), date: z.string(), status: z.enum(['created', 'existing']), calories: z.number().nullable(), proteinG: z.number().nullable() });

/** The tool's own writer, or a refusal (the registry gives a tool only its own). */
const must = <F>(write: F | undefined): F => {
  if (!write) throw new ToolError('Not allowed.', 'not_allowed');
  return write;
};
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export const foodTools = () => [
  {
    name: 'list_usuals',
    title: 'Usuals',
    description: `The user’s usuals (meals they saved to log again) and their unexpired leftovers, newest use first, at most ${MAX_SAVED_MEALS}. \`kind\` filters to one. Each with its items and totals. ${TEXT_NOTE}`,
    scope: READ_SCOPE,
    annotations: { readOnlyHint: true },
    inputSchema: z.object({ kind: z.enum(['usual', 'leftover']).optional() }),
    outputSchema: z.object({
      usuals: z.array(
        z.object({
          id: z.string(),
          kind: z.enum(['usual', 'leftover']),
          userName: z.string().nullable(),
          userDescription: z.string().nullable(),
          items: z.array(z.object({ userName: z.string().nullable(), userPortion: z.string().nullable(), calories: z.number().nullable(), proteinG: z.number().nullable() })),
          calories: z.number().nullable(),
          proteinG: z.number().nullable(),
          useCount: z.number(),
          lastUsedAt: z.string().nullable(),
          expiresAt: z.string().nullable().optional(),
        })
      ),
    }),
    handler: async (args: { kind?: 'usual' | 'leftover' }, ctx: Ctx) => {
      const now = Date.now();
      // Every live row (at most the usuals' cap plus the leftovers'), then the kind and expiry in code:
      // the reader takes no caller `$or` (lib/owned.ts), and a null kind is a usual
      const rows = await ctx.read.listAll(SAVED, {
        fields: ['documentId', 'kind', 'name', 'description', 'items', 'calories', 'proteinG', 'useCount', 'lastUsedAt', 'expiresAt'],
        orderBy: 'lastUsedAt',
        direction: 'desc',
        max: MAX_SAVED_MEALS + MAX_LEFTOVERS,
      });
      const wanted = rows.filter((r) => {
        const isLeftover = r.kind === 'leftover';
        if (isLeftover && !(r.expiresAt && new Date(String(r.expiresAt)).getTime() > now)) return false;
        return args.kind === undefined || (args.kind === 'leftover') === isLeftover;
      });
      return {
        usuals: wanted.slice(0, MAX_SAVED_MEALS).map((r) => {
          const isLeftover = r.kind === 'leftover';
          return {
            id: String(r.documentId),
            kind: isLeftover ? ('leftover' as const) : ('usual' as const),
            userName: userText(r.name, 120),
            userDescription: userText(r.description, 500),
            items: (Array.isArray(r.items) ? (r.items as Array<Record<string, unknown>>) : []).map((i) => ({ userName: userText(i.name, 200), userPortion: userText(i.portion, 200), calories: num(i.calories), proteinG: num(i.proteinG) })),
            calories: num(r.calories),
            proteinG: num(r.proteinG),
            useCount: Number(r.useCount ?? 0),
            lastUsedAt: r.lastUsedAt ? new Date(String(r.lastUsedAt)).toISOString() : null,
            ...(isLeftover ? { expiresAt: r.expiresAt ? new Date(String(r.expiresAt)).toISOString() : null } : {}),
          };
        }),
      };
    },
  },
  {
    name: 'save_usual',
    title: 'Save a usual',
    description: `Saves a usual for the user to log again (at most ${MAX_SAVED_MEALS}). Send \`name\` and exactly one of \`fromMealId\` (copies one of the user’s logged meals as it is stored, their own fixes included) or \`items\` (each \`{ name, portion, calories, proteinG }\`, 1 to 50). ${ASK_NOTE} Resending the same \`clientId\` returns the first result. The user can see and undo it in the app.`,
    scope: WRITE_SCOPE,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    inputSchema: z.object({
      clientId: ClientIdArg,
      name: z.string().min(1).max(120),
      description: z.string().max(500).optional(),
      fromMealId: IdArg('list_meals').optional(),
      items: z.array(ClaudeItem).min(1).max(50).optional(),
      confirm: ConfirmArg,
    }),
    outputSchema: z.object({ id: z.string().optional(), clientId: z.string().optional(), calories: z.number().optional(), proteinG: z.number().optional(), ...AskOut }),
    handler: async (args: Record<string, unknown>, ctx: Ctx) => must(ctx.write?.saveUsual)(args),
  },
  {
    name: 'update_usual',
    title: 'Change a usual',
    description: `Changes a usual’s \`name\`, \`description\` or \`items\` (sent items replace the list; the totals are re-summed). A leftover can’t be edited here. ${ASK_NOTE} The user can see and undo it in the app.`,
    scope: WRITE_SCOPE,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    inputSchema: z.object({
      id: IdArg('list_usuals'),
      name: z.string().min(1).max(120).optional(),
      description: z.string().max(500).optional(),
      items: z.array(ClaudeItem).min(1).max(50).optional(),
      confirm: ConfirmArg,
    }),
    outputSchema: z.object({ id: z.string().optional(), clientId: z.string().optional(), calories: z.number().optional(), proteinG: z.number().optional(), ...AskOut }),
    handler: async (args: Record<string, unknown>, ctx: Ctx) => must(ctx.write?.updateUsual)(args),
  },
  {
    name: 'delete_usual',
    title: 'Delete a usual',
    description: `Deletes a usual or a leftover. ${DELETE_NOTE} The user can see and undo it in the app.`,
    scope: WRITE_SCOPE,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    inputSchema: z.object({ id: IdArg('list_usuals'), confirmToken: ConfirmTokenArg.optional() }),
    outputSchema: z.object({ id: z.string().optional(), clientId: z.string().optional(), status: z.string().optional(), ...PreviewOut }),
    handler: async (args: Record<string, unknown>, ctx: Ctx) => must(ctx.write?.deleteUsual)(args),
  },
  {
    name: 'log_usual',
    title: 'Log a usual',
    description:
      'Logs a usual or a leftover as a meal, scaled by `servings` (0.25 to 10, 1 by default). `localDate` is the user’s own date, today by default; at most 30 days back. A leftover is used up; an expired one is refused. Resending the same `clientId` returns the first result. The user can see and undo it in the app.',
    scope: WRITE_SCOPE,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    inputSchema: z.object({ clientId: ClientIdArg, id: IdArg('list_usuals'), localDate: LocalDateArg.optional(), slot: SlotArg, servings: z.number().min(0.25).max(10).optional() }),
    outputSchema: MealOut,
    handler: async (args: Record<string, unknown>, ctx: Ctx) => {
      const done = await must(ctx.write?.logUsual)(args);
      return { documentId: done.documentId, clientId: done.clientId, date: done.localDate, status: done.status as 'created' | 'existing', calories: done.calories ?? null, proteinG: done.proteinG ?? null };
    },
  },
  {
    name: 'list_foods',
    title: 'My foods',
    description: `The user’s My foods (foods they saved with numbers per serving), most used first, at most ${MAX_MY_FOODS}. ${TEXT_NOTE}`,
    scope: READ_SCOPE,
    annotations: { readOnlyHint: true },
    outputSchema: z.object({
      foods: z.array(
        z.object({
          id: z.string(),
          userName: z.string().nullable(),
          userBrand: z.string().nullable(),
          userServingSize: z.string().nullable(),
          kcalPerServing: z.number().nullable(),
          proteinPerServing: z.number().nullable(),
          source: z.enum(['label', 'manual']),
          useCount: z.number(),
          lastUsedAt: z.string().nullable(),
        })
      ),
    }),
    handler: async (_args: Record<string, never>, ctx: Ctx) => {
      // Never label nutrients, the barcode or its data source (§3)
      const rows = await ctx.read.listAll(FOOD, { fields: ['documentId', 'name', 'brand', 'servingSize', 'kcalPerServing', 'proteinPerServing', 'source', 'useCount', 'lastUsedAt'], orderBy: 'useCount', direction: 'desc', max: MAX_MY_FOODS });
      return {
        foods: rows.map((r) => ({
          id: String(r.documentId),
          userName: userText(r.name, 200),
          userBrand: userText(r.brand, 100),
          userServingSize: userText(r.servingSize, 100),
          kcalPerServing: num(r.kcalPerServing),
          proteinPerServing: num(r.proteinPerServing),
          source: r.source === 'label' ? ('label' as const) : ('manual' as const),
          useCount: Number(r.useCount ?? 0),
          lastUsedAt: r.lastUsedAt ? new Date(String(r.lastUsedAt)).toISOString() : null,
        })),
      };
    },
  },
  {
    name: 'create_food',
    title: 'Add a food',
    description: `Adds a food to the user’s My foods (at most ${MAX_MY_FOODS}), with its numbers per serving: \`name\`, \`servingSize\` (what one serving is, as the user says it), \`kcalPerServing\`, \`proteinPerServing\`, and optionally \`brand\`. ${ASK_NOTE} Resending the same \`clientId\` returns the first result. The user can see and undo it in the app.`,
    scope: WRITE_SCOPE,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    inputSchema: z.object({
      clientId: ClientIdArg,
      name: z.string().min(1).max(200),
      brand: z.string().max(100).optional(),
      servingSize: z.string().min(1).max(100),
      kcalPerServing: z.number().min(0).max(5000),
      proteinPerServing: z.number().min(0).max(500),
      confirm: ConfirmArg,
    }),
    outputSchema: z.object({ id: z.string().optional(), clientId: z.string().optional(), kcalPerServing: z.number().optional(), proteinPerServing: z.number().optional(), ...AskOut }),
    handler: async (args: Record<string, unknown>, ctx: Ctx) => must(ctx.write?.createFood)(args),
  },
  {
    name: 'update_food',
    title: 'Change a food',
    description: `Changes a food’s \`name\`, \`brand\`, \`servingSize\` or numbers per serving. A food from a label can only be renamed: its numbers came from the package. ${ASK_NOTE} The user can see and undo it in the app.`,
    scope: WRITE_SCOPE,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    inputSchema: z.object({
      id: IdArg('list_foods'),
      name: z.string().min(1).max(200).optional(),
      brand: z.string().max(100).nullable().optional(),
      servingSize: z.string().min(1).max(100).optional(),
      kcalPerServing: z.number().min(0).max(5000).optional(),
      proteinPerServing: z.number().min(0).max(500).optional(),
      confirm: ConfirmArg,
    }),
    outputSchema: z.object({ id: z.string().optional(), clientId: z.string().optional(), kcalPerServing: z.number().optional(), proteinPerServing: z.number().optional(), ...AskOut }),
    handler: async (args: Record<string, unknown>, ctx: Ctx) => must(ctx.write?.updateFood)(args),
  },
  {
    name: 'delete_food',
    title: 'Delete a food',
    description: `Deletes a food from My foods. Meals that used it keep their numbers. ${DELETE_NOTE} The user can see and undo it in the app.`,
    scope: WRITE_SCOPE,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    inputSchema: z.object({ id: IdArg('list_foods'), confirmToken: ConfirmTokenArg.optional() }),
    outputSchema: z.object({ id: z.string().optional(), clientId: z.string().optional(), status: z.string().optional(), ...PreviewOut }),
    handler: async (args: Record<string, unknown>, ctx: Ctx) => must(ctx.write?.deleteFood)(args),
  },
  {
    name: 'log_food',
    title: 'Log a food',
    description:
      'Logs one of the user’s My foods as a meal of `servings` (0.25 to 20) servings, built as the app builds it. `localDate` is the user’s own date, today by default; at most 30 days back. Resending the same `clientId` returns the first result. The user can see and undo it in the app.',
    scope: WRITE_SCOPE,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    inputSchema: z.object({ clientId: ClientIdArg, id: IdArg('list_foods'), servings: z.number().min(0.25).max(20), localDate: LocalDateArg.optional(), slot: SlotArg }),
    outputSchema: MealOut,
    handler: async (args: Record<string, unknown>, ctx: Ctx) => {
      const done = await must(ctx.write?.logFood)(args);
      return { documentId: done.documentId, clientId: done.clientId, date: done.localDate, status: done.status as 'created' | 'existing', calories: done.calories ?? null, proteinG: done.proteinG ?? null };
    },
  },
];
