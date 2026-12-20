import { z } from 'zod';

import { EQUIPMENT } from '../shared/kitchen';
import { MAX_USER_RECIPES, RECIPE_KEEPS_MAX_DAYS, RecipeTag } from '../shared/schemas';
import { RecipeFilter, filterRecipes, proteinPer100Kcal, type FilterableRecipe } from '../shared/recipe-filter';
import { READ_SCOPE, TEXT_NOTE, ToolError, granted, num, userText, type Ctx } from './common';

/**
 * Recipe tools (mcp-recipes.md): the shared library and the user's own recipes, in the `recipes`
 * area. Reads only: never an estimate, never a write. The search and filters are the app's
 * (`@nokaru/shared` recipe-filter). "Made before" comes from the food log, so only when the grant
 * also has `meals` (the get_today pattern); otherwise it is left out.
 */

const MINE = 'api::user-recipe.user-recipe';
const MEAL = 'api::meal-entry.meal-entry';
const MINE_FIELDS = ['documentId', 'title', 'summary', 'source', 'ingredients', 'steps', 'servings', 'prepMinutes', 'tags', 'caloriesPerServing', 'proteinPerServing', 'estimate', 'updatedAt', 'equipment', 'keepsDays', 'freezes'];
const LIBRARY_FIELDS = ['documentId', 'title', 'summary', 'ingredients', 'steps', 'prepMinutes', 'servings', 'caloriesPerServing', 'proteinPerServing', 'tags', 'equipment', 'keepsDays', 'freezes'];
/** The food log rows read for "made before": a guard, not a page size. */
const MAX_MEALS_READ = 5000;

const DocumentIdArg = z.string().regex(/^[A-Za-z0-9]{1,64}$/, 'a recipe id from find_recipes');
const Source = z.enum(['library', 'mine']);

type Row = Record<string, unknown>;
type Listed = FilterableRecipe & { documentId: string; source: 'library' | 'mine'; servings: number | null; estimateStatus: string | null };

const tagsOf = (v: unknown): Array<z.infer<typeof RecipeTag>> => (Array.isArray(v) ? v.filter((t): t is z.infer<typeof RecipeTag> => RecipeTag.safeParse(t).success) : []);
const ingredientsOf = (v: unknown): Array<{ qty: string; name: string }> =>
  Array.isArray(v)
    ? v.flatMap((i) => (i && typeof i === 'object' && typeof (i as Row).name === 'string' ? [{ qty: userText((i as Row).qty, 40) ?? '', name: userText((i as Row).name, 120) ?? '' }] : [])).filter((i) => i.name)
    : [];
const stepsOf = (v: unknown): string[] => (Array.isArray(v) ? v.map((s) => userText(s, 1000)).filter((s): s is string => !!s) : []);
const estimateStatusOf = (v: unknown): string | null => {
  const status = v && typeof v === 'object' ? (v as Row).status : null;
  return status === 'done' || status === 'low' || status === 'failed' ? status : null;
};

/**
 * recipe-equipment.md §1 (Security on #1046, the closed-set rule from #1021): an answer echoes only
 * EQUIPMENT values, at most EQUIPMENT.length of them; null stays null (not known).
 */
export const equipmentOut = (v: unknown): string[] | null =>
  Array.isArray(v) ? [...new Set(v.filter((e): e is string => typeof e === 'string' && (EQUIPMENT as readonly string[]).includes(e)))].slice(0, EQUIPMENT.length) : null;
const keepsOut = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= RECIPE_KEEPS_MAX_DAYS ? v : null);
const freezesOut = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null);
const keeping = (row: Row) => ({ equipment: equipmentOut(row.equipment), keepsDays: keepsOut(row.keepsDays), freezes: freezesOut(row.freezes) });
const KeepingOut = { equipment: z.array(z.string()).nullable(), keepsDays: z.number().nullable(), freezes: z.boolean().nullable() };

