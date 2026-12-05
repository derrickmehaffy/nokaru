/**
 * The confirm step for Claude's deletes and overwriting updates (docs/contracts/mcp-write.md §6a):
 * a preview with a single-use token, then the same call with the token. Driven through the MCP
 * endpoint by a test-only write tool on a real meal, so the registry's preview and confirmed audits,
 * the burn-then-recheck order and the cleanup on revoke and sharing off are all the real ones.
 */
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';

import path from 'node:path';

import { localDateOf } from '../../src/shared/dates';
import { DIST_DIR } from '../helpers/env';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as } from '../helpers/users';
import { WRITE_ALL, callTool, errorOf, issueGrant, okOf, q, seedUser, type McpUser } from '../helpers/mcp';

// The running app is the build in dist/: the probe uses its copies of the library, the tool areas
// and ToolError, so the registry recognises the probe's refusals as its own
/* eslint-disable @typescript-eslint/no-require-imports -- the app's own build, typed from source */
const lib = require(path.join(DIST_DIR, 'src/lib/mcp-confirm')) as typeof import('../../src/lib/mcp-confirm');
const { TOOL_AREAS } = require(path.join(DIST_DIR, 'src/lib/mcp-tool-areas')) as typeof import('../../src/lib/mcp-tool-areas');
const { ToolError } = require(path.join(DIST_DIR, 'src/plugins/end-users-mcp/server/services/registry')) as typeof import('../../src/plugins/end-users-mcp/server/services/registry');
/* eslint-enable @typescript-eslint/no-require-imports */
const { CONFIRM_ERRORS, MAX_PENDING_PER_GRANT, MAX_PENDING_PER_USER, argsHash, assertUnchanged, canonicalJson, claimConfirm, issueConfirm, stampOf } = lib;

const MEAL = 'api::meal-entry.meal-entry';
const CONFIRM = 'api::mcp-confirm.mcp-confirm';
const AUDIT = 'plugin::end-users-mcp.mcp-audit';
const CHANGE = 'api::mcp-change.mcp-change';
const TOOL = 'confirm_probe';
const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

/** Runs between the claim and the write's transaction, when a test sets it (an app edit racing). */
let between: (() => Promise<void>) | null = null;

const ProbeInput = z.object({ documentId: z.string().min(1).max(64), description: z.string().min(1).max(80), confirmToken: z.string().max(100).optional() }).strict();

/** The shape a real confirm tool takes (update_recipe in PR B): preview, or claim → recheck → write. */
const probe = {
  name: TOOL,
  title: 'Confirm probe',
  description: 'test',
  scope: 'nokaru.write',
  confirm: true,
  inputSchema: ProbeInput,
  annotations: { readOnlyHint: false, destructiveHint: true },
  handler: async (raw: Record<string, unknown>, ctx: { grant: { userId: number; grantId: number } }) => {
    const args = ProbeInput.parse(raw);
    const strapi = getStrapi();
    const scope = { userId: ctx.grant.userId, grantId: ctx.grant.grantId, tool: TOOL };
    const read = () => strapi.db.query(MEAL).findOne({ where: { documentId: args.documentId, owner: { id: ctx.grant.userId } }, select: ['documentId', 'updatedAt', 'description'] });
    if (args.confirmToken === undefined) {
      const entry = await read();
      if (!entry) throw new ToolError('No such meal.', 'not_found');
      const token = await issueConfirm(strapi, scope, args, entry);
      return { preview: { before: entry.description, after: args.description }, ...token };
    }
    const claim = await claimConfirm(strapi, scope, args.confirmToken, args);
    if (between) await between();
    await strapi.db.transaction(async () => {
      assertUnchanged(claim, await read());
      await strapi.documents(MEAL as never).update({ documentId: args.documentId, data: { description: args.description } as never });
    });
    return { documentId: args.documentId, status: 'updated' };
  },
};

const mealOf = (u: McpUser) =>
  q(MEAL).create({ data: { owner: u.id, clientId: randomUUID(), localDate: localDateOf(new Date(), 'UTC'), eatenAt: new Date(), slot: 'lunch', description: 'Plain soup', calories: 300, proteinG: 10, source: 'ai', estimateStatus: 'done', items: [] } });
