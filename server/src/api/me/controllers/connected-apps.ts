import { errors } from '@strapi/utils';
import type { Core } from '@strapi/strapi';

import { OPT_IN_AREAS, PRESETS, areaTableOn, ceilingForOlderApps, connectorOf, effectiveAreas, planAreaChange, type Area, type Preset } from '../../../lib/mcp-areas';
import { dropDeadConfirms } from '../../../lib/mcp-confirm';
import { refuseDeadGrantCommands } from '../../../lib/mcp-live';
import { gymStopsAt } from '../../../lib/mcp-one-connector';
import { McpSharingInput } from '../../../shared/schemas';

type Ctx = {
  state: { user?: { documentId: string } };
  params: { id?: string };
  request: { body?: unknown; headers: Record<string, string | string[] | undefined>; ip: string };
  body: unknown;
  status?: number;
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
  const sharingOf = async (documentId: string) =>
    ((await strapi.plugin('end-users').service('profile').findForUser(documentId, { fields: ['mcpSharing'] })) as { mcpSharing?: boolean } | null)?.mcpSharing === true;

  /**
   * The opt-in areas a request asked for (mcp-food-tools.md §1): `?include=foods`, a comma list. Only
   * an app that knows the area asks, so a shipped app's presets never see it.
   */
  const optInOf = (ctx: { query?: Record<string, unknown> }): Area[] => {
    const raw = ctx.query?.include;
    const asked = (Array.isArray(raw) ? raw.join(',') : typeof raw === 'string' ? raw : '').split(',').map((s) => s.trim());
    return OPT_IN_AREAS.filter((a) => asked.includes(a));
  };

  return {
    /**
     * GET /api/me/connected-apps (mcp-one-connector.md §3, "The wire"): the area table the app
     * draws its toggles from (labels, lines, highest and preset levels, in display order), and per
     * connection its levels, connector and cutoff. `ceiling` is kept for 1.8 and older apps only
     * (ceilingForOlderApps), never read on a PATCH.
     */
    async list(ctx: Ctx & { query?: Record<string, unknown> }) {
      const user = await signedIn(ctx);
      const apps = (await mcp('grants').listForUser(user.id)) as Array<Record<string, unknown>>;
      ctx.body = {
        sharing: await sharingOf(user.documentId),
        areaTable: areaTableOn('main', optInOf(ctx)),
        apps: apps.map((a) => {
          const connector = connectorOf(a.connector);
          // On the grant's own connector: a gym grant shows only `gym` (mcp-live-gym.md §7); a legacy grant's are the read-only set
          const areas = effectiveAreas(a.areas, Boolean(a.includeHealthConnect), connector);
          return {
            ...a,
            areas,
            ceiling: ceilingForOlderApps(connector, areas),
            connector,
            // The gym connector's cutoff (mcp-one-connector.md §7): null until the PM sets it
            stopsAt: connector === 'gym' ? gymStopsAt(strapi) : null,
            connectedAt: iso(a.connectedAt),
            lastUsedAt: iso(a.lastUsedAt),
          };
        }),
      };
    },

    /**
     * GET /api/me/connected-apps/:id/access-history?before=&limit= → `{ history, nextBefore }`
     * (mcp-one-connector.md §3): the connection's level changes, newest first, paged like
     * claude-changes. Each row `{ at, area, from, to, reason }`: ids and levels only. Another user's
     * connection is 404.
     */
    async history(ctx: Ctx & { query: Record<string, unknown> }) {
      const user = await signedIn(ctx);
      const id = ctx.params.id;
      if (!id || id.length > 64) throw new errors.NotFoundError('Not found');
      const grant = await mcp('grants').ownLive(user.id, id);
      if (!grant) throw new errors.NotFoundError('Not found');
      ctx.body = await mcp('audit').levelHistory(user.id, grant.id, { before: ctx.query.before, limit: ctx.query.limit });
    },

    /**
     * PATCH /api/me/connected-apps/:id `{ areas?, preset?, gymLineShown? }` (mcp-one-connector.md
     * §3): the app's toggles. `areas` is a merge (an area left out keeps its level), applied all or
     * none, up to each area's highest on the connector; there's no ceiling and no step-up (the
     * signed-in app session is enough). Raising `gym` needs `gymLineShown: true` (the 1.9 app showed
     * the Gym line), else 400 `gym_line_required`. Each change is audited with reason `app` (ids and
     * levels only). An older app's `stepUp` and `healthConnectDisclosureShown` are ignored. An app
     * session only: an MCP token is not a session here.
     */
    async setAreas(ctx: Ctx & { query?: Record<string, unknown> }) {
      const user = await signedIn(ctx);
      const id = ctx.params.id;
      if (!id || id.length > 64) throw new errors.NotFoundError('Not found');
      const raw = ctx.request.body as Record<string, unknown> | undefined;
      const body = (raw && typeof raw === 'object' && raw.data && typeof raw.data === 'object' ? raw.data : (raw ?? {})) as Record<string, unknown>;
      const requested = body.areas === undefined ? {} : body.areas;
      if (!requested || typeof requested !== 'object' || Array.isArray(requested)) throw refused('invalid_areas', 'areas must be an object of area levels');
      if (body.preset !== undefined && !(PRESETS as readonly unknown[]).includes(body.preset)) throw refused('invalid_areas', 'Unknown preset');

      const grant = await mcp('grants').ownLive(user.id, id);
      if (!grant) throw new errors.NotFoundError('Not found');
      const hc = Boolean(grant.includeHealthConnect);
      const connector = connectorOf(grant.connector);
      const current = effectiveAreas(grant.areas, hc, connector);
      const plan = planAreaChange({
        connector,
        current,
        requested: requested as Record<string, unknown>,
        preset: body.preset as Preset | undefined,
        gymLineShown: body.gymLineShown === true,
        optIn: optInOf(ctx),
      });
      if (!plan.ok) throw refused(plan.code, plan.code === 'gym_line_required' ? 'Update the app to change Gym access' : 'These levels cannot be set');

      if (plan.changes.length > 0) {
        await mcp('grants').setAreas(grant.id, plan.next as Record<string, string>, plan.next.health_connect === 'read');
        for (const change of plan.changes) {
          await mcp('audit').record({ userId: user.id, clientId: grant.clientId, grantId: grant.id, tool: `area:${change.area}`, status: `${change.from}->${change.to}`, scope: 'app' });
        }
        // A gym grant lowered below write: its pending live commands are never applied (mcp-live-gym.md §3)
        await refuseDeadGrantCommands(strapi, user.id);
      }
      ctx.body = { id, areas: plan.next, ceiling: ceilingForOlderApps(connector, plan.next) };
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
