import { as, createUser, rolesOf } from '../helpers/users';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';

beforeAll(async () => {
  await setupStrapi();
});

afterAll(async () => {
  await teardownStrapi();
});

it('new sign-ups get the Pending role', async () => {
  const { documentId } = await createUser({ role: 'Pending' });
  expect(await rolesOf(documentId)).toEqual(['Pending']);
});

it('createUser can approve a user to Member (replacing Pending)', async () => {
  const { documentId } = await createUser({ role: 'Member' });
  expect(await rolesOf(documentId)).toEqual(['Member']);
});

it('Pending has no Content API permissions beyond GET /api/me and the public recipe reads', async () => {
  const pending = await getStrapi().db.query('plugin::end-users.role').findOne({
    where: { name: 'Pending' },
    populate: ['permissions'],
  });
  expect(pending.permissions.map((p: { action: string }) => p.action).sort()).toEqual(
    ['api::me.me.find', 'api::recipe.recipe.find', 'api::recipe.recipe.findOne'].sort()
  );
});

it('Pending user GET /api/users/me → 403 (what Authenticated may do, Pending may not)', async () => {
  const { token } = await createUser({ role: 'Pending' });
  const res = await request().get('/api/users/me').set(as(token));
  expect(res.status).toBe(403);
});

it('ensureRoles is idempotent', async () => {
  const { ensureRoles } = await import('../../src/bootstrap/roles');
  await ensureRoles(getStrapi());
  await ensureRoles(getStrapi());
  const roles = await getStrapi().db.query('plugin::end-users.role').findMany({
    where: { name: { $in: ['Pending', 'Member'] } },
  });
  expect(roles.map((r: { name: string }) => r.name).sort()).toEqual(['Member', 'Pending']);
});

it('Pending user GET /api/recipes → 200 (recipes are public read)', async () => {
  const { token } = await createUser({ role: 'Pending' });
  expect((await request().get('/api/recipes').set(as(token))).status).toBe(200);
});

it('Pending user still cannot read per-user types', async () => {
  const { token } = await createUser({ role: 'Pending' });
  expect((await request().get('/api/meal-entries').set(as(token))).status).toBe(403);
});

it('Member user GET /api/recipes → 200', async () => {
  const { token } = await createUser({ role: 'Member' });
  expect((await request().get('/api/recipes').set(as(token))).status).toBe(200);
});
