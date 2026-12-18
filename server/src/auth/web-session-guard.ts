import type { Core } from '@strapi/strapi';

import { notWebSessions, SESSION_UID, webSessionLive } from './web-session';

/**
 * The web session's backstop (docs/contracts/web-session.md §2; Security on #856). Every consumer of
 * the engine's `lookupSession` (the content-API strategy, two-factor-required, the sessions list, the
 * connector's pages) gets a `web` session only when the web-session middleware marked the request
 * as the web path. Anything else (no request context, no mark) is refused: it fails closed. The web
 * session's lifetimes are checked here too, and an ended one is revoked, so expiry never depends on
 * the middleware having run. Project code: the vendored plugin stays unpatched.
 */

type Lookup = { session: { id: string; userId: string } | null; credentials?: boolean; [k: string]: unknown };
type Engine = { lookupSession(headers: Headers): Promise<Lookup>; revokeSession(userId: string, sessionId: string): Promise<void> };

const guarded = new WeakSet<object>();

/** Whether the request being served is the web path (the middleware's mark). */
const onWebPath = (strapi: Core.Strapi): boolean => {
  const state = (strapi.requestContext?.get?.() as { state?: Record<string, unknown> } | undefined)?.state;
  return state?.nokaruWebSession === true || state?.nokaruWeb === true;
};

const guard = (strapi: Core.Strapi, engine: Engine): Engine => {
  if (guarded.has(engine)) return engine;
  const lookup = engine.lookupSession.bind(engine);
  engine.lookupSession = async (headers: Headers) => {
    const found = await lookup(headers);
    if (!found.session) return found;
    const known = notWebSessions(strapi);
    if (known?.has(`d:${found.session.id}`)) return found;
    const row = (await strapi.db.query(SESSION_UID).findOne({ where: { documentId: found.session.id }, select: ['kind', 'createdAt', 'lastActiveAt'] })) as {
      kind?: string | null;
      createdAt: string | Date;
      lastActiveAt?: string | Date | null;
    } | null;
    if (row?.kind !== 'web') {
      if (row) known?.add(`d:${found.session.id}`);
      return found;
    }
    // A refusal carries no cookies: the lookup may have just refreshed the web session's (QA 3 on #856)
    const refused = { ...found, session: null, credentials: true, setCookies: [] };
    if (!webSessionLive(row)) {
      await engine.revokeSession(found.session.userId, found.session.id);
      return refused;
    }
    return onWebPath(strapi) ? found : refused;
  };
  guarded.add(engine);
  return engine;
};

/** Wraps the engine service's `get`, so every engine it hands out is guarded. */
export function installWebSessionGuard(strapi: Core.Strapi): void {
  const service = strapi.plugin('end-users').service('engine') as { get(): Engine };
  const get = service.get.bind(service);
  service.get = () => guard(strapi, get());
  // The engine is long-lived: guard it now, at startup, not on the first request (Security on #856)
  service.get();
}
