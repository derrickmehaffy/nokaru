import type { Core } from '@strapi/strapi';

import { ToolError } from '../plugins/end-users-mcp/server/services/registry';
import type { AccessGrant } from '../plugins/end-users-mcp/server/services/tokens';
import { localDateOf } from '../shared/dates';
import { LocalDate } from '../shared/schemas';
import { allows, breakWritesOn, type Areas } from './mcp-areas';
import { assertUnchanged, claimConfirm, issueConfirm, type Claim } from './mcp-confirm';
import { inChange } from './mcp-write';

/**
 * Planned breaks through Claude (docs/contracts/mcp-plan-break.md, #981): add, end early or cancel,
 * through the Document Service so document/pause-rules.ts applies the sync's own rules. Claude never
 * un-pauses a lived day. Ending or cancelling a break that isn't Claude's own (added by Claude and not
 * edited by the user since) needs the user's yes first. Nothing here logs or audits a date.
 */

const PAUSE = 'api::pause.pause';
export type BreakAction = 'add' | 'end' | 'cancel';
export type BreakAnswer = {
  status: 'saved' | 'existing' | 'needs_confirmation';
  say: string;
  action: BreakAction;
  id?: string;
  fromDate?: string;
  toDate?: string;
  confirmToken?: string;
  expiresAt?: string;
};
export interface BreakWriters {
  planBreak(input: Record<string, unknown>): Promise<BreakAnswer>;
}

type PauseRow = { documentId: string; clientId: string; fromDate: string; toDate: string; addedBy: string | null; lastEditedBy: string | null; byClient: string | null; updatedAt: string | Date; deletedAt: unknown };
const SELECT = ['documentId', 'clientId', 'fromDate', 'toDate', 'addedBy', 'lastEditedBy', 'byClient', 'updatedAt', 'deletedAt'];

/** The pause rules' refusals (pauses.md §1), as one plain sentence each with the rule's code. */
const RULE_SAY: Record<string, string> = {
  pause_too_long: 'A break is at most 28 days.',
  pause_too_far_back: 'A break can start at most 14 days back.',
  pause_too_far_ahead: 'A break can start at most a year ahead.',
  pause_overlap: 'That overlaps another break.',
  too_many_pauses: 'There are already 5 breaks still to come; end or cancel one first.',
  pause_history_full: 'There are too many breaks stored; remove an old one in the app first.',
};
export const PAUSE_RULE_CODES = Object.keys(RULE_SAY);
/** A refusal from the pause rules, as the rule's code (or null for any other error). */
export const ruleCodeOf = (error: unknown): string | null => {
  const e = error as { details?: { code?: unknown }; code?: unknown } | null;
  const code = e?.details?.code ?? e?.code;
  return typeof code === 'string' && PAUSE_RULE_CODES.includes(code) ? code : null;
};
const ruleRefusal = (error: unknown): never => {
  const code = ruleCodeOf(error);
  // The rule's code in the sentence, as other connector refusals carry theirs; the status is the closed set's
  if (code) throw new ToolError(`${RULE_SAY[code]} (${code}) Nothing was changed.`, 'conflict');
  throw error;
};