const descriptionOf = async (documentId: string) => (await q(MEAL).findOne({ where: { documentId } })).description as string;
const pendingOf = (where: Record<string, unknown>) => q(CONFIRM).count({ where: { ...where, usedAt: null } });

let alice: McpUser;
let bob: McpUser;

beforeAll(async () => {
  await setupStrapi();
  getStrapi().config.set('plugin::end-users-mcp.rateLimit', { perMinute: 100_000, perDay: 100_000 });
  getStrapi().plugin('end-users-mcp').service('registry').registerTool(probe);
  // The probe needs meals write, like delete_meal
  TOOL_AREAS[TOOL] = { write: ['meals'] };
  alice = await seedUser('Confirm Alice');
  bob = await seedUser('Confirm Bob');
});
afterAll(async () => {
  getStrapi().plugin('end-users-mcp').service('registry').unregisterTool(TOOL);
  delete TOOL_AREAS[TOOL];
  await teardownStrapi();
});
afterEach(() => {
  between = null;
});

describe('canonical arguments', () => {
  it('equal values hash equal whatever the key order; undefined and confirmToken are dropped', () => {
    expect(canonicalJson({ b: 1, a: { d: [1, { y: 2, x: 1 }], c: undefined } })).toBe('{"a":{"d":[1,{"x":1,"y":2}]},"b":1}');
    expect(argsHash({ a: 1, b: 'x' })).toBe(argsHash({ b: 'x', a: 1, confirmToken: 'anything' }));
    expect(argsHash({ a: 1 })).not.toBe(argsHash({ a: 2 }));
    expect(argsHash({ a: 1 })).toMatch(/^[0-9a-f]{64}$/);
  });

  it('a stamp is the instant in milliseconds, the same from a Date or its ISO text', () => {
    const at = new Date('2026-12-04T10:11:12.345Z');
    expect(stampOf(at)).toBe(String(at.getTime()));
    expect(stampOf(at.toISOString())).toBe(stampOf(at));
    expect(() => stampOf(null)).toThrow();
  });

  it('only a write tool on the write caps can ask for confirmation', () => {
    const registry = getStrapi().plugin('end-users-mcp').service('registry');
    expect(() => registry.registerTool({ ...probe, name: 'confirm_read', scope: 'nokaru.read', annotations: { readOnlyHint: true } })).toThrow(/confirmation/);
    expect(() => registry.registerTool({ ...probe, name: 'confirm_live', caps: 'live' })).toThrow(/confirmation/);
  });
});

