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

const withDefaults = (ctx: Ctx) => {
  if (ctx.query.fields === undefined) ctx.query = { ...ctx.query, fields: RECIPE_FIELDS };
  // The same for every caller, and edited rarely in the admin
  ctx.set('Cache-Control', 'public, max-age=300');
};

/** The shared recipe library: core find/findOne, selecting only the fields the app uses. */
export default factories.createCoreController('api::recipe.recipe', () => ({
  async find(ctx: Ctx) {
    withDefaults(ctx);
    return super.find(ctx);
  },
  async findOne(ctx: Ctx) {
    withDefaults(ctx);
    return super.findOne(ctx);
  },
}));
