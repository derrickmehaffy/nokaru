/**
 * "Added by Claude" on your own recipes (mcp-recipes.md §4): `user_recipes.addedBy` is asked for only
 * once the server announces `mcpRecipes` (with `userRecipes`), since an older server answers 400
 * "Invalid key" for an attribute it doesn't have. It's server-owned: never sent, on any write.
 */
import { eq } from 'drizzle-orm';

import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { myRecipes, updateMyRecipe } from '@/features/recipes/mine/data';
import { userRecipes } from '@/features/recipes/mine/schema';

import { useSession } from '../../state/session';
import { setClock } from '../clock';
import { createDb, type Db } from '../db';
import { ENTITY_FIELDS, flush, pull, requestFields, resetSyncRuntime } from '../sync';
import { createFakeServer, type FakeServer } from './fakeServer';

const T0 = Date.parse('2026-11-28T20:30:00.000Z');
let db: Db;
let server: FakeServer;

beforeEach(() => {
  setClock(() => T0);
  resetSyncRuntime();
  resetAppConfig();
  useSession.setState({ role: 'Member', expired: false });
  db = createDb('memory');
  server = createFakeServer();
});
afterEach(() => setClock(null));

const RECIPE = {
  title: 'Test bean stew',
  summary: null,
  ingredients: [{ qty: '1 can', name: 'Black beans' }],
  steps: ['Simmer.'],
  servings: 4,
  prepMinutes: 30,
  tags: [],
  caloriesPerServing: 320,
  proteinPerServing: 18,
};
const cid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const local = (clientId: string) => db.select().from(userRecipes).where(eq(userRecipes.clientId, clientId)).get();

it('asks for addedBy only with mcpRecipes and userRecipes', () => {
  expect(ENTITY_FIELDS.user_recipes).toContain('addedBy');
  useAppConfig.setState({ userRecipes: true });
  expect(requestFields('user_recipes')).not.toContain('addedBy');
  useAppConfig.setState({ mcpRecipes: true });
  expect(requestFields('user_recipes')).toContain('addedBy');
  useAppConfig.setState({ userRecipes: false });
  expect(requestFields('user_recipes')).not.toContain('addedBy');
});

it('a server without the tools: the recipe pulls without the mark, and shows no badge', async () => {
  useAppConfig.setState({ userRecipes: true });
  server.seed('user-recipes', { clientId: cid(1), ...RECIPE, addedBy: 'mcp' });
  await pull(db, server.api, 'user_recipes');
  const req = server.requests.find((r) => r.method === 'GET' && r.path === '/api/user-recipes');
  expect(Object.values(req?.query ?? {})).not.toContain('addedBy');
  expect(Object.values(req?.query ?? {})).toContain('title');
  expect(local(cid(1))).toMatchObject({ title: 'Test bean stew', addedBy: null });
  expect(myRecipes(db)[0].mine.byClaude).toBe(false);
});

it("a recipe Claude added pulls with the mark, and an edit in the app never sends it", async () => {
  useAppConfig.setState({ userRecipes: true, mcpRecipes: true });
  const srv = server.seed('user-recipes', { clientId: cid(2), ...RECIPE, addedBy: 'mcp' });
  server.seed('user-recipes', { clientId: cid(3), ...RECIPE, title: 'Test lentil soup', addedBy: null });
  await pull(db, server.api, 'user_recipes');
  expect(local(cid(2))?.addedBy).toBe('mcp');
  expect(local(cid(3))?.addedBy).toBeNull();
  expect(myRecipes(db).map((r) => [r.title, r.mine.byClaude])).toEqual([
    ['Test bean stew', true],
    ['Test lentil soup', false],
  ]);

  await updateMyRecipe(db, cid(2), { title: 'Test black bean stew' });
  await flush(db, server.api);
  const put = server.requests.filter((r) => r.method === 'PUT' && r.path === `/api/user-recipes/${srv.documentId}`).at(-1);
  expect(put?.body?.data).toMatchObject({ title: 'Test black bean stew' });
  expect(put?.body?.data).not.toHaveProperty('addedBy');
  // The mark stays after the edit's echo
  expect(local(cid(2))).toMatchObject({ title: 'Test black bean stew', addedBy: 'mcp' });
});
