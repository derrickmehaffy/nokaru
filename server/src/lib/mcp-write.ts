import type { Core } from '@strapi/strapi';

import { ToolError } from '../plugins/end-users-mcp/server/services/registry';
import type { AccessGrant } from '../plugins/end-users-mcp/server/services/tokens';
import { localDateOf } from '../shared/dates';
import { DayOffInput, LocalDate, WeightEntryInput } from '../shared/schemas';
import { allows, effectiveAreas, type Area, type Areas } from './mcp-areas';
import { MARKED_UIDS, type MarkedUid } from './mcp-marker';
import { getOwnProfile, listOwned, type OwnedWriters, type WriteAnswer } from './owned';
import { acquireOwnerLock } from './owner-lock';

/**
 * The Claude connector's writes (M7b, docs/contracts/mcp-write.md §4–§6). A write tool gets only
 * these, bound to the verified grant (SEC-034), and **only its own operation**: the registry asks
 * for the writers of one tool, and every other operation is absent. Each one:
 * 1. checks the area at `write` (a tool without it is hidden in the first place; this is the
 *    backstop);
 * 2. checks its input as the app's create does (the shared zod schema), and the date in the user's
 *    time zone (today by default, at most 30 days back, never in the future);
 * 3. is idempotent by `clientId` (requirement 14);
 * 4. writes the entry with the server-owned marker (`addedBy: 'mcp'`, `byClient`) and the change
 *    log row (`mcp-change`) in one transaction, under the owner's lock.
 * The registry has already reserved the write against the daily caps and audits it.
 *
 * **Weights and days off are insert-only** (requirement 11): there is no update or delete for those
 * types here, and a lint rule and a test keep it so.
 */

const WEIGHT = 'api::weight-entry.weight-entry';
const DAY_OFF = 'api::day-off.day-off';
const CHANGE = 'api::mcp-change.mcp-change';

/** How far back an MCP write may date an entry, in the user's days (mcp-write.md §4, "Dates"). */
export const MAX_DAYS_BACK = 30;

/** The type of each marked uid, as the change log and the app's history name it. */
export const CHANGE_TYPE: Record<MarkedUid, 'meal' | 'weight' | 'day_off'> = {
  'api::meal-entry.meal-entry': 'meal',
  'api::weight-entry.weight-entry': 'weight',
  'api::day-off.day-off': 'day_off',
};

/** Which writer each write tool gets, and the area it writes. */
export const TOOL_WRITERS = {
  log_weight: { method: 'logWeight', area: 'weights' },
  mark_day_off: { method: 'markDayOff', area: 'days_off' },
} as const satisfies Record<string, { method: keyof OwnedWriters; area: Area }>;
type WriteTool = keyof typeof TOOL_WRITERS;

