/**
 * Claude's recipe writes (docs/contracts/mcp-recipes.md §4): create_recipe, and the confirmed
 * update_recipe and delete_recipe (mcp-write.md §6a), with the marker, Changes by Claude
 * (`include=recipes`) and Undo.
 */
import { randomUUID } from 'node:crypto';

import { CONFIRM_ERRORS } from '../../src/lib/mcp-confirm';
import { AREAS, ACTIVITY_CONSENT_VERSIONS } from '../../src/lib/mcp-areas';
import { CONSENT_WRITE_WORDING_VERSION, COPY } from '../../src/plugins/end-users-mcp/server/lib/copy';
import type { EstimateInput, EstimateResult, Estimator } from '../../src/services/estimator';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as } from '../helpers/users';
import { WRITE_ALL, callTool, errorOf, issueGrant, listTools, okOf, q, seedUser, type McpUser } from '../helpers/mcp';

const RECIPE = 'api::user-recipe.user-recipe';
const CHANGE = 'api::mcp-change.mcp-change';
const LIBRARY = 'api::recipe.recipe';
const WRITE = { ...WRITE_ALL, recipes: 'write' };
const NO_SUCH = 'No recipe with that id. Use find_recipes to look it up.';

/** A fake model: counts its calls; the whole recipe is 800 kcal and 60 g protein. */
const calls: EstimateInput[] = [];
const fake: Estimator = {
  model: 'claude-haiku-5-5',
  async estimate(input: EstimateInput): Promise<EstimateResult> {
    calls.push(input);
    return { status: 'done', items: [{ name: 'Stew', portion: 'pot', calories: 800, proteinG: 60 }], usage: { inputTokens: 100, outputTokens: 50 } };
  },
} as Estimator;

const recipeArgs = (over: Record<string, unknown> = {}) => ({
  clientId: randomUUID(),
  title: 'Test bean stew',
  ingredients: [
    { qty: '1 can', name: 'beans' },
    { qty: '1', name: 'onion' },
  ],
  steps: ['Chop.', 'Simmer.'],
  servings: 2,
  prepMinutes: 25,
  tags: ['dinner'],
  ...over,
});
const stored = (documentId: string) => q(RECIPE).findOne({ where: { documentId } });
const changes = (u: McpUser, include?: string) => request().get(`/api/me/claude-changes${include === undefined ? '' : `?include=${include}`}`).set(as(u.token));

let alice: McpUser;
let bob: McpUser;
let token: string;

beforeAll(async () => {
  await setupStrapi();
  getStrapi().config.set('plugin::end-users-mcp.rateLimit', { perMinute: 100_000, perDay: 100_000 });
  getStrapi().service('api::estimator.estimator').use(fake);
  alice = await seedUser('Recipe Writer Alice');
  bob = await seedUser('Recipe Writer Bob');
  token = (await issueGrant(alice, WRITE)).raw;
});
afterAll(async () => {
  await teardownStrapi();
});

/** A recipe created by Claude, and its documentId. */
const created = async (over: Record<string, unknown> = {}) => okOf(await callTool(token, 'create_recipe', recipeArgs({ caloriesPerServing: 400, proteinPerServing: 30, ...over }))) as { documentId: string; clientId: string };

/** Preview, then confirm with the token: the confirmed answer. */
const confirmed = async (tool: string, args: Record<string, unknown>, t = token) => {
  const { confirmToken } = okOf(await callTool(t, tool, args));
  return callTool(t, tool, { ...args, confirmToken });
};