const day = (s: string) => new Date(`${s}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const notAllowed = () => new ToolError('Days off changes are off. Turn them on in Nokaru › Settings › Claude access.', 'not_allowed');
const notFound = () => new ToolError('There’s no break with that id (see list_breaks). Nothing was changed.', 'not_found');
/** Claude's own break: added through Claude, and not edited by the user since (§3). */
export const isClaudesOwn = (row: Pick<PauseRow, 'addedBy' | 'lastEditedBy'>): boolean => row.addedBy === 'mcp' && row.lastEditedBy === 'mcp';

/** §3: an end only shortens, and never before today. */
const endRule = (p: Pick<PauseRow, 'fromDate' | 'toDate'>, onDate: string, today: string): void => {
  const earliest = p.fromDate > today ? p.fromDate : today;
  if (onDate < earliest || onDate >= p.toDate) throw new ToolError(`A break can end only from ${day(earliest)} and before ${day(p.toDate)}; past days are changed in the app. Nothing was changed.`);
};
/** §3: a cancel only before the break starts. */
const cancelRule = (p: Pick<PauseRow, 'fromDate'>, today: string): void => {
  if (p.fromDate <= today) throw new ToolError('That break has started: end it today instead, or change past days in the app. Nothing was changed.');
};

export function breakWriters(strapi: Core.Strapi, grant: AccessGrant, areas: Areas, now: () => Date): BreakWriters {
  const scope = { userId: grant.userId, grantId: grant.grantId, tool: 'plan_break' };
  const todayOf = async (): Promise<string> => {
    const p = (await strapi.db.query('plugin::end-users.profile').findOne({ where: { user: { id: grant.userId } }, select: ['timezone'] })) as { timezone?: string | null } | null;
    return localDateOf(now(), p?.timezone || 'UTC');
  };
  const own = async (id: unknown): Promise<PauseRow> => {
    if (typeof id !== 'string' || !/^[A-Za-z0-9]{1,64}$/.test(id)) throw notFound();
    const row = (await strapi.db.query(PAUSE).findOne({ where: { documentId: id, owner: { id: grant.userId }, deletedAt: null }, select: SELECT })) as PauseRow | null;
    if (!row) throw notFound();
    return row;
  };
  const date = (v: unknown, field: string): string => {
    const parsed = LocalDate.safeParse(v);
    if (!parsed.success) throw new ToolError(`${field} must be a date like 2026-03-16. Nothing was changed.`);
    return parsed.data;
  };

  return {
    async planBreak(input) {
      if (!breakWritesOn() || !allows(areas, 'days_off', 'write')) throw notAllowed();
      const action = input.action;
      if (action !== 'add' && action !== 'end' && action !== 'cancel') throw new ToolError('Send action: add, end or cancel. Nothing was changed.');

      if (action === 'add') {
        const fromDate = date(input.fromDate, 'fromDate');
        const toDate = date(input.toDate, 'toDate');
        const clientId = typeof input.clientId === 'string' ? input.clientId : '';
        // A retry: the stored pause as it is, whatever dates came with it (QA 3 on #1104)
        const held = clientId ? ((await strapi.db.query(PAUSE).findOne({ where: { clientId, owner: { id: grant.userId } }, select: SELECT })) as PauseRow | null) : null;
        // A tombstoned one says so (QA 3 on #1108): the retry never brings it back
        if (held) return { status: 'existing', action, id: held.documentId, fromDate: held.fromDate, toDate: held.toDate, say: held.deletedAt ? 'That break was removed since; nothing was changed. Use a new clientId to plan another.' : 'That break is already saved.' };
        let made: { documentId: string };
        try {
          made = await inChange(strapi, grant, 'plan_break', PAUSE, async () => {
            const entry = (await strapi.documents(PAUSE as never).create({
              data: { clientId, fromDate, toDate, owner: { set: [{ documentId: grant.userDocumentId }] }, addedBy: 'mcp', lastEditedBy: 'mcp', byClient: grant.clientHost || null } as never,
            })) as unknown as { documentId: string; clientId: string; updatedAt: string };
            // A create has nothing before it: its undo tombstones the pause
            return { entry, snapshot: null };
          });
        } catch (error) {
          return ruleRefusal(error);
        }
        return { status: 'saved', action, id: made.documentId, fromDate, toDate, say: `Planned a break from ${day(fromDate)} to ${day(toDate)}. The user can see and undo it in the app.` };
      }

      const row = await own(input.id);
      const today = await todayOf();
      let change: Record<string, unknown>;
      let ask: string;
      if (action === 'end') {
        const onDate = input.onDate === undefined ? today : date(input.onDate, 'onDate');
        // Never un-pauses a lived day, and only shortens (§3)
        endRule(row, onDate, today);
        change = { toDate: onDate };
        ask = `End the break on ${day(onDate)} instead of ${day(row.toDate)}?`;
      } else {
        cancelRule(row, today);
        change = { deletedAt: now().toISOString() };
        ask = `Cancel the break from ${day(row.fromDate)} to ${day(row.toDate)}?`;
      }
      // The arguments the token binds (never the clientId)
      const hashed = { action, id: row.documentId, onDate: change.toDate ?? null };
      const token = typeof input.confirmToken === 'string' && input.confirmToken.length > 0 ? input.confirmToken : null;
      const needsYes = !isClaudesOwn(row);
      if (needsYes && !token) {
        const issued = await issueConfirm(strapi, scope, hashed, { documentId: row.documentId, updatedAt: row.updatedAt });
        return { status: 'needs_confirmation', action, id: row.documentId, say: `${ask} Ask the user, then call again with the same arguments and this confirmToken.`, ...issued };
      }
      const claim: Claim | null = token ? await claimConfirm(strapi, scope, token, hashed) : null;
      let after: PauseRow;
      try {
        await inChange(strapi, grant, 'plan_break', PAUSE, async () => {
          // Read again inside the lock: the token's pause, unchanged since the preview
          const fresh = (await strapi.db.query(PAUSE).findOne({ where: { documentId: row.documentId, owner: { id: grant.userId } }, select: SELECT })) as PauseRow | null;
          if (!fresh || fresh.deletedAt) throw notFound();
          if (claim) assertUnchanged(claim, fresh);
          // Security on #1108: without a token, the break must still be exactly the one checked above (Claude's
          // own, unchanged), else an app edit in between would skip the user's yes
          else if (!isClaudesOwn(fresh) || new Date(fresh.updatedAt).getTime() !== new Date(row.updatedAt).getTime())
            throw new ToolError('That break was changed since. Nothing was changed: call list_breaks and try again.', 'changed_since');
          // The date rules again, on the break as it is now
          if (action === 'end') endRule(fresh, change.toDate as string, today);
          else cancelRule(fresh, today);
          const entry = (await strapi.documents(PAUSE as never).update({
            documentId: row.documentId,
            data: { ...change, lastEditedBy: 'mcp', byClient: grant.clientHost || null } as never,
          })) as unknown as { documentId: string; clientId: string; updatedAt: string };
          // The fields before (dates only, and the marks): the undo restores them
          const snapshot = action === 'end' ? { toDate: fresh.toDate, lastEditedBy: fresh.lastEditedBy, byClient: fresh.byClient } : { deletedAt: null, lastEditedBy: fresh.lastEditedBy, byClient: fresh.byClient };
          return { entry, snapshot };
        });
        after = (await strapi.db.query(PAUSE).findOne({ where: { documentId: row.documentId }, select: SELECT })) as PauseRow;
      } catch (error) {
        return ruleRefusal(error);
      }
      const said = action === 'end' ? `The break now ends on ${day(after.toDate)}.` : `Cancelled the break from ${day(row.fromDate)} to ${day(row.toDate)}.`;
      return { status: 'saved', action, id: row.documentId, fromDate: after.fromDate, toDate: after.toDate, say: `${said} The user can see and undo it in the app.` };
    },
  };
}
