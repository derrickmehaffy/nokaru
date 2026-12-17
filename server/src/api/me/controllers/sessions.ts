import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import createError from 'http-errors';

import { createAttemptLimiter } from '../../../lib/attempt-limiter';
import { deviceLabel } from '../../../lib/device-label';
import { SESSION_UID } from '../../../auth/web-session';

/**
 * Settings › Security, sessions (phase 4, P4-2; docs/contracts/auth-endpoints.md "Sessions"):
 * the signed-in user's own sign-in sessions, by id, on the end-users engine. Better Auth's own
 * `list-sessions` answers 403 once a session is a day old, and its `revoke-session` needs the
 * other session's token, which is never handed out (EU-020, EU-024).
 *
 * Connected apps (MCP) are not sessions and are not listed or ended here.
 */
type Ctx = {
  state: { user?: { documentId: string } };
  params: { id?: string };
  request: { headers: Record<string, string | string[] | undefined> };
  body: unknown;
  status?: number;
};

type Session = { id: string; userId: string; userAgent?: string | null; createdAt: Date; updatedAt: Date; expiresAt: Date };
type Engine = {
  lookupSession(headers: Headers): Promise<{ session: { id: string } | null }>;
  listSessions(userId: string): Promise<Session[]>;
  revokeSession(userId: string, sessionId: string): Promise<void>;
  revokeSessions(userId: string, opts?: { except?: string }): Promise<void>;
};

/** At most 30 calls a minute per user on these routes. */
export const sessionCalls = createAttemptLimiter({ max: 30, windowMs: 60 * 1000 });

const signedIn = (ctx: Ctx) => {
  const user = ctx.state.user;
  if (!user?.documentId) throw new errors.UnauthorizedError();
  if (!sessionCalls.consume(user.documentId)) {
    throw createError(429, 'Too many requests: try again in a minute', { details: { code: 'too_many_requests' } });
  }
  return user;
};

const toHeaders = (ctx: Ctx) => {
  const headers = new Headers();
  for (const [name, value] of Object.entries(ctx.request.headers)) {
    if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value);
  }
  return headers;
};

export default ({ strapi }: { strapi: Core.Strapi }) => {
  const engine = () => strapi.plugin('end-users').service('engine').get() as Engine;
  const currentId = async (ctx: Ctx) => (await engine().lookupSession(toHeaders(ctx))).session?.id ?? null;
  const live = async (userId: string) => (await engine().listSessions(userId)).filter((s) => new Date(s.expiresAt).getTime() > Date.now());

  return {
    /** GET /api/me/sessions: the user's live sessions, most recently active first. No token, no IP. */
    async list(ctx: Ctx) {
      const user = signedIn(ctx);
      const current = await currentId(ctx);
      const sessions = await live(user.documentId);
      // web-session.md §2: each session's kind (a row from before it is `app`)
      const rows = sessions.length
        ? ((await strapi.db.query(SESSION_UID).findMany({ where: { documentId: { $in: sessions.map((s) => s.id) } }, select: ['documentId', 'kind'] })) as Array<{ documentId: string; kind?: string | null }>)
        : [];
      const kinds = new Map(rows.map((r) => [r.documentId, r.kind === 'web' || r.kind === 'connector' ? r.kind : 'app']));
      ctx.body = {
        data: sessions
          .map((s) => ({
            id: s.id,
            current: s.id === current,
            kind: kinds.get(s.id) ?? 'app',
            device: kinds.get(s.id) === 'web' ? `Web · ${deviceLabel(s.userAgent)}` : deviceLabel(s.userAgent),
            createdAt: new Date(s.createdAt).toISOString(),
            lastActiveAt: new Date(s.updatedAt).toISOString(),
            expiresAt: new Date(s.expiresAt).toISOString(),
          }))
          .sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt)),
      };
    },

    /**
     * DELETE /api/me/sessions/:id: signs that session out (204). Another user's session, or none,
     * is 404 alike. The caller's own session may be ended: that is signing out.
     */
    async revoke(ctx: Ctx) {
      const user = signedIn(ctx);
      const id = ctx.params.id;
      if (!id || id.length > 64) throw new errors.NotFoundError('Session not found');
      const mine = (await live(user.documentId)).some((s) => s.id === id);
      if (!mine) throw new errors.NotFoundError('Session not found');
      await engine().revokeSession(user.documentId, id);
      ctx.status = 204;
      ctx.body = null;
    },

    /** POST /api/me/sessions/revoke-others: every other session ends; this one stays. */
    async revokeOthers(ctx: Ctx) {
      const user = signedIn(ctx);
      const current = await currentId(ctx);
      if (!current) throw new errors.UnauthorizedError();
      const others = (await live(user.documentId)).filter((s) => s.id !== current).length;
      await engine().revokeSessions(user.documentId, { except: current });
      ctx.body = { revoked: others };
    },
  };
};
