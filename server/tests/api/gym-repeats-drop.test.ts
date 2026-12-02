/**
 * gym-repeats.md §8, the shared step: workout-sessions read repeatOf, routineId and routineName
 * through the shared schema but don't store them until the server step. They're checked, then
 * dropped, so a sending app's session is saved without them (never Strapi's 400 "Invalid key").
 * The server PR replaces this file with the stored-fields tests.
 */
import { TYPES, uuid } from '../helpers/fixtures';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser } from '../helpers/users';

const session = TYPES.find((t) => t.name === 'workout-session')!;
const UID = 'api::workout-session.workout-session';
let token: string;

beforeAll(async () => {
  await setupStrapi();
  token = (await createUser({ role: 'Member' })).token;
});
afterAll(async () => {
  await teardownStrapi();
});

const create = (data: Record<string, unknown>) => request().post(session.path).set(as(token)).send({ data: { ...session.input(), ...data } });
const stored = async (documentId: string) => (await getStrapi().db.query(UID).findOne({ where: { documentId } })) as Record<string, unknown>;

it('a create with repeatOf is saved without it', async () => {
  const res = await create({ repeatOf: uuid() });
  expect(res.status).toBe(201);
  expect(res.body.data).not.toHaveProperty('repeatOf');
  expect(await stored(res.body.data.documentId)).not.toHaveProperty('repeatOf');
});

it('a PUT with routineId and routineName is saved without them, the rest applied', async () => {
  const row = (await create({})).body.data;
  const res = await request().put(`${session.path}/${row.documentId}`).set(as(token)).send({ data: { routineId: uuid(), routineName: 'Push day', notes: 'Kept' } });
  expect(res.status).toBe(200);
  expect(res.body.data).toMatchObject({ notes: 'Kept' });
  expect(res.body.data).not.toHaveProperty('routineId');
  expect(res.body.data).not.toHaveProperty('routineName');
});

it('a bad value is still refused by the shared schema: 400, nothing stored', async () => {
  const before = await getStrapi().db.query(UID).count({});
  expect((await create({ routineId: uuid(), routineName: 'x'.repeat(61) })).status).toBe(400);
  expect((await create({ repeatOf: 'session-12' })).status).toBe(400);
  expect(await getStrapi().db.query(UID).count({})).toBe(before);
});
