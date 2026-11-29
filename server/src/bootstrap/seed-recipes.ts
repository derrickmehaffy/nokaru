import fs from 'node:fs';
import path from 'node:path';

import type { Core } from '@strapi/strapi';

/**
 * Seeds the shared recipe library from data/recipes.json, only when there are no recipes at all:
 * once an administrator edits or removes recipes, a restart never brings the seed back.
 * Returns how many recipes it created.
 */
export async function seedRecipes(strapi: Core.Strapi): Promise<number> {
  const recipes = strapi.documents('api::recipe.recipe' as never);
  if ((await strapi.db.query('api::recipe.recipe').count()) > 0) return 0;

  const file = path.join(strapi.dirs.app.root, 'data', 'recipes.json');
  const data = JSON.parse(fs.readFileSync(file, 'utf8')) as Array<Record<string, unknown>>;
  for (const recipe of data) await recipes.create({ data: recipe } as never);
  strapi.log.info(`[seed] created ${data.length} recipes`);
  return data.length;
}
