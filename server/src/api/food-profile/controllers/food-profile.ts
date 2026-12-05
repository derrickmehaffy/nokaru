import { errors } from '@strapi/utils';
import type { Core } from '@strapi/strapi';

import { deleteFoodProfile, foodProfileOn, getFoodProfile, patchFoodProfile } from '../../../lib/food-profile';
import { FoodProfilePatch } from '../../../shared/food-profile';

type Ctx = {
  state: { user?: { documentId?: string } };
  request: { body?: unknown };
  body: unknown;
  status?: number;
};

/** A 400 that names the fields and codes only, never a value sent (private user text). */
const invalid = (issues: Array<{ path: PropertyKey[]; code: string }>) =>
  new errors.ValidationError('Invalid input', { code: 'invalid_input', issues: issues.map(({ path, code }) => ({ path: path.map(String), code })) });

/** The body as sent: the object itself, or `{ data }` (the app's usual wrapper) when that is its only key. */
const bodyOf = (raw: unknown): unknown => {
  if (raw && typeof raw === 'object' && !Array.isArray(raw) && Object.keys(raw).length === 1 && 'data' in raw) return (raw as { data: unknown }).data;
  return raw;
};

/**
 * The food profile (docs/contracts/food-profile.md §4): the caller's own row only. While
 * NOKARU_FOOD_PROFILE is unset the endpoints answer 404, as on a server without the type (§6).
 */
export default ({ strapi }: { strapi: Core.Strapi }) => {
  const signedIn = async (ctx: Ctx) => {
    if (!foodProfileOn()) throw new errors.NotFoundError('Not Found');
    const documentId = ctx.state.user?.documentId;
    if (!documentId) throw new errors.UnauthorizedError('Sign in first');
    const row = (await strapi.db.query('plugin::end-users.user').findOne({ where: { documentId }, select: ['id'] })) as { id: number } | null;
    if (!row) throw new errors.UnauthorizedError('Sign in first');
    return row.id;
  };

  return {
    /** GET /api/me/food-profile → `{ data }`, null before the first save. */
    async find(ctx: Ctx) {
      const userId = await signedIn(ctx);
      ctx.body = { data: await getFoodProfile(strapi, userId) };
    },

    /** PATCH /api/me/food-profile: only the fields to change → `{ data }`, the whole saved profile. */
    async patch(ctx: Ctx) {
      const userId = await signedIn(ctx);
      const parsed = FoodProfilePatch.safeParse(bodyOf(ctx.request.body ?? {}));
      if (!parsed.success) throw invalid(parsed.error.issues);
      const out = await patchFoodProfile(strapi, userId, parsed.data);
      if (!out.ok) throw invalid(out.issues);
      ctx.body = { data: out.profile };
    },

    /** DELETE /api/me/food-profile → 204, with or without a profile ("Clear my answers"). */
    async remove(ctx: Ctx) {
      const userId = await signedIn(ctx);
      await deleteFoodProfile(strapi, userId);
      ctx.status = 204;
      ctx.body = null;
    },
  };
};