describe('the area and the tools', () => {
  it('recipes goes to write; the write tools need it at write; the write wording names recipes', async () => {
    expect(AREAS.recipes).toBe('write');
    const names = async (areas: Record<string, string>) => (await listTools((await issueGrant(alice, areas)).raw)).map((t) => t.name);
    expect(await names(WRITE)).toEqual(expect.arrayContaining(['create_recipe', 'update_recipe', 'delete_recipe', 'find_recipes']));
    const readOnly = await names({ ...WRITE_ALL, recipes: 'read' });
    expect(readOnly).toContain('find_recipes');
    expect(readOnly).not.toEqual(expect.arrayContaining(['create_recipe']));
    expect(readOnly.filter((n) => n.endsWith('_recipe') && n !== 'get_recipe')).toEqual([]);
    expect(COPY['consent.write']).toMatch(/add recipes/);
    expect(ACTIVITY_CONSENT_VERSIONS).toContain(CONSENT_WRITE_WORDING_VERSION);
  });

  it('update and delete are destructive and ask for confirmation; create is not', async () => {
    const tools = await listTools(token);
    const by = (n: string) => tools.find((t) => t.name === n)!;
    expect(by('create_recipe').annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false });
    expect(by('update_recipe').annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true });
    expect(by('delete_recipe').inputSchema.properties).toHaveProperty('confirmToken');
  });
});

describe('create_recipe', () => {
  it('Claude’s numbers are stored as sent, with no estimate; the marker and a recipe change are written', async () => {
    const before = calls.length;
    const out = okOf(await callTool(token, 'create_recipe', recipeArgs({ caloriesPerServing: 420, proteinPerServing: 31.5 })));
    expect(out).toMatchObject({ status: 'created', caloriesPerServing: 420, proteinPerServing: 31.5, estimateStatus: null });
    expect(calls.length).toBe(before);
    const row = await stored(out.documentId);
    expect(row).toMatchObject({ addedBy: 'mcp', lastEditedBy: null, byClient: 'claude.ai', title: 'Test bean stew', estimate: null });
    expect(await q(CHANGE).findOne({ where: { entryDocumentId: out.documentId } })).toMatchObject({ type: 'recipe', tool: 'create_recipe', snapshot: null });
  });

  it('without numbers it is estimated once per serving, through the ledger', async () => {
    const before = calls.length;
    const out = okOf(await callTool(token, 'create_recipe', recipeArgs()));
    expect(calls.length).toBe(before + 1);
    expect(calls[calls.length - 1].description).toContain('Test bean stew');
    expect(out).toMatchObject({ caloriesPerServing: 400, proteinPerServing: 30, estimateStatus: 'done' });
  });

  it('is idempotent by clientId; a clientId of another type or user is refused', async () => {
    const args = recipeArgs({ caloriesPerServing: 300 });
    const first = okOf(await callTool(token, 'create_recipe', args));
    const again = okOf(await callTool(token, 'create_recipe', { ...args, title: 'Something else' }));
    expect(again).toMatchObject({ documentId: first.documentId, status: 'existing' });
    expect((await stored(first.documentId)).title).toBe('Test bean stew');
    const bobs = (await issueGrant(bob, WRITE)).raw;
    expect(errorOf(await callTool(bobs, 'create_recipe', args))).toMatch(/already used/);
  });

  it('refuses what the app’s schema refuses, and the 200th+1 recipe', async () => {
    expect(errorOf(await callTool(token, 'create_recipe', recipeArgs({ ingredients: [] })))).toBeTruthy();
    expect(errorOf(await callTool(token, 'create_recipe', recipeArgs({ servings: 2.555, caloriesPerServing: 300 })))).toMatch(/isn’t valid/);
    const full = await seedUser('Recipe Writer Full');
    for (let i = 0; i < 200; i += 1) await q(RECIPE).create({ data: { owner: full.id, clientId: randomUUID(), title: `R${i}`, ingredients: [{ qty: '', name: 'x' }], steps: [], servings: 1, prepMinutes: 1, tags: [] } });
    const t = (await issueGrant(full, WRITE)).raw;
    const before = calls.length;
    expect(errorOf(await callTool(t, 'create_recipe', recipeArgs()))).toMatch(/At most 200/);
    expect(calls.length).toBe(before);
  });
});

