import { errors } from '@strapi/utils';
import type { Core } from '@strapi/strapi';
import createError from 'http-errors';

import { UndoRefused, listChanges, undoChange } from '../../../lib/mcp-changes';

type Ctx = {
  state: { user?: { documentId?: string } };
  params: { id?: string };
  query: Record<string, unknown>;
  body: unknown;
};

/**
 * Claude's changes in the app (M7b, mcp-write.md requirements 20 and 22): the history list and Undo.
 * An app session only (an MCP access token is unknown to end-users, so 401), owner-scoped. There is
 * no MCP tool for either.
 */
export default ({ strapi }: { strapi: Core.Strapi }) => {
  const signedIn = async (ctx: Ctx) => {
    const documentId = ctx.state.user?.documentId;
    if (!documentId) throw new errors.UnauthorizedError('Sign in first');
    const row = (await strapi.db.query('plugin::end-users.user').findOne({ where: { documentId }, select: ['id'] })) as { id: number } | null;
    if (!row) throw new errors.UnauthorizedError('Sign in first');
    return row.id;
  };

  /** What `include` may name (comma-separated, each once). */
  const INCLUDES = ['gym', 'water', 'recipes', 'pushup_rung', 'workout_sets', 'saved_meals', 'my_foods', 'day_tags', 'setup_notes', 'recipe_lists', 'food_profile', 'goal', 'pauses'];

  return {
    /**
     * GET /api/me/claude-changes?before=&limit=&include=gym,water,recipes,pushup_rung → `{ changes,
     * nextBefore }`. Live gym items only with `gym` (mcp-live-gym.md §8a), water items only with
     * `water` (mcp-write.md req. 22), recipe changes only with `recipes` (mcp-recipes.md §4), push-up
     * surface changes only with `pushup_rung` (profile.md `pushupRung`). `include` is one string of
     * those names, comma-separated, each at most once, in any order; anything else (a repeated
     * parameter included) is 400.
     */
    async list(ctx: Ctx) {
      const userId = await signedIn(ctx);
      const include = ctx.query.include;
      const names = include === undefined ? [] : typeof include === 'string' ? include.split(',') : null;
      if (!names || names.some((n) => !INCLUDES.includes(n)) || new Set(names).size !== names.length) {
        throw new errors.ValidationError('include takes gym, water, recipes, pushup_rung, workout_sets, saved_meals, my_foods, day_tags, setup_notes, recipe_lists, food_profile, goal and pauses, comma-separated', { issues: [{ path: ['include'], code: 'invalid_value' }] });
      }
      ctx.body = await listChanges(strapi, userId, {
        before: ctx.query.before,
        limit: ctx.query.limit,
        gym: names.includes('gym'),
        water: names.includes('water'),
        recipes: names.includes('recipes'),
        pushupRung: names.includes('pushup_rung'),
        workoutSets: names.includes('workout_sets'),
        // mcp-food-tools.md §5
        savedMeals: names.includes('saved_meals'),
        myFoods: names.includes('my_foods'),
        // #960
        recipeLists: names.includes('recipe_lists'),
        // day-tags.md §4
        dayTags: names.includes('day_tags'),
        // gym.md "Setup notes"
        setupNotes: names.includes('setup_notes'),
        // mcp-food-profile.md §4
        foodProfile: names.includes('food_profile'),
        // mcp-set-goal.md §4
        goal: names.includes('goal'),
        // mcp-plan-break.md §4
        pauses: names.includes('pauses'),
      });
    },

    /**
     * POST /api/me/claude-changes/:id/undo → 200 `{ change }`; 409 `changed_since`, `already_undone`
     * or `leftover_expired` (in `error.details.code`; mcp-food-tools.md §2); 404 for anything that isn't
     * the caller's live change. Undoing a delete at the cap answers the cap's own 400.
     */
    async undo(ctx: Ctx) {
      const userId = await signedIn(ctx);
      try {
        ctx.body = { change: await undoChange(strapi, userId, ctx.params.id) };
      } catch (error) {
        if (!(error instanceof UndoRefused)) throw error;
        if (error.code === 'not_found') throw new errors.NotFoundError('Not found');
        const message =
          error.code === 'changed_since'
            ? 'The entry was changed after this'
            : error.code === 'leftover_expired'
              ? 'That leftover has expired, so this can’t be undone'
              : error.code === 'already_undone'
                ? 'This change was already undone'
                : // mcp-plan-break.md §4: a pause rule refuses the undo now
                  'A break’s rule refuses this undo now'; 
        const conflict = createError(409, message, { details: { code: error.code } });
        conflict.name = 'ConflictError';
        throw conflict;
      }
    },
  };
};
