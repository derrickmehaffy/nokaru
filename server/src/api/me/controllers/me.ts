import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';

import { PROFILE_FIELDS, PROFILE_READ_FIELDS, toProfile } from '../../../lib/profile';
import { ProfileInput, formulaBasisOfInput, type MeResponse } from '../../../shared/schemas';

type Ctx = {
  state: { user?: { documentId: string; name?: string | null; email: string; roles?: Array<{ name: string }> } };
  request: { body?: unknown };
  body: unknown;
};

const signedIn = (ctx: Ctx) => {
  const user = ctx.state.user;
  if (!user?.documentId) throw new errors.UnauthorizedError();
  return user;
};

const roleOf = (roles: Array<{ name: string }> = []): MeResponse['role'] =>
  roles.some((r) => r.name === 'Member') ? 'Member' : 'Pending';

export default ({ strapi }: { strapi: Core.Strapi }) => {
  const profiles = () => strapi.plugin('end-users').service('profile');

  return {
    /** GET /api/me: who is signed in, their app role, and their profile once set up. */
    async find(ctx: Ctx) {
      const user = signedIn(ctx);
      const roles = await strapi.plugin('end-users').service('role').getForUser(user.documentId);
      const row = await profiles().findForUser(user.documentId, { fields: PROFILE_READ_FIELDS });
      const body: MeResponse = {
        user: { documentId: user.documentId, name: user.name ?? '', email: user.email },
        role: roleOf(roles),
        profile: toProfile(row),
      };
      ctx.body = body;
    },

    /** PUT /api/me/profile (Member): the whole ProfileInput, as is or in `{ data }`. */
    async updateProfile(ctx: Ctx) {
      const user = signedIn(ctx);
      const raw = ctx.request.body as Record<string, unknown> | undefined;
      const input = raw && typeof raw === 'object' && 'data' in raw ? raw.data : raw;

      const parsed = ProfileInput.safeParse(input);
      if (!parsed.success) {
        throw new errors.ValidationError('Invalid profile', {
          issues: parsed.error.issues.map(({ path, message, code }) => ({ path, message, code })),
        });
      }

      // `sex` is the deprecated name of formulaBasis (one release); formulaBasis wins
      const write = { ...parsed.data, formulaBasis: formulaBasisOfInput(parsed.data) };
      const data = Object.fromEntries(PROFILE_FIELDS.map((f) => [f, (write as Record<string, unknown>)[f] ?? null]));
      data.favoriteRecipes = parsed.data.favoriteRecipes ?? [];

      const row = await profiles().updateForUser(user.documentId, { data, fields: PROFILE_READ_FIELDS });
      ctx.body = toProfile(row, { complete: true });
    },
  };
};
