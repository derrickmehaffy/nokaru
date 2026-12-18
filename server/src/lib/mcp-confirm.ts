import { createHash, randomBytes } from 'node:crypto';

import type { Core } from '@strapi/strapi';

import { ToolError } from '../plugins/end-users-mcp/server/services/registry';

/**
 * The confirm step for Claude's deletes and overwriting updates (mcp-write.md §6a; MCP parity P2;
 * Security's review of the design). A tool that needs it answers its first call with a preview the
 * server wrote and a single-use token; the same call again with `confirmToken` makes the change.
 *
 * - The token is 32 random bytes (base64url). Only its SHA-256 is stored, in `api::mcp-confirm`.
 * - It is bound to the grant, the user, the tool, a hash of the zod-parsed arguments (canonical JSON,
 *   `confirmToken` dropped), the entry and its `updatedAt` at the preview. It lives 2 minutes.
 * - **Claiming** looks the token up by its hash together with the grant, user and tool, and burns it
 *   in the same statement (`usedAt` set where it was null), committed on its own: a refusal after it
 *   (another change, the entry changed) leaves it burned, and so does a write that then fails. Only
 *   the grant that owns a token can learn `confirm_mismatch` or `changed_since`.
 * - The write re-checks `updatedAt` **inside** its own transaction under the owner's lock
 *   (`assertUnchanged`), so nothing can change between the check and the write.
 * - The token never goes into a log, an audit row, a change snapshot or an error text.
 */

const CONFIRM = 'api::mcp-confirm.mcp-confirm';
const GRANT = 'plugin::end-users-mcp.mcp-grant';

/** A token's life. */
export const CONFIRM_TTL_MS = 120_000;
/** Pending (unused, unexpired) tokens at most, per grant and per user across their grants. */
export const MAX_PENDING_PER_GRANT = 10;
export const MAX_PENDING_PER_USER = 20;

export const CONFIRM_ERRORS = {
  confirm_invalid: 'That confirmation isn’t valid or has expired. Nothing was changed. Preview the change again and ask the user.',
  confirm_mismatch: 'That confirmation was for a different change. Nothing was changed. Preview this change and ask the user.',
  changed_since: 'This entry changed since the preview. Nothing was changed. Preview it again and ask the user.',
  too_many_pending: 'Too many changes are waiting for confirmation. Confirm or drop them, or wait 2 minutes.',
} as const;
export type ConfirmCode = keyof typeof CONFIRM_ERRORS;

const refuse = (code: ConfirmCode) => new ToolError(CONFIRM_ERRORS[code], code);

/** JSON with keys sorted at every level and `undefined` dropped: equal values, equal text. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map((v) => (v === undefined ? 'null' : canonicalJson(v))).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

/** The hash of a call's arguments, as the tool's schema parsed them, without `confirmToken`. */
export function argsHash(parsedArgs: Record<string, unknown>): string {
  const { confirmToken: _token, ...rest } = parsedArgs;
  void _token;
  return sha256(canonicalJson(rest));
}

/** An entry's `updatedAt` as compared: its instant in milliseconds, never a re-formatted date. */
export function stampOf(updatedAt: unknown): string {
  const ms = updatedAt instanceof Date ? updatedAt.getTime() : typeof updatedAt === 'string' || typeof updatedAt === 'number' ? new Date(updatedAt).getTime() : NaN;
  if (!Number.isFinite(ms)) throw new Error('mcp-confirm: an entry without updatedAt');
  return String(ms);
}

export interface ConfirmScope {
  userId: number;
  grantId: number;
  tool: string;
}

/**
 * Deletes the user's tokens that can never be used: used, expired, or of a grant that is no longer
 * live (revoked, or sharing turned off). Called on every preview, on revoke and on sharing off.
 */
export async function dropDeadConfirms(strapi: Core.Strapi, userId: number, now = new Date()): Promise<void> {
  const live = (await strapi.db.query(GRANT).findMany({ where: { user: { id: userId }, revokedAt: null }, select: ['id'] })) as Array<{ id: number }>;
  await strapi.db.query(CONFIRM).deleteMany({
    where: {
      owner: { id: userId },
      $or: [{ usedAt: { $notNull: true } }, { expiresAt: { $lte: now } }, { grantId: { $notIn: live.map((g) => g.id).concat(-1) } }],
    },
  });
}

/**
 * A preview's token for a change to `entry` (its documentId and updatedAt now). Past the pending caps
 * it refuses with `too_many_pending`. Answers the raw token, once; only its hash is kept.
 */
