import type { Core } from '@strapi/strapi';
import { z } from 'zod';

import { clearEasedWarmups } from '../middlewares/validate-input';
import { isLiftId } from '../shared/gym/lift-ids';
import { IMPORT_SOURCES, WorkoutSessionInput, sessionRepeatIssues } from '../shared/schemas';
import { windowToday } from './date-window';
import { withSharedLock } from './owner-lock';

/**
 * Imported lift history (docs/contracts/gym.md "Imported sessions", #955): a batch of sessions from
 * Strong or Hevy, parsed on the phone, stored here all or nothing. Owner-only; idempotent on
 * clientId; a tombstoned import is restored; never Claude's write, never the live gym.
 */

const SESSION = 'api::workout-session.workout-session';
export const IMPORT_MAX_BATCH = 100;
/** gym.md: created or restored imports a day per owner (UTC). */
export const IMPORT_PER_DAY = 3000;
/** gym.md: an import's own date window, from here to today plus 2 days (sync's one year would refuse history). */
export const IMPORT_FLOOR = '2010-01-01';

const day = (iso: string) => iso.slice(0, 10);
const ceiling = () => {
  const d = windowToday();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 2)).toISOString().slice(0, 10);
};
const inWindow = (date: string) => date >= IMPORT_FLOOR && date <= ceiling();

/** One imported session: an ordinary session, marked, with the placeholders and none of the links. */
export const ImportSession = WorkoutSessionInput.extend({
  importedFrom: z.enum(IMPORT_SOURCES),
  sequenceNo: z.literal(1),
  planWeek: z.literal(1),
  gymId: z.null().optional(),
  repeatOf: z.null().optional(),
  routineId: z.null().optional(),
  // supersets.md §3 (QA 3 on #1061): an import carries no groups, so none can skip the done-set check
  supersets: z.null().optional(),
  routineName: z.null().optional(),
  planId: z.null().optional(),
  planDay: z.null().optional(),
  planRevision: z.null().optional(),
  planWeekNo: z.null().optional(),
})
  .strict()
  .superRefine((s, ctx) => {
    // Security on #1041: data from an outside file names only lifts
    s.sets.forEach((set, i) => {
      if (!isLiftId(set.exerciseId)) ctx.addIssue({ code: 'custom', path: ['sets', i, 'exerciseId'], message: 'Not a lift id' });
      if (set.swapId != null && !isLiftId(set.swapId)) ctx.addIssue({ code: 'custom', path: ['sets', i, 'swapId'], message: 'Not a lift id' });
    });
    if (!inWindow(s.localDate)) ctx.addIssue({ code: 'custom', path: ['localDate'], message: `From ${IMPORT_FLOOR} to today` });
    if (!inWindow(day(s.startedAt))) ctx.addIssue({ code: 'custom', path: ['startedAt'], message: `From ${IMPORT_FLOOR} to today` });
    if (s.endedAt && !inWindow(day(s.endedAt))) ctx.addIssue({ code: 'custom', path: ['endedAt'], message: `From ${IMPORT_FLOOR} to today` });
    for (const issue of sessionRepeatIssues(s)) ctx.addIssue({ code: 'custom', path: issue.path, message: issue.message });
  });
export type ImportSession = z.infer<typeof ImportSession>;

export const ImportBody = z.strictObject({ sessions: z.array(z.unknown()).min(1).max(IMPORT_MAX_BATCH) });

export type ImportResult = { clientId: string; status: 'created' | 'exists' | 'restored'; documentId: string };

/** A refusal of the whole batch: the index of the first bad session and its issues (paths and codes, never values). */
export class ImportRefused extends Error {
  constructor(
    readonly status: 400 | 409 | 429,
    readonly code: 'invalid_import' | 'client_id_taken' | 'import_daily_limit',
    readonly details: Record<string, unknown>
  ) {
    super(code);
  }
}