const shiftDate = (localDate: string, days: number): string => new Date(Date.parse(`${localDate}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * The date an MCP write is for, checked in the user's zone: `requested`, or today when absent; never
 * after today, and at most MAX_DAYS_BACK before it. Anything else is a tool error that writes nothing.
 */
export function writeDate(requested: unknown, timezone: string, now = new Date()): string {
  const today = localDateOf(now, timezone);
  if (requested === undefined || requested === null) return today;
  if (!LocalDate.safeParse(requested).success) throw new ToolError('The date must be a real date as YYYY-MM-DD.');
  const date = requested as string;
  if (date > today) throw new ToolError(`That date is in the future in your time zone (today is ${today}). Nothing was saved.`);
  if (date < shiftDate(today, -MAX_DAYS_BACK)) throw new ToolError(`That date is more than ${MAX_DAYS_BACK} days ago. Add older entries in the app. Nothing was saved.`);
  return date;
}

/** Noon on `localDate` in `timezone`, as an instant: a past weigh-in's time (a whole-day date). */
export function zonedNoon(localDate: string, timezone: string): Date {
  const guess = Date.parse(`${localDate}T12:00:00Z`);
  // The zone's offset at that instant: its wall clock there, read as UTC, minus the instant
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(guess))
    .reduce<Record<string, string>>((acc, p) => ({ ...acc, [p.type]: p.value }), {});
  const wall = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour) % 24, Number(parts.minute), Number(parts.second));
  return new Date(guess - (wall - guess));
}

type Row = { id: number; documentId: string; clientId: string; deletedAt: string | null; updatedAt: string | Date; owner?: { id: number } | null };
const TAKEN = 'That clientId was already used for something else. Send a new one; nothing was saved.';

/**
 * Requirement 14: an existing `clientId` of this owner and type, live, answers that entry (never
 * updated, whatever the payload). One of another type or another owner, or a tombstoned one, is
 * refused, with one text for all three, so it says nothing about anyone else's data.
 */
async function existing(strapi: Core.Strapi, uid: MarkedUid, clientId: string, userId: number): Promise<Row | null> {
  for (const type of MARKED_UIDS) {
    const row = (await strapi.db.query(type).findOne({ where: { clientId }, select: ['id', 'documentId', 'clientId', 'deletedAt', 'updatedAt'], populate: { owner: { select: ['id'] } } })) as Row | null;
    if (!row) continue;
    if (type !== uid || row.owner?.id !== userId || row.deletedAt) throw new ToolError(TAKEN, 'conflict');
    return row;
  }
  return null;
}

/** The user's time zone, which every write's date is checked in. */
async function timezoneOf(strapi: Core.Strapi, grant: AccessGrant): Promise<string> {
  const profile = await getOwnProfile(strapi, grant.userDocumentId, ['timezone']);
  if (!profile?.timezone) throw new ToolError('This account has not finished setting up Nokaru yet. Finish setup in the app first.');
  return profile.timezone as string;
}

/**
 * Creates one entry with the marker and its change-log row, in one transaction under the owner's
 * lock for the type (so a check before it, such as "already a day off", can't race).
 */
async function createMarked(
  strapi: Core.Strapi,
  grant: AccessGrant,
  tool: WriteTool,
  uid: MarkedUid,
  data: Record<string, unknown>,
  check: () => Promise<void>
): Promise<{ documentId: string; clientId: string }> {
  // Its own key: the create's document middlewares (live-key-unique) take `${uid}:${owner}` inside
  const release = await acquireOwnerLock(`mcp-write:${uid}:${grant.userId}`);
  try {
    return await strapi.db.transaction(async ({ onCommit, onRollback }: { onCommit(cb: () => void): void; onRollback(cb: () => void): void }) => {
      onCommit(release);
      onRollback(release);
      await check();
      const created = (await strapi.documents(uid as never).create({
        data: { ...data, owner: { set: [{ documentId: grant.userDocumentId }] }, addedBy: 'mcp', lastEditedBy: null, byClient: grant.clientHost || null } as never,
      })) as unknown as { id: number; documentId: string; clientId: string; updatedAt: string | Date };
      await strapi.db.query(CHANGE).create({
        data: {
          owner: grant.userId,
          grantId: grant.grantId,
          tool,
          type: CHANGE_TYPE[uid],
          entryDocumentId: created.documentId,
          entryClientId: created.clientId,
          byClient: grant.clientHost || null,
          // A create has nothing before it: its undo tombstones the entry
          snapshot: null,
          entryUpdatedAt: created.updatedAt,
        },
      });
      return { documentId: created.documentId, clientId: created.clientId };
    });
  } catch (error) {
    release();
    throw error;
  }
}

const notAllowed = () => new ToolError('Not allowed: this connection can’t make that change. The user can allow it in the app, under Settings › Claude access.', 'not_allowed');

/** A refusal of the app's own schema, without echoing what was sent. */
const invalid = (what: string) => new ToolError(`That ${what} isn't valid. Nothing was saved.`);

function writersOf(strapi: Core.Strapi, grant: AccessGrant, areas: Areas, now: () => Date): Required<OwnedWriters> {
  const must = (area: Area) => {
    if (!allows(areas, area, 'write')) throw notAllowed();
  };
  return {
    async logWeight(input): Promise<WriteAnswer> {
      must('weights');
      const timezone = await timezoneOf(strapi, grant);
      const at = now();
      const localDate = writeDate(input.localDate, timezone, at);
      const parsed = WeightEntryInput.safeParse({
        clientId: input.clientId,
        localDate,
        // Today's weigh-in is now; an earlier day's is that day's noon
        measuredAt: (localDate === localDateOf(at, timezone) ? at : zonedNoon(localDate, timezone)).toISOString(),
        weightKg: input.kg,
        source: 'manual',
        externalId: null,
      });
      if (!parsed.success) throw invalid('weigh-in');
      const found = await existing(strapi, WEIGHT, parsed.data.clientId, grant.userId);
      if (found) return { documentId: found.documentId, clientId: found.clientId, localDate, status: 'existing' };
      const created = await createMarked(strapi, grant, 'log_weight', WEIGHT, parsed.data, async () => {
        // The app shows one weigh-in per day (the later wins), so a second would replace the first:
        // refused. Only the weigh-ins this grant may read count (Health Connect ones only when
        // shared), so the answer says nothing about data it can't see
        const sameDay = await listOwned(strapi, WEIGHT, { userId: grant.userId, areas }, { fields: ['documentId'], where: { localDate }, limit: 1 });
        if (sameDay.rows.length > 0) throw new ToolError(`There's already a weigh-in on ${localDate}, and Nokaru shows one per day. The user can change it in the app. Nothing was saved.`, 'conflict');
      });
      return { ...created, localDate, status: 'created' };
    },

    async markDayOff(input): Promise<WriteAnswer> {
      must('days_off');
      const timezone = await timezoneOf(strapi, grant);
      const localDate = writeDate(input.localDate, timezone, now());
      const parsed = DayOffInput.safeParse({ clientId: input.clientId, localDate, note: null });
      if (!parsed.success) throw invalid('day off');
      const found = await existing(strapi, DAY_OFF, parsed.data.clientId, grant.userId);
      if (found) return { documentId: found.documentId, clientId: found.clientId, localDate, status: 'existing' };
      const created = await createMarked(strapi, grant, 'mark_day_off', DAY_OFF, parsed.data, async () => {
        const sameDay = await listOwned(strapi, DAY_OFF, { userId: grant.userId, areas }, { fields: ['documentId'], where: { localDate }, limit: 1 });
        if (sameDay.rows.length > 0) throw new ToolError(`${localDate} is already a day off. Nothing was saved.`, 'conflict');
      });
      return { ...created, localDate, status: 'created' };
    },
  };
}

/**
 * The registry's writer factory (registry.setWriters): for one call of one write tool, only that
 * tool's operation, bound to the grant this call verified (its user, its areas as stored now, its
 * client host for the marker). An unknown tool gets nothing.
 */
export const ownedWriters =
  (strapi: Core.Strapi, now: () => Date = () => new Date()) =>
  (grant: AccessGrant, tool: string): OwnedWriters => {
    if (!Object.prototype.hasOwnProperty.call(TOOL_WRITERS, tool)) return Object.freeze({});
    const { method } = TOOL_WRITERS[tool as WriteTool];
    const all = writersOf(strapi, grant, effectiveAreas(grant.areas, grant.includeHealthConnect), now);
    return Object.freeze({ [method]: all[method] }) as OwnedWriters;
  };

/** Every operation the writers have, for the insert-only test (requirement 11). */
export const writerMethods = (): string[] => Object.keys(writersOf({} as Core.Strapi, {} as AccessGrant, {}, () => new Date()));
