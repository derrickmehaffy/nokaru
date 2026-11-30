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

type Ctx = { query: Record<string, unknown> };

const withDefaultFields = (ctx: Ctx) => {
  if (ctx.query.fields === undefined) ctx.query = { ...ctx.query, fields: RECIPE_FIELDS };
};

/**
 * The shared recipe library: core find/findOne, selecting only the fields the app uses. Caching
 * headers are the global cache-control middleware's (public only for an anonymous 200 read).
 */
export default factories.createCoreController('api::recipe.recipe', () => ({
  async find(ctx: Ctx) {
    withDefaultFields(ctx);
    return super.find(ctx);
  },
  async findOne(ctx: Ctx) {
    withDefaultFields(ctx);
    return super.findOne(ctx);
  },
}));