const listed = (row: Row, source: 'library' | 'mine'): Listed => ({
  documentId: String(row.documentId),
  source,
  title: userText(row.title, 120) ?? '',
  tags: tagsOf(row.tags),
  prepMinutes: num(row.prepMinutes),
  servings: num(row.servings),
  caloriesPerServing: num(row.caloriesPerServing),
  proteinPerServing: num(row.proteinPerServing),
  ingredients: ingredientsOf(row.ingredients),
  estimateStatus: source === 'mine' ? estimateStatusOf(row.estimate) : null,
  // The filter reads the stored strings as they are (an unknown need never fits: §2)
  equipment: Array.isArray(row.equipment) ? (row.equipment as unknown[]).filter((e): e is string => typeof e === 'string') : null,
  keepsDays: keepsOut(row.keepsDays),
  freezes: freezesOut(row.freezes),
});

/** Times made and the last day, per recipe id, from the food log; undefined without `meals`. */
async function madeBefore(ctx: Ctx): Promise<Map<string, { times: number; last: string }> | undefined> {
  const rows = await granted(() => ctx.read.listAll<Row>(MEAL, { fields: ['recipe', 'localDate'], where: { recipe: { $notNull: true } }, max: MAX_MEALS_READ }));
  if (!rows) return undefined;
  const out = new Map<string, { times: number; last: string }>();
  for (const r of rows) {
    if (typeof r.recipe !== 'string' || !r.recipe) continue;
    const day = typeof r.localDate === 'string' ? r.localDate : '';
    const seen = out.get(r.recipe);
    out.set(r.recipe, { times: (seen?.times ?? 0) + 1, last: seen && seen.last > day ? seen.last : day });
  }
  return out;
}

const FindInput = RecipeFilter.extend({
  /** Which recipes: the shared library, the user's own, or both (default). */
  from: z.enum(['library', 'mine', 'all']).optional(),
  /** Only recipes the user has logged before (needs the food log). */
  madeBefore: z.boolean().optional(),
  limit: z.number().int().min(1).max(25).optional(),
}).strict();

const Summary = z.object({
  documentId: z.string(),
  source: Source,
  title: z.string().optional(),
  userTitle: z.string().optional(),
  tags: z.array(RecipeTag),
  prepMinutes: z.number().nullable(),
  servings: z.number().nullable(),
  caloriesPerServing: z.number().nullable(),
  proteinPerServing: z.number().nullable(),
  proteinPer100Kcal: z.number().nullable(),
  estimateStatus: z.string().nullable().optional(),
  timesMade: z.number().optional(),
  lastMadeOn: z.string().nullable().optional(),
  ...KeepingOut,
});

