import { errors } from '@strapi/utils';
import type { Core } from '@strapi/strapi';
import createError from 'http-errors';

import { PRESETS, connectorOf, effectiveAreas, planAreaChange, type Preset } from '../../../lib/mcp-areas';
import { dropDeadConfirms } from '../../../lib/mcp-confirm';
import { refuseDeadGrantCommands } from '../../../lib/mcp-live';
import { INTERNAL_HEADER, internalStepUpSecret, isFresh } from '../../../lib/step-up';
import { McpSharingInput } from '../../../shared/schemas';

type Ctx = {
  state: { user?: { documentId: string } };
  params: { id?: string };
  request: { body?: unknown; headers: Record<string, string | string[] | undefined>; ip: string };
  body: unknown;
  status?: number;
};

type Engine = {
  getSession(headers: Headers): Promise<{ id: string; createdAt: Date | string } | null>;
  handle(request: Request): Promise<Response>;
};

const refused = (code: string, message: string) => new errors.ValidationError(message, { code });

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
  const engine = () => strapi.plugin('end-users').service('engine').get() as Engine;
  const serverOrigin = (): string => {
    for (const key of ['server.url', 'server.absoluteUrl']) {
      const value = strapi.config.get(key);
      if (typeof value === 'string' && /^https?:\/\//.test(value)) return new URL(value).origin;
    }
    throw new Error('connected-apps: server.url must be set');
  };
  /** The caller's own session headers: only its Authorization (the app's Bearer) and cookie. */
  const sessionHeaders = (ctx: Ctx): Headers => {
    const out = new Headers();
    for (const name of ['authorization', 'cookie']) {
      const value = ctx.request.headers[name];
      if (typeof value === 'string') out.set(name, value);
    }
    return out;
  };

  /**
   * The step-up check (mcp-write.md §2.2), through the auth plugin's own endpoint so its limits and
   * the shared 2FA lockout apply: with the caller's session, and the client IP Koa resolved
   * (security B). The values pass straight through and are never logged or echoed.
   */
  const stepUp = async (ctx: Ctx, values: Record<string, unknown>): Promise<'ok' | 'failed' | 'limited'> => {
    const headers = sessionHeaders(ctx);
    const origin = serverOrigin();
    headers.set('content-type', 'application/json');
    headers.set('origin', origin);
    headers.set('x-forwarded-for', ctx.request.ip);
    // The endpoint answers only this in-process call (a direct one is a 404); never logged
    headers.set(INTERNAL_HEADER, internalStepUpSecret());
    const prefix = String(strapi.config.get('api.rest.prefix') ?? '/api').replace(/\/+$/, '');
    const answer = await engine().handle(new Request(`${origin}${prefix}/auth/nokaru/step-up`, { method: 'POST', headers, body: JSON.stringify(values) }));
    if (answer.status === 204) return 'ok';
    return answer.status === 429 ? 'limited' : 'failed';
  };

  const sharingOf = async (documentId: string) =>
    ((await strapi.plugin('end-users').service('profile').findForUser(documentId, { fields: ['mcpSharing'] })) as { mcpSharing?: boolean } | null)?.mcpSharing === true;

  return {
    async list(ctx: Ctx) {
      const user = await signedIn(ctx);
      const apps = (await mcp('grants').listForUser(user.id)) as Array<Record<string, unknown>>;
      ctx.body = {
        sharing: await sharingOf(user.documentId),
        // Areas and ceiling as levels (mcp-write.md §2): a legacy grant's are the read-only set
        apps: apps.map((a) => ({
          ...a,
          // On the grant's own connector: a gym grant shows only `gym` (mcp-live-gym.md §7)
          areas: effectiveAreas(a.areas, Boolean(a.includeHealthConnect), connectorOf(a.connector)),
          ceiling: effectiveAreas(a.ceiling, Boolean(a.includeHealthConnect), connectorOf(a.connector)),
          connectedAt: iso(a.connectedAt),
          lastUsedAt: iso(a.lastUsedAt),
        })),
      };
    },

    /**
     * PATCH /api/me/connected-apps/:id `{ areas?, preset?, stepUp?, healthConnectDisclosureShown? }`
     * (mcp-write.md §2.2): moves the grant's levels anywhere from none up to its consented ceiling,
     * all areas or none. Above the ceiling is 400 `reconsent_required`. Any raise needs a session whose
     * last credential check is within 10 minutes, or a step-up in this request (`{ code }` or
     * `{ password }`): 401 `step_up_required` without one, the fixed 401 `step_up_failed` for a wrong
     * one, 429 when limited. Lowering never needs it. Each change is audited (ids and levels only).
     * An app session only: an MCP token is not a session here.
     */
    async setAreas(ctx: Ctx) {
      const user = await signedIn(ctx);
      const id = ctx.params.id;
      if (!id || id.length > 64) throw new errors.NotFoundError('Not found');
      const raw = ctx.request.body as Record<string, unknown> | undefined;
      const body = (raw && typeof raw === 'object' && raw.data && typeof raw.data === 'object' ? raw.data : (raw ?? {})) as Record<string, unknown>;
      const requested = body.areas === undefined ? {} : body.areas;
      if (!requested || typeof requested !== 'object' || Array.isArray(requested)) throw refused('invalid_areas', 'areas must be an object of area levels');
      if (body.preset !== undefined && !(PRESETS as readonly unknown[]).includes(body.preset)) throw refused('invalid_areas', 'Unknown preset');
      const values = body.stepUp;
      if (values !== undefined && (!values || typeof values !== 'object' || Array.isArray(values))) throw refused('invalid_areas', 'stepUp must be an object');

      const grant = await mcp('grants').ownLive(user.id, id);
      if (!grant) throw new errors.NotFoundError('Not found');
      const hc = Boolean(grant.includeHealthConnect);
      const connector = connectorOf(grant.connector);
      const current = effectiveAreas(grant.areas, hc, connector);
      const ceiling = effectiveAreas(grant.ceiling, hc, connector);
      const plan = planAreaChange({
        connector,
        current,
        ceiling,
        requested: requested as Record<string, unknown>,
        preset: body.preset as Preset | undefined,
        disclosureShown: body.healthConnectDisclosureShown === true,
      });
      if (!plan.ok) throw refused(plan.code, plan.code === 'reconsent_required' ? 'Reconnect in Claude to allow more' : 'These levels cannot be set');

      if (plan.raises.length > 0) {
        const session = await engine().getSession(sessionHeaders(ctx));
        if (!session || !(await isFresh(session))) {
          if (!values) throw createError(401, 'Confirm it’s you first', { details: { code: 'step_up_required' } });
          // The endpoint takes the password as `secret` (out of reach of the password-policy hook)
          const result = await stepUp(ctx, { code: (values as Record<string, unknown>).code, secret: (values as Record<string, unknown>).password });
          if (result === 'limited') throw createError(429, 'Too many attempts: try again later', { details: { code: 'too_many_attempts' } });
          if (result === 'failed') throw createError(401, 'That could not be verified', { details: { code: 'step_up_failed' } });
        }
      }

      if (plan.changes.length > 0) {
        await mcp('grants').setAreas(grant.id, plan.next as Record<string, string>, plan.next.health_connect === 'read');
        for (const change of plan.changes) {
          await mcp('audit').record({ userId: user.id, clientId: grant.clientId, grantId: grant.id, tool: `area:${change.area}`, status: `${change.from}->${change.to}` });
        }
        // A gym grant lowered below write: its pending live commands are never applied (mcp-live-gym.md §3)
        await refuseDeadGrantCommands(strapi, user.id);
      }
      ctx.body = { id, areas: plan.next, ceiling };
    },

    async setSharing(ctx: Ctx) {
      const user = await signedIn(ctx);
      const raw = ctx.request.body as Record<string, unknown> | undefined;
      const parsed = McpSharingInput.safeParse(raw && typeof raw === 'object' && 'data' in raw ? raw.data : raw);
      if (!parsed.success) throw new errors.ValidationError('Invalid input', { issues: parsed.error.issues.map(({ path, message, code }) => ({ path, message, code })) });
      await strapi.plugin('end-users').service('profile').updateForUser(user.documentId, { data: { mcpSharing: parsed.data.enabled } });
      // Turning sharing off ends every connection at once
      const revoked = parsed.data.enabled ? 0 : ((await mcp('oauth').revokeUser(user.id)) as number);
      // Sharing off: no pending live command is applied, whether or not a grant was still live
      // (mcp-live-gym.md §3, Security on #547)
      if (!parsed.data.enabled) {
        await refuseDeadGrantCommands(strapi, user.id);
        // No confirmation Claude was waiting on outlives its connection (mcp-write.md §6a)
        await dropDeadConfirms(strapi, user.id);
      }
      ctx.body = { sharing: parsed.data.enabled, revoked };
    },

    async revoke(ctx: Ctx) {
      const user = await signedIn(ctx);
      const id = ctx.params.id;
      if (!id || id.length > 64 || !(await mcp('grants').revokeForUser(user.id, id))) throw new errors.NotFoundError('Not found');
      // A revoked gym grant's pending live commands are never applied (mcp-live-gym.md §3)
      await refuseDeadGrantCommands(strapi, user.id);
      await dropDeadConfirms(strapi, user.id);
      ctx.status = 204;
      ctx.body = null;
    },

    async revokeAll(ctx: Ctx) {
      const user = await signedIn(ctx);
      const revoked = (await mcp('oauth').revokeUser(user.id)) as number;
      await refuseDeadGrantCommands(strapi, user.id);
      await dropDeadConfirms(strapi, user.id);
      ctx.body = { revoked };
    },
  };
};
