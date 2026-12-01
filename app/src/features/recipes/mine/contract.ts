/**
 * The `user-recipe` input as docs/contracts/user-recipes.md §2 states it.
 *
 * TEMPORARY: a local copy until the shared-schema PR lands `UserRecipeInput` and the caps in
 * `@nokaru/shared` (COMMON §3); then this file is replaced by those exports. Kept in step with the
 * contract by hand until then.
 */
import { RecipeTag } from '@nokaru/shared';
import { z } from 'zod';

export const MAX_USER_RECIPES = 200;
export const USER_RECIPE_CAPS = {
  title: 120,
  summary: 500,
  ingredients: 60,
  qty: 40,
  ingredientName: 120,
  steps: 40,
  step: 1000,
  servings: 50,
  prepMinutes: 1440,
  tags: 7,
  calories: 5000,
  protein: 500,
} as const;

const twoDecimals = (n: number) => Math.abs(Math.round(n * 100) / 100 - n) < 1e-9;
const oneDecimal = (n: number) => Math.abs(Math.round(n * 10) / 10 - n) < 1e-9;
const c = USER_RECIPE_CAPS;

export const UserRecipeInput = z.object({
  clientId: z.uuid(),
  title: z.string().trim().min(1).max(c.title),
  summary: z.string().trim().max(c.summary).nullable(),
  ingredients: z
    .array(z.object({ qty: z.string().trim().max(c.qty), name: z.string().trim().min(1).max(c.ingredientName) }))
    .min(1)
    .max(c.ingredients),
  steps: z.array(z.string().trim().min(1).max(c.step)).max(c.steps),
  servings: z.number().gt(0).max(c.servings).refine(twoDecimals, 'At most 2 decimals'),
  prepMinutes: z.int().min(0).max(c.prepMinutes),
  tags: z
    .array(RecipeTag)
    .max(c.tags)
    .refine((t) => new Set(t).size === t.length, 'Tags are distinct'),
  caloriesPerServing: z.int().min(1).max(c.calories).nullable(),
  proteinPerServing: z.number().min(0).max(c.protein).refine(oneDecimal, 'At most 1 decimal').nullable(),
});
// eslint-disable-next-line @typescript-eslint/no-redeclare -- the schema and its type share the name, as in @nokaru/shared
export type UserRecipeInput = z.infer<typeof UserRecipeInput>;
