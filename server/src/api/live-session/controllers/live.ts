import { errors } from '@strapi/utils';
import type { Core } from '@strapi/strapi';
import createError from 'http-errors';

import { LIVE_OPENED_AHEAD_MS, deleteSnapshot, deleteStartRequest, hasVoice, markCommand, pendingCommands, putSnapshot, startRequestOf } from '../../../lib/mcp-live';
import { LiveCommandResult, LiveSnapshot } from '../../../shared/gym/live';
import { ClientId } from '../../../shared/schemas';

type Ctx = {
  state: { user?: { documentId?: string } };
  params: { clientId?: string };
  query: Record<string, unknown>;
  request: { body?: unknown };
  body: unknown;
  status?: number;
};

/** A 400 that names the fields and codes only, never a value sent (health data). */
const invalid = (issues: Array<{ path: PropertyKey[]; code: string }>, code = 'invalid_input') =>
  new errors.ValidationError('Invalid input', { code, issues: issues.map(({ path, code: c }) => ({ path: path.map(String), code: c })) });

const conflict = (code: string, message: string, extra: Record<string, unknown> = {}) => {
  const error = createError(409, message, { details: { code, ...extra } });
  error.name = 'ConflictError';
  return error;
};

/** The body as sent: the object itself, or `{ data }` (the app's usual wrapper) when that is its only key. */
const bodyOf = (raw: unknown): unknown => {
  if (raw && typeof raw === 'object' && !Array.isArray(raw) && Object.keys(raw).length === 1 && 'data' in raw) return (raw as { data: unknown }).data;
  return raw;
};

/**
 * Live gym logging, the app's side (docs/contracts/mcp-live-gym.md §2–§3): the snapshot of the
 * workout open on the phone, and the commands the gym connector appended for it. An app session
 * only (an MCP access token is unknown to end-users, so 401), owner-scoped: another user's rows are
 * never read or written.
 */
export default ({ strapi }: { strapi: Core.Strapi }) => {
  const signedIn = async (ctx: Ctx) => {
    const documentId = ctx.state.user?.documentId;
    if (!documentId) throw new errors.UnauthorizedError('Sign in first');
    const row = (await strapi.db.query('plugin::end-users.user').findOne({ where: { documentId }, select: ['id'] })) as { id: number } | null;
    if (!row) throw new errors.UnauthorizedError('Sign in first');
    return row.id;
  };

  return {
    /**
     * PUT /api/me/live-session: creates or replaces the snapshot → 200 `{ voice }`; 409
     * `stale_snapshot` (an older version of the same session; `details.heldVersion` is the one held) or `held_by_other_session` (a session
     * opened later, or as late, holds it); 400 for a shape outside the shared schema or an
     * `openedAt` more than 5 minutes ahead of the server's clock.
     */
    async put(ctx: Ctx) {
      const userId = await signedIn(ctx);
      const parsed = LiveSnapshot.safeParse(bodyOf(ctx.request.body));
      if (!parsed.success) {
        // mcp-live-gym.md §2a: a lift whose entries disagree on its unit
        const unitClash = parsed.error.issues.some((i) => i.code === 'custom' && i.path.at(-1) === 'unit');
        throw invalid(parsed.error.issues, unitClash ? 'invalid_snapshot' : undefined);
      }
      const now = new Date();
      if (Date.parse(parsed.data.openedAt) > now.getTime() + LIVE_OPENED_AHEAD_MS) throw invalid([{ path: ['openedAt'], code: 'in_future' }], 'opened_in_future');
      const outcome = await putSnapshot(strapi, userId, parsed.data, now);
      if (!outcome.ok) {
        if (outcome.code === 'stale_snapshot') throw conflict(outcome.code, 'A newer snapshot of this session is already there', { heldVersion: outcome.heldVersion });
        throw conflict(outcome.code, 'Another session holds voice logging');
      }
      ctx.body = { voice: await hasVoice(strapi, userId) };
    },

    /** DELETE /api/me/live-session[?session=<sessionClientId>] → 204, whether or not there was one. */
    async remove(ctx: Ctx) {
      const userId = await signedIn(ctx);
      const session = ctx.query.session;
      if (session !== undefined && !ClientId.safeParse(session).success) throw invalid([{ path: ['session'], code: 'invalid_format' }]);
      await deleteSnapshot(strapi, userId, typeof session === 'string' ? session : null);
      ctx.status = 204;
      ctx.body = null;
    },

    /**
     * GET /api/me/live-start-request (mcp-voice-control.md §3) → 200 `{ clientId, kind, at, expiresAt }`,
     * or 404 when there's none, it has expired, or its grant may no longer write gym.
     */
    async startRequest(ctx: Ctx) {
      const userId = await signedIn(ctx);
      if (Object.keys(ctx.query).length > 0) throw invalid(Object.keys(ctx.query).map((k) => ({ path: [k], code: 'unrecognized_keys' })));
      const request = await startRequestOf(strapi, userId, new Date());
      if (!request) throw new errors.NotFoundError('Not found');
      ctx.body = request;
    },

    /**
     * DELETE /api/me/live-start-request?clientId=<id> → 204: deletes only that request, so a newer one
     * stored meanwhile stays; a missing or different one deletes nothing.
     */
    async removeStartRequest(ctx: Ctx) {
      const userId = await signedIn(ctx);
      const { clientId, ...rest } = ctx.query;
      if (Object.keys(rest).length > 0) throw invalid(Object.keys(rest).map((k) => ({ path: [k], code: 'unrecognized_keys' })));
      if (!ClientId.safeParse(clientId).success) throw invalid([{ path: ['clientId'], code: 'invalid_format' }]);
      await deleteStartRequest(strapi, userId, clientId as string);
      ctx.status = 204;
      ctx.body = null;
    },

    /** GET /api/me/live-commands?session=<sessionClientId>&status=pending → `{ commands }`, oldest first, at most 50. */
    async pending(ctx: Ctx) {
      const userId = await signedIn(ctx);
      const { session, status, ...rest } = ctx.query;
      if (Object.keys(rest).length > 0) throw invalid(Object.keys(rest).map((k) => ({ path: [k], code: 'unrecognized_keys' })));
      if (!ClientId.safeParse(session).success) throw invalid([{ path: ['session'], code: 'invalid_format' }]);
      if (status !== undefined && status !== 'pending') throw invalid([{ path: ['status'], code: 'invalid_value' }]);
      ctx.body = { commands: await pendingCommands(strapi, userId, session as string) };
    },

    /**
     * POST /api/me/live-commands/:clientId/result `{ status, refusal? }` → 200 `{ clientId, status,
     * refusal }` as stored: the first write wins. Only the enums (any other key or value is 400);
     * 404 for a command that isn't the caller's.
     */
    async result(ctx: Ctx) {
      const userId = await signedIn(ctx);
      const clientId = ctx.params.clientId;
      if (!ClientId.safeParse(clientId).success) throw new errors.NotFoundError('Not found');
      const parsed = LiveCommandResult.safeParse(bodyOf(ctx.request.body));
      if (!parsed.success) throw invalid(parsed.error.issues);
      const marked = await markCommand(strapi, userId, clientId as string, parsed.data);
      if (!marked) throw new errors.NotFoundError('Not found');
      ctx.body = marked;
    },
  };
};
