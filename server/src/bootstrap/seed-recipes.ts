import { createHash } from 'node:crypto';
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

  // Keeps the rest of the record (the ingredient renames already applied)
  if (!recorded || seeded.size !== before) await store.set({ key: KEY, value: { ...(recorded ?? {}), titles: [...seeded] } });
  if (created > 0) strapi.log.info(`[seed] created ${created} recipes`);
  return created;
}

/**
 * Ingredient wording changed in data/recipes.json after it was seeded. The seed never updates a
 * recipe it already created, so each change is applied once to the recipes in the table. The old
 * wording is matched by its SHA-256 (hex, of the UTF-8 name), so it isn't kept in the code. Append
 * new entries with a new `id`; never edit or reuse one that has shipped.
 */
export type IngredientRename = { id: string; fromSha256: string; to: string };

export const INGREDIENT_RENAMES: readonly IngredientRename[] = [
  {
    id: 'protein-powder-generic',
    fromSha256: '0287800d3a2041326afc200155861dd2e65d2faf33223e9f8e25bc3bf46bda5e',
    to: "vanilla whey protein (about 120 kcal / 24 g protein; check your scoop's label)",
  },
];

type Ingredient = Record<string, unknown> & { name?: unknown };

/**
 * Applies each rename not yet recorded: an ingredient whose name still hashes to `fromSha256` (the
 * old wording, exactly) becomes `to`. Any other wording, an administrator's edit included, stays as it is, and so does every other
 * ingredient and field. Each rename runs once per install (its id is recorded in the same core-store
 * entry as the seeded titles, after every update succeeded), so a later edit back to the old wording
 * stands too. Returns how many ingredient lines it changed.
 */
export async function applyIngredientRenames(
  strapi: Core.Strapi,
  renames: readonly IngredientRename[] = INGREDIENT_RENAMES,
): Promise<number> {
  const store = strapi.store(STORE);
  const recorded = ((await store.get({ key: KEY })) ?? {}) as { renames?: unknown };
  const applied = new Set(Array.isArray(recorded.renames) ? recorded.renames.filter((r): r is string => typeof r === 'string') : []);
  const pending = renames.filter((r) => !applied.has(r.id));
  if (pending.length === 0) return 0;

  const query = strapi.db.query('api::recipe.recipe');
  const rows = (await query.findMany({ select: ['id', 'ingredients'] })) as Array<{ id: number; ingredients: unknown }>;
  let changed = 0;
  for (const row of rows) {
    if (!Array.isArray(row.ingredients)) continue;
    let rowChanged = false;
    const ingredients = (row.ingredients as unknown[]).map((item) => {
      if (!item || typeof item !== 'object') return item;
      const name = (item as Ingredient).name;
      if (typeof name !== 'string') return item;
      const digest = createHash('sha256').update(name, 'utf8').digest('hex');
      const rename = pending.find((r) => r.fromSha256 === digest);
      if (!rename) return item;
      rowChanged = true;
      changed += 1;
      return { ...(item as Ingredient), name: rename.to };
    });
    if (rowChanged) await query.update({ where: { id: row.id }, data: { ingredients } });
  }

  for (const r of pending) applied.add(r.id);
  // Re-read so the titles the seed just recorded are kept
  const latest = ((await store.get({ key: KEY })) ?? {}) as Record<string, unknown>;
  await store.set({ key: KEY, value: { ...latest, renames: [...applied] } });
  if (changed > 0) strapi.log.info(`[seed] updated ${changed} recipe ingredient names`);
  return changed;
}

/**
 * recipe-equipment.md §3 (#959): the seed never updates a recipe it already created, so the three
 * keeping fields reach existing library rows once, here. A row gets the file's values only while all
 * three are still null (an administrator's own values are never overwritten). Idempotent: a row
 * already filled is skipped, so it costs one read per title on later boots. Returns how many it filled.
 */
export async function backfillRecipeKeeping(strapi: Core.Strapi, data: readonly SeedRecipe[] = readSeedFile(strapi)): Promise<number> {
  let filled = 0;
  for (const recipe of data) {
    const values = { equipment: recipe.equipment ?? null, keepsDays: recipe.keepsDays ?? null, freezes: recipe.freezes ?? null };
    if (values.equipment === null && values.keepsDays === null && values.freezes === null) continue;
    const { count } = (await strapi.db.query('api::recipe.recipe').updateMany({
      where: { title: recipe.title, equipment: null, keepsDays: null, freezes: null },
      data: values,
    })) as { count: number };
    filled += count;
  }
  if (filled > 0) strapi.log.info(`[seed] filled equipment and keeping on ${filled} recipes`);
  return filled;
}

/**
 * Step wording changed in data/recipes.json after it was seeded (the seed never updates a recipe it
 * created). Each edit replaces one exact step on the library row with that title, only while the row
 * still has the old wording, so it applies once and never overwrites an administrator's edit.
 * Research on #959: two pasta salads said "keeps 4 days"; their keepsDays is 3 (err short).
 */
export const RECIPE_STEP_EDITS: ReadonlyArray<{ title: string; from: string; to: string }> = [
  {
    title: 'Tuna pasta salad with peas',
    from: 'Fold in the pasta, peas, celery and tuna. Split into 4 containers; keeps 4 days chilled.',
    to: 'Fold in the pasta, peas, celery and tuna. Split into 4 containers; keeps 3 days chilled.',
  },
  {
    title: 'Italian turkey pasta salad',
    from: 'Chill at least 30 minutes; keeps 4 days. Five portions.',
    to: 'Chill at least 30 minutes; keeps 3 days. Five portions.',
  },
];

export async function applyRecipeStepEdits(strapi: Core.Strapi, edits = RECIPE_STEP_EDITS): Promise<number> {
  let changed = 0;
  for (const edit of edits) {
    const rows = (await strapi.db.query('api::recipe.recipe').findMany({ where: { title: edit.title }, select: ['id', 'steps'] })) as Array<{ id: number; steps: unknown }>;
    for (const row of rows) {
      if (!Array.isArray(row.steps) || !row.steps.includes(edit.from)) continue;
      await strapi.db.query('api::recipe.recipe').update({ where: { id: row.id }, data: { steps: row.steps.map((st) => (st === edit.from ? edit.to : st)) } });
      changed += 1;
    }
  }
  if (changed > 0) strapi.log.info(`[seed] updated the wording of ${changed} recipe steps`);
  return changed;
}
