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
  /** The entry an MCP write or an undo touched (its documentId only; never its contents). */
  entryDocumentId?: string | null;
}

/** The day the write caps count in: UTC, as the estimator's daily limit (mcp-write.md §5). */
export const utcDayStart = (now: Date): Date => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

/** The write caps (config.writeCaps). */
export interface WriteCaps {
  perGrantPerDay: number;
  perUserPerDay: number;
}

export interface WriteReservation {
  userId: number;
  grantId: number;
  clientId: string;
  tool: string;
  scope: string;
}

/**
 * The MCP audit log: one row per call, for the user's Connected apps screen and for operations.
 * It takes only these fields: **never tokens, codes, arguments or results** (health data).
 * A failure to write is logged and swallowed: auditing never fails a call.
 */
export default ({ strapi }: { strapi: Core.Strapi }) => {
  /** One reservation per user at a time on this instance, so concurrent calls can't pass a cap. */
  const locks = new Map<number, Promise<void>>();
  const withUserLock = async <T>(userId: number, run: () => Promise<T>): Promise<T> => {
    const previous = locks.get(userId) ?? Promise.resolve();
    let release!: () => void;
    const tail = previous.then(() => new Promise<void>((resolve) => (release = resolve)));
    locks.set(userId, tail);
    await previous;
    try {
      return await run();
    } finally {
      release();
      if (locks.get(userId) === tail) locks.delete(userId);
    }
  };

  return {
    /**
     * Reserves one MCP write (M7b, mcp-write.md §5): counts today's (UTC) write attempts of the grant
     * and of the user across all their grants, and past either cap answers null (the call is then
     * refused with a 429 tool error and doesn't count). Otherwise it writes the attempt's audit row
     * (`write: true`, status `pending`) and answers its id: **every attempt counts**, whatever its
     * result (a validation refusal, a 404). Unlike record(), a failure here fails the call.
     */
    async reserveWrite(entry: WriteReservation, caps: WriteCaps, now = new Date()): Promise<number | null> {
      return withUserLock(entry.userId, async () => {
        const since = utcDayStart(now);
        const ofGrant = await strapi.db.query(AUDIT).count({ where: { grantId: entry.grantId, write: true, createdAt: { $gte: since } } });
        if (ofGrant >= caps.perGrantPerDay) return null;
        const ofUser = await strapi.db.query(AUDIT).count({ where: { user: { id: entry.userId }, write: true, createdAt: { $gte: since } } });
        if (ofUser >= caps.perUserPerDay) return null;
        const row = (await strapi.db.query(AUDIT).create({
          data: { user: entry.userId, grantId: entry.grantId, clientId: entry.clientId, tool: entry.tool.slice(0, 64), scope: entry.scope, status: 'pending', write: true, createdAt: now },
        })) as { id: number };
        return row.id;
      });
    },

    /** The outcome of a reserved write: its status, and the entry it touched (ids only). */
    async finishWrite(id: number, outcome: { status: string; latencyMs?: number; resultChars?: number; entryDocumentId?: string | null }): Promise<void> {
      try {
        await strapi.db.query(AUDIT).update({
          where: { id },
          data: {
            status: outcome.status.slice(0, 32),
            latencyMs: outcome.latencyMs ?? null,
            resultChars: outcome.resultChars ?? null,
            entryDocumentId: outcome.entryDocumentId ? outcome.entryDocumentId.slice(0, 64) : null,
          },
        });
      } catch (error) {
        strapi.log.warn(`[end-users-mcp] audit not written: ${(error as Error).name}`);
      }
    },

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
            entryDocumentId: entry.entryDocumentId ? entry.entryDocumentId.slice(0, 64) : null,
          },
        });
      } catch (error) {
        strapi.log.warn(`[end-users-mcp] audit not written: ${(error as Error).name}`);
      }
    },
  };
};
