/**
 * M7b slice 2b: the meal write tools, `log_meal`, `update_meal` and `delete_meal`
 * (docs/contracts/mcp-write.md §4–§6; the C1–C6 tests of §8 that they cover).
 */
import { randomUUID } from 'node:crypto';

import type { EstimateInput, EstimateResult, Estimator } from '../../src/services/estimator';
import { reserve } from '../../src/services/ledger';

// reserve() passes through to the real one, unless a test makes it answer a refusal
jest.mock('../../src/services/ledger', () => {
  const actual = jest.requireActual('../../src/services/ledger');
  return { ...actual, reserve: jest.fn(actual.reserve) };
});
import { ownedWriters } from '../../src/lib/mcp-write';
import { offWrite } from '../../src/lib/mcp-tool-areas';
import { localDateOf } from '../../src/shared/dates';
import type { AccessGrant } from '../../src/plugins/end-users-mcp/server/services/tokens';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as } from '../helpers/users';
import { CLIENT, WRITE_ALL, callTool, errorOf, issueGrant, listTools, okOf, q, seedUser, shift, type McpUser } from '../helpers/mcp';

const MEAL = 'api::meal-entry.meal-entry';
const PHOTO = 'api::meal-photo.meal-photo';
const USAGE = 'api::ai-usage.ai-usage';
const CHANGE = 'api::mcp-change.mcp-change';
const today = () => localDateOf(new Date(), 'UTC');

/** A fake model: counts its calls, answers one item of 400 kcal and 30 g protein. */
const calls: EstimateInput[] = [];
const fake: Estimator = {
  model: 'claude-haiku-5-5',
  async estimate(input: EstimateInput): Promise<EstimateResult> {
    calls.push(input);
    return { status: 'done', items: [{ name: 'Chicken salad', portion: '1 bowl', calories: 400, proteinG: 30 }], usage: { inputTokens: 100, outputTokens: 50 } };
  },
} as Estimator;

async function mealOf(u: McpUser, over: Record<string, unknown> = {}) {
  return q(MEAL).create({
    data: { owner: u.id, clientId: randomUUID(), localDate: today(), eatenAt: new Date(), slot: 'lunch', description: 'Soup', calories: 300, proteinG: 12, source: 'ai', estimateStatus: 'done', items: [{ name: 'Soup', portion: '1 bowl', calories: 300, proteinG: 12 }], ...over },
  });
}

let alice: McpUser;
let bob: McpUser;

beforeAll(async () => {
  await setupStrapi();
  getStrapi().config.set('plugin::end-users-mcp.rateLimit', { perMinute: 100_000, perDay: 100_000 });
  getStrapi().service('api::estimator.estimator').use(fake);
  alice = await seedUser('Meal Alice');
  bob = await seedUser('Meal Bob');
});
afterAll(async () => {
  await teardownStrapi();
});
beforeEach(() => {
  calls.length = 0;
});

describe('the meal tools follow the levels (C1)', () => {
  it('listed at meals: write, with the destructive annotations on edit and delete; one documentId each, no bulk path', async () => {
    const { raw } = await issueGrant(alice, WRITE_ALL);
    const tools = Object.fromEntries((await listTools(raw)).map((t) => [t.name, t]));
    expect(tools.log_meal.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false });
    for (const name of ['update_meal', 'delete_meal']) {
      expect(tools[name].annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true, openWorldHint: false });
      expect(tools[name].inputSchema.properties.documentId.type).toBe('string');
      for (const prop of Object.values(tools[name].inputSchema.properties) as Array<{ type?: string }>) expect(prop.type).not.toBe('array');
    }
    expect(Object.keys(tools.delete_meal.inputSchema.properties)).toEqual(['documentId']);
    // No meal undo tool, no bulk tool: the one undo listed is the live gym set's (gym: write, mcp-one-connector.md §1)
    expect(Object.keys(tools).filter((n) => /undo|bulk|all_meals/.test(n))).toEqual(['undo_last']);
  });

  it.each([
    ['meals: read', { ...WRITE_ALL, meals: 'read' }],
    ['meals: none', { ...WRITE_ALL, meals: 'none' }],
  ])('%s: update_meal and delete_meal called by name change nothing (security C8 test 2)', async (_name, areas) => {
    const meal = await mealOf(alice);
    const { raw } = await issueGrant(alice, areas);
    // mcp-one-connector.md §4: the same fixed answer for each, before any argument or row is looked at
    expect(errorOf(await callTool(raw, 'update_meal', { documentId: meal.documentId, calories: 1 }))).toBe(offWrite('meals'));
    expect(errorOf(await callTool(raw, 'delete_meal', { documentId: meal.documentId }))).toBe(offWrite('meals'));
    expect(errorOf(await callTool(raw, 'log_meal', { clientId: randomUUID(), text: 'toast' }))).toBe(offWrite('meals'));
    const after = await q(MEAL).findOne({ where: { id: meal.id } });
    expect(after).toMatchObject({ calories: 300, deletedAt: null, lastEditedBy: null });
    expect(calls).toHaveLength(0);
  });
});