describe('update_recipe (confirmed)', () => {
  it('the preview changes nothing and shows before and after; the confirmed call edits with the marker', async () => {
    const r = await created();
    const args = { documentId: r.documentId, title: 'Test black bean stew', prepMinutes: 40 };
    const preview = okOf(await callTool(token, 'update_recipe', args));
    expect(preview.preview).toEqual({
      userTitle: 'Test bean stew',
      changes: [
        { field: 'title', before: 'Test bean stew', after: 'Test black bean stew' },
        { field: 'prepMinutes', before: 25, after: 40 },
      ],
    });
    expect((await stored(r.documentId)).title).toBe('Test bean stew');
    const done = okOf(await callTool(token, 'update_recipe', { ...args, confirmToken: preview.confirmToken }));
    expect(done).toMatchObject({ documentId: r.documentId, status: 'updated' });
    expect(await stored(r.documentId)).toMatchObject({ title: 'Test black bean stew', prepMinutes: 40, lastEditedBy: 'mcp', addedBy: 'mcp' });
    const change = await q(CHANGE).findOne({ where: { entryDocumentId: r.documentId, tool: 'update_recipe' } });
    expect(change.snapshot).toMatchObject({ title: 'Test bean stew', prepMinutes: 25 });
  });

  it('new servings without numbers rescale them so the total stays', async () => {
    const r = await created({ servings: 2, caloriesPerServing: 400, proteinPerServing: 30 });
    okOf(await confirmed('update_recipe', { documentId: r.documentId, servings: 4 }));
    expect(await stored(r.documentId)).toMatchObject({ servings: 4, caloriesPerServing: 200 });
    expect(Number((await stored(r.documentId)).proteinPerServing)).toBe(15);
  });

  it('works on the user’s own live recipes only: another user’s, a tombstone, a library id and an unknown id are one answer, with no token', async () => {
    const bobs = okOf(await callTool((await issueGrant(bob, WRITE)).raw, 'create_recipe', recipeArgs({ caloriesPerServing: 300 })));
    const gone = await created();
    okOf(await confirmed('delete_recipe', { documentId: gone.documentId }));
    const library = (await q(LIBRARY).findOne({ where: {} })) as { documentId: string };
    for (const documentId of [bobs.documentId, gone.documentId, library.documentId, 'nope123']) {
      expect(errorOf(await callTool(token, 'update_recipe', { documentId, title: 'Mine now' }))).toBe(NO_SUCH);
      expect(errorOf(await callTool(token, 'delete_recipe', { documentId }))).toBe(NO_SUCH);
    }
    expect((await stored(bobs.documentId)).title).toBe('Test bean stew');
    expect(await q(LIBRARY).count({ where: { title: 'Mine now' } })).toBe(0);
  });

  it('refuses nothing to change, an invalid merge and other arguments with the token', async () => {
    const r = await created();
    expect(errorOf(await callTool(token, 'update_recipe', { documentId: r.documentId }))).toMatch(/at least one/);
    expect(errorOf(await callTool(token, 'update_recipe', { documentId: r.documentId, servings: 1.555 }))).toMatch(/isn’t valid/);
    const { confirmToken } = okOf(await callTool(token, 'update_recipe', { documentId: r.documentId, title: 'A' }));
    expect(errorOf(await callTool(token, 'update_recipe', { documentId: r.documentId, title: 'B', confirmToken }))).toBe(CONFIRM_ERRORS.confirm_mismatch);
    expect((await stored(r.documentId)).title).toBe('Test bean stew');
  });

  it('an app edit after the preview: changed_since, the app’s edit kept, and the app clears lastEditedBy', async () => {
    const r = await created();
    const args = { documentId: r.documentId, title: 'Claude’s title' };
    const { confirmToken } = okOf(await callTool(token, 'update_recipe', args));
    await new Promise((res) => setTimeout(res, 5));
    const put = await request().put(`/api/user-recipes/${r.documentId}`).set(as(alice.token)).send({ data: { title: 'App title', addedBy: null, byClient: 'evil.example' } });
    expect(put.status).toBe(200);
    expect(errorOf(await callTool(token, 'update_recipe', { ...args, confirmToken }))).toBe(CONFIRM_ERRORS.changed_since);
    // The app's edit is the latest, and it can't touch the marker
    expect(await stored(r.documentId)).toMatchObject({ title: 'App title', addedBy: 'mcp', byClient: 'claude.ai', lastEditedBy: null });
  });
});

