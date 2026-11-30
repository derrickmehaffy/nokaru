import { errors } from '@strapi/utils';
import type { Core } from '@strapi/strapi';

import { McpSharingInput } from '../../../shared/schemas';

type Ctx = {
  state: { user?: { documentId: string } };
  params: { id?: string };
  request: { body?: unknown };
  body: unknown;
  status?: number;
};

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v ? new Date(v as string).toISOString() : null);

/**
 * Settings › Connected apps (plan D7): the Claude connector's grants for the signed-in Member, the
 * separate sharing consent, and revoking. Revoking is immediate: the tokens are marked revoked and
 * the app's next call is a 401. Never answers a token.
 */
export default ({ strapi }: { strapi: Core.Strapi }) => {
  const mcp = (name: string) => strapi.plugin('end-users-mcp').service(name);
  const signedIn = async (ctx: Ctx) => {
    const documentId = ctx.state.user?.documentId;
    if (!documentId) throw new errors.UnauthorizedError('Sign in first');
    const row = await strapi.db.query('plugin::end-users.user').findOne({ where: { documentId }, select: ['id', 'documentId'] });
    if (!row) throw new errors.UnauthorizedError('Sign in first');
    return row as { id: number; documentId: string };
  };
  const sharingOf = async (documentId: string) =>
    ((await strapi.plugin('end-users').service('profile').findForUser(documentId, { fields: ['mcpSharing'] })) as { mcpSharing?: boolean } | null)?.mcpSharing === true;

  return {
    async list(ctx: Ctx) {
      const user = await signedIn(ctx);
      const apps = (await mcp('grants').listForUser(user.id)) as Array<Record<string, unknown>>;
      ctx.body = {
        sharing: await sharingOf(user.documentId),
        apps: apps.map((a) => ({ ...a, connectedAt: iso(a.connectedAt), lastUsedAt: iso(a.lastUsedAt) })),
      };
    },

    async setSharing(ctx: Ctx) {
      const user = await signedIn(ctx);
      const raw = ctx.request.body as Record<string, unknown> | undefined;
      const parsed = McpSharingInput.safeParse(raw && typeof raw === 'object' && 'data' in raw ? raw.data : raw);
      if (!parsed.success) throw new errors.ValidationError('Invalid input', { issues: parsed.error.issues.map(({ path, message, code }) => ({ path, message, code })) });
      await strapi.plugin('end-users').service('profile').updateForUser(user.documentId, { data: { mcpSharing: parsed.data.enabled } });
      // Turning sharing off ends every connection at once
      const revoked = parsed.data.enabled ? 0 : ((await mcp('oauth').revokeUser(user.id)) as number);
      ctx.body = { sharing: parsed.data.enabled, revoked };
    },

    async revoke(ctx: Ctx) {
      const user = await signedIn(ctx);
      const id = ctx.params.id;
      if (!id || id.length > 64 || !(await mcp('grants').revokeForUser(user.id, id))) throw new errors.NotFoundError('Not found');
      ctx.status = 204;
      ctx.body = null;
    },

    async revokeAll(ctx: Ctx) {
      const user = await signedIn(ctx);
      ctx.body = { revoked: (await mcp('oauth').revokeUser(user.id)) as number };
    },
  };
};