describe('preview, then confirm (§6a)', () => {
  it('a preview changes nothing, is not a write, and stores only the token’s hash', async () => {
    const { raw, grantId } = await issueGrant(alice, WRITE_ALL);
    const meal = await mealOf(alice);
    const answer = okOf(await callTool(raw, TOOL, { documentId: meal.documentId, description: 'Tomato soup' }));
    expect(answer.preview).toEqual({ before: 'Plain soup', after: 'Tomato soup' });
    expect(answer.confirmToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Date.parse(answer.expiresAt) - Date.now()).toBeLessThanOrEqual(120_000);
    expect(await descriptionOf(meal.documentId)).toBe('Plain soup');
    const row = await q(CONFIRM).findOne({ where: { grantId } });
    expect(row.tokenHash).toBe(sha256(answer.confirmToken));
    expect(JSON.stringify(row)).not.toContain(answer.confirmToken);
    expect(row).toMatchObject({ tool: TOOL, entryDocumentId: meal.documentId, entryUpdatedAt: stampOf(meal.updatedAt), usedAt: null });
    const audit = await q(AUDIT).findOne({ where: { grantId, tool: TOOL } });
    expect(audit).toMatchObject({ status: 'preview' });
    expect(audit.write).toBeFalsy();
  });

  it('the same call with the token writes once, audited as a confirmed write; the token never works again', async () => {
    const { raw, grantId } = await issueGrant(alice, WRITE_ALL);
    const meal = await mealOf(alice);
    const args = { documentId: meal.documentId, description: 'Lentil soup' };
    const { confirmToken } = okOf(await callTool(raw, TOOL, args));
    expect(okOf(await callTool(raw, TOOL, { ...args, confirmToken }))).toEqual({ documentId: meal.documentId, status: 'updated' });
    expect(await descriptionOf(meal.documentId)).toBe('Lentil soup');
    const confirmed = await q(AUDIT).findOne({ where: { grantId, tool: TOOL, status: 'confirmed' } });
    expect(confirmed.write).toBe(true);
    expect(errorOf(await callTool(raw, TOOL, { ...args, confirmToken }))).toBe(CONFIRM_ERRORS.confirm_invalid);
  });

  it('different arguments: confirm_mismatch, nothing written, and the token is burned', async () => {
    const { raw } = await issueGrant(alice, WRITE_ALL);
    const meal = await mealOf(alice);
    const args = { documentId: meal.documentId, description: 'Pea soup' };
    const { confirmToken } = okOf(await callTool(raw, TOOL, args));
    expect(errorOf(await callTool(raw, TOOL, { ...args, description: 'Something else', confirmToken }))).toBe(CONFIRM_ERRORS.confirm_mismatch);
    expect(await descriptionOf(meal.documentId)).toBe('Plain soup');
    expect(errorOf(await callTool(raw, TOOL, { ...args, confirmToken }))).toBe(CONFIRM_ERRORS.confirm_invalid);
    expect(await descriptionOf(meal.documentId)).toBe('Plain soup');
  });

  it('another grant’s or another user’s token, with other arguments, is confirm_invalid like an unknown one', async () => {
    const mine = await issueGrant(alice, WRITE_ALL);
    const other = await issueGrant(alice, WRITE_ALL);
    const bobs = await issueGrant(bob, WRITE_ALL);
    const meal = await mealOf(alice);
    const { confirmToken } = okOf(await callTool(mine.raw, TOOL, { documentId: meal.documentId, description: 'Miso soup' }));
    const unknown = errorOf(await callTool(other.raw, TOOL, { documentId: meal.documentId, description: 'x', confirmToken: 'A'.repeat(43) }));
    expect(unknown).toBe(CONFIRM_ERRORS.confirm_invalid);
    expect(errorOf(await callTool(other.raw, TOOL, { documentId: meal.documentId, description: 'Other', confirmToken }))).toBe(unknown);
    expect(errorOf(await callTool(bobs.raw, TOOL, { documentId: meal.documentId, description: 'Other', confirmToken }))).toBe(unknown);
    // Neither tried it on the owner's grant: still pending for it
    expect(await pendingOf({ grantId: mine.grantId })).toBe(1);
    expect(await descriptionOf(meal.documentId)).toBe('Plain soup');
  });

  it('an entry changed after the preview: changed_since, nothing written, the token burned', async () => {
    const { raw } = await issueGrant(alice, WRITE_ALL);
    const meal = await mealOf(alice);
    const args = { documentId: meal.documentId, description: 'Onion soup' };
    const { confirmToken } = okOf(await callTool(raw, TOOL, args));
    await new Promise((r) => setTimeout(r, 5));
    await getStrapi().documents(MEAL as never).update({ documentId: meal.documentId, data: { description: 'Edited in the app' } as never });
    expect(errorOf(await callTool(raw, TOOL, { ...args, confirmToken }))).toBe(CONFIRM_ERRORS.changed_since);
    expect(await descriptionOf(meal.documentId)).toBe('Edited in the app');
    expect(errorOf(await callTool(raw, TOOL, { ...args, confirmToken }))).toBe(CONFIRM_ERRORS.confirm_invalid);
  });

  it('an app edit between the claim and the write: changed_since, the app’s edit kept', async () => {
    const { raw } = await issueGrant(alice, WRITE_ALL);
    const meal = await mealOf(alice);
    const args = { documentId: meal.documentId, description: 'Leek soup' };
    const { confirmToken } = okOf(await callTool(raw, TOOL, args));
    between = async () => {
      await new Promise((r) => setTimeout(r, 5));
      await getStrapi().documents(MEAL as never).update({ documentId: meal.documentId, data: { description: 'Racing app edit' } as never });
    };
    expect(errorOf(await callTool(raw, TOOL, { ...args, confirmToken }))).toBe(CONFIRM_ERRORS.changed_since);
    expect(await descriptionOf(meal.documentId)).toBe('Racing app edit');
  });

  it('an expired token is confirm_invalid', async () => {
    const { raw, grantId } = await issueGrant(alice, WRITE_ALL);
    const meal = await mealOf(alice);
    const args = { documentId: meal.documentId, description: 'Old soup' };
    const { confirmToken } = await issueConfirm(getStrapi(), { userId: alice.id, grantId, tool: TOOL }, args, meal, new Date(Date.now() - 121_000));
    expect(errorOf(await callTool(raw, TOOL, { ...args, confirmToken }))).toBe(CONFIRM_ERRORS.confirm_invalid);
    expect(await descriptionOf(meal.documentId)).toBe('Plain soup');
  });

  it('two confirms at once: exactly one writes', async () => {
    const { raw } = await issueGrant(alice, WRITE_ALL);
    const meal = await mealOf(alice);
    const args = { documentId: meal.documentId, description: 'Bean soup' };
    const { confirmToken } = okOf(await callTool(raw, TOOL, args));
    const answers = await Promise.all([callTool(raw, TOOL, { ...args, confirmToken }), callTool(raw, TOOL, { ...args, confirmToken })]);
    expect(answers.filter((a) => !a.result?.isError)).toHaveLength(1);
    expect(answers.filter((a) => a.result?.isError).map(errorOf)).toEqual([CONFIRM_ERRORS.confirm_invalid]);
  });

  it('a token is bound to its tool: the same arguments on another tool are confirm_invalid, and it stays pending for its own', async () => {
    const { grantId } = await issueGrant(alice, WRITE_ALL);
    const meal = await mealOf(alice);
    const args = { documentId: meal.documentId, description: 'Tool-bound soup' };
    const { confirmToken } = await issueConfirm(getStrapi(), { userId: alice.id, grantId, tool: TOOL }, args, meal);
    await expect(claimConfirm(getStrapi(), { userId: alice.id, grantId, tool: 'another_tool' }, confirmToken, args)).rejects.toThrow(CONFIRM_ERRORS.confirm_invalid);
    expect((await q(CONFIRM).findOne({ where: { tokenHash: sha256(confirmToken) } })).usedAt).toBeNull();
    await expect(claimConfirm(getStrapi(), { userId: alice.id, grantId, tool: TOOL }, confirmToken, args)).resolves.toMatchObject({ entryDocumentId: meal.documentId });
  });

  it('two claims of one token at once: exactly one resolves (lib, no write to stop the second)', async () => {
    const { grantId } = await issueGrant(alice, WRITE_ALL);
    const meal = await mealOf(alice);
    const scope = { userId: alice.id, grantId, tool: TOOL };
    const args = { documentId: meal.documentId, description: 'Raced soup' };
    const { confirmToken } = await issueConfirm(getStrapi(), scope, args, meal);
    const results = await Promise.allSettled([claimConfirm(getStrapi(), scope, confirmToken, args), claimConfirm(getStrapi(), scope, confirmToken, args)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(rejected.map((r) => (r.reason as Error).message)).toEqual([CONFIRM_ERRORS.confirm_invalid]);
  });

  it('the claim is burned in its own step, before the write (lib)', async () => {
    const { grantId } = await issueGrant(alice, WRITE_ALL);
    const meal = await mealOf(alice);
    const scope = { userId: alice.id, grantId, tool: TOOL };
    const args = { documentId: meal.documentId, description: 'x' };
    const { confirmToken } = await issueConfirm(getStrapi(), scope, args, meal);
    const claim = await claimConfirm(getStrapi(), scope, confirmToken, args);
    expect((await q(CONFIRM).findOne({ where: { tokenHash: sha256(confirmToken) } })).usedAt).not.toBeNull();
    expect(() => assertUnchanged(claim, { documentId: 'another', updatedAt: meal.updatedAt })).toThrow(CONFIRM_ERRORS.confirm_mismatch);
    expect(() => assertUnchanged(claim, null)).toThrow(CONFIRM_ERRORS.confirm_mismatch);
    expect(() => assertUnchanged(claim, meal)).not.toThrow();
  });
});

describe('the token stays secret', () => {
  it('never in an audit row, a change row or a log line', async () => {
    const { raw, grantId } = await issueGrant(alice, WRITE_ALL);
    const meal = await mealOf(alice);
    const log = getStrapi().log;
    const lines: string[] = [];
    const spies = (['error', 'warn', 'info', 'debug', 'http'] as const).map((level) => jest.spyOn(log, level).mockImplementation(((...a: unknown[]) => {
      lines.push(a.map(String).join(' '));
      return log;
    }) as never));
    try {
      const args = { documentId: meal.documentId, description: 'Secret-free soup' };
      const { confirmToken } = okOf(await callTool(raw, TOOL, args));
      errorOf(await callTool(raw, TOOL, { ...args, description: 'other', confirmToken: `${confirmToken}` }));
      const second = okOf(await callTool(raw, TOOL, args));
      okOf(await callTool(raw, TOOL, { ...args, confirmToken: second.confirmToken }));
      for (const token of [confirmToken, second.confirmToken]) {
        expect(JSON.stringify(await q(AUDIT).findMany({ where: { grantId } }))).not.toContain(token);
        expect(JSON.stringify(await q(CHANGE).findMany({ where: { grantId } }))).not.toContain(token);
        expect(lines.join('\n')).not.toContain(token);
      }
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});

describe('caps and cleanup', () => {
  it(`at most ${MAX_PENDING_PER_GRANT} pending per grant and ${MAX_PENDING_PER_USER} per user across grants`, async () => {
    const u = await seedUser('Confirm Caps');
    const meal = await mealOf(u);
    const grants = [await issueGrant(u, WRITE_ALL), await issueGrant(u, WRITE_ALL), await issueGrant(u, WRITE_ALL)];
    const preview = (raw: string, i: number) => callTool(raw, TOOL, { documentId: meal.documentId, description: `Soup ${i}` });
    for (let i = 0; i < MAX_PENDING_PER_GRANT; i += 1) okOf(await preview(grants[0].raw, i));
    expect(errorOf(await preview(grants[0].raw, 99))).toBe(CONFIRM_ERRORS.too_many_pending);
    for (let i = 0; i < MAX_PENDING_PER_USER - MAX_PENDING_PER_GRANT; i += 1) okOf(await preview(grants[1].raw, i));
    // The third grant has none of its own, but the user has 20
    expect(errorOf(await preview(grants[2].raw, 0))).toBe(CONFIRM_ERRORS.too_many_pending);
    expect(await pendingOf({ owner: { id: u.id } })).toBe(MAX_PENDING_PER_USER);
  });

  it('revoking a connection drops its pending tokens; turning sharing off drops them all', async () => {
    const u = await seedUser('Confirm Revoke');
    const meal = await mealOf(u);
    const one = await issueGrant(u, WRITE_ALL);
    const two = await issueGrant(u, WRITE_ALL);
    const args = { documentId: meal.documentId, description: 'Kept soup' };
    const { confirmToken } = okOf(await callTool(one.raw, TOOL, args));
    okOf(await callTool(two.raw, TOOL, args));
    expect((await request().delete(`/api/me/connected-apps/${one.documentId}`).set(as(u.token))).status).toBe(204);
    expect(await q(CONFIRM).count({ where: { grantId: one.grantId } })).toBe(0);
    expect(await q(CONFIRM).findOne({ where: { tokenHash: sha256(confirmToken) } })).toBeNull();
    expect(await pendingOf({ grantId: two.grantId })).toBe(1);
    expect((await request().put('/api/me/mcp-sharing').set(as(u.token)).send({ enabled: false })).status).toBe(200);
    expect(await q(CONFIRM).count({ where: { owner: { id: u.id } } })).toBe(0);
    expect(await descriptionOf(meal.documentId)).toBe('Plain soup');
  });
});
