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
  // Document Service writes purge the REST cache already; clear it outright anyway, so nothing
  // cached before the seed can survive it
  const cache = strapi.plugin('rest-cache')?.service('cacheStore') as
    | { clearByUid(uid: string, params: object, wildcard: boolean): Promise<void> }
    | undefined;
  await cache?.clearByUid('api::recipe.recipe', {}, true);
  return data.length;
}
