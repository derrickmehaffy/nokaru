import { factories } from '@strapi/strapi';

/** What the app shows of a recipe; a request may still narrow it with its own `fields`. */
export const RECIPE_FIELDS = [
  'title',
  'summary',
  'ingredients',
  'steps',
  'prepMinutes',
  'servings',
  'caloriesPerServing',
  'proteinPerServing',
  'tags',
  'updatedAt',
];

type Ctx = { query: Record<string, unknown>; set(field: string, value: string): void };

const withDefaultFields = (ctx: Ctx) => {
  if (ctx.query.fields === undefined) ctx.query = { ...ctx.query, fields: RECIPE_FIELDS };
};

/**
 * Recipes are public read (generic seed content, the same for every caller), so a successful answer
 * may be kept by any cache. Set only when the core action returned data: a refusal throws first,
 * and a missing recipe returns none, so errors never carry it.
 */
const cacheable = (ctx: Ctx, result: unknown) => {
  const data = (result as { data?: unknown } | null | undefined)?.data;
  if (data !== null && data !== undefined) ctx.set('Cache-Control', 'public, max-age=300');
};

/** The shared recipe library: core find/findOne, selecting only the fields the app uses. */
export default factories.createCoreController('api::recipe.recipe', () => ({
  async find(ctx: Ctx) {
    withDefaultFields(ctx);
    const result = await super.find(ctx);
    cacheable(ctx, result);
    return result;
  },
  async findOne(ctx: Ctx) {
    withDefaultFields(ctx);
    const result = await super.findOne(ctx);
    cacheable(ctx, result);
    return result;
  },
}));
