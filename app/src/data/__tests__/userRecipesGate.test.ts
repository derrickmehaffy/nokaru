/**
 * My recipes (user-recipes.md §7) only toward a server that announces `userRecipes`: no pull and no
 * push otherwise, so an older server gets no request at all (QA 2: a 1.4 server answered 404 to a
 * user-recipes pull on every sync). A queued recipe waits, untouched, for a server that has them.
 */
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { createMyRecipe } from '@/features/recipes/mine/data';

import { useSession } from '../../state/session';
import { setClock } from '../clock';
import { createDb, type Db } from '../db';
import { outbox } from '../schema';
import { entityOff, resetSyncRuntime, syncAll } from '../sync';
import { createFakeServer, type FakeServer } from './fakeServer';

const T0 = Date.parse('2026-12-02T20:30:00.000Z');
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

const recipeRequests = () => server.requests.filter((r) => r.path.startsWith('/api/user-recipes'));
const DRAFT = {
  title: 'Overnight oats',
  summary: null,
  ingredients: [{ qty: '1/2 cup', name: 'Oats' }],
  steps: ['Soak overnight.'],
  servings: 1,
  prepMinutes: 5,
  tags: [],
  caloriesPerServing: 300,
  proteinPerServing: 20,
};

it('without userRecipes: no request, and a queued recipe stays pending, untouched', async () => {
  expect(entityOff('user_recipes')).toBe(true);
  await createMyRecipe(db, DRAFT as never);
  const before = db.select().from(outbox).all().filter((o) => o.entity === 'user_recipes');
  expect(before).toHaveLength(1);
  await syncAll(db, server.api);
  expect(recipeRequests()).toEqual([]);
  const after = db.select().from(outbox).all().filter((o) => o.entity === 'user_recipes');
  expect(after).toEqual(before);
});

it('with userRecipes: pulled and pushed as usual', async () => {
  useAppConfig.setState({ userRecipes: true });
  expect(entityOff('user_recipes')).toBe(false);
  await createMyRecipe(db, DRAFT as never);
  await syncAll(db, server.api);
  expect(recipeRequests().some((r) => r.method === 'GET')).toBe(true);
  expect(recipeRequests().some((r) => r.method === 'POST')).toBe(true);
  expect(db.select().from(outbox).all().filter((o) => o.entity === 'user_recipes')).toHaveLength(0);
});

it('other entities are never gated by it', () => {
  expect(entityOff('meal_entries')).toBe(false);
  expect(entityOff('my_foods')).toBe(false);
});
