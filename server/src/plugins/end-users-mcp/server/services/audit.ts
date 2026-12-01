import type { Core } from '@strapi/strapi';

const AUDIT = 'plugin::end-users-mcp.mcp-audit';

export interface AuditEntry {
  userId?: number | null;
  clientId?: string | null;
  tool?: string | null;
  scope?: string | null;
  status: string;
  latencyMs?: number;
  resultChars?: number;
  /** The grant a settings change or a write was on (ids only). */
  grantId?: number | null;
}

/**
 * The MCP audit log: one row per call, for the user's Connected apps screen and for operations.
 * It takes only these fields: **never tokens, codes, arguments or results** (health data).
 * A failure to write is logged and swallowed: auditing never fails a call.
 */
export default ({ strapi }: { strapi: Core.Strapi }) => ({
  async record(entry: AuditEntry): Promise<void> {
    try {
      await strapi.db.query(AUDIT).create({
        data: {
          user: entry.userId ?? null,
          clientId: entry.clientId ?? null,
          tool: entry.tool ? entry.tool.slice(0, 64) : null,
          scope: entry.scope ?? null,
          status: entry.status.slice(0, 32),
          latencyMs: entry.latencyMs ?? null,
          resultChars: entry.resultChars ?? null,
          grantId: entry.grantId ?? null,
        },
      });
    } catch (error) {
      strapi.log.warn(`[end-users-mcp] audit not written: ${(error as Error).name}`);
    }
  },
});
