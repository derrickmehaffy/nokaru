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

import { PLUGIN_PATH } from '../plugins/end-users-mcp/server/config';

type Plain = Record<string, unknown>;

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

export const webSessionFields = (): BetterAuthPlugin => ({
  id: 'nokaru-web-session',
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