/** Every session parsed, or the first bad one's index and issues. */
export function parseBatch(raw: unknown[]): ImportSession[] {
  const out: ImportSession[] = [];
  const seen = new Set<string>();
  raw.forEach((item, index) => {
    const parsed = ImportSession.safeParse(item);
    if (!parsed.success) {
      throw new ImportRefused(400, 'invalid_import', { index, issues: parsed.error.issues.map((i) => ({ path: i.path.map(String), code: i.code })) });
    }
    if (seen.has(parsed.data.clientId)) throw new ImportRefused(400, 'invalid_import', { index, issues: [{ path: ['clientId'], code: 'duplicate' }] });
    seen.add(parsed.data.clientId);
    const session = { ...parsed.data } as Record<string, unknown>;
    clearEasedWarmups(session);
    out.push(session as ImportSession);
  });
  return out;
}

const startOfUtcDay = (at: Date) => new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));

type Stored = { id: number; documentId: string; clientId: string; deletedAt: string | Date | null; importedFrom: string | null; owner?: { id: number } | null };

/**
 * Stores a parsed batch for the owner, in one transaction under the owner's import lock: the cap is
 * read and the rows written together, so two imports at once can't pass it. A live session the owner
 * has answers `exists`; a tombstoned import of theirs is restored; any other clientId the database
 * holds (another account's, or a deleted Nokaru session) refuses the batch.
 */
export async function importSessions(strapi: Core.Strapi, userId: number, sessions: ImportSession[], now: Date = new Date()): Promise<ImportResult[]> {
  return withSharedLock(strapi, `workout-import:${userId}`, () =>
    strapi.db.transaction(async () => {
      const ids = sessions.map((s) => s.clientId);
      const found = (await strapi.db.query(SESSION).findMany({
        where: { clientId: { $in: ids } },
        select: ['id', 'documentId', 'clientId', 'deletedAt', 'importedFrom'],
        populate: { owner: { select: ['id'] } },
      })) as Stored[];
      const byId = new Map(found.map((r) => [r.clientId, r]));
      const plan = sessions.map((s, index) => {
        const row = byId.get(s.clientId);
        if (!row) return { s, action: 'create' as const };
        if (row.owner?.id !== userId) throw new ImportRefused(409, 'client_id_taken', { index });
        if (row.deletedAt == null) return { s, action: 'exists' as const, row };
        if (row.importedFrom == null) throw new ImportRefused(409, 'client_id_taken', { index });
        return { s, action: 'restore' as const, row };
      });
      const writes = plan.filter((p) => p.action !== 'exists').length;
      if (writes > 0) {
        const since = startOfUtcDay(now);
        const today = await strapi.db.query(SESSION).count({ where: { owner: { id: userId }, importedAt: { $gte: since } } });
        const cap = strapi.config.get('api.import.perDay') as unknown;
        if (today + writes > (typeof cap === 'number' && cap > 0 ? cap : IMPORT_PER_DAY)) {
          throw new ImportRefused(429, 'import_daily_limit', { retryAfter: Math.ceil((since.getTime() + 86_400_000 - now.getTime()) / 1000) });
        }
      }
      const results: ImportResult[] = [];
      for (const p of plan) {
        if (p.action === 'exists') {
          results.push({ clientId: p.s.clientId, status: 'exists', documentId: p.row.documentId });
          continue;
        }
        const data = { ...p.s, gymId: null, repeatOf: null, routineId: null, routineName: null, planId: null, planDay: null, planRevision: null, planWeekNo: null, importedAt: now };
        if (p.action === 'restore') {
          const doc = (await strapi.documents(SESSION as never).update({ documentId: p.row.documentId, data: { ...data, deletedAt: null } as never })) as unknown as { documentId: string } | null;
          // Never reported restored unless it was: a missing row fails the batch (the transaction rolls back)
          if (!doc?.documentId) throw new Error('import: restore found no row');
          results.push({ clientId: p.s.clientId, status: 'restored', documentId: doc.documentId });
        } else {
          const doc = (await strapi.documents(SESSION as never).create({ data: { ...data, owner: userId, setsRev: 0 } as never })) as unknown as { documentId: string } | null;
          if (!doc?.documentId) throw new Error('import: create returned no row');
          results.push({ clientId: p.s.clientId, status: 'created', documentId: doc.documentId });
        }
      }
      return results;
    })
  );
}
