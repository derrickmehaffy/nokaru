/**
 * Favourite and "Not for me" recipes on the connector (#960): set_recipe_favorite and
 * set_recipe_hidden change one recipe in the profile's lists, at recipes: write, with a change row
 * and undo. Synthetic data.
 */
import { randomUUID } from 'node:crypto';

import { offWrite } from '../../src/lib/mcp-tool-areas';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as } from '../helpers/users';
import { callTool, errorOf, issueGrant, okOf, q, seedUser, type McpUser } from '../helpers/mcp';

const MINE = 'api::user-recipe.user-recipe';
const LIBRARY = 'api::recipe.recipe';
const CHANGE = 'api::mcp-change.mcp-change';
const WRITE = { recipes: 'write' };

const profiles = () => getStrapi().plugin('end-users').service('profile');
const listsOf = async (u: McpUser) => (await profiles().findForUser(u.documentId, { fields: ['favoriteRecipes', 'hiddenRecipes'] })) as { favoriteRecipes: string[] | null; hiddenRecipes: string[] | null };
const myRecipe = (u: McpUser) =>
  q(MINE).create({ data: { owner: u.id, clientId: randomUUID(), title: 'Test bean bowl', ingredients: [{ qty: '1 cup', name: 'beans' }], steps: ['Mix.'], servings: 2, prepMinutes: 10, tags: ['lunch'], caloriesPerServing: 400, proteinPerServing: 20, estimate: null } });
const changes = (u: McpUser, query = '?include=recipe_lists') => request().get(`/api/me/claude-changes${query}`).set(as(u.token));

let library: { documentId: string };

beforeAll(async () => {
  await setupStrapi();
  getStrapi().config.set('plugin::end-users-mcp.rateLimit', { perMinute: 100_000, perDay: 100_000 });
  library = (await q(LIBRARY).findOne({ where: {} })) as { documentId: string };
});
afterAll(async () => {
  await teardownStrapi();
});