describe('log_meal (req. 14, 16, 17)', () => {
  it('logs a meal from text, estimated as the app does, with the marker, a change row and an MCP ledger row', async () => {
    const u = await seedUser('Log Meal');
    const { raw, grantId } = await issueGrant(u, WRITE_ALL);
    const clientId = randomUUID();
    const out = okOf(await callTool(raw, 'log_meal', { clientId, text: 'chicken salad', slot: 'lunch' }));
    expect(out).toEqual({ documentId: expect.any(String), clientId, date: today(), status: 'created', calories: 400, proteinG: 30, estimateStatus: 'done' });
    expect(calls).toEqual([{ description: 'chicken salad', servings: 1, restaurantPortion: false }]);
    const row = await q(MEAL).findOne({ where: { documentId: out.documentId } });
    expect(row).toMatchObject({ description: 'chicken salad', slot: 'lunch', source: 'ai', addedBy: 'mcp', byClient: 'claude.ai', estimateStatus: 'done', calories: 400 });
    expect(await q(CHANGE).findOne({ where: { entryDocumentId: out.documentId } })).toMatchObject({ grantId, tool: 'log_meal', type: 'meal', snapshot: null });
    expect(await q(USAGE).findOne({ where: { clientId } })).toMatchObject({ channel: 'mcp' });
    // A retry: the first meal, no second model call
    expect(okOf(await callTool(raw, 'log_meal', { clientId, text: 'something else' }))).toMatchObject({ documentId: out.documentId, status: 'existing' });
    expect(calls).toHaveLength(1);
  });

  it('a future date is refused before any model call; a long text is refused as the app refuses it', async () => {
    const u = await seedUser('Meal Dates');
    const { raw } = await issueGrant(u, WRITE_ALL);
    expect(errorOf(await callTool(raw, 'log_meal', { clientId: randomUUID(), text: 'toast', localDate: shift(today(), 2) }))).toMatch(/future/);
    errorOf(await callTool(raw, 'log_meal', { clientId: randomUUID(), text: 'x'.repeat(501) }));
    expect(calls).toHaveLength(0);
    expect(await q(MEAL).count({ where: { owner: { id: u.id } } })).toBe(0);
  });

  it('MCP’s own daily estimate limit: past it the meal is saved as failed, never charged, and the model isn’t called', async () => {
    process.env.MCP_ESTIMATES_PER_DAY = '2';
    try {
      const u = await seedUser('Meal Limit');
      const { raw } = await issueGrant(u, WRITE_ALL);
      // Concurrent calls can’t pass it either
      const answers = await Promise.all(Array.from({ length: 4 }, (_, i) => callTool(raw, 'log_meal', { clientId: randomUUID(), text: `meal ${i}` })));
      const statuses = answers.map((a) => okOf(a).estimateStatus).sort();
      expect(statuses).toEqual(['done', 'done', 'failed', 'failed']);
      expect(calls).toHaveLength(2);
      expect(await q(USAGE).count({ where: { owner: { id: u.id } } })).toBe(2);
      const failed = await q(MEAL).findMany({ where: { owner: { id: u.id }, estimateStatus: 'failed' } });
      for (const m of failed) expect(m.estimateError).toBe('daily_limit');
    } finally {
      delete process.env.MCP_ESTIMATES_PER_DAY;
    }
  });

  it('MCP gets at most half the month’s budget; the app keeps the rest', async () => {
    const before = process.env.AI_MONTHLY_BUDGET_USD;
    process.env.AI_MONTHLY_BUDGET_USD = '1000';
    try {
      const u = await seedUser('Meal Budget');
      const month = new Date().toISOString().slice(0, 7);
      // Another user's MCP spend: the connector's share is all users', and this user's own cap (#287) stays clear
      const row = await q(USAGE).create({ data: { owner: alice.id, clientId: null, month, localDate: '2000-01-01', inputTokens: 0, outputTokens: 0, costUsd: 500, model: 'm', channel: 'mcp' } });
      try {
        // MCP is at its share: refused as budget; the app isn’t
        expect(await reserve(getStrapi(), { ownerId: u.id, clientId: null, model: 'claude-haiku-5-5', mcp: { perDay: 30, budgetShare: 0.5 } })).toBe('budget');
        const app = await reserve(getStrapi(), { ownerId: u.id, clientId: null, model: 'claude-haiku-5-5' });
        expect(app).toEqual(expect.objectContaining({ id: expect.any(Number) }));
        await q(USAGE).delete({ where: { id: (app as { id: number }).id } });
        const { raw } = await issueGrant(u, WRITE_ALL);
        const out = okOf(await callTool(raw, 'log_meal', { clientId: randomUUID(), text: 'toast' }));
        expect(out.estimateStatus).toBe('failed');
        expect(calls).toHaveLength(0);
      } finally {
        await q(USAGE).delete({ where: { id: row.id } });
      }
    } finally {
      if (before === undefined) delete process.env.AI_MONTHLY_BUDGET_USD;
      else process.env.AI_MONTHLY_BUDGET_USD = before;
    }
  });
});

