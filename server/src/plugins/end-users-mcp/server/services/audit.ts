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

/** The live gym commands' caps (config.liveCaps, mcp-live-gym.md §8). */
export interface LiveCaps {
  perGrantPerDay: number;
  perUserPerDay: number;
  perGrantPerMinute: number;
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

    /**
     * Reserves one live gym command (mcp-live-gym.md §8), against its own caps, separate from
     * writeCaps: today's (UTC) attempts of the grant and of the user across their grants, and the
     * grant's in the last minute. Past any, null (the call is refused and doesn't count). Otherwise
     * the attempt's audit row (`live: true`, status `pending`) is written and its id answered: every
     * attempt counts, a `needs_confirmation` answer and "not in a workout" included.
     *
     * The count and the insert are one transaction under the user's lock: on this instance the
     * in-process queue, and across instances a Postgres advisory lock held until it commits, so
     * parallel calls can't pass a cap (`localLock: false` is for the tests that prove the latter).
     */
    async reserveLive(entry: WriteReservation, caps: LiveCaps, now = new Date(), options: { localLock?: boolean } = {}): Promise<number | null> {
      const run = (): Promise<number | null> =>
        strapi.db.transaction(async ({ trx }: { trx: unknown }) => {
          if (String((strapi.db as unknown as { dialect: { client: string } }).dialect.client) === 'postgres') {
            await (strapi.db.connection.raw('select pg_advisory_xact_lock(hashtextextended(?, 0))', [`mcp-live-caps:${entry.userId}`]) as unknown as { transacting(t: unknown): Promise<unknown> }).transacting(trx);
          }
          const since = utcDayStart(now);
          const minute = new Date(now.getTime() - 60_000);
          const ofGrantMinute = await strapi.db.query(AUDIT).count({ where: { grantId: entry.grantId, live: true, createdAt: { $gt: minute } } });
          if (ofGrantMinute >= caps.perGrantPerMinute) return null;
          const ofGrant = await strapi.db.query(AUDIT).count({ where: { grantId: entry.grantId, live: true, createdAt: { $gte: since } } });
          if (ofGrant >= caps.perGrantPerDay) return null;
          const ofUser = await strapi.db.query(AUDIT).count({ where: { user: { id: entry.userId }, live: true, createdAt: { $gte: since } } });
          if (ofUser >= caps.perUserPerDay) return null;
          const row = (await strapi.db.query(AUDIT).create({
            data: { user: entry.userId, grantId: entry.grantId, clientId: entry.clientId, tool: entry.tool.slice(0, 64), scope: entry.scope, status: 'pending', write: false, live: true, createdAt: now },
          })) as { id: number };
          return row.id;
        }) as unknown as Promise<number | null>;
      return options.localLock === false ? run() : withUserLock(entry.userId, run);
    },

    /** The outcome of a reserved write: its status, and the entry it touched (ids only; for an undo, the id it reverted). */
    async finishWrite(id: number, outcome: { status: string; latencyMs?: number; resultChars?: number; entryDocumentId?: string | null; revertedId?: string | null }): Promise<void> {
      try {
        await strapi.db.query(AUDIT).update({
          where: { id },
          data: {
            status: outcome.status.slice(0, 32),
            latencyMs: outcome.latencyMs ?? null,
            resultChars: outcome.resultChars ?? null,
            entryDocumentId: outcome.entryDocumentId ? outcome.entryDocumentId.slice(0, 64) : null,
            revertedId: outcome.revertedId ? outcome.revertedId.slice(0, 64) : null,
          },
        });
      } catch (error) {
        strapi.log.warn(`[end-users-mcp] audit not written: ${(error as Error).name}`);
      }
    },

    /**
     * A connection's access history (mcp-one-connector.md §3): its level changes, newest first, as
     * `{ at, area, from, to, reason }`, paged by `before` (a row id) like claude-changes, at most 50
     * a page. A settings row's tool is `area:<area>`, its status `<from>-><to>`, and its scope the
     * reason (`app`, `migration`, `cutoff`; none on rows from before, which were the app's). Ids and
     * levels only.
     */
    async levelHistory(userId: number, grantId: number, opts: { before?: unknown; limit?: unknown }) {
      const MAX = 50;
      const before = typeof opts.before === 'string' && /^[1-9]\d{0,15}$/.test(opts.before) ? Number(opts.before) : null;
      const asked = typeof opts.limit === 'string' && /^\d{1,6}$/.test(opts.limit) ? Number(opts.limit) : MAX;
      const limit = Math.min(MAX, Math.max(1, asked));
      const rows = (await strapi.db.query(AUDIT).findMany({
        where: { user: { id: userId }, grantId, tool: { $startsWith: 'area:' }, ...(before !== null ? { id: { $lt: before } } : {}) },
        select: ['id', 'tool', 'status', 'scope', 'createdAt'],
        orderBy: [{ id: 'desc' }],
        limit: limit + 1,
      })) as Array<{ id: number; tool: string; status: string; scope: string | null; createdAt: Date | string }>;
      const page = rows.slice(0, limit);
      const LEVEL = /^(none|read|write)->(none|read|write)$/;
      return {
        history: page.flatMap((r) => {
          const levels = LEVEL.exec(r.status);
          if (!levels) return [];
          const at = r.createdAt instanceof Date ? r.createdAt.toISOString() : new Date(r.createdAt).toISOString();
          const reason = r.scope === 'migration' || r.scope === 'cutoff' ? r.scope : 'app';
          return [{ at, area: r.tool.slice('area:'.length), from: levels[1], to: levels[2], reason }];
        }),
        nextBefore: rows.length > limit ? page[page.length - 1].id : null,
      };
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
