/**
 * The profile's `stepRampCap` (profile.md, Research #522 S3): 6,000–12,000 in steps of 1,000, or
 * null (= 8,000). Only a write that carries it changes it, so an older app's PUT keeps it; the flag
 * announces it.
 */
import { Profile } from '../../src/shared/schemas';
import { request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser } from '../helpers/users';

/** A whole profile as an older app's profileInputOf sends it: a fixed field list without stepRampCap. */
const olderProfile = {
  heightCm: 191,
  birthDate: '1968-11-23',
  formulaBasis: 'average',
  activityLevel: 'sedentary',
  goalWeightKg: 50,
  startWeightKg: 68,
  startDate: '2026-11-28',
  calorieTarget: null,
  proteinTargetG: null,
  stepsTarget: 6000,
  units: 'metric',
  timezone: 'Europe/Berlin',
  theme: 'dark',
  favoriteRecipes: [],
};

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

const put = (token: string, body: Record<string, unknown>) => request().put('/api/me/profile').set(as(token)).send(body);
const patch = (token: string, body: Record<string, unknown>) => request().patch('/api/me/profile').set(as(token)).send(body);
const capOf = async (token: string) => Profile.parse((await request().get('/api/me').set(as(token))).body.profile).stepRampCap;

it('null until set; PUT and PATCH store it; null clears it', async () => {
  const { token } = await createUser({ role: 'Member' });
  expect((await put(token, olderProfile)).body.stepRampCap).toBeNull();
  expect((await put(token, { ...olderProfile, stepRampCap: 10000 })).body.stepRampCap).toBe(10000);
  expect(await capOf(token)).toBe(10000);
  expect((await patch(token, { stepRampCap: 6000 })).body.stepRampCap).toBe(6000);
  expect((await patch(token, { stepRampCap: null })).body.stepRampCap).toBeNull();
  expect((await put(token, { ...olderProfile, stepRampCap: 12000 })).body.stepRampCap).toBe(12000);
  expect((await put(token, { ...olderProfile, stepRampCap: null })).body.stepRampCap).toBeNull();
});

it.each([[13000], [5000], [7500], [6000.5], ['8000'], [true]])('%p is 400 on PUT and PATCH, and nothing changes', async (bad) => {
  const { token } = await createUser({ role: 'Member' });
  await put(token, { ...olderProfile, stepRampCap: 9000 });
  const viaPut = await put(token, { ...olderProfile, stepRampCap: bad });
  expect(viaPut.status).toBe(400);
  expect(JSON.stringify(viaPut.body.error.details.issues.map((i: { path: unknown }) => i.path))).toContain('stepRampCap');
  expect((await patch(token, { stepRampCap: bad })).status).toBe(400);
  expect(await capOf(token)).toBe(9000);
});

it('an older app’s PUT, which leaves it out, keeps it', async () => {
  const { token } = await createUser({ role: 'Member' });
  await put(token, { ...olderProfile, stepRampCap: 7000 });
  const res = await put(token, { ...olderProfile, stepsTarget: 6500 });
  expect(res.status).toBe(200);
  expect(res.body).toMatchObject({ stepsTarget: 6500, stepRampCap: 7000 });
});

it('stepRampCap: true in app-config', async () => {
  expect((await request().get('/api/app-config')).body.stepRampCap).toBe(true);
});
