import { z } from 'zod';

import { MAX_USER_RECIPES, RECIPE_KEEPS_MAX_DAYS, RecipeEquipment, RecipeTag, USER_RECIPE_LIMITS as L } from '../shared/schemas';
import { CONFIRM_NOTE, ClientIdArg, TEXT_NOTE, ToolError, WRITE_SCOPE, type Ctx } from './common';

/**
 * Claude's writes to the user's own recipes (mcp-recipes.md §4), in the `recipes` area at `write`.
 * The library is never written. `update_recipe` and `delete_recipe` are confirmed (mcp-write.md
 * §6a): the first call answers a preview and a token, and only the same call with the token, after
 * the user's yes, makes the change. The user can see and undo every change in the app.
 */

const DocumentIdArg = z.string().regex(/^[A-Za-z0-9]{1,64}$/, 'a recipe id from find_recipes (source "mine")');
const ConfirmTokenArg = z.string().min(1).max(100).describe('The token from this tool’s preview, only after the user said yes to it.');
const Ingredient = z.object({ qty: z.string().max(L.ingredientQty), name: z.string().min(1).max(L.ingredientName) }).strict();
const Fields = {
  title: z.string().min(1).max(L.title),
  summary: z.string().max(L.summary).nullable(),
  source: z.string().max(L.source).nullable(),
  ingredients: z.array(Ingredient).min(1).max(L.ingredients),
  steps: z.array(z.string().min(1).max(L.step)).max(L.steps),
  servings: z.number().positive().max(L.servings),
  prepMinutes: z.number().int().min(0).max(L.prepMinutes),
  tags: z.array(RecipeTag).max(L.tags),
  caloriesPerServing: z.number().int().min(1).max(L.caloriesPerServing).nullable(),
  proteinPerServing: z.number().min(0).max(L.proteinPerServing).nullable(),
  // recipe-equipment.md §1 (#959): what it needs ([] none), fridge days, freezes; null is not known
  // The shared write schema, each value once (Security on #1050)
  equipment: RecipeEquipment.nullable(),
  keepsDays: z.number().int().min(0).max(RECIPE_KEEPS_MAX_DAYS).nullable(),
  freezes: z.boolean().nullable(),
};

const Out = z.object({
  documentId: z.string().optional(),
  clientId: z.string().optional(),
  status: z.enum(['created', 'existing', 'updated', 'deleted']).optional(),
  caloriesPerServing: z.number().nullable().optional(),
  proteinPerServing: z.number().nullable().optional(),
  estimateStatus: z.string().nullable().optional(),
  preview: z
    .object({
      userTitle: z.string(),
      action: z.literal('delete').optional(),
      changes: z.array(z.object({ field: z.string(), before: z.unknown(), after: z.unknown() })).optional(),
    })
    .optional(),
  confirmToken: z.string().optional(),
  expiresAt: z.string().optional(),
});

/** The tool's own writer, or a refusal (the registry gives a tool only its own). */
const must = <F>(write: F | undefined): F => {
  if (!write) throw new ToolError('Not allowed.', 'not_allowed');
  return write;
};