describe('log_meal at any ledger refusal (security, ahead of the per-user cap in #287)', () => {
  it.each(['user_budget', 'some_future_refusal'])('a %s refusal: the meal is saved failed/budget, with no model call and no ledger row', async (refusal) => {
    const u = await seedUser(`Refused ${refusal}`);
    const grant = { userId: u.id, userDocumentId: u.documentId, grantId: 1, clientId: CLIENT, clientHost: 'claude.ai', scope: [], includeHealthConnect: false, areas: WRITE_ALL } as AccessGrant;
    const mocked = reserve as jest.MockedFunction<typeof reserve>;
    mocked.mockResolvedValueOnce(refusal as never);
    const before = mocked.mock.calls.length;
    const { logMeal } = ownedWriters(getStrapi())(grant, 'log_meal');
    const out = await logMeal!({ clientId: randomUUID(), text: 'a big bowl of pasta' });
    expect(out).toMatchObject({ status: 'created', estimateStatus: 'failed' });
    expect(mocked.mock.calls.length - before).toBe(1);
    expect(calls).toHaveLength(0);
    expect(await q('api::ai-usage.ai-usage').count({ where: { owner: { id: u.id } } })).toBe(0);
    const [meal] = await q('api::meal-entry.meal-entry').findMany({ where: { owner: { id: u.id } } });
    expect(meal).toMatchObject({ estimateStatus: 'failed', estimateError: 'budget', addedBy: 'mcp' });
  });
});

describe('log_meal at the user’s monthly AI cap (#287, real ledger)', () => {
  it('saves failed/budget, with no model call and no new ledger row', async () => {
    const u = await seedUser('User Cap Meal');
    await q('api::ai-usage.ai-usage').create({ data: { owner: u.id, clientId: null, month: new Date().toISOString().slice(0, 7), localDate: '2000-01-01', inputTokens: 0, outputTokens: 0, costUsd: 3, model: 'claude-haiku-5-5' } });
    const { raw } = await issueGrant(u, WRITE_ALL);
    const out = okOf(await callTool(raw, 'log_meal', { clientId: randomUUID(), text: 'a big bowl of pasta' }));
    expect(out).toMatchObject({ status: 'created', estimateStatus: 'failed' });
    expect(calls).toHaveLength(0);
    expect(await q('api::ai-usage.ai-usage').count({ where: { owner: { id: u.id } } })).toBe(1);
    expect((await q('api::meal-entry.meal-entry').findOne({ where: { documentId: out.documentId } })).estimateError).toBe('budget');
  });
});

