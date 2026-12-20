/** stepsChangedWeekOf: the week the steps target last changed, set by the server, read-only. */
import { localDateOf, mondayOf } from '../../src/shared/dates';
import { Profile } from '../../src/shared/schemas';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser } from '../helpers/users';

const profileInput = {
  heightCm: 191,
  birthDate: '1968-11-23',
  formulaBasis: 'average',
  activityLevel: 'sedentary',
  goalWeightKg: 50,
  startWeightKg: 68,
  startDate: '2026-11-28',
  calorieTarget: null,
  proteinTargetG: 150,
  stepsTarget: 6600,
  units: 'imperial',
  timezone: 'America/Chicago',
  theme: 'dark',
  favoriteRecipes: [],
};

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

const thisWeek = () => mondayOf(localDateOf(new Date(), 'America/Chicago'));
const me = async (token: string) => Profile.parse((await request().get('/api/me').set(as(token))).body.profile);
const setUp = async () => {
  const user = await createUser({ role: 'Member' });
  expect((await request().put('/api/me/profile').set(as(user.token)).send(profileInput)).status).toBe(200);
  return user;
};
/** Pretends the last change was in an older week, to see whether a write moves it. */
const backdate = (documentId: string) =>
  getStrapi().db.query('plugin::end-users.profile').update({ where: { user: { documentId } }, data: { stepsChangedWeekOf: '2026-01-05' } });

it('null after setup (the first target is not a change); GET /api/me exposes it', async () => {
  const { token } = await setUp();
  expect((await me(token)).stepsChangedWeekOf).toBeNull();
});

it('PATCH that changes stepsTarget records this week; resending the same value does not move it', async () => {
  const { token, documentId } = await setUp();
  const res = await request().patch('/api/me/profile').set(as(token)).send({ stepsTarget: 7600 });
  expect(res.status).toBe(200);
  expect(Profile.parse(res.body).stepsChangedWeekOf).toBe(thisWeek());

  await backdate(documentId);
  expect((await request().patch('/api/me/profile').set(as(token)).send({ stepsTarget: 7600 })).status).toBe(200);
  expect((await me(token)).stepsChangedWeekOf).toBe('2026-01-05');
  // Another field: no change either
  expect((await request().patch('/api/me/profile').set(as(token)).send({ theme: 'light' })).status).toBe(200);
  expect((await me(token)).stepsChangedWeekOf).toBe('2026-01-05');
});

it('PUT records it the same way: a different target yes, the same one no', async () => {
  const { token, documentId } = await setUp();
  await backdate(documentId);
  expect((await request().put('/api/me/profile').set(as(token)).send(profileInput)).status).toBe(200);
  expect((await me(token)).stepsChangedWeekOf).toBe('2026-01-05');
  expect((await request().put('/api/me/profile').set(as(token)).send({ ...profileInput, stepsTarget: 8600 })).status).toBe(200);
  expect((await me(token)).stepsChangedWeekOf).toBe(thisWeek());
});

it('read-only: PATCH refuses it (400), PUT ignores it', async () => {
  const { token } = await setUp();
  expect((await request().patch('/api/me/profile').set(as(token)).send({ stepsChangedWeekOf: '2030-01-07' })).status).toBe(400);
  expect((await request().put('/api/me/profile').set(as(token)).send({ ...profileInput, stepsChangedWeekOf: '2030-01-07' })).status).toBe(200);
  expect((await me(token)).stepsChangedWeekOf).toBeNull();
});