export const recipeTools = () => [
  {
    name: 'find_recipes',
    title: 'Find recipes',
    description: `Search the recipe library and the user’s own recipes. Filters: \`search\` (words in the title or an ingredient), \`meal\` (any of breakfast, lunch, dinner, snack), \`tags\` (all of them), \`maxPrepMinutes\`, \`minKcal\`/\`maxKcal\` and \`minProteinG\` per serving, \`highProtein\` (at least 8 g protein per 100 kcal), \`includes\`/\`leaveOut\` (ingredient words), \`equipment\` (what the user has: only recipes needing no more than that; a recipe whose needs aren't known never passes; an empty list is no filter), \`minKeepsDays\` (keeps in the fridge at least this many days), \`freezes\` (true: freezes well), \`from\` (library, mine or all), \`madeBefore\`, and \`sort\`. Numbers are per serving; a recipe whose number is unknown never passes a filter on it. \`timesMade\` and \`lastMadeOn\` appear only when the food log is shared. Use get_recipe for ingredients and steps. ${TEXT_NOTE}`,
    scope: READ_SCOPE,
    annotations: { readOnlyHint: true },
    inputSchema: FindInput,
    outputSchema: z.object({ recipes: z.array(Summary), total: z.number(), truncated: z.boolean() }),
    handler: async (args: z.infer<typeof FindInput>, ctx: Ctx) => {
      const { from = 'all', madeBefore: onlyMade, limit = 10, ...filter } = args;
      const made = await madeBefore(ctx);
      if (onlyMade && !made) throw new ToolError('“Made before” needs access to the food log, which this connection doesn’t have.');
      const pool: Listed[] = [];
      if (from !== 'mine') pool.push(...(await ctx.read.library(LIBRARY_FIELDS)).map((r) => listed(r, 'library')));
      if (from !== 'library') pool.push(...(await ctx.read.listAll<Row>(MINE, { fields: MINE_FIELDS, orderBy: 'id', max: MAX_USER_RECIPES + 50 })).map((r) => listed(r, 'mine')));
      // The user's hidden recipes are left out, as in the app's lists; the list itself never leaves
      const isHidden = await ctx.read.hiddenRecipes();
      let hits = filterRecipes(pool.filter((r) => !isHidden(r.documentId)), filter);
      if (onlyMade && made) hits = hits.filter((r) => made.has(r.documentId));
      return {
        recipes: hits.slice(0, limit).map((r) => {
          const m = made?.get(r.documentId);
          return {
            documentId: r.documentId,
            source: r.source,
            // The user's own text is named user… (TEXT_NOTE)
            ...(r.source === 'mine' ? { userTitle: r.title } : { title: r.title }),
            tags: tagsOf(r.tags),
            prepMinutes: r.prepMinutes ?? null,
            servings: r.servings,
            caloriesPerServing: r.caloriesPerServing ?? null,
            proteinPerServing: r.proteinPerServing ?? null,
            proteinPer100Kcal: proteinPer100Kcal(r),
            ...(r.source === 'mine' ? { estimateStatus: r.estimateStatus } : {}),
            ...(made ? { timesMade: m?.times ?? 0, lastMadeOn: m?.last || null } : {}),
            ...keeping(r as unknown as Row),
          };
        }),
        total: hits.length,
        truncated: hits.length > limit,
      };
    },
  },
  {
    name: 'get_recipe',
    title: 'One recipe',
    description: `One recipe by the id find_recipes gave: its ingredients, steps, servings, and kcal and protein per serving. \`source\` is "library" or "mine", as find_recipes reported. ${TEXT_NOTE}`,
    scope: READ_SCOPE,
    annotations: { readOnlyHint: true },
    inputSchema: z.object({ documentId: DocumentIdArg, source: Source }).strict(),
    outputSchema: z.object({
      recipe: z.object({
        documentId: z.string(),
        source: Source,
        title: z.string().optional(),
        summary: z.string().nullable().optional(),
        ingredients: z.array(z.object({ qty: z.string(), name: z.string() })).optional(),
        steps: z.array(z.string()).optional(),
        userTitle: z.string().optional(),
        userSummary: z.string().nullable().optional(),
        userSource: z.string().nullable().optional(),
        userIngredients: z.array(z.object({ qty: z.string(), name: z.string() })).optional(),
        userSteps: z.array(z.string()).optional(),
        tags: z.array(RecipeTag),
        prepMinutes: z.number().nullable(),
        servings: z.number().nullable(),
        caloriesPerServing: z.number().nullable(),
        proteinPerServing: z.number().nullable(),
        proteinPer100Kcal: z.number().nullable(),
        estimateStatus: z.string().nullable().optional(),
        ...KeepingOut,
      }),
    }),
    handler: async (args: { documentId: string; source: 'library' | 'mine' }, ctx: Ctx) => {
      const row = args.source === 'mine' ? await ctx.read.get<Row>(MINE, args.documentId, MINE_FIELDS) : await ctx.read.libraryRecipe(args.documentId, LIBRARY_FIELDS);
      // One answer for "not there", "not yours" and "deleted" (mcp-write.md req. 9)
      if (!row) throw new ToolError('No recipe with that id. Use find_recipes to look it up.');
      const base = listed(row, args.source);
      const numbers = {
        tags: tagsOf(row.tags),
        prepMinutes: base.prepMinutes ?? null,
        servings: base.servings,
        caloriesPerServing: base.caloriesPerServing ?? null,
        proteinPerServing: base.proteinPerServing ?? null,
        proteinPer100Kcal: proteinPer100Kcal(base),
        ...keeping(row),
      };
      if (args.source === 'mine') {
        return {
          recipe: {
            documentId: base.documentId,
            source: 'mine' as const,
            userTitle: base.title,
            userSummary: userText(row.summary, 500),
            userSource: userText(row.source, 120),
            userIngredients: ingredientsOf(row.ingredients),
            userSteps: stepsOf(row.steps),
            ...numbers,
            estimateStatus: base.estimateStatus,
          },
        };
      }
      return {
        recipe: {
          documentId: base.documentId,
          source: 'library' as const,
          title: base.title,
          summary: userText(row.summary, 1000),
          ingredients: ingredientsOf(row.ingredients),
          steps: stepsOf(row.steps),
          ...numbers,
        },
      };
    },
  },
];