describe('update_meal (req. 12, 13)', () => {
  it('a hand edit: totals kept as sent, the one item fixed by hand (food-memory.md §6), no longer exact, the marker and an exact snapshot; no model call, no ledger row', async () => {
    const u = await seedUser('Edit Meal');
    const meal = await mealOf(u, { estimateExact: true });
    const { raw, grantId } = await issueGrant(u, WRITE_ALL);
    const usage = await q(USAGE).count();
    const out = okOf(await callTool(raw, 'update_meal', { documentId: meal.documentId, calories: 350, proteinG: 20.5, description: 'Big soup' }));
    expect(out).toMatchObject({ documentId: meal.documentId, status: 'updated', calories: 350, proteinG: 20.5 });
    const after = await q(MEAL).findOne({ where: { id: meal.id } });
    expect(after).toMatchObject({ calories: 350, proteinG: 20.5, description: 'Big soup', estimateExact: false, lastEditedBy: 'mcp', byClient: 'claude.ai', items: [{ ...meal.items[0], calories: 350, proteinG: 20.5, fixed: 'hand' }] });
    const change = await q(CHANGE).findOne({ where: { entryDocumentId: meal.documentId, tool: 'update_meal' } });
    expect(change).toMatchObject({ grantId, type: 'meal' });
    expect(change.snapshot).toMatchObject({ calories: 300, proteinG: 12, description: 'Soup', slot: 'lunch', estimateExact: true, deletedAt: null, lastEditedBy: null });
    expect(new Date(change.entryUpdatedAt).getTime()).toBe(new Date(after.updatedAt).getTime());
    expect(calls).toHaveLength(0);
    expect(await q(USAGE).count()).toBe(usage);
  });

  it.each([
    ['owner', 1], ['clientId', randomUUID()], ['deletedAt', new Date().toISOString()], ['estimateExact', true], ['estimateStatus', 'done'],
    ['label', null], ['source', 'manual'], ['items', []], ['addedBy', 'mcp'], ['lastEditedBy', null], ['byClient', 'x'],
    ['restaurantPortion', true], ['correction', 'more rice'],
  ])('C3: %s is refused, and nothing changes', async (field, value) => {
    const meal = await mealOf(alice);
    const { raw } = await issueGrant(alice, WRITE_ALL);
    errorOf(await callTool(raw, 'update_meal', { documentId: meal.documentId, calories: 1, [field]: value }));
    expect(await q(MEAL).findOne({ where: { id: meal.id } })).toMatchObject({ calories: 300, lastEditedBy: null });
    expect(calls).toHaveLength(0);
  });

  it('C3, the writer itself: a non-allowlisted field or an out-of-range value is refused as the app refuses it', async () => {
    const meal = await mealOf(alice);
    const grant = { userId: alice.id, userDocumentId: alice.documentId, grantId: 1, clientId: CLIENT, clientHost: 'claude.ai', scope: [], includeHealthConnect: false, areas: WRITE_ALL } as AccessGrant;
    const { updateMeal } = ownedWriters(getStrapi())(grant, 'update_meal');
    await expect(updateMeal!({ documentId: meal.documentId, items: [] } as never)).rejects.toThrow(/Only calories/);
    await expect(updateMeal!({ documentId: meal.documentId, calories: -5 })).rejects.toThrow(/isn't valid/);
    await expect(updateMeal!({ documentId: meal.documentId, calories: 1.5 })).rejects.toThrow(/isn't valid/);
    expect(await q(MEAL).findOne({ where: { id: meal.id } })).toMatchObject({ calories: 300 });
  });

  it('a new time moves the meal to its day, which must be within the 30 days', async () => {
    const meal = await mealOf(alice);
    const { raw } = await issueGrant(alice, WRITE_ALL);
    const out = okOf(await callTool(raw, 'update_meal', { documentId: meal.documentId, eatenAt: `${shift(today(), -2)}T08:00:00Z` }));
    expect(out.date).toBe(shift(today(), -2));
    errorOf(await callTool(raw, 'update_meal', { documentId: meal.documentId, eatenAt: `${shift(today(), -40)}T08:00:00Z` }));
    expect((await q(MEAL).findOne({ where: { id: meal.id } })).localDate).toBe(shift(today(), -2));
  });
});

describe('one documentId, owner-only (C2, req. 9 and 10)', () => {
  it('another user’s meal, a missing one and a deleted one: the same 404 text, for edit and delete', async () => {
    const bobs = await mealOf(bob);
    const gone = await mealOf(alice, { deletedAt: new Date() });
    const { raw } = await issueGrant(alice, WRITE_ALL);
    const texts = new Set<string>();
    for (const documentId of [bobs.documentId, 'no-such-meal-at-all', gone.documentId]) {
      texts.add(errorOf(await callTool(raw, 'update_meal', { documentId, calories: 1 })));
      texts.add(errorOf(await callTool(raw, 'delete_meal', { documentId })));
    }
    expect([...texts]).toEqual(['No such meal.']);
    expect(await q(MEAL).findOne({ where: { id: bobs.id } })).toMatchObject({ calories: 300, deletedAt: null });
  });

  it('delete_meal leaves a tombstone with the photo gone, the marker, and the snapshot to undo it', async () => {
    const meal = await mealOf(alice, { hasPhoto: true });
    await q(PHOTO).create({ data: { owner: alice.id, mealEntry: meal.documentId, mime: 'image/webp', width: 1, height: 1, bytes: 10, data: Buffer.from('x').toString('base64') } });
    expect(await q(PHOTO).count({ where: { mealEntry: meal.documentId } })).toBe(1);
    const { raw } = await issueGrant(alice, WRITE_ALL);
    expect(okOf(await callTool(raw, 'delete_meal', { documentId: meal.documentId }))).toMatchObject({ documentId: meal.documentId, status: 'deleted' });
    const after = await q(MEAL).findOne({ where: { id: meal.id } });
    expect(after.deletedAt).not.toBeNull();
    expect(after).toMatchObject({ hasPhoto: false, lastEditedBy: 'mcp' });
    expect(await q(PHOTO).count({ where: { mealEntry: meal.documentId } })).toBe(0);
    const change = await q(CHANGE).findOne({ where: { entryDocumentId: meal.documentId, tool: 'delete_meal' } });
    expect(change.snapshot).toMatchObject({ deletedAt: null, calories: 300 });
    // Nothing hard-deleted
    expect(await q(MEAL).count({ where: { id: meal.id } })).toBe(1);
    // It's gone for the app's pulls as a tombstone, and from the next tool call
    expect(errorOf(await callTool(raw, 'delete_meal', { documentId: meal.documentId }))).toBe('No such meal.');
  });

  it('a meal older than 30 days can’t be edited or deleted from Claude (the undo window; security on 2b)', async () => {
    const old = await mealOf(alice, { localDate: shift(today(), -31) });
    const recent = await mealOf(alice, { localDate: shift(today(), -30) });
    const { raw } = await issueGrant(alice, WRITE_ALL);
    // The same 404 as for any meal it can't change (the PM)
    expect(errorOf(await callTool(raw, 'update_meal', { documentId: old.documentId, calories: 1 }))).toBe('No such meal.');
    expect(errorOf(await callTool(raw, 'delete_meal', { documentId: old.documentId }))).toBe('No such meal.');
    expect(await q(MEAL).findOne({ where: { id: old.id } })).toMatchObject({ calories: 300, deletedAt: null });
    okOf(await callTool(raw, 'update_meal', { documentId: recent.documentId, calories: 1 }));
  });

  it('the meals the read tools return carry their documentId, for edit and delete', async () => {
    const meal = await mealOf(alice);
    const { raw } = await issueGrant(alice, WRITE_ALL);
    const listed = okOf(await callTool(raw, 'list_meals', { from: today(), to: today() }));
    expect(listed.meals.map((m: { documentId: string }) => m.documentId)).toContain(meal.documentId);
  });

  it('the app’s later hand edit clears lastEditedBy on a meal Claude edited', async () => {
    const meal = await mealOf(alice);
    const { raw } = await issueGrant(alice, WRITE_ALL);
    okOf(await callTool(raw, 'update_meal', { documentId: meal.documentId, calories: 333 }));
    const res = await request().put(`/api/meal-entries/${meal.documentId}`).set(as(alice.token)).send({ data: { calories: 320 } });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ calories: 320, lastEditedBy: null, byClient: 'claude.ai' });
  });
});
