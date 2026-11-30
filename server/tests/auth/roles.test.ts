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

it('Pending has no Content API permissions beyond GET /api/me, deleting their own account, their own sessions, the notices, and the public recipe reads', async () => {
  const pending = await getStrapi().db.query('plugin::end-users.role').findOne({
    where: { name: 'Pending' },
    populate: ['permissions'],
  });
  expect(pending.permissions.map((p: { action: string }) => p.action).sort()).toEqual(
    [
      'api::me.me.deleteAccount',
      'api::me.me.find',
      'api::me.sessions.list',
      'api::me.sessions.revoke',
      'api::me.sessions.revokeOthers',
      'api::notice.notice.list',
      'api::recipe.recipe.find',
      'api::recipe.recipe.findOne',
    ].sort()
  );
});

it('Pending user GET /api/users/me → 403 (what Authenticated may do, Pending may not)', async () => {
  const { token } = await createUser({ role: 'Pending' });
  const res = await request().get('/api/users/me').set(as(token));
  expect(res.status).toBe(403);
});

describe('user:approve', () => {
  it('approves a Pending user to Member through the end-users services, and back', async () => {
    const { approveUser } = await import('../../src/lib/approve-user');
    const { documentId, email } = await createUser({ role: 'Pending' });
    const result = await approveUser(getStrapi(), email.toUpperCase());
    expect(result).toMatchObject({ documentId, before: ['Pending'], after: ['Member'] });
    expect(await rolesOf(documentId)).toEqual(['Member']);
    expect((await approveUser(getStrapi(), email, 'Pending')).after).toEqual(['Pending']);
  });

  it('a missing user or role is an error', async () => {
    const { approveUser } = await import('../../src/lib/approve-user');
    await expect(approveUser(getStrapi(), 'nobody@example.test')).rejects.toThrow(/No end user/);
  });

  it('refuses production without --force, and parses its arguments', async () => {
    const { parseApproveArgs } = await import('../../src/lib/approve-user');
    expect(parseApproveArgs(['a@example.test'], { NODE_ENV: 'production' } as NodeJS.ProcessEnv)).toMatchObject({ ok: false });
    expect(parseApproveArgs(['a@example.test', '--force'], { NODE_ENV: 'production' } as NodeJS.ProcessEnv)).toEqual({ ok: true, email: 'a@example.test', role: 'Member' });
    expect(parseApproveArgs(['--role', 'Pending', 'a@example.test'], { NODE_ENV: 'development' } as NodeJS.ProcessEnv)).toEqual({ ok: true, email: 'a@example.test', role: 'Pending' });
    expect(parseApproveArgs(['a@example.test', '--role', 'Admin'], {} as NodeJS.ProcessEnv)).toMatchObject({ ok: false });
    expect(parseApproveArgs([], {} as NodeJS.ProcessEnv)).toMatchObject({ ok: false });
  });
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
