import type { Core } from '@strapi/strapi';

import { pluginConfig } from '../routes';

const CODE = 'plugin::end-users-mcp.mcp-code';
const TOKEN = 'plugin::end-users-mcp.mcp-token';
const GRANT = 'plugin::end-users-mcp.mcp-grant';
const FAMILY = 'plugin::end-users-mcp.mcp-family';
const CLIENT = 'plugin::end-users-mcp.mcp-client';
const AUDIT = 'plugin::end-users-mcp.mcp-audit';
const DAY = 24 * 60 * 60 * 1000;
/** Audit rows, and revoked grants, are kept this long. */
export const AUDIT_RETENTION_DAYS = 90;

type Knex = Core.Strapi['db']['connection'];
type JoinTable = { name: string; joinColumn: { name: string }; inverseJoinColumn: { name: string } };

/**
 * Housekeeping (SEC-026): the daily purge of what has expired, and an end user's MCP rows when the
 * account is deleted (SEC-016's cascade).
 */
export default ({ strapi }: { strapi: Core.Strapi }) => ({
  /** Deletes expired codes, tokens, families, registrations, old audit rows and old revoked grants. Answers counts. */
  async purge(now = new Date()): Promise<Record<string, number>> {
    const config = pluginConfig();
    const ago = (ms: number) => new Date(now.getTime() - ms);
    const count = async (uid: string, where: Record<string, unknown>) => (await strapi.db.query(uid).deleteMany({ where })).count as number;
    const familyCutoff = ago(config.refreshTokenTtl * 1000 + DAY);
    return {
      codes: await count(CODE, { expiresAt: { $lt: ago(60 * 60 * 1000) } }),
      tokens: await count(TOKEN, { expiresAt: { $lt: ago(DAY) } }),
      // A family outlives its longest token by a day, then its marker has nothing left to guard
      families: await count(FAMILY, { createdAt: { $lt: familyCutoff } }),
      clients: await count(CLIENT, { expiresAt: { $lt: ago(DAY) } }),
      audits: await count(AUDIT, { createdAt: { $lt: ago(AUDIT_RETENTION_DAYS * DAY) } }),
      grants: await count(GRANT, { revokedAt: { $lt: ago(AUDIT_RETENTION_DAYS * DAY) } }),
    };
  },

  /**
   * An end user's account is deleted: their grants and every code, token and family of them are
   * hard-deleted; their audit rows are kept, anonymised (the user link removed). Runs in the
   * caller's transaction (`trx`).
   */
  async deleteUser(userId: number, trx: Knex): Promise<Record<string, number>> {
    const grants = (await strapi.db.query(GRANT).findMany({ where: { user: { id: userId } }, select: ['id'] })) as Array<{ id: number }>;
    const ids = grants.map((g) => g.id);
    const done: Record<string, number> = { grants: ids.length, codes: 0, tokens: 0, families: 0, audits: 0 };
    if (ids.length > 0) {
      done.codes = (await strapi.db.query(CODE).deleteMany({ where: { grant: { id: { $in: ids } } } })).count;
      done.tokens = (await strapi.db.query(TOKEN).deleteMany({ where: { grant: { id: { $in: ids } } } })).count;
      done.families = (await strapi.db.query(FAMILY).deleteMany({ where: { grant: { id: { $in: ids } } } })).count;
      await strapi.db.query(GRANT).deleteMany({ where: { id: { $in: ids } } });
    }
    const { joinTable } = strapi.db.metadata.get(AUDIT).attributes.user as unknown as { joinTable: JoinTable };
    done.audits = await trx(joinTable.name).where(joinTable.inverseJoinColumn.name, userId).delete();
    return done;
  },
});