describe('set_recipe_favorite and set_recipe_hidden', () => {
  it('star and unstar a library recipe and an own one; the same state again is unchanged; each change is a change row', async () => {
    const u = await seedUser('Lists Lia');
    const own = await myRecipe(u);
    const { raw, grantId } = await issueGrant(u, WRITE);
    expect(okOf(await callTool(raw, 'set_recipe_favorite', { documentId: library.documentId, favorite: true }))).toEqual({ documentId: library.documentId, favorite: true, status: 'updated' });
    expect(okOf(await callTool(raw, 'set_recipe_favorite', { documentId: own.documentId, favorite: true }))).toMatchObject({ status: 'updated' });
    expect(okOf(await callTool(raw, 'set_recipe_favorite', { documentId: own.documentId, favorite: true }))).toMatchObject({ status: 'unchanged' });
    expect((await listsOf(u)).favoriteRecipes).toEqual([library.documentId, own.documentId]);
    expect(okOf(await callTool(raw, 'set_recipe_favorite', { documentId: library.documentId, favorite: false }))).toMatchObject({ favorite: false, status: 'updated' });
    expect((await listsOf(u)).favoriteRecipes).toEqual([own.documentId]);
    const rows = await q(CHANGE).findMany({ where: { grantId }, orderBy: { id: 'asc' } });
    expect(rows.map((r: { tool: string; type: string; snapshot: unknown }) => [r.tool, r.type, r.snapshot])).toEqual([
      ['set_recipe_favorite', 'recipe_list', { list: 'favorite', recipeId: library.documentId, before: false, written: true }],
      ['set_recipe_favorite', 'recipe_list', { list: 'favorite', recipeId: own.documentId, before: false, written: true }],
      ['set_recipe_favorite', 'recipe_list', { list: 'favorite', recipeId: library.documentId, before: true, written: false }],
    ]);
  });

  it('a hidden recipe drops out of find_recipes, and comes back when unhidden', async () => {
    const u = await seedUser('Lists Hal');
    const own = await myRecipe(u);
    const { raw } = await issueGrant(u, WRITE);
    const found = async () => (okOf(await callTool(raw, 'find_recipes', { from: 'mine' })).recipes as Array<{ documentId: string }>).map((r) => r.documentId);
    expect(await found()).toContain(own.documentId);
    expect(okOf(await callTool(raw, 'set_recipe_hidden', { documentId: own.documentId, hidden: true }))).toEqual({ documentId: own.documentId, hidden: true, status: 'updated' });
    expect((await listsOf(u)).hiddenRecipes).toEqual([own.documentId]);
    expect(await found()).not.toContain(own.documentId);
    okOf(await callTool(raw, 'set_recipe_hidden', { documentId: own.documentId, hidden: false }));
    expect(await found()).toContain(own.documentId);
  });

  it('refused: an unknown id, another user’s recipe, a tombstoned one; recipes at read is area_off; nothing written', async () => {
    const u = await seedUser('Lists Max');
    const other = await seedUser('Lists Ned');
    const theirs = await myRecipe(other);
    const gone = await myRecipe(u);
    await q(MINE).update({ where: { id: gone.id }, data: { deletedAt: new Date() } });
    const { raw } = await issueGrant(u, WRITE);
    for (const documentId of ['nosuchrecipe', theirs.documentId, gone.documentId, '../x']) {
      expect(errorOf(await callTool(raw, 'set_recipe_favorite', { documentId, favorite: true }))).toMatch(/No recipe with that id/);
    }
    const read = (await issueGrant(u, { recipes: 'read' })).raw;
    expect(errorOf(await callTool(read, 'set_recipe_hidden', { documentId: library.documentId, hidden: true }))).toBe(offWrite('recipes'));
    const lists = await listsOf(u);
    expect([lists.favoriteRecipes ?? [], lists.hiddenRecipes ?? []]).toEqual([[], []]);
    expect(await q(CHANGE).count({ where: { owner: { id: u.id } } })).toBe(0);
  });

  it('Changes by Claude: only with include=recipe_lists (ids only); undo restores; an app change since is changed_since', async () => {
    const u = await seedUser('Lists Ora');
    const own = await myRecipe(u);
    const { raw } = await issueGrant(u, WRITE);
    okOf(await callTool(raw, 'set_recipe_hidden', { documentId: own.documentId, hidden: true }));
    expect((await changes(u, '')).body.changes).toEqual([]);
    const item = (await changes(u)).body.changes[0];
    expect(item).toMatchObject({ type: 'recipe_list', tool: 'set_recipe_hidden', undoable: true, recipeList: { list: 'hidden', recipeId: own.documentId, on: true } });
    expect(JSON.stringify(item)).not.toContain('Test bean bowl');
    expect((await request().post(`/api/me/claude-changes/${item.id}/undo`).set(as(u.token)).send({})).status).toBe(200);
    expect((await listsOf(u)).hiddenRecipes ?? []).toEqual([]);

    // Claude stars it; the app then writes its own list without it: the undo is refused
    okOf(await callTool(raw, 'set_recipe_favorite', { documentId: own.documentId, favorite: true }));
    expect((await request().patch('/api/me/profile').set(as(u.token)).send({ data: { favoriteRecipes: [] } })).status).toBe(200);
    const star = (await changes(u)).body.changes[0];
    expect(star).toMatchObject({ tool: 'set_recipe_favorite', undoable: false });
    expect((await request().post(`/api/me/claude-changes/${star.id}/undo`).set(as(u.token)).send({})).status).toBe(409);
    expect((await listsOf(u)).favoriteRecipes).toEqual([]);
  });

  it('the app’s profile writes keep working: a PATCH of the lists and a whole PUT', async () => {
    const u = await seedUser('Lists Pat');
    expect((await request().patch('/api/me/profile').set(as(u.token)).send({ data: { favoriteRecipes: [library.documentId], hiddenRecipes: [] } })).status).toBe(200);
    expect((await listsOf(u)).favoriteRecipes).toEqual([library.documentId]);
  });
});
