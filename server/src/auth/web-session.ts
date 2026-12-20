/**
 * The web session (docs/contracts/web-session.md §2): every sign-in session gets a server-set
 * `kind` and a `lastActiveAt`. A project Better Auth plugin, added through `defineAuth` in
 * config/plugins.ts like `sessionPrivacy`, so the end-users plugin stays unpatched.
 *
 * The kind is decided when the session is created, from the request being served (never from the
 * body or a header the client chose):
 * - `web`: the web-session middleware marked the request as coming from exactly a web origin
 *   (src/middlewares/web-session.ts sets `ctx.state.nokaruWeb`);
 * - `connector`: a sign-in on the connector's authorize page (under `/api/fitness/`);
 * - `app`: anything else, as before. A row from before this field reads as `app`.
 * It never changes afterwards.
 */
import type { BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthMiddleware } from 'better-auth/api';

import { PLUGIN_PATH } from '../plugins/end-users-mcp/server/config';

type Plain = Record<string, unknown>;

/** Whether a request's state carries either of the web-session middleware's web marks (the one check, everywhere). */
export const isWebState = (state: { nokaruWeb?: unknown; nokaruWebSession?: unknown } | undefined | null): boolean =>
  state?.nokaruWeb === true || state?.nokaruWebSession === true;

export const SESSION_UID = 'plugin::end-users.session';
export type SessionKind = 'app' | 'connector' | 'web';

/** The kind of the session the request being served would create. */
export const kindOfRequest = (): SessionKind => {
  const ctx = (globalThis as { strapi?: { requestContext?: { get?: () => unknown } } }).strapi?.requestContext?.get?.() as
    | { state?: { nokaruWeb?: boolean }; path?: string }
    | undefined;
  if (ctx?.state?.nokaruWeb === true) return 'web';
  if (typeof ctx?.path === 'string' && ctx.path.toLowerCase().startsWith(`${PLUGIN_PATH}/`)) return 'connector';
  return 'app';
};

export const WEB_IDLE_MS = 12 * 60 * 60 * 1000;
export const WEB_MAX_MS = 7 * 24 * 60 * 60 * 1000;

/** A web session's lifetimes (§2): 12 hours idle, 7 days at most. */
export const webSessionLive = (row: { createdAt: string | Date; lastActiveAt?: string | Date | null }, now = Date.now()): boolean => {
  const created = new Date(row.createdAt).getTime();
  const active = row.lastActiveAt ? new Date(row.lastActiveAt).getTime() : created;
  return now - created < WEB_MAX_MS && now - active < WEB_IDLE_MS;
};

type Strapiish = { db: { query(uid: string): { findOne(q: unknown): Promise<unknown>; delete(q: unknown): Promise<unknown> } }; requestContext?: { get?: () => unknown } };
const strapiOf = () => (globalThis as { strapi?: Strapiish }).strapi;

/**
 * Sessions this request already found to be **not** web sessions, by `t:<raw token>` and
 * `d:<documentId>` (QA 3 on #856: up to three reads of the same row per request). Safe to keep for
 * the request: a session's `kind` is set once at create and no update changes it. A web session is
 * never recorded, so its lifetimes are always read fresh. No request context: nothing is kept.
 */
export const notWebSessions = (strapi: { requestContext?: { get?: () => unknown } } | undefined): Set<string> | null => {
  const state = (strapi?.requestContext?.get?.() as { state?: Record<string, unknown> } | undefined)?.state;
  if (!state) return null;
  if (!(state.nokaruNotWebSessions instanceof Set)) state.nokaruNotWebSessions = new Set<string>();
  return state.nokaruNotWebSessions as Set<string>;
};

/** The raw session tokens a request carries: the Bearer, and every Better Auth session-token cookie. */
const carriedTokens = (headers: Headers | undefined): string[] => {
  if (!headers) return [];
  const out: string[] = [];
  const auth = (headers.get('authorization') ?? '').trim().split(/\s+/);
  if (auth.length === 2 && auth[0].toLowerCase() === 'bearer') out.push(auth[1]);
  for (const part of (headers.get('cookie') ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && /(^|\.)session_token$/.test(part.slice(0, at).trim())) out.push(part.slice(at + 1).trim());
  }
  return out
    .map((v) => {
      try {
        return decodeURIComponent(v).split('.')[0];
      } catch {
        return '';
      }
    })
    .filter((t) => t !== '');
};

export const webSessionFields = (): BetterAuthPlugin => ({
  id: 'nokaru-web-session',
  hooks: {
    before: [
      {
        // §2, a backstop for Better Auth's own endpoints, and for the engine's session lookup, which
        // goes through them (Security on #856): a web session's token on any carrier is refused unless
        // the web-session middleware marked the request as the web path, and an expired one is
        // revoked first, wherever it's sent. Fails closed: no request context is no mark
        matcher: () => true,
        handler: createAuthMiddleware(async (ctx) => {
          const tokens = carriedTokens(ctx.headers);
          if (tokens.length === 0) return;
          const strapi = strapiOf();
          if (!strapi) throw APIError.from('UNAUTHORIZED', { code: 'UNAUTHORIZED', message: 'Not signed in' });
          const state = (strapi.requestContext?.get?.() as { state?: Record<string, unknown> } | undefined)?.state;
          const onWebPath = state?.nokaruWeb === true || state?.nokaruWebSession === true;
          const known = notWebSessions(strapi);
          for (const token of tokens) {
            if (known?.has(`t:${token}`)) continue;
            const row = (await strapi.db.query(SESSION_UID).findOne({ where: { token }, select: ['id', 'kind', 'createdAt', 'lastActiveAt'] })) as {
              id: number;
              kind?: string | null;
              createdAt: string | Date;
              lastActiveAt?: string | Date | null;
            } | null;
            if (row?.kind !== 'web') {
              if (row) known?.add(`t:${token}`);
              continue;
            }
            if (!webSessionLive(row)) {
              await strapi.db.query(SESSION_UID).delete({ where: { id: row.id } });
              throw APIError.from('UNAUTHORIZED', { code: 'UNAUTHORIZED', message: 'Not signed in' });
            }
            if (!onWebPath) throw APIError.from('UNAUTHORIZED', { code: 'UNAUTHORIZED', message: 'Not signed in' });
          }
        }),
      },
    ],
  },
  schema: {
    session: {
      fields: {
        kind: { type: 'string', required: false, defaultValue: 'app', input: false },
        lastActiveAt: { type: 'date', required: false, input: false },
      },
    },
  },
  init() {
    return {
      options: {
        databaseHooks: {
          session: {
            create: { before: async (session: Plain) => ({ data: { ...session, kind: kindOfRequest(), lastActiveAt: new Date() } }) },
            // The kind is set once: no update changes it
            update: {
              before: async (session: Plain) => {
                if (!('kind' in session)) return undefined;
                const { kind: _kind, ...rest } = session;
                return { data: rest };
              },
            },
          },
        },
      },
    };
  },
});
