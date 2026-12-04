import fs from 'node:fs';
import path from 'node:path';

import type { Core } from '@strapi/strapi';

/**
 * The 25 recipes of the first seed. Installs that existed before the seed tracked titles had all of
 * them, so they count as already seeded there: an administrator's edits and deletions stand.
 */
export const FIRST_SEED_TITLES: readonly string[] = [
  'Steak and eggs',
  'Vanilla Greek yogurt protein bowl',
  'Banana peanut butter protein shake',
  'Overnight protein oats',
  'Garlic beef and broccoli rice bowl',
  'Egg and cheese breakfast burrito',
  'Lemon garlic chicken thighs with rice',
  'Chili-lime chicken tacos',
  'Ground beef taco rice bowl',
  'Steak salad with feta',
  'Banana protein pancakes',
  'Beef and egg fried rice',
  'Steak fajita bowl',
  'Shakshuka for one',
  'Peanut butter protein bites',
  'Cheeseburger lettuce wraps with grapes',
  'Greek yogurt parfait with walnuts',
  'Veggie egg muffin cups',
  'Sirloin steak and rice bowl',
  'Cottage cheese egg scramble on toast',
  'Protein fruit smoothie',
  'Sirloin with air-fryer potatoes and garlic-butter green beans',
  'Turkey bolognese spaghetti',
  'Turkey and mozzarella tortilla pizza',
  'Spicy salmon rice bowl',
];

/** Where the titles already seeded are kept (strapi_core_store_settings, key `core_nokaru_recipe-seed`). */
const STORE = { type: 'core', name: 'nokaru' } as const;
const KEY = 'recipe-seed';

type SeedRecipe = Record<string, unknown> & { title: string };

/** The recipes of data/recipes.json. */
export function readSeedFile(strapi: Core.Strapi): SeedRecipe[] {
  const file = path.join(strapi.dirs.app.root, 'data', 'recipes.json');
  return JSON.parse(fs.readFileSync(file, 'utf8')) as SeedRecipe[];
}

/**
 * Seeds the shared recipe library from data/recipes.json. Each recipe is created at most once,
 * keyed by its title: titles already seeded are remembered in the core store, so a recipe an
 * administrator edits or deletes is never brought back, while recipes added to the file later reach
 * existing installs. A title that is already in the table (an administrator made it) is not
 * duplicated. Never rename a seeded title in the file: it would be seeded again under the new name.
 * The seeded titles are written only after every create succeeded, so a failed boot records nothing
 * new (the recipes it did create are matched by title next time). Returns how many it created.
 */
export async function seedRecipes(strapi: Core.Strapi, data: readonly SeedRecipe[] = readSeedFile(strapi)): Promise<number> {
  const store = strapi.store(STORE);
  const recorded = (await store.get({ key: KEY })) as { titles?: unknown } | null;
  let seeded: Set<string>;
  if (recorded && Array.isArray(recorded.titles)) {
    seeded = new Set(recorded.titles.filter((t): t is string => typeof t === 'string'));
  } else {
    // First run with tracking: an existing install had the first seed; a fresh one has nothing yet.
    const any = (await strapi.db.query('api::recipe.recipe').count()) > 0;
    seeded = new Set(any ? FIRST_SEED_TITLES : []);
  }

  const recipes = strapi.documents('api::recipe.recipe' as never);
  const before = seeded.size;
  let created = 0;
  for (const recipe of data) {
    if (seeded.has(recipe.title)) continue;
    const existing = await strapi.db.query('api::recipe.recipe').count({ where: { title: recipe.title } });
    if (existing === 0) {
      await recipes.create({ data: recipe } as never);
      created += 1;
    }
    seeded.add(recipe.title);
  }

  if (!recorded || seeded.size !== before) await store.set({ key: KEY, value: { titles: [...seeded] } });
  if (created > 0) strapi.log.info(`[seed] created ${created} recipes`);
  return created;
}