export async function issueConfirm(
  strapi: Core.Strapi,
  scope: ConfirmScope,
  parsedArgs: Record<string, unknown>,
  entry: { documentId: string; updatedAt: unknown },
  now = new Date()
): Promise<{ confirmToken: string; expiresAt: string }> {
  await dropDeadConfirms(strapi, scope.userId, now);
  const pending = { usedAt: null, expiresAt: { $gt: now } };
  if ((await strapi.db.query(CONFIRM).count({ where: { grantId: scope.grantId, ...pending } })) >= MAX_PENDING_PER_GRANT) throw refuse('too_many_pending');
  if ((await strapi.db.query(CONFIRM).count({ where: { owner: { id: scope.userId }, ...pending } })) >= MAX_PENDING_PER_USER) throw refuse('too_many_pending');
  const raw = randomBytes(32).toString('base64url');
  const expiresAt = new Date(now.getTime() + CONFIRM_TTL_MS);
  await strapi.db.query(CONFIRM).create({
    data: {
      owner: scope.userId,
      tokenHash: sha256(raw),
      grantId: scope.grantId,
      tool: scope.tool.slice(0, 64),
      argsHash: argsHash(parsedArgs),
      entryDocumentId: entry.documentId,
      entryUpdatedAt: stampOf(entry.updatedAt),
      expiresAt,
    },
  });
  return { confirmToken: raw, expiresAt: expiresAt.toISOString() };
}

/** What a claimed token approved: the entry, and its `updatedAt` at the preview. */
export interface Claim {
  entryDocumentId: string;
  stamp: string;
}

/**
 * Claims a token for this call: found only with its grant, user and tool (else `confirm_invalid`),
 * burned at once and committed on its own, then checked against this call's arguments
 * (`confirm_mismatch`). Run it **outside** the write's transaction, before it; then the write checks
 * `assertUnchanged` inside its transaction. Two claims of one token: one wins.
 */
export async function claimConfirm(strapi: Core.Strapi, scope: ConfirmScope, token: unknown, parsedArgs: Record<string, unknown>, now = new Date()): Promise<Claim> {
  if (typeof token !== 'string' || token.length < 20 || token.length > 100) throw refuse('confirm_invalid');
  const row = (await strapi.db.query(CONFIRM).findOne({
    where: { tokenHash: sha256(token), grantId: scope.grantId, owner: { id: scope.userId }, tool: scope.tool, usedAt: null, expiresAt: { $gt: now } },
    select: ['id', 'argsHash', 'entryDocumentId', 'entryUpdatedAt'],
  })) as { id: number; argsHash: string; entryDocumentId: string; entryUpdatedAt: string } | null;
  if (!row) throw refuse('confirm_invalid');
  // Burned whatever happens next; a concurrent claim of the same token finds it used
  const burned = (await strapi.db.query(CONFIRM).updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: now } })) as { count: number };
  if (burned.count !== 1) throw refuse('confirm_invalid');
  if (row.argsHash !== argsHash(parsedArgs)) throw refuse('confirm_mismatch');
  return { entryDocumentId: row.entryDocumentId, stamp: row.entryUpdatedAt };
}

/** Inside the write's transaction, on the entry as read there: still the one previewed, unchanged since. */
export function assertUnchanged(claim: Claim, entry: { documentId: string; updatedAt: unknown } | null): void {
  if (!entry || entry.documentId !== claim.entryDocumentId) throw refuse('confirm_mismatch');
  if (stampOf(entry.updatedAt) !== claim.stamp) throw refuse('changed_since');
}

/**
 * Unlikely numbers (mcp-food-tools.md §4): a `needs_confirmation` answer records what was asked, as
 * a token row no one holds (bound to the grant, user, tool and the call's arguments without
 * `confirm` and `clientId`, for 2 minutes). Nothing about the entry is written, so the call's
 * `clientId` stays free. The pending caps apply as for a preview.
 */
export async function askConfirm(strapi: Core.Strapi, scope: ConfirmScope, asked: Record<string, unknown>, now = new Date()): Promise<void> {
  await issueConfirm(strapi, scope, asked, { documentId: '-', updatedAt: now }, now);
}

/**
 * A `confirm: true` call (§4): it writes only when the same grant asked about exactly these values,
 * unexpired; the ask is burned then. Other values find no ask, so they're checked again.
 */
export async function claimAsked(strapi: Core.Strapi, scope: ConfirmScope, asked: Record<string, unknown>, now = new Date()): Promise<boolean> {
  const row = (await strapi.db.query(CONFIRM).findOne({
    where: { grantId: scope.grantId, owner: { id: scope.userId }, tool: scope.tool, argsHash: argsHash(asked), entryDocumentId: '-', usedAt: null, expiresAt: { $gt: now } },
    select: ['id'],
  })) as { id: number } | null;
  if (!row) return false;
  const burned = (await strapi.db.query(CONFIRM).updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: now } })) as { count: number };
  return burned.count === 1;
}