describe('delete_recipe (confirmed)', () => {
  it('previews the title; the confirmed call tombstones it, and find_recipes no longer shows it', async () => {
    const r = await created({ title: 'Test doomed stew' });
    const preview = okOf(await callTool(token, 'delete_recipe', { documentId: r.documentId }));
    expect(preview.preview).toEqual({ userTitle: 'Test doomed stew', action: 'delete' });
    expect((await stored(r.documentId)).deletedAt).toBeNull();
    expect(okOf(await callTool(token, 'delete_recipe', { documentId: r.documentId, confirmToken: preview.confirmToken }))).toEqual({ documentId: r.documentId, clientId: r.clientId, status: 'deleted' });
    expect((await stored(r.documentId)).deletedAt).not.toBeNull();
    const found = okOf(await callTool(token, 'find_recipes', { search: 'doomed', from: 'mine' }));
    expect(found.recipes).toEqual([]);
  });

  it('an app edit after the preview: changed_since, and the recipe stays live with the app’s edit', async () => {
    const r = await created({ title: 'Test kept stew' });
    const { confirmToken } = okOf(await callTool(token, 'delete_recipe', { documentId: r.documentId }));
    await new Promise((res) => setTimeout(res, 5));
    const put = await request().put(`/api/user-recipes/${r.documentId}`).set(as(alice.token)).send({ data: { title: 'App kept stew' } });
    expect(put.status).toBe(200);
    expect(errorOf(await callTool(token, 'delete_recipe', { documentId: r.documentId, confirmToken }))).toBe(CONFIRM_ERRORS.changed_since);
    expect(await stored(r.documentId)).toMatchObject({ title: 'App kept stew', deletedAt: null });
  });
});

