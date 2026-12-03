/**
 * Recipe import (design, contract A): `user_recipes.source` is asked for and sent only once the
 * server announces `recipeImportPhoto` (with `userRecipes`). An older server answers 400 "Invalid
 * key" for an attribute it doesn't have, which would stop every recipe pull.
 */
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { createMyRecipe } from '@/features/recipes/mine/data';

import { useSession } from '../../state/session';
import { setClock } from '../clock';
import { createDb, type Db } from '../db';
import { ENTITY_FIELDS, flush, requestFields, resetSyncRuntime } from '../sync';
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

const DRAFT = {
  title: 'Weeknight chicken chili',
  summary: null,
  ingredients: [{ qty: '1 lb', name: 'Chicken thighs' }],
  steps: [],
  servings: 4,
  prepMinutes: 40,
  tags: [],
  caloriesPerServing: null,
  proteinPerServing: null,
  source: 'Imported from a photo',
};

it('asks for source only with recipeImportPhoto and userRecipes', () => {
  expect(ENTITY_FIELDS.user_recipes).toContain('source');
  useAppConfig.setState({ userRecipes: true });
  expect(requestFields('user_recipes')).not.toContain('source');
  useAppConfig.setState({ recipeImportPhoto: true });
  expect(requestFields('user_recipes')).toContain('source');
  useAppConfig.setState({ userRecipes: false });
  expect(requestFields('user_recipes')).not.toContain('source');
  // A server with link import only stores it too
  useAppConfig.setState({ userRecipes: true, recipeImportPhoto: false, recipeImportUrl: true });
  expect(requestFields('user_recipes')).toContain('source');
});

it('a recipe saved with a source: sent only to a server that has it', async () => {
  useAppConfig.setState({ userRecipes: true });
  await createMyRecipe(db, DRAFT);
  await flush(db, server.api);
  const off = server.requests.find((r) => r.method === 'POST' && r.path === '/api/user-recipes');
  expect(off?.body?.data).toMatchObject({ title: 'Weeknight chicken chili' });
  expect(off?.body?.data).not.toHaveProperty('source');

  useAppConfig.setState({ recipeImportPhoto: true });
  await createMyRecipe(db, { ...DRAFT, title: 'Lentil soup' });
  await flush(db, server.api);
  const on = server.requests.filter((r) => r.method === 'POST' && r.path === '/api/user-recipes').at(-1);
  expect(on?.body?.data).toMatchObject({ title: 'Lentil soup', source: 'Imported from a photo' });
});