export const recipeWriteTools = () => [
  {
    name: 'create_recipe',
    title: 'Add a recipe',
    description: `Adds a recipe to the user’s own recipes (private to them; at most ${MAX_USER_RECIPES}). Required: \`clientId\` (resend the same one when retrying), \`title\`, \`ingredients\` (each \`{ qty, name }\`), \`servings\` and \`prepMinutes\`. Optional: \`summary\`, \`source\`, \`steps\`, \`tags\`, \`equipment\` (what it needs: stovetop, oven, airFryer, microwave, slowCooker, pressureCooker, grill, blender, riceCooker or sheetPan; [] for no cooking), \`keepsDays\` (0–7 days in the fridge) and \`freezes\`, and \`caloriesPerServing\` with \`proteinPerServing\`: when you give calories they’re stored as you sent them; otherwise Nokaru estimates them. The user can see and undo it in the app.`,
    scope: WRITE_SCOPE,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    inputSchema: z
      .object({
        clientId: ClientIdArg,
        title: Fields.title,
        summary: Fields.summary.optional(),
        source: Fields.source.optional(),
        ingredients: Fields.ingredients,
        steps: Fields.steps.optional(),
        servings: Fields.servings,
        prepMinutes: Fields.prepMinutes,
        tags: Fields.tags.optional(),
        equipment: Fields.equipment.optional(),
        keepsDays: Fields.keepsDays.optional(),
        freezes: Fields.freezes.optional(),
        caloriesPerServing: Fields.caloriesPerServing.optional(),
        proteinPerServing: Fields.proteinPerServing.optional(),
      })
      .strict(),
    outputSchema: Out,
    handler: async (args: Record<string, unknown>, ctx: Ctx) => (await must(ctx.write?.createRecipe)(args)) as unknown as Record<string, unknown>,
  },
  {
    name: 'update_recipe',
    title: 'Edit a recipe',
    description: `Edits one of the user’s own recipes (\`documentId\` from find_recipes with source "mine"; the library can’t be changed). Send only the fields to change: any of \`title\`, \`summary\`, \`source\`, \`ingredients\`, \`steps\`, \`servings\`, \`prepMinutes\`, \`tags\`, \`caloriesPerServing\`, \`proteinPerServing\`, \`equipment\`, \`keepsDays\`, \`freezes\` (null clears one). A new \`servings\` without new numbers rescales them so the recipe’s total stays. Nothing is re-estimated. ${CONFIRM_NOTE} ${TEXT_NOTE}`,
    scope: WRITE_SCOPE,
    confirm: true,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    inputSchema: z
      .object({
        documentId: DocumentIdArg,
        title: Fields.title.optional(),
        summary: Fields.summary.optional(),
        source: Fields.source.optional(),
        ingredients: Fields.ingredients.optional(),
        steps: Fields.steps.optional(),
        servings: Fields.servings.optional(),
        prepMinutes: Fields.prepMinutes.optional(),
        tags: Fields.tags.optional(),
        equipment: Fields.equipment.optional(),
        keepsDays: Fields.keepsDays.optional(),
        freezes: Fields.freezes.optional(),
        caloriesPerServing: Fields.caloriesPerServing.optional(),
        proteinPerServing: Fields.proteinPerServing.optional(),
        confirmToken: ConfirmTokenArg.optional(),
      })
      .strict(),
    outputSchema: Out,
    handler: async (args: Record<string, unknown>, ctx: Ctx) => (await must(ctx.write?.updateRecipe)(args)) as unknown as Record<string, unknown>,
  },
  {
    name: 'delete_recipe',
    title: 'Delete a recipe',
    description: `Deletes one of the user’s own recipes (\`documentId\` from find_recipes with source "mine"; the library can’t be changed), as the app’s delete does. Meals logged from it keep their numbers. ${CONFIRM_NOTE} ${TEXT_NOTE}`,
    scope: WRITE_SCOPE,
    confirm: true,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    inputSchema: z.object({ documentId: DocumentIdArg, confirmToken: ConfirmTokenArg.optional() }).strict(),
    outputSchema: Out,
    handler: async (args: Record<string, unknown>, ctx: Ctx) => (await must(ctx.write?.deleteRecipe)(args)) as unknown as Record<string, unknown>,
  },
  {
    // #960: the app's star, through the connector (MCP parity)
    name: 'set_recipe_favorite',
    title: 'Favourite a recipe',
    description:
      'Stars a recipe (`favorite`: true) or takes the star off (false): a library recipe or one of the user’s own, by the `documentId` that `find_recipes` or `get_recipe` gave. Only when the user asks for it. The same state again changes nothing. The app shows it was changed by Claude, and the user can undo it there.',
    scope: WRITE_SCOPE,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    inputSchema: z.object({ documentId: z.string().max(64), favorite: z.boolean() }),
    outputSchema: z.object({ documentId: z.string(), favorite: z.boolean(), status: z.enum(['updated', 'unchanged']) }),
    handler: async (args: { documentId: string; favorite: boolean }, ctx: Ctx) => {
      const write = ctx.write?.setRecipeFavorite;
      if (!write) throw new ToolError('Not allowed.', 'not_allowed');
      const done = await write({ recipeId: args.documentId, favorite: args.favorite });
      return { documentId: done.recipeId, favorite: done.on, status: done.status };
    },
  },
  {
    // #960: the app's "Not for me": find_recipes leaves a hidden recipe out
    name: 'set_recipe_hidden',
    title: 'Hide a recipe',
    description:
      'Marks a recipe "Not for me" (`hidden`: true), so `find_recipes` leaves it out, or brings it back (false): a library recipe or one of the user’s own, by its `documentId`. Only when the user asks for it. The same state again changes nothing. The app shows it was changed by Claude, and the user can undo it there.',
    scope: WRITE_SCOPE,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    inputSchema: z.object({ documentId: z.string().max(64), hidden: z.boolean() }),
    outputSchema: z.object({ documentId: z.string(), hidden: z.boolean(), status: z.enum(['updated', 'unchanged']) }),
    handler: async (args: { documentId: string; hidden: boolean }, ctx: Ctx) => {
      const write = ctx.write?.setRecipeHidden;
      if (!write) throw new ToolError('Not allowed.', 'not_allowed');
      const done = await write({ recipeId: args.documentId, hidden: args.hidden });
      return { documentId: done.recipeId, hidden: done.on, status: done.status };
    },
  },
];