describe('Changes by Claude and Undo', () => {
  it('recipe changes are listed only with include=recipes; a bad include is 400', async () => {
    const u = await seedUser('Recipe Changes');
    const t = (await issueGrant(u, WRITE)).raw;
    const r = okOf(await callTool(t, 'create_recipe', recipeArgs({ caloriesPerServing: 300 })));
    okOf(await callTool(t, 'log_weight', { clientId: randomUUID(), kg: 64 }));
    const plain = await changes(u);
    expect(plain.body.changes.map((c: { type: string }) => c.type)).toEqual(['weight']);
    const withRecipes = await changes(u, 'recipes');
    expect(withRecipes.body.changes.map((c: { type: string }) => c.type)).toEqual(['weight', 'recipe']);
    expect(withRecipes.body.changes[1]).toMatchObject({ documentId: r.documentId, tool: 'create_recipe', undoable: true });
    expect((await changes(u, 'gym,recipes')).status).toBe(200);
    for (const bad of ['recipe', 'recipes,recipes', 'gym,meals', '']) expect([bad, (await changes(u, bad)).status]).toEqual([bad, 400]);
  });

  it('include=gym,recipes,water (the 1.8 app), in any order: 200 with both water and recipe changes, each name once', async () => {
    const u = await seedUser('Recipe And Water Changes');
    const t = (await issueGrant(u, { ...WRITE, water: 'write' })).raw;
    const r = okOf(await callTool(t, 'create_recipe', recipeArgs({ caloriesPerServing: 300 })));
    const w = okOf(await callTool(t, 'log_water', { clientId: randomUUID(), amountMl: 250 }));
    okOf(await callTool(t, 'log_weight', { clientId: randomUUID(), kg: 64 }));
    expect((await changes(u)).body.changes.map((c: { type: string }) => c.type)).toEqual(['weight']);
    for (const include of ['gym,recipes,water', 'gym,water,recipes', 'recipes,gym,water', 'recipes,water,gym', 'water,gym,recipes', 'water,recipes,gym']) {
      const res = await changes(u, include);
      expect([include, res.status]).toEqual([include, 200]);
      expect(res.body.changes.map((c: { type: string }) => c.type)).toEqual(['weight', 'water', 'recipe']);
      expect(res.body.changes.find((c: { type: string }) => c.type === 'recipe')).toMatchObject({ documentId: r.documentId, tool: 'create_recipe', undoable: true });
      expect(res.body.changes.find((c: { type: string }) => c.type === 'water')).toMatchObject({ documentId: w.documentId, tool: 'log_water', undoable: true });
    }
    for (const bad of ['gym,recipes,water,water', 'gym,recipes,recipes', 'gym,recipes,water,meals', 'gym,,water']) expect([bad, (await changes(u, bad)).status]).toEqual([bad, 400]);
  });

  it('include=gym,water,recipes,pushup_rung (all four names), in any order: 200 with water, recipe and push-up surface changes', async () => {
    process.env.NOKARU_PUSHUP_RUNG = '1';
    try {
      const u = await seedUser('Four Include Names');
      const t = (await issueGrant(u, { ...WRITE, water: 'write', gym: 'write' })).raw;
      const r = okOf(await callTool(t, 'create_recipe', recipeArgs({ caloriesPerServing: 300 })));
      const w = okOf(await callTool(t, 'log_water', { clientId: randomUUID(), amountMl: 250 }));
      okOf(await callTool(t, 'set_pushup_rung', { rung: 'desk' }));
      const names = ['gym', 'water', 'recipes', 'pushup_rung'];
      const orders = names.flatMap((a) => names.filter((b) => b !== a).flatMap((b) => names.filter((c) => c !== a && c !== b).map((c) => [a, b, c, names.find((d) => ![a, b, c].includes(d))!].join(','))));
      expect(new Set(orders).size).toBe(24);
      for (const include of orders) {
        const res = await changes(u, include);
        expect([include, res.status]).toEqual([include, 200]);
        expect(res.body.changes.map((c: { type: string }) => c.type)).toEqual(['pushup_rung', 'water', 'recipe']);
        expect(res.body.changes.find((c: { type: string }) => c.type === 'recipe')).toMatchObject({ documentId: r.documentId });
        expect(res.body.changes.find((c: { type: string }) => c.type === 'water')).toMatchObject({ documentId: w.documentId });
        expect(res.body.changes[0]).toMatchObject({ tool: 'set_pushup_rung', pushupRung: { from: null, to: 'desk' }, undoable: true });
      }
      for (const bad of ['gym,water,recipes,pushup_rung,gym', 'pushup_rung,pushup_rung', 'gym,water,recipes,rung']) expect([bad, (await changes(u, bad)).status]).toEqual([bad, 400]);
    } finally {
      delete process.env.NOKARU_PUSHUP_RUNG;
    }
  });

  it('undo restores an edit and a delete, and tombstones a create', async () => {
    const u = await seedUser('Recipe Undo');
    const t = (await issueGrant(u, WRITE)).raw;
    const r = okOf(await callTool(t, 'create_recipe', recipeArgs({ caloriesPerServing: 300 })));
    okOf(await confirmed('update_recipe', { documentId: r.documentId, title: 'Edited', caloriesPerServing: 500 }, t));
    const list = async () => (await changes(u, 'recipes')).body.changes as Array<{ id: number; tool: string }>;
    const undo = (id: number) => request().post(`/api/me/claude-changes/${id}/undo`).set(as(u.token)).send({});
    expect((await undo((await list()).find((c) => c.tool === 'update_recipe')!.id)).status).toBe(200);
    expect(await stored(r.documentId)).toMatchObject({ title: 'Test bean stew', caloriesPerServing: 300, lastEditedBy: null });

    okOf(await confirmed('delete_recipe', { documentId: r.documentId }, t));
    expect((await undo((await list()).find((c) => c.tool === 'delete_recipe')!.id)).status).toBe(200);
    expect((await stored(r.documentId)).deletedAt).toBeNull();

    const fresh = okOf(await callTool(t, 'create_recipe', recipeArgs({ caloriesPerServing: 300 })));
    expect((await undo((await list()).find((c) => c.tool === 'create_recipe' && (c as unknown as { documentId: string }).documentId === fresh.documentId)!.id)).status).toBe(200);
    expect((await stored(fresh.documentId)).deletedAt).not.toBeNull();
  });
});
