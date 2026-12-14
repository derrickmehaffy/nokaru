import type { Core } from '@strapi/strapi';

import { ONE_CONNECTOR_WORDING, effectiveAreas, levelOf, type Areas, type Level } from './mcp-areas';
import { refuseDeadGrantCommands } from './mcp-live';
import { withSharedLock } from './owner-lock';
import { PUSHUP_CONSENT_WORDING } from './pushup-rung';

const GRANT = 'plugin::end-users-mcp.mcp-grant';

/**
 * The gym connector's cutoff (mcp-one-connector.md §7): 30 days after the 1.9 app release
 * (2026-12-15, the PM's cut). Tests pin `nokaru.gymConnectorStopsAt` to null in the server's config
 * (tests/helpers/strapi.ts) and set it to move it, so no test depends on today's date.
 */
export const GYM_CONNECTOR_STOPS_AT: string | null = '2027-01-14T00:00:00Z';

/** The cutoff in effect, as an ISO date, or null. */
export const gymStopsAt = (strapi: Core.Strapi): string | null => {
  const value = strapi.config.get('nokaru.gymConnectorStopsAt', GYM_CONNECTOR_STOPS_AT) as unknown;
  return typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? new Date(value).toISOString() : null;
};

/** Whether the cutoff has passed at `now`. */
export const gymCutoffPassed = (strapi: Core.Strapi, now = new Date()): boolean => {
  const at = gymStopsAt(strapi);
  return at !== null && Date.parse(at) <= now.getTime();
};

/** One level change in the connection's access history (§3): ids and levels only, with its reason. */
export async function recordLevelChange(
  strapi: Core.Strapi,
  row: { userId: number; clientId: string | null; grantId: number; area: string; from: Level; to: Level; reason: 'app' | 'migration' | 'cutoff' }
): Promise<void> {
  await strapi.plugin('end-users-mcp').service('audit').record({ userId: row.userId, clientId: row.clientId, grantId: row.grantId, tool: `area:${row.area}`, status: `${row.from}->${row.to}`, scope: row.reason });
}

/**
 * Ends one gym-connector grant at the cutoff (§7): revoked with every token, a `cutoff` row in its
 * access history, and its pending live commands never applied.
 */
export async function cutOffGymGrant(strapi: Core.Strapi, grant: { id: number; userId: number; clientId: string; areas: unknown }): Promise<void> {
  const from = levelOf(effectiveAreas(grant.areas, false, 'gym'), 'gym');
  // Only the first of racing calls (two token checks at the cutoff, or one and the sweep) claims the
  // grant, so its history row is written once (QA 3 on #765); every call still ends its tokens
  const claimed = (await strapi.db.query(GRANT).updateMany({ where: { id: grant.id, revokedAt: null }, data: { revokedAt: new Date() } })) as { count: number };
  await strapi.plugin('end-users-mcp').service('oauth').revokeGrant(grant.id);
  if (claimed.count === 1) await recordLevelChange(strapi, { userId: grant.userId, clientId: grant.clientId, grantId: grant.id, area: 'gym', from, to: 'none', reason: 'cutoff' });
  await refuseDeadGrantCommands(strapi, grant.userId);
}

/** Every live gym-connector grant, once the cutoff has passed (the daily cron; a token check cuts one off on its own). */
export async function sweepGymCutoff(strapi: Core.Strapi, now = new Date()): Promise<number> {
  if (!gymCutoffPassed(strapi, now)) return 0;
  const grants = (await strapi.db.query(GRANT).findMany({
    where: { connector: 'gym', revokedAt: null },
    select: ['id', 'clientId', 'areas'],
    populate: { user: { select: ['id'] } },
  })) as Array<{ id: number; clientId: string; areas: unknown; user: { id: number } | null }>;
  for (const g of grants) if (g.user) await cutOffGymGrant(strapi, { id: g.id, userId: g.user.id, clientId: g.clientId, areas: g.areas });
  return grants.length;
}

/** The consent wordings that named every type `gym` covers now (§7): the draft-F pair, and draft-G. */
const NAMES_GYM_TYPES: readonly string[] = [PUSHUP_CONSENT_WORDING.areas, PUSHUP_CONSENT_WORDING.write, ONE_CONNECTOR_WORDING];

/**
 * The marker that the migration ran, in the core store (audit rows are purged after 90 days, so they
 * can't hold it), so it runs once on every database.
 */
const doneStore = (strapi: Core.Strapi) => strapi.store({ type: 'core', name: 'nokaru', key: 'one-connector-migration' });

/**
 * The one-connector migration (mcp-one-connector.md §7). Never raises anything. Main grants keep
 * their levels, except `gym`:
 * - on a grant whose consent wording didn't name every type the area covers now (anything but
 *   draft-F or draft-G), it becomes `none` (one left at `none` is left alone);
 * - else `write` becomes `read` (it agreed only to `set_pushup_rung`; it would now gain the live
 *   tools and presence).
 * Each change is a `migration` row in the access history. A legacy grant (no stored levels) gets its
 * levels in effect stored, with that change. Gym-connector grants are untouched until the cutoff.
 * Runs once (a marker in the core store), under a lock every instance shares, so a second run changes nothing,
 * even after a user turned Gym back on. It assumes no instance on the old code is still serving once
 * the marker is set (one instance at deploy today): such an instance could still create a draft-F
 * grant at gym write that no later run sees (QA 3 on #765).
 */
export async function migrateToOneConnector(strapi: Core.Strapi): Promise<number> {
  return withSharedLock(strapi, 'mcp:one-connector-migration', async () => {
    if (await doneStore(strapi).get()) return 0;
    const grants = (await strapi.db.query(GRANT).findMany({
      where: { revokedAt: null, $or: [{ connector: null }, { connector: 'main' }] },
      select: ['id', 'clientId', 'areas', 'includeHealthConnect', 'consentVersion'],
      populate: { user: { select: ['id'] } },
    })) as Array<{ id: number; clientId: string; areas: unknown; includeHealthConnect: boolean | null; consentVersion: string | null; user: { id: number } | null }>;
    let changed = 0;
    for (const g of grants) {
      const hc = Boolean(g.includeHealthConnect);
      const current: Areas = effectiveAreas(g.areas, hc, 'main');
      const from = levelOf(current, 'gym');
      const oldWording = !(typeof g.consentVersion === 'string' && NAMES_GYM_TYPES.includes(g.consentVersion));
      const to: Level = oldWording ? 'none' : from === 'write' ? 'read' : from;
      if (to === from) continue;
      await strapi.db.query(GRANT).update({ where: { id: g.id }, data: { areas: { ...current, gym: to } } });
      if (g.user) await recordLevelChange(strapi, { userId: g.user.id, clientId: g.clientId, grantId: g.id, area: 'gym', from, to, reason: 'migration' });
      changed += 1;
    }
    await doneStore(strapi).set({ value: { at: new Date().toISOString() } });
    return changed;
  });
}
